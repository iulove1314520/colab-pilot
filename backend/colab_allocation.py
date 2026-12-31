"""Colab task HTTP mutations, tick reservation, dispatch, and attempt completion."""

import asyncio
from math import ceil
from uuid import uuid4

from colab_cli import client

import auto_schedule
import billing
import deployments
import storage
from colab_attempt import SingleAttempt, retry_seconds
from colab_auto_schedule import ColabAutoScheduler
from colab_hardware import ColabHardwareVerifier
from colab_transport import (
    CancelIntent,
    DeploymentCreator,
    LiveSession,
    OwnedEndpoint,
    PendingHardware,
    ReconcileHint,
    TransportClient,
    empty_metrics,
)
from models import AttemptRecord, ErrorCode, Session, Task, Template
from runtime_common import (
    SILENT_LOGGER,
    add_seconds,
    attempt_id,
    finish_task,
    record_result,
    session_id_for,
    unavailable_rate,
    validate_policy,
)
from scheduler import Result, attempt
from storage import Problem


class ColabAllocator:
    """Owns task scheduling, tick reservation, allocation dispatch, and attempt completion."""

    def __init__(
        self,
        access,
        transport: TransportClient,
        deployments_creator: DeploymentCreator,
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
        validate_policy(policy)
        account, inventory = self.access.read()
        if not account or data.account_id != account.id:
            raise Problem("not_found", 404)
        report = billing.evaluate(
            "colab", account, len(inventory), config, policy, {},
            busy=busy, allow_allocate=self.access.allow_allocate,
        )
        report.retry_at = retry_at
        if retry_at:
            report.allowed = False
            report.blockers = list(dict.fromkeys([*report.blockers, "rate_limited"]))
        return report

    def schedule(self, request, data, *, deadline=None):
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
            policy = (data.policy or store.settings().policy).model_copy(deep=True)
            at = storage.now()
            if deadline is not None:
                if deadline <= at:
                    raise Problem("timeout")
                policy.max_wait_seconds = ceil((deadline - at).total_seconds())
            task = Task(
                id=uuid4().hex, account_id=data.account_id, policy=policy,
                template_id=data.template_id, status="queued", created_at=at,
                deadline=deadline or add_seconds(at, policy.max_wait_seconds),
                next_attempt_at=at, attempts=0, current_gpu=None,
                session_id=None, error=None, finished_at=None,
            )
            return store.transition(task, "task.started", True)

        return self.db.mutate(request, data, create)

    def control(self, request, id, action):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)

        def change(store):
            task = store.get(Task, id)
            if task.status in ("requesting", "reconciling") and action == "cancel":
                # Keep the slot until a delayed assignment is accounted for.
                store.save(CancelIntent(id=task.id))
                return task
            if task.status not in ("queued", "waiting", "paused"):
                raise Problem()
            if storage.now() >= task.deadline:
                return finish_task(store, task, "timed_out", "timeout", clear_cancel_intent=True)
            if action == "cancel":
                return finish_task(store, task, "cancelled", clear_cancel_intent=True)
            if action == "pause" and task.status != "paused":
                task.status = "paused"
            elif action == "resume" and task.status == "paused":
                task.status = (
                    "queued"
                    if not task.next_attempt_at or task.next_attempt_at <= storage.now()
                    else "waiting"
                )
            else:
                raise Problem()
            return store.transition(task, "task.updated", True)

        return self.db.mutate(request, None, change)

    def reserve(self):
        with self.db.transaction(True) as store:
            at = storage.now()
            session = store.active(Session)
            if session:
                owned = store.get(OwnedEndpoint, session.id, False)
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
            task = store.active(Task)
            if not task:
                return self._auto_schedule.reserve_window(store, at)
            if task.status == "reconciling":
                auto_schedule.mark_busy_if_pending(store, at)
                if store.retry_at(task.account_id) or (
                    task.next_attempt_at and task.next_attempt_at > at
                ):
                    return ("none", None)
                task.next_attempt_at = add_seconds(at, 30)
                store.save(task, True)
                return ("reconcile", task)
            if task.status == "requesting":
                auto_schedule.mark_busy_if_pending(store, at)
                pending = store.get(PendingHardware, attempt_id(task), False)
                if pending:
                    if pending.retry_at and pending.retry_at > at:
                        return ("none", None)
                    return ("hardware", (task, pending))
                task.status = "reconciling"
                task.error = "allocation_uncertain"
                record_result(store, task)
                store.transition(task, "task.updated", True)
                return ("none", None)
            if task.deadline <= at:
                finish_task(store, task, "timed_out", "timeout", clear_cancel_intent=True)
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

    async def dispatch_task(self, task):
        try:
            account, inventory = await asyncio.to_thread(self.access.read)
        except Problem as exc:
            with self.db.transaction(True) as store:
                current = store.active(Task)
                if not current or current.id != task.id:
                    return
                if exc.status == 429:
                    delay = retry_seconds(exc.retry_after) or 60
                    store.defer(current.account_id, delay)
                    current.status = "waiting"
                    current.error = "rate_limited"
                    current.next_attempt_at = min(
                        current.deadline, add_seconds(storage.now(), delay)
                    )
                    store.transition(current, "task.updated", True)
                elif exc.code in ("auth_expired", "permission_denied"):
                    finish_task(store, current, "failed", exc.code, clear_cancel_intent=True)
            return
        with self.db.transaction(True) as store:
            current = store.active(Task)
            if not current or current.id != task.id:
                return
            if not account or account.id != current.account_id:
                finish_task(store, current, "failed", "auth_expired", clear_cancel_intent=True)
                return
            report = billing.evaluate(
                "colab", account, len(inventory), store.settings(), current.policy, {},
                allow_allocate=self.access.allow_allocate,
            )
            if not report.allowed:
                if "low_balance" in report.blockers:
                    store.emit("account.low_balance", account.id)
                finish_task(store, current, "failed", report.blockers[0], clear_cancel_intent=True)
                return
            at = storage.now()
            if current.status not in ("queued", "waiting"):
                return
            if current.deadline <= at:
                finish_task(store, current, "timed_out", "timeout", clear_cancel_intent=True)
                return
            if current.template_id:
                try:
                    deployments.validate(store.get(Template, current.template_id))
                except Problem as exc:
                    finish_task(store, current, "failed", exc.code, clear_cancel_intent=True)
                    return
            choices = current.policy.priority
            current.current_gpu = choices[current.attempts % len(choices)].gpu
            current.attempts += 1
            current.next_attempt_at = None
            current.error = None
            current.status = "requesting"
            store.save(
                AttemptRecord(
                    id=attempt_id(current), task_id=current.id, number=current.attempts,
                    gpu=current.current_gpu, status=current.status, started_at=at,
                )
            )
            reserved = store.transition(current, "task.updated", True)

        vault_id, email, raw, creds = await asyncio.to_thread(self._transport.credentials)
        with LiveSession(creds) as http:
            api = client.Client(client.Prod(), http, logger=SILENT_LOGGER)
            provider = SingleAttempt(api, attempt_id(reserved), {})
            result = await attempt(
                provider, reserved.policy, reserved.attempts - 1,
                (reserved.deadline - storage.now()).total_seconds(),
            )
        self.access.cache = None
        if result.allocation:
            pending = PendingHardware(
                id=attempt_id(reserved), endpoint=result.allocation.endpoint,
                gpu=result.allocation.gpu, allocated_at=storage.now(),
                balance=account.balance_cu, vram_mib=result.allocation.vram_mib,
            )
            with self.db.transaction(True) as store:
                store.save(pending)
            await asyncio.to_thread(
                self._transport.save_if_refreshed, vault_id, email, raw, creds
            )
            await self._hardware.verify_hardware(reserved, pending, provider.proxy)
            return
        await asyncio.to_thread(
            self._transport.save_if_refreshed, vault_id, email, raw, creds
        )
        self.complete_attempt(
            reserved, result, account.balance_cu, reconcile_error=provider.reconcile_error
        )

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
            at = storage.now()
            if result.error == "rate_limited" or result.retry_after is not None:
                store.defer(current.account_id, result.retry_after or 60)
            if store.get(CancelIntent, current.id, False) and result.state not in (
                "cancelled", "reconciling"
            ):
                if pending and result.state == "succeeded":
                    pending.release_reason = "cancelled"
                    pending.retry_at = None
                    store.save(pending)
                    return
                result = Result("cancelled", allocation=result.allocation)
            if pending:
                store.sql(
                    "DELETE FROM records WHERE kind='PendingHardware' AND id=:id",
                    id=pending.id,
                )
            if result.state == "cancelled":
                finish_task(store, current, "cancelled", clear_cancel_intent=True)
            elif result.state == "reconciling":
                if reconcile_error and reconcile_error != ErrorCode.NETWORK_ERROR:
                    store.save(ReconcileHint(id=attempt_id(current), error=reconcile_error))
                current.next_attempt_at = add_seconds(at, 30)
                current.status = "reconciling"
                current.error = result.error
                store.transition(current, "task.updated", True)
            elif (
                at >= current.deadline and result.state != "succeeded"
            ) or result.state == "timed_out":
                finish_task(store, current, "timed_out", "timeout", clear_cancel_intent=True)
            elif result.state == "failed":
                finish_task(store, current, "failed", result.error, clear_cancel_intent=True)
            elif result.state != "succeeded":
                current.status = result.state
                current.error = result.error
                current.next_attempt_at = (
                    min(current.deadline, add_seconds(at, result.delay))
                    if result.delay
                    else None
                )
                store.transition(current, "task.updated", True)
            else:
                config = store.settings()
                at = pending.allocated_at if pending else at
                sid = session_id_for(current.account_id, result.allocation.endpoint)
                current.session_id = sid
                finish_task(store, current, "succeeded", clear_cancel_intent=True)
                store.save(
                    OwnedEndpoint(
                        id=sid, account_id=current.account_id,
                        endpoint=result.allocation.endpoint, task_id=current.id,
                        start_balance_cu=balance,
                    )
                )
                session = Session(
                    id=sid, task_id=current.id, account_id=current.account_id,
                    ownership="pilot", status="unclaimed", gpu=result.allocation.gpu,
                    region=None, metrics=empty_metrics(), rate=unavailable_rate(),
                    estimated_cu=0.0, started_at=at, uptime_seconds=0,
                    claim_by=add_seconds(at, config.claim_minutes * 60),
                    stop_at=add_seconds(at, config.run_minutes * 60), ended_at=None,
                    watchdog="armed" if pending and pending.protected else "unavailable",
                    access="unavailable",
                )
                store.transition(session, "session.updated", True)
                if current.template_id:
                    try:
                        with store.conn.begin_nested():
                            self._deployments.create_deployment(
                                store, sid, current.template_id, automatic=True
                            )
                    except Exception:  # noqa: BLE001 - preserve ownership on deployment failure
                        store.emit("deployment.failed", sid)
                        if config.release_on_deploy_failure:
                            session.status = "releasing"
                            store.transition(session, "session.stopping", True)
            record_result(store, current, result)
