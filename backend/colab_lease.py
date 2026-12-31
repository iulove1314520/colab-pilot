"""Pilot-owned Colab session lease accounting, release, management, and polling."""

import asyncio
import threading
from dataclasses import dataclass, field
from datetime import timedelta

from colab_cli import client
from google.auth.exceptions import RefreshError, TransportError

import billing
import deployments
import storage
from colab_attempt import retry_seconds
from colab_deployments import ColabDeploymentRunner
from colab_transport import OwnedEndpoint, TransportClient
from colab_watchdog import ColabWatchdogProbe
from models import Session
from runtime_common import add_seconds, unavailable_rate
from storage import Problem


@dataclass
class LeaseLocks:
    """Shared synchronization locks for lease, release, and keepalive/deploy probing."""

    lease: threading.Lock = field(default_factory=threading.Lock)
    release: threading.Lock = field(default_factory=threading.Lock)
    probe: threading.Lock = field(default_factory=threading.Lock)


def mark_sync_needed(session, owned):
    owned.watchdog_started |= session.watchdog == "armed"
    owned.watchdog_retry_at = None
    session.watchdog = "failed"


def remaining_seconds(session, owned, account, config):
    if (
        owned.sampled_at
        and account.sampled_at
        and account.sampled_at < owned.sampled_at
    ):
        return None
    balance = account.balance_cu
    previous = (
        owned.last_balance_cu
        if owned.last_balance_cu is not None
        else owned.start_balance_cu
    )
    if owned.balance_spent_cu is None:
        owned.balance_spent_cu = session.estimated_cu or 0.0
    if balance is not None:
        if previous is not None:
            owned.balance_spent_cu = round(
                owned.balance_spent_cu + max(0, previous - balance), 6
            )
        owned.last_balance_cu = balance
    sampled = account.sampled_at
    since = owned.sampled_at or session.started_at
    if sampled and since and sampled > since:
        if account.assignment_count == 1 and account.rate.cu_per_hour:
            owned.rate_spent_cu += (
                (sampled - since).total_seconds() * account.rate.cu_per_hour / 3600
            )
        owned.sampled_at = sampled
    spent = max(owned.balance_spent_cu, owned.rate_spent_cu)
    session.estimated_cu = spent
    budget = billing.available_budget(balance, config)
    if spent >= config.max_session_cu or budget == 0:
        return 0
    if budget is None or account.assignment_count != 1:
        return None
    return billing.affordable_seconds(
        min(config.max_session_cu - spent, budget), account.rate.cu_per_hour
    )


class ColabLeaseManager:
    """Owns Pilot-owned session lifecycle: budget accounting, release, management, and polling."""

    def __init__(
        self,
        access,
        transport: TransportClient,
        watchdog: ColabWatchdogProbe,
        deployments_runner: ColabDeploymentRunner,
        locks: LeaseLocks | None = None,
    ):
        self.access = access
        self.db = access.db
        self._transport = transport
        self._watchdog = watchdog
        self._deployments = deployments_runner
        self._locks = locks or LeaseLocks()

    def release_owned(self, session_id, *, only_if_expired=False):
        with self._locks.release:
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
            self._transport.unassign_remote(endpoint, owned.account_id)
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
                        self._watchdog.sync_watchdog(id) or current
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
            return self._watchdog.sync_watchdog(id) or result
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
                await asyncio.to_thread(self._watchdog.sync_watchdog, session.id)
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
            if running_dep and not self._deployments.has_task(running_dep.id):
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
                and not self._watchdog.has_task(current.id)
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
            await asyncio.to_thread(self._watchdog.sync_watchdog, session.id)
        if pending_dep_id:
            self._deployments.schedule_execution(pending_dep_id)
        if probe_task_id:
            self._watchdog.schedule_probe(session.id, probe_task_id)
