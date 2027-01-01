"""Pilot-owned Colab session lease accounting, release, management, and polling."""

import asyncio

from colab_cli import client
from google.auth.exceptions import RefreshError, TransportError

import colab_lease_accounting as la
import deployments
import primitives
from colab_deployments import ColabDeploymentRunner
from colab_errors import handle_colab_error
from colab_lease_accounting import LeaseLocks
from colab_transport import OwnedEndpoint, TransportClient
from colab_watchdog import ColabWatchdogProbe
from models import Session
from primitives import Problem
from runtime_common import add_seconds, unavailable_rate, warn_if_stopping

_UNASSIGN_ERRORS = (
    client.ColabRequestError,
    OSError,
    RefreshError,
    TransportError,
    ValueError,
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

    def _prepare_release(self, session_id, only_if_expired):
        with self.db.transaction(True) as store:
            session, owned = la._require_pilot_session(store, session_id)
            if session.status == "released":
                return False, session
            if only_if_expired and not la._is_expired(session, primitives.now()):
                return False, session
            if session.status != "releasing":
                la._begin_release(store, session)
            if owned.release_retry_at and owned.release_retry_at > primitives.now():
                return False, session
            if until := store.retry_at(owned.account_id):
                owned.release_retry_at = until
                store.save(owned)
                return False, session
            owned.release_retry_at = add_seconds(primitives.now(), 15)
            store.save(owned)
            return True, (owned.account_id, owned.endpoint)

    def _unassign_remote(self, endpoint, account_id):
        try:
            self._transport.unassign_remote(endpoint, account_id)
        except _UNASSIGN_ERRORS as exc:
            if (
                isinstance(exc, client.ColabRequestError)
                and exc.response is not None
                and exc.response.status_code == 404
            ):
                return
            handle_colab_error(
                exc, account_id=account_id, alert=self.access.alert, db=self.db
            )
            raise Problem("provider_unavailable", 503) from None

    def _release_once(self, session_id, only_if_expired):
        ready, payload = self._prepare_release(session_id, only_if_expired)
        if not ready:
            return payload
        account_id, endpoint = payload
        self._unassign_remote(endpoint, account_id)
        with self.db.transaction(True) as store:
            session = store.get(Session, session_id)
            at = primitives.now()
            if session.started_at:
                session.uptime_seconds = max(
                    0, int((at - session.started_at).total_seconds())
                )
            return la._mark_released(store, session, at)

    def _replay_extend(self, ctx, id, body):
        cached = self.db.replay(ctx, body)
        if cached is None:
            return False, None
        with self.db.transaction() as store:
            current = store.get(Session, id, False)
            if not current or current.task_id != cached["task_id"]:
                return True, cached
            if current.watchdog == "failed" and current.stop_at:
                return True, self._watchdog.sync_watchdog(id) or current
            return True, current

    def _apply_extend(self, store, session, owned, id, account, inventory, body, at):
        if (
            not account
            or account.id != owned.account_id
            or account.assignment_count != 1
            or len(inventory) != 1
            or inventory[0].id != id
        ):
            raise Problem("ownership_unknown", 403)
        seconds = la.remaining_seconds(session, owned, account, store.settings())
        if seconds is None:
            raise Problem("rate_unknown")
        if (
            session.stop_at - at
        ).total_seconds() + body.minutes * 60 > seconds or body.minutes > 525600:
            raise Problem("low_balance")
        session.stop_at = add_seconds(session.stop_at, body.minutes * 60)
        owned.watchdog_extend = True

    def _update_session(self, store, id, action, body, account, inventory):
        session, owned = la._require_pilot_session(store, id)
        if action == "stop":
            if session.status not in ("releasing", "released"):
                la._begin_release(store, session)
            return session
        at = primitives.now()
        if session.status not in ("unclaimed", "active") or la._is_expired(session, at):
            raise Problem()
        if action == "claim" and session.status == "unclaimed":
            session.status = "active"
            session.claim_by = None
        elif action == "extend" and session.status == "active":
            self._apply_extend(store, session, owned, id, account, inventory, body, at)
        else:
            raise Problem()
        la.mark_sync_needed(session, owned)
        store.save(owned)
        return store.transition(session, "session.updated", True)

    def manage(self, ctx, id, action, body=None):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)
        account = inventory = None
        if action == "extend":
            replayed, cached = self._replay_extend(ctx, id, body)
            if replayed:
                return cached
            self.access.invalidate_cache()
            account, inventory = self.access.read()
        result = self.db.mutate(
            ctx,
            body,
            lambda store: self._update_session(
                store, id, action, body, account, inventory
            ),
        )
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

    def _handle_missing_session(self, session_id, account, inventory, at):
        with self.db.transaction(True) as store:
            current = store.get(Session, session_id, False)
            if not current or current.status in ("releasing", "released"):
                return
            owned = store.get(OwnedEndpoint, session_id)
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
            store.emit("session.disconnected", current.id)
            la._mark_released(store, current, at)

    def _reconcile_live_session(self, session_id, account, remote_item, at):
        with self.db.transaction(True) as store:
            current = store.get(Session, session_id, False)
            if not current or current.status in ("releasing", "released"):
                return None
            owned = store.get(OwnedEndpoint, session_id)
            if owned.missing_since:
                owned.missing_since = None
                store.save(owned)
            if current.started_at:
                current.uptime_seconds = max(
                    0, int((at - current.started_at).total_seconds())
                )
            if remote_item and remote_item.region and not current.region:
                current.region = remote_item.region
            current.rate = (
                account.rate if account.assignment_count == 1 else unavailable_rate()
            )
            should_release = la._apply_budget_check(
                store, current, owned, account, store.settings(), at
            )
            store.save(owned)
            need_watchdog = not should_release and la._needs_watchdog_sync(
                current, owned, at
            )
            running_dep = deployments.running(store, current.id)
            pending_dep_id = (
                running_dep.id
                if running_dep and not self._deployments.has_task(running_dep.id)
                else None
            )
            probe_task_id = (
                owned.task_id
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
                )
                else None
            )
            store.save(current, True)
            if not should_release:
                warn_if_stopping(store, current, at)
            return should_release, need_watchdog, pending_dep_id, probe_task_id

    async def _dispatch_poll_actions(
        self, session_id, should_release, need_watchdog, pending_dep_id, probe_task_id
    ):
        if should_release:
            await asyncio.to_thread(self.release_owned, session_id)
            return
        if need_watchdog:
            await asyncio.to_thread(self._watchdog.sync_watchdog, session_id)
        if pending_dep_id:
            self._deployments.schedule_execution(pending_dep_id)
        if probe_task_id:
            self._watchdog.schedule_probe(session_id, probe_task_id)

    async def poll_session(self, session, owned):
        if session.status == "releasing":
            if not owned.release_retry_at or owned.release_retry_at <= primitives.now():
                await asyncio.to_thread(self.release_owned, session.id)
            return
        at = primitives.now()
        if la._is_expired(session, at):
            await asyncio.to_thread(
                self.release_owned, session.id, only_if_expired=True
            )
            return
        try:
            account, inventory = await asyncio.to_thread(self.access.read)
        except Problem:
            if la._needs_watchdog_sync(session, owned, primitives.now()):
                await asyncio.to_thread(self._watchdog.sync_watchdog, session.id)
            return
        if not account or account.id != session.account_id:
            return
        remote_item = next((i for i in inventory if i.id == session.id), None)
        if remote_item is None:
            await asyncio.to_thread(
                self._handle_missing_session, session.id, account, inventory, at
            )
            return
        actions = await asyncio.to_thread(
            self._reconcile_live_session, session.id, account, remote_item, at
        )
        if actions is not None:
            await self._dispatch_poll_actions(session.id, *actions)
