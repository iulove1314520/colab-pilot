"""Pilot-owned live session watchdog, keepalive probing, release, and polling."""

import asyncio
from datetime import timedelta

from colab_cli import client
from google.auth.exceptions import RefreshError, TransportError

import colab_exec
import deployments
import storage
from colab_attempt import retry_seconds
from colab_gateway import (
    KEEPALIVE_INTERVAL_SECONDS,
    KEEPALIVE_RETRY_SECONDS,
    OwnedEndpoint,
    mark_sync_needed,
    remaining_seconds,
)
from models import Session
from runtime_common import add_seconds, unavailable_rate
from storage import Problem


class SessionLifecycle:
    def __init__(
        self,
        db,
        access,
        *,
        lease_lock,
        release_lock,
        probe_lock,
        deploy_tasks,
        probe_tasks,
        get_executor,
        unassign_remote,
        execute_deployment,
    ):
        self.db = db
        self.access = access
        self._lease_lock = lease_lock
        self._release_lock = release_lock
        self._probe_lock = probe_lock
        self._deploy_tasks = deploy_tasks
        self._probe_tasks = probe_tasks
        self._get_executor = get_executor
        self._unassign_remote = unassign_remote
        self._execute_deployment = execute_deployment

    def sync_watchdog(self, session_id):
        with self._lease_lock:
            with self.db.transaction() as store:
                session = store.get(Session, session_id, False)
                if not session or session.status not in ("unclaimed", "active"):
                    return
                owned = store.get(OwnedEndpoint, session_id)
                expires = min(session.stop_at, session.claim_by or session.stop_at)
            try:
                executor = self._get_executor(session_id)
                if owned.watchdog_started or session.watchdog == "armed":
                    ok, _ = colab_exec.renew_watchdog(
                        executor,
                        session_id,
                        expires.timestamp(),
                        extend=owned.watchdog_extend,
                    )
                else:
                    ok, _ = colab_exec.arm_watchdog(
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
                            storage.now(), KEEPALIVE_INTERVAL_SECONDS
                        )
                    fresh.watchdog_retry_at = (
                        None if ok else add_seconds(storage.now(), 15)
                    )
                    store.save(fresh)
                    current.watchdog = "armed" if ok else "failed"
                    store.transition(current, "session.updated", True)
                    return current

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
            and not self._release_lock.locked()
        )

    def keepalive_probe_sync(self, session_id, expected_task_id):
        if not self._probe_lock.acquire(blocking=False):
            return
        try:
            if not self._lease_lock.acquire(blocking=False):
                return
            try:
                with self.db.transaction() as store:
                    if not self.can_probe(
                        store, session_id, expected_task_id, storage.now()
                    ):
                        return
                try:
                    executor = self._get_executor(session_id)
                except Exception:  # noqa: BLE001 - transient proxy failure must never release session
                    ok, metrics = False, None
                else:
                    with self.db.transaction() as store:
                        if not self.can_probe(
                            store, session_id, expected_task_id, storage.now()
                        ):
                            return
                    try:
                        ok, metrics = colab_exec.probe_metrics(executor)
                    except Exception:  # noqa: BLE001 - transient probe failure must never release session
                        ok, metrics = False, None
                with self.db.transaction(True) as store:
                    current = store.get(Session, session_id, False)
                    fresh = store.get(OwnedEndpoint, session_id, False)
                    at = storage.now()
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
                self._lease_lock.release()
        finally:
            self._probe_lock.release()

    def release_owned(self, session_id, *, only_if_expired=False):
        with self._release_lock:
            return self._release_once(session_id, only_if_expired)

    def _release_once(self, session_id, only_if_expired):
        with self.db.transaction(True) as store:
            session = store.get(Session, session_id, False)
            owned = store.get(OwnedEndpoint, session_id, False)
            if not session or not owned or session.ownership != "pilot":
                raise Problem("ownership_unknown", 403)
            if session.status == "released":
                return session
            if only_if_expired and not any(
                deadline and deadline <= storage.now()
                for deadline in (session.stop_at, session.claim_by)
            ):
                return session
            if session.status != "releasing":
                if dep := deployments.running(store, session.id):
                    deployments.cancel(store, dep)
                session.status = "releasing"
                store.transition(session, "session.stopping", True)
            if owned.release_retry_at and owned.release_retry_at > storage.now():
                return session
            until = store.retry_at(owned.account_id)
            if until:
                owned.release_retry_at = until
                store.save(owned)
                return session
            owned.release_retry_at = add_seconds(storage.now(), 15)
            store.save(owned)
            endpoint = owned.endpoint

        try:
            self._unassign_remote(endpoint, owned.account_id)
        except (
            client.ColabRequestError,
            OSError,
            RefreshError,
            TransportError,
            ValueError,
        ) as exc:
            if (
                isinstance(exc, client.ColabRequestError)
                and exc.response is not None
                and exc.response.status_code == 404
            ):
                pass
            else:
                if isinstance(exc, RefreshError) or (
                    isinstance(exc, client.ColabRequestError)
                    and exc.response is not None
                    and exc.response.status_code == 401
                ):
                    self.access.alert(owned.account_id, "account.auth_expired", True)
                if (
                    isinstance(exc, client.ColabRequestError)
                    and exc.response is not None
                    and exc.response.status_code == 429
                ):
                    with self.db.transaction(True) as store:
                        store.defer(
                            owned.account_id,
                            retry_seconds(exc.response.headers.get("Retry-After"))
                            or 60,
                        )
                raise Problem("provider_unavailable", 503) from None

        with self.db.transaction(True) as store:
            session = store.get(Session, session_id)
            at = storage.now()
            if session.started_at:
                session.uptime_seconds = max(
                    0, int((at - session.started_at).total_seconds())
                )
            session.status = "released"
            session.ended_at = at
            session.claim_by = None
            session.stop_at = None
            return store.transition(session, "session.released", False)

    def manage(self, request, id, action, body=None):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)
        account = inventory = None
        if action == "extend":
            cached = self.db.replay(request, body)
            if cached is not None:
                with self.db.transaction() as store:
                    current = store.get(Session, id, False)
                    if not current or current.task_id != cached["task_id"]:
                        return cached
                    return (
                        self.sync_watchdog(id) or current
                        if current.watchdog == "failed" and current.stop_at
                        else current
                    )
            self.access.cache = None
            account, inventory = self.access.read()

        def update(store):
            session = store.get(Session, id, False)
            owned = store.get(OwnedEndpoint, id, False)
            if not session or not owned or session.ownership != "pilot":
                raise Problem("ownership_unknown", 403)
            if action == "stop":
                if session.status not in ("releasing", "released"):
                    if dep := deployments.running(store, id):
                        deployments.cancel(store, dep)
                    session.status = "releasing"
                    store.transition(session, "session.stopping", True)
                return session
            if session.status not in ("unclaimed", "active"):
                raise Problem()
            at = storage.now()
            if (session.stop_at and session.stop_at <= at) or (
                session.claim_by and session.claim_by <= at
            ):
                raise Problem()
            if action == "claim" and session.status == "unclaimed":
                session.status = "active"
                session.claim_by = None
            elif action == "extend" and session.status == "active":
                if (
                    not account
                    or account.id != owned.account_id
                    or account.assignment_count != 1
                    or len(inventory) != 1
                    or inventory[0].id != id
                ):
                    raise Problem("ownership_unknown", 403)
                seconds = remaining_seconds(session, owned, account, store.settings())
                if seconds is None:
                    raise Problem("rate_unknown")
                if (
                    (session.stop_at - at).total_seconds() + body.minutes * 60 > seconds
                    or body.minutes > 525600
                ):
                    raise Problem("low_balance")
                session.stop_at = add_seconds(session.stop_at, body.minutes * 60)
                owned.watchdog_extend = True
            else:
                raise Problem()
            mark_sync_needed(session, owned)
            store.save(owned)
            return store.transition(session, "session.updated", True)

        result = self.db.mutate(request, body, update)
        if isinstance(result, dict):
            with self.db.transaction() as store:
                current = store.get(Session, id)
                if current.task_id != result["task_id"]:
                    return result
                result = current
        if action == "stop" and result.status == "releasing":
            return self.release_owned(id)
        if result.watchdog == "failed" and result.stop_at:
            return self.sync_watchdog(id) or result
        return result

    async def poll_session(self, session, owned):
        if session.status == "releasing":
            if not owned.release_retry_at or owned.release_retry_at <= storage.now():
                await asyncio.to_thread(self.release_owned, session.id)
            return
        at = storage.now()
        should_release = False
        if (session.stop_at and session.stop_at <= at) or (
            session.claim_by and session.claim_by <= at
        ):
            await asyncio.to_thread(
                self.release_owned, session.id, only_if_expired=True
            )
            return
        try:
            account, inventory = await asyncio.to_thread(self.access.read)
        except Problem:
            if session.watchdog != "armed" and (
                not owned.watchdog_retry_at or owned.watchdog_retry_at <= storage.now()
            ):
                await asyncio.to_thread(self.sync_watchdog, session.id)
            return
        if not account or account.id != session.account_id:
            return
        remote_ids = {item.id for item in inventory}
        if session.id not in remote_ids:
            with self.db.transaction(True) as store:
                current = store.get(Session, session.id, False)
                if current and current.status not in ("releasing", "released"):
                    owned = store.get(OwnedEndpoint, session.id)
                    if owned.missing_since is None:
                        owned.missing_since = at
                        store.save(owned)
                        return
                    if at < add_seconds(
                        owned.missing_since, 20
                    ) or account.assignment_count != len(inventory):
                        return
                    if dep := deployments.running(store, current.id):
                        deployments.cancel(store, dep)
                    current.status = "released"
                    current.ended_at = at
                    current.claim_by = None
                    current.stop_at = None
                    store.emit("session.disconnected", current.id)
                    store.transition(current, "session.released", False)
            return
        remote_item = next((i for i in inventory if i.id == session.id), None)
        need_watchdog = False
        probe_task_id = None
        pending_dep_id = None
        with self.db.transaction(True) as store:
            current = store.get(Session, session.id, False)
            if not current or current.status in ("releasing", "released"):
                return
            owned = store.get(OwnedEndpoint, session.id)
            if owned.missing_since:
                owned.missing_since = None
                store.save(owned)
            config = store.settings()
            if current.started_at:
                current.uptime_seconds = max(
                    0, int((at - current.started_at).total_seconds())
                )
            if remote_item and remote_item.region and not current.region:
                current.region = remote_item.region
            current.rate = (
                account.rate if account.assignment_count == 1 else unavailable_rate()
            )
            seconds = remaining_seconds(current, owned, account, config)
            if seconds == 0:
                should_release = True
                if dep := deployments.running(store, current.id):
                    deployments.cancel(store, dep)
                current.status = "releasing"
                store.transition(current, "session.stopping", True)
            elif seconds and seconds < (current.stop_at - at).total_seconds():
                current.stop_at = add_seconds(at, seconds)
                mark_sync_needed(current, owned)
            store.save(owned)
            need_watchdog = (
                not should_release
                and current.watchdog != "armed"
                and (not owned.watchdog_retry_at or owned.watchdog_retry_at <= at)
            )
            running_dep = deployments.running(store, current.id)
            if running_dep and running_dep.id not in self._deploy_tasks:
                pending_dep_id = running_dep.id
            if (
                not should_release
                and current.status == "active"
                and current.watchdog == "armed"
                and current.stop_at is not None
                and current.stop_at > at
                and (current.claim_by is None or current.claim_by > at)
                and not need_watchdog
                and not running_dep
                and current.id not in self._probe_tasks
                and (owned.next_probe_at is None or owned.next_probe_at <= at)
            ):
                probe_task_id = owned.task_id
            store.save(current, True)
            deadline = min(current.stop_at, current.claim_by or current.stop_at)
            if not should_release and deadline <= at + timedelta(minutes=5):
                limit = deadline.isoformat()
                row = store.sql(
                    "SELECT payload FROM records WHERE kind='Warning' AND id=:id",
                    id=current.id,
                ).scalar()
                if row != limit:
                    store.sql(
                        "INSERT OR REPLACE INTO records(kind,id,payload) VALUES('Warning',:id,:deadline)",
                        id=current.id,
                        deadline=limit,
                    )
                    store.emit("session.stopping", current.id)
        if should_release:
            await asyncio.to_thread(self.release_owned, session.id)
            return
        if need_watchdog:
            await asyncio.to_thread(self.sync_watchdog, session.id)
        if pending_dep_id:
            self._deploy_tasks.add(pending_dep_id)

            async def _run(did):
                try:
                    await asyncio.to_thread(self._execute_deployment, did)
                finally:
                    self._deploy_tasks.discard(did)

            asyncio.create_task(_run(pending_dep_id))
        if probe_task_id:
            self._probe_tasks.add(session.id)

            async def _run_probe(sid, tid):
                try:
                    await asyncio.to_thread(self.keepalive_probe_sync, sid, tid)
                finally:
                    self._probe_tasks.discard(sid)

            asyncio.create_task(_run_probe(session.id, probe_task_id))
