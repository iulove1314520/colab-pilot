"""Pilot-owned Colab watchdog synchronization and keepalive telemetry probing."""

import asyncio

import colab_exec_probes
import colab_exec_watchdog
import deployments
import primitives
from colab_transport import (
    KEEPALIVE_INTERVAL_SECONDS,
    KEEPALIVE_RETRY_SECONDS,
    OwnedEndpoint,
    TransportClient,
)
from models import Session
from runtime_common import add_seconds


class ColabWatchdogProbe:
    """Owns remote watchdog arming/renewal and periodic keepalive metric probes."""

    def __init__(self, access, transport: TransportClient, locks):
        self.access = access
        self.db = access.db
        self._transport = transport
        self._locks = locks
        self._probe_tasks: set[str] = set()

    def has_task(self, session_id: str) -> bool:
        return session_id in self._probe_tasks

    def schedule_probe(self, session_id: str, task_id: str) -> None:
        self._probe_tasks.add(session_id)

        async def _run_probe(sid: str, tid: str) -> None:
            try:
                await asyncio.to_thread(self.keepalive_probe_sync, sid, tid)
            finally:
                self._probe_tasks.discard(sid)

        asyncio.create_task(_run_probe(session_id, task_id))

    def sync_watchdog(self, session_id):
        with self._locks.lease:
            with self.db.transaction() as store:
                session = store.get(Session, session_id, False)
                if not session or session.status not in ("unclaimed", "active"):
                    return None
                owned = store.get(OwnedEndpoint, session_id)
                expires = min(session.stop_at, session.claim_by or session.stop_at)
            try:
                executor = self._transport.executor(session_id)
                if owned.watchdog_started or session.watchdog == "armed":
                    ok, _ = colab_exec_watchdog.renew_watchdog(
                        executor,
                        session_id,
                        expires.timestamp(),
                        extend=owned.watchdog_extend,
                    )
                else:
                    ok, _ = colab_exec_watchdog.arm_watchdog(
                        executor,
                        session_id,
                        expires.timestamp(),
                        session.stop_at.timestamp(),
                    )
            except Exception:  # noqa: BLE001 - never log proxy credentials
                ok = False
            with self.db.transaction(True) as store:
                current = store.get(Session, session_id, False)
                if current and current.status in ("unclaimed", "active"):
                    fresh = store.get(OwnedEndpoint, session_id)
                    if fresh.task_id != owned.task_id:
                        return current
                    fresh.watchdog_started |= ok or session.watchdog == "armed"
                    if (current.stop_at, current.claim_by) != (
                        session.stop_at,
                        session.claim_by,
                    ):
                        store.save(fresh)
                        return current
                    if ok:
                        fresh.watchdog_extend = False
                        fresh.next_probe_at = add_seconds(
                            primitives.now(), KEEPALIVE_INTERVAL_SECONDS
                        )
                    fresh.watchdog_retry_at = (
                        None if ok else add_seconds(primitives.now(), 15)
                    )
                    store.save(fresh)
                    current.watchdog = "armed" if ok else "failed"
                    store.transition(current, "session.updated", True)
                    return current
            return None

    def can_probe(self, store, session_id, expected_task_id, at):
        session = store.get(Session, session_id, False)
        owned = store.get(OwnedEndpoint, session_id, False)
        return (
            session is not None
            and owned is not None
            and owned.task_id == expected_task_id
            and session.status == "active"
            and session.watchdog == "armed"
            and session.stop_at is not None
            and session.stop_at > at
            and (session.claim_by is None or session.claim_by > at)
            and not deployments.running(store, session_id)
            and not self._locks.release.locked()
        )

    def keepalive_probe_sync(self, session_id, expected_task_id):
        if not self._locks.probe.acquire(blocking=False):
            return
        try:
            if not self._locks.lease.acquire(blocking=False):
                return
            try:
                with self.db.transaction() as store:
                    if not self.can_probe(
                        store, session_id, expected_task_id, primitives.now()
                    ):
                        return
                try:
                    executor = self._transport.executor(session_id)
                except Exception:  # noqa: BLE001 - transient proxy failure must never release session
                    ok, metrics = False, None
                else:
                    with self.db.transaction() as store:
                        if not self.can_probe(
                            store, session_id, expected_task_id, primitives.now()
                        ):
                            return
                    try:
                        ok, metrics = colab_exec_probes.probe_metrics(executor)
                    except Exception:  # noqa: BLE001 - transient probe failure must never release session
                        ok, metrics = False, None
                with self.db.transaction(True) as store:
                    current = store.get(Session, session_id, False)
                    fresh = store.get(OwnedEndpoint, session_id, False)
                    at = primitives.now()
                    if (
                        not current
                        or not fresh
                        or fresh.task_id != expected_task_id
                        or current.status != "active"
                    ):
                        return
                    fresh.next_probe_at = add_seconds(
                        at,
                        KEEPALIVE_INTERVAL_SECONDS if ok else KEEPALIVE_RETRY_SECONDS,
                    )
                    store.save(fresh)
                    if metrics is not None and current.stop_at and current.stop_at > at:
                        current.metrics = metrics
                        store.transition(current, "session.updated", True)
            finally:
                self._locks.lease.release()
        finally:
            self._locks.probe.release()
