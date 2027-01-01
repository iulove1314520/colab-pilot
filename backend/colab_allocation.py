"""Colab task HTTP mutations, tick reservation, dispatch, and attempt completion."""

import asyncio

from colab_cli import client

import auto_schedule
import billing
import colab_transport as ct
import deployments
import primitives
import runtime_common as rc
from colab_attempt import SingleAttempt, retry_seconds
from colab_auto_schedule import ColabAutoScheduler
from colab_hardware import ColabHardwareVerifier
from models import ErrorCode, Session, Task, Template
from primitives import Problem
from scheduler import Result, attempt


def _finish(store, task, status, error=None):
    rc.finish_task(store, task, status, error, clear_cancel_intent=True)


class ColabAllocator:
    """Owns task scheduling, tick reservation, allocation dispatch, and attempt completion."""

    def __init__(
        self,
        access,
        transport: ct.TransportClient,
        deployments_creator: ct.DeploymentCreator,
        auto_scheduler: ColabAutoScheduler,
        hardware: ColabHardwareVerifier,
    ):
        self.access = access
        self.db = access.db
        self._transport = transport
        self._deployments = deployments_creator
        self._auto_schedule = auto_scheduler
        self._hardware = hardware

    def preflight(self, data):
        with self.db.transaction() as store:
            config = store.settings()
            busy = bool(store.active(Task) or store.active(Session))
            if data.template_id:
                deployments.validate(store.get(Template, data.template_id))
            retry_at = store.retry_at(data.account_id)
        policy = data.policy or config.policy
        rc.validate_policy(policy)
        account, inventory = self.access.read()
        if not account or data.account_id != account.id:
            raise Problem("not_found", 404)
        report = billing.evaluate(
            "colab",
            account,
            len(inventory),
            config,
            policy,
            {},
            busy=busy,
            allow_allocate=self.access.allow_allocate,
        )
        report.retry_at = retry_at
        if retry_at:
            report.allowed = False
            report.blockers = list(dict.fromkeys([*report.blockers, "rate_limited"]))
        return report

    def schedule(self, ctx, data, *, deadline=None):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)
        report = self.preflight(data)

        def create(store):
            if store.active(Task) or store.active(Session):
                raise Problem("conflict", 409)
            if data.template_id:
                deployments.validate(store.get(Template, data.template_id))
            store.check_throttle(data.account_id)
            if not report.allowed:
                raise Problem(report.blockers[0])
            return rc.create_task(
                store,
                data.account_id,
                data.policy,
                template_id=data.template_id,
                deadline=deadline,
            )

        return self.db.mutate(ctx, data, create)

    def control(self, ctx, id, action):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)

        def change(store):
            task = store.get(Task, id)
            if task.status in ("requesting", "reconciling") and action == "cancel":
                # Keep the slot until a delayed assignment is accounted for.
                store.save(ct.CancelIntent(id=task.id))
                return task
            return rc.control_task(store, task, action, clear_cancel_intent=True)

        return self.db.mutate(ctx, None, change)

    def adjust_wait(self, ctx, id, data):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)
        return self.db.mutate(
            ctx,
            data,
            lambda store: rc.adjust_task_wait(
                store, store.get(Task, id), data.value, timezone=data.timezone
            ),
        )

    @staticmethod
    def _reserve_session(store, session, at):
        owned = store.get(ct.OwnedEndpoint, session.id, False)
        if not owned or session.ownership != "pilot":
            auto_schedule.mark_busy_if_pending(store, at)
            return ("none", None)
        expiring = (
            session.status == "releasing"
            or (session.stop_at is not None and session.stop_at <= at)
            or (session.claim_by is not None and session.claim_by <= at)
        )
        if not expiring:
            auto_schedule.mark_busy_if_pending(store, at)
        return ("session", (session, owned))

    @staticmethod
    def _reserve_inflight_task(store, task, at):
        auto_schedule.mark_busy_if_pending(store, at)
        if task.status == "reconciling":
            if store.retry_at(task.account_id) or (
                task.next_attempt_at and task.next_attempt_at > at
            ):
                return ("none", None)
            task.next_attempt_at = rc.add_seconds(at, 30)
            store.save(task, True)
            return ("reconcile", task)
        pending = store.get(ct.PendingHardware, rc.attempt_id(task), False)
        if pending:
            if pending.retry_at and pending.retry_at > at:
                return ("none", None)
            return ("hardware", (task, pending))
        task.status = "reconciling"
        task.error = "allocation_uncertain"
        rc.record_result(store, task)
        store.transition(task, "task.updated", True)
        return ("none", None)

    def reserve(self):
        with self.db.transaction(True) as store:
            at = primitives.now()
            session = store.active(Session)
            if session:
                return self._reserve_session(store, session, at)
            task = store.active(Task)
            if not task:
                return self._auto_schedule.reserve_window(store, at)
            if task.status in ("reconciling", "requesting"):
                return self._reserve_inflight_task(store, task, at)
            if task.deadline <= at:
                _finish(store, task, "timed_out", "timeout")
                return ("none", None)
            auto_schedule.mark_busy_if_pending(store, at)
            if task.status == "paused" or (
                task.next_attempt_at and task.next_attempt_at > at
            ):
                return ("none", None)
            until = store.retry_at(task.account_id)
            if until:
                task.next_attempt_at = min(task.deadline, until)
                store.save(task, True)
                return ("none", None)
            return ("task", task)

    def _handle_dispatch_read_error(self, task_id, exc):
        with self.db.transaction(True) as store:
            current = store.active(Task)
            if not current or current.id != task_id:
                return
            if exc.status == 429:
                delay = retry_seconds(exc.retry_after) or 60
                store.defer(current.account_id, delay)
                current.status = "waiting"
                current.error = "rate_limited"
                current.next_attempt_at = min(
                    current.deadline, rc.add_seconds(primitives.now(), delay)
                )
                store.transition(current, "task.updated", True)
            elif exc.code in ("auth_expired", "permission_denied"):
                _finish(store, current, "failed", exc.code)

    def _prepare_dispatch(self, task_id, account, inventory):
        with self.db.transaction(True) as store:
            current = store.active(Task)
            if not current or current.id != task_id:
                return None
            if not account or account.id != current.account_id:
                _finish(store, current, "failed", "auth_expired")
                return None
            report = billing.evaluate(
                "colab",
                account,
                len(inventory),
                store.settings(),
                current.policy,
                {},
                allow_allocate=self.access.allow_allocate,
            )
            if not report.allowed:
                if "low_balance" in report.blockers:
                    store.emit("account.low_balance", account.id)
                _finish(store, current, "failed", report.blockers[0])
                return None
            at = primitives.now()
            if current.status not in ("queued", "waiting"):
                return None
            if current.deadline <= at:
                _finish(store, current, "timed_out", "timeout")
                return None
            if current.template_id:
                try:
                    deployments.validate(store.get(Template, current.template_id))
                except Problem as exc:
                    _finish(store, current, "failed", exc.code)
                    return None
            return rc.reserve_attempt(store, current, at)

    async def dispatch_task(self, task):
        try:
            account, inventory = await asyncio.to_thread(self.access.read)
        except Problem as exc:
            await asyncio.to_thread(self._handle_dispatch_read_error, task.id, exc)
            return
        reserved = await asyncio.to_thread(
            self._prepare_dispatch, task.id, account, inventory
        )
        if not reserved:
            return
        vault_id, email, raw, creds = await asyncio.to_thread(
            self._transport.credentials
        )
        with ct.LiveSession(creds) as http:
            api = client.Client(client.Prod(), http, logger=rc.SILENT_LOGGER)
            provider = SingleAttempt(api, rc.attempt_id(reserved), {})
            result = await attempt(
                provider,
                reserved.policy,
                reserved.attempts - 1,
                (reserved.deadline - primitives.now()).total_seconds(),
            )
        self.access.invalidate_cache()
        pending = None
        if result.allocation:
            pending = ct.PendingHardware(
                id=rc.attempt_id(reserved),
                endpoint=result.allocation.endpoint,
                gpu=result.allocation.gpu,
                allocated_at=primitives.now(),
                balance=account.balance_cu,
                vram_mib=result.allocation.vram_mib,
            )
            await self.db.run_transaction(lambda store: store.save(pending), write=True)
        await asyncio.to_thread(
            self._transport.save_if_refreshed, vault_id, email, raw, creds
        )
        if pending:
            await self._hardware.verify_hardware(reserved, pending, provider.proxy)
            return
        await asyncio.to_thread(
            self.complete_attempt,
            reserved,
            result,
            account.balance_cu,
            reconcile_error=provider.reconcile_error,
        )

    def _complete_succeeded(self, store, current, result, balance, pending, at):
        config = store.settings()
        at = pending.allocated_at if pending else at
        sid = rc.session_id_for(current.account_id, result.allocation.endpoint)
        current.session_id = sid
        _finish(store, current, "succeeded")
        store.save(
            ct.OwnedEndpoint(
                id=sid,
                account_id=current.account_id,
                endpoint=result.allocation.endpoint,
                task_id=current.id,
                start_balance_cu=balance,
            )
        )
        session = Session(
            id=sid,
            task_id=current.id,
            account_id=current.account_id,
            ownership="pilot",
            status="unclaimed",
            gpu=result.allocation.gpu,
            region=None,
            metrics=rc.empty_metrics(),
            rate=rc.unavailable_rate(),
            estimated_cu=0.0,
            started_at=at,
            uptime_seconds=0,
            claim_by=rc.add_seconds(at, config.claim_minutes * 60),
            stop_at=rc.add_seconds(at, config.run_minutes * 60),
            ended_at=None,
            watchdog="armed" if pending and pending.protected else "unavailable",
            access="unavailable",
        )
        store.transition(session, "session.updated", True)
        if current.template_id:
            try:
                with store.savepoint():
                    self._deployments.create_deployment(
                        store, sid, current.template_id, automatic=True
                    )
            except Exception:  # noqa: BLE001 - preserve ownership on deployment failure
                store.emit("deployment.failed", sid)
                if config.release_on_deploy_failure:
                    session.status = "releasing"
                    store.transition(session, "session.stopping", True)

    def _apply_attempt_result(
        self, store, current, result, balance, pending, reconcile_error, at
    ):
        if result.state == "cancelled":
            _finish(store, current, "cancelled")
        elif result.state == "reconciling":
            if reconcile_error and reconcile_error != ErrorCode.NETWORK_ERROR:
                store.save(
                    ct.ReconcileHint(id=rc.attempt_id(current), error=reconcile_error)
                )
            current.next_attempt_at = rc.add_seconds(at, 30)
            current.status = "reconciling"
            current.error = result.error
            store.transition(current, "task.updated", True)
        elif (
            at >= current.deadline and result.state != "succeeded"
        ) or result.state == "timed_out":
            _finish(store, current, "timed_out", "timeout")
        elif result.state == "failed":
            _finish(store, current, "failed", result.error)
        elif result.state != "succeeded":
            current.status = result.state
            current.error = result.error
            current.next_attempt_at = (
                min(current.deadline, rc.add_seconds(at, result.delay))
                if result.delay
                else None
            )
            store.transition(current, "task.updated", True)
        else:
            self._complete_succeeded(store, current, result, balance, pending, at)

    def complete_attempt(
        self, reserved, result, balance, pending=None, reconcile_error=None
    ):
        with self.db.transaction(True) as store:
            current = store.active(Task)
            if (
                not current
                or current.id != reserved.id
                or current.status != "requesting"
                or current.attempts != reserved.attempts
            ):
                return
            at = primitives.now()
            if result.error == "rate_limited" or result.retry_after is not None:
                store.defer(current.account_id, result.retry_after or 60)
            if store.get(ct.CancelIntent, current.id, False) and result.state not in (
                "cancelled",
                "reconciling",
            ):
                if pending and result.state == "succeeded":
                    pending.release_reason = "cancelled"
                    pending.retry_at = None
                    store.save(pending)
                    return
                result = Result("cancelled", allocation=result.allocation)
            if pending:
                store.delete(ct.PendingHardware, pending.id)
            self._apply_attempt_result(
                store, current, result, balance, pending, reconcile_error, at
            )
            rc.record_result(store, current, result)
