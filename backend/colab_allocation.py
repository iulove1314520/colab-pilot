"""Colab task scheduling, GPU allocation, hardware verification, reconciliation, and auto-schedule."""

import asyncio
from math import ceil
from random import random
from uuid import UUID, uuid4

from colab_cli import client
from google.auth.exceptions import RefreshError, TransportError

import auto_schedule
import billing
import colab_exec
import deployments
import storage
from colab_attempt import SingleAttempt, retry_seconds
from colab_transport import (
    CancelIntent,
    LiveSession,
    OwnedEndpoint,
    PendingHardware,
    ReconcileHint,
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
from scheduler import Allocation, Result, attempt, retry_delay
from storage import Problem


class ColabAllocator:
    """Owns task scheduling, allocation attempts, hardware verification, reconciliation, and auto-schedule."""

    def __init__(
        self,
        access,
        transport,
        lease,
        executor_factory=None,
        unassign_fn=None,
        create_deployment_fn=None,
    ):
        self.access = access
        self.db = access.db
        self.transport = transport
        self.lease = lease
        self._executor_factory = executor_factory or transport.executor
        self._unassign_fn = unassign_fn or transport.unassign_remote
        self._create_deployment_fn = create_deployment_fn or lease.create_deployment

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
                id=uuid4().hex,
                account_id=data.account_id,
                policy=policy,
                template_id=data.template_id,
                status="queued",
                created_at=at,
                deadline=deadline or add_seconds(at, policy.max_wait_seconds),
                next_attempt_at=at,
                attempts=0,
                current_gpu=None,
                session_id=None,
                error=None,
                finished_at=None,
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
                return finish_task(
                    store, task, "timed_out", "timeout", clear_cancel_intent=True
                )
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
                if not self.access.allow_allocate:
                    return ("none", None)
                sched = auto_schedule.load(store)
                window = auto_schedule.pending_window(sched, at)
                if not window:
                    return ("none", None)
                vault_id = store.sql(
                    "SELECT id FROM records WHERE kind='Vault' ORDER BY rowid DESC LIMIT 1"
                ).scalar()
                if not vault_id:
                    auto_schedule.record_outcome(
                        store,
                        window,
                        "skipped_no_account",
                        at=at,
                        error="auth_expired",
                        consume_window=False,
                    )
                    return ("none", None)
                until = store.retry_at(vault_id)
                if until:
                    auto_schedule.record_outcome(
                        store,
                        window,
                        "skipped_error",
                        at=at,
                        error="rate_limited",
                        retry_at=max(
                            until,
                            add_seconds(at, auto_schedule.TRANSIENT_BACKOFF_SECONDS),
                        ),
                        consume_window=False,
                    )
                    return ("none", None)
                if sched.template_id:
                    try:
                        deployments.validate(store.get(Template, sched.template_id))
                    except Problem as exc:
                        auto_schedule.record_outcome(
                            store,
                            window,
                            "skipped_blocked",
                            at=at,
                            error=exc.code,
                            consume_window=True,
                        )
                        return ("none", None)
                sched.next_check_at = add_seconds(at, 30)
                store.save(sched)
                return ("auto_schedule", (window, vault_id))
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
                finish_task(
                    store, task, "timed_out", "timeout", clear_cancel_intent=True
                )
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

    def _reconcile_error(self, task, code):
        with self.db.transaction(True) as store:
            current = store.active(Task)
            if (
                current
                and current.id == task.id
                and current.status == "reconciling"
                and current.error != code
            ):
                current.error = code
                store.transition(current, "task.updated", True)

    async def reconcile(self, task):
        # Match the original notebook hash, never infer ownership from a GPU name.
        self.access.cache = None
        try:
            account, inventory = await asyncio.to_thread(self.access.read)
        except Problem as exc:
            if exc.code in ("auth_expired", "permission_denied"):
                self._reconcile_error(task, exc.code)
            return
        if not account or account.id != task.account_id:
            return
        try:
            lookup = await asyncio.to_thread(self.transport.lookup_attempt, task)
        except (client.ColabRequestError, RefreshError) as exc:
            if isinstance(exc, RefreshError) or (
                exc.response is not None and exc.response.status_code == 401
            ):
                self.access.alert(task.account_id, "account.auth_expired", True)
                self._reconcile_error(task, "auth_expired")
                return
            if exc.response is not None and exc.response.status_code == 403:
                self._reconcile_error(task, "permission_denied")
                return
            if exc.response is not None and exc.response.status_code == 429:
                with self.db.transaction(True) as store:
                    store.defer(
                        task.account_id,
                        retry_seconds(exc.response.headers.get("Retry-After")) or 60,
                    )
            return
        with self.db.transaction(True) as store:
            current = store.active(Task)
            if not current or current.id != task.id or current.status != "reconciling":
                return
            record = store.get(AttemptRecord, attempt_id(task), False)
            if not record:
                return
            cancelling = store.get(CancelIntent, current.id, False) is not None
            previous_count = record.observed_count
            record.observed_count = len(inventory)
            store.save(record)
            if isinstance(lookup, client.Assignment):
                sid = session_id_for(task.account_id, lookup.endpoint)
                remote = next((s for s in inventory if s.id == sid), None)
                if not remote or not remote.gpu:
                    return
                store.sql(
                    "DELETE FROM records WHERE kind='ReconcileHint' AND id=:id",
                    id=record.id,
                )
                pending = PendingHardware(
                    id=record.id,
                    endpoint=lookup.endpoint,
                    gpu=remote.gpu,
                    allocated_at=record.started_at,
                    release_reason="cancelled" if cancelling else None,
                    balance=account.balance_cu,
                )
                store.save(pending)
                current.status = "requesting"
                current.error = None
                current.next_attempt_at = None
                store.transition(current, "task.updated", True)
            elif (inventory or account.assignment_count) and not (
                cancelling or storage.now() >= current.deadline
            ):
                if current.error != "ownership_unknown":
                    current.error = "ownership_unknown"
                    store.transition(current, "task.updated", True)
                return
            elif (
                (previous_count == len(inventory) == account.assignment_count)
                and record.finished_at
                and storage.now() >= add_seconds(record.finished_at, 60)
                and lookup.token
                and lookup.nbh == client.uuid_to_web_safe_base64(UUID(record.id))
                and lookup.acc.upper() == task.current_gpu.value
                and lookup.variant == client.Variant.GPU
            ):
                hint = store.get(ReconcileHint, record.id, False)
                store.sql(
                    "DELETE FROM records WHERE kind='ReconcileHint' AND id=:id",
                    id=record.id,
                )
                if cancelling:
                    finish_task(store, current, "cancelled", clear_cancel_intent=True)
                elif storage.now() >= current.deadline:
                    finish_task(
                        store, current, "timed_out", "timeout", clear_cancel_intent=True
                    )
                else:
                    delay = retry_delay(task.policy, task.attempts - 1, None, random())
                    current.status = "waiting"
                    current.error = hint.error if hint else "network_error"
                    current.next_attempt_at = min(
                        current.deadline, add_seconds(storage.now(), delay)
                    )
                    store.transition(current, "task.updated", True)
                record_result(store, current)
                return
            else:
                return
        await self.verify_hardware(current, pending, lookup.runtime_proxy_info)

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
                    finish_task(
                        store, current, "failed", exc.code, clear_cancel_intent=True
                    )
            return
        with self.db.transaction(True) as store:
            current = store.active(Task)
            if not current or current.id != task.id:
                return
            if not account or account.id != current.account_id:
                finish_task(
                    store, current, "failed", "auth_expired", clear_cancel_intent=True
                )
                return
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
                finish_task(
                    store,
                    current,
                    "failed",
                    report.blockers[0],
                    clear_cancel_intent=True,
                )
                return
            at = storage.now()
            if current.status not in ("queued", "waiting"):
                return
            if current.deadline <= at:
                finish_task(
                    store, current, "timed_out", "timeout", clear_cancel_intent=True
                )
                return
            if current.template_id:
                try:
                    deployments.validate(store.get(Template, current.template_id))
                except Problem as exc:
                    finish_task(
                        store, current, "failed", exc.code, clear_cancel_intent=True
                    )
                    return
            choices = current.policy.priority
            current.current_gpu = choices[current.attempts % len(choices)].gpu
            current.attempts += 1
            current.next_attempt_at = None
            current.error = None
            current.status = "requesting"
            store.save(
                AttemptRecord(
                    id=attempt_id(current),
                    task_id=current.id,
                    number=current.attempts,
                    gpu=current.current_gpu,
                    status=current.status,
                    started_at=at,
                )
            )
            reserved = store.transition(current, "task.updated", True)

        vault_id, email, raw, creds = await asyncio.to_thread(
            self.transport.credentials
        )

        with LiveSession(creds) as http:
            api = client.Client(client.Prod(), http, logger=SILENT_LOGGER)
            provider = SingleAttempt(api, attempt_id(reserved), {})
            result = await attempt(
                provider,
                reserved.policy,
                reserved.attempts - 1,
                (reserved.deadline - storage.now()).total_seconds(),
            )
        self.access.cache = None
        if result.allocation:
            pending = PendingHardware(
                id=attempt_id(reserved),
                endpoint=result.allocation.endpoint,
                gpu=result.allocation.gpu,
                allocated_at=storage.now(),
                balance=account.balance_cu,
                vram_mib=result.allocation.vram_mib,
            )
            with self.db.transaction(True) as store:
                store.save(pending)
            await asyncio.to_thread(
                self.transport.save_if_refreshed, vault_id, email, raw, creds
            )
            await self.verify_hardware(reserved, pending, provider.proxy)
            return
        await asyncio.to_thread(
            self.transport.save_if_refreshed, vault_id, email, raw, creds
        )
        self.complete_attempt(
            reserved,
            result,
            account.balance_cu,
            reconcile_error=provider.reconcile_error,
        )

    async def verify_hardware(self, task, pending, proxy=None):
        target = task.policy.priority[(task.attempts - 1) % len(task.policy.priority)]
        floor = max(target.min_vram_mib, task.policy.min_vram_mib)
        sid = session_id_for(task.account_id, pending.endpoint)
        with self.db.transaction() as store:
            settings = store.settings()
            cooldown = store.retry_at(task.account_id)
            if store.get(CancelIntent, task.id, False):
                pending.release_reason = "cancelled"
        cutoff = min(
            task.deadline,
            add_seconds(
                pending.allocated_at,
                min(90, settings.run_minutes * 60, settings.claim_minutes * 60),
            ),
        )
        # Allow a completed probe to renew the lease without racing the local watchdog.
        lease_deadline = min(
            task.deadline,
            add_seconds(
                pending.allocated_at,
                min(120, settings.run_minutes * 60, settings.claim_minutes * 60),
            ),
        )
        if not pending.release_reason and pending.gpu != target.gpu:
            pending.release_reason = "hardware_mismatch"
        executor = None
        if (
            floor
            and not pending.release_reason
            and pending.vram_mib is None
            and (not cooldown or proxy)
            and storage.now() < cutoff
        ):
            try:
                executor = (
                    colab_exec.RuntimeExecutor(proxy.url, proxy.token)
                    if proxy
                    else await asyncio.to_thread(self._executor_factory, sid)
                )
                if not pending.protected:
                    pending.protected, _ = await asyncio.to_thread(
                        colab_exec.arm_watchdog,
                        executor,
                        sid,
                        lease_deadline.timestamp(),
                        add_seconds(
                            pending.allocated_at, settings.run_minutes * 60
                        ).timestamp(),
                    )
                    with self.db.transaction(True) as store:
                        store.save(pending)
                if pending.protected and storage.now() < cutoff:
                    pending.vram_mib = await asyncio.to_thread(
                        colab_exec.probe_vram, executor, pending.gpu.value
                    )
            except Exception:  # noqa: BLE001 - kernel startup errors are transient
                pass
        allocation = Allocation(pending.endpoint, pending.gpu, pending.vram_mib)
        if not pending.release_reason:
            if storage.now() >= task.deadline:
                pending.release_reason = "timeout"
            elif storage.now() >= lease_deadline or (
                storage.now() >= cutoff and pending.vram_mib is None
            ):
                pending.release_reason = "provider_unavailable"
            elif floor and pending.vram_mib is None:
                pending.retry_at = min(cutoff, add_seconds(storage.now(), 10))
                with self.db.transaction(True) as store:
                    store.save(pending)
                return
            elif floor and pending.vram_mib < floor:
                pending.release_reason = "hardware_mismatch"
            elif pending.protected:
                expires = add_seconds(
                    pending.allocated_at,
                    min(settings.claim_minutes, settings.run_minutes) * 60,
                )
                try:
                    ok, _ = await asyncio.to_thread(
                        colab_exec.renew_watchdog, executor, sid, expires.timestamp()
                    )
                except Exception:  # noqa: BLE001 - do not accept an expiring runtime
                    ok = False
                if not ok or storage.now() >= lease_deadline:
                    pending.release_reason = "provider_unavailable"
            if not pending.release_reason:
                self.complete_attempt(
                    task,
                    Result("succeeded", allocation=allocation),
                    pending.balance,
                    pending,
                )
                return

        # Persist the decision before the remote side effect. Never re-admit this endpoint.
        with self.db.transaction(True) as store:
            until = store.retry_at(task.account_id)
            if until:
                pending.retry_at = until
                store.save(pending)
                task.error = "rate_limited"
                task.next_attempt_at = until
                store.transition(task, "task.updated", True)
                return
        self._defer_hardware(pending, 30)
        try:
            if not pending.release_acknowledged:
                try:
                    await asyncio.to_thread(
                        self._unassign_fn,
                        pending.endpoint,
                        task.account_id,
                    )
                except client.ColabRequestError as exc:
                    if exc.response is None or exc.response.status_code != 404:
                        raise
                pending.release_acknowledged = True
                self._defer_hardware(pending, 30)
            self.access.cache = None
            account, inventory = await asyncio.to_thread(self.access.read)
            if not account or account.id != task.account_id:
                return
            if any(s.id == sid for s in inventory):
                pending.release_acknowledged = False
                self._defer_hardware(pending, 30)
                return
        except (client.ColabRequestError, RefreshError) as exc:
            if isinstance(exc, RefreshError) or (
                exc.response is not None and exc.response.status_code == 401
            ):
                self.access.alert(task.account_id, "account.auth_expired", True)
                return
            if exc.response is not None and exc.response.status_code == 429:
                delay = retry_seconds(exc.response.headers.get("Retry-After")) or 60
                with self.db.transaction(True) as store:
                    store.defer(task.account_id, delay)
            return
        except (Problem, OSError, TransportError, ValueError):
            return
        reason = pending.release_reason
        if reason == "cancelled":
            result = Result("cancelled", allocation=allocation)
        elif reason == "hardware_mismatch":
            delay = retry_delay(task.policy, task.attempts - 1, None, random())
            result = Result("waiting", reason, delay=delay, allocation=allocation)
        else:
            result = Result("failed", reason, allocation=allocation)
        self.complete_attempt(task, result, pending.balance, pending)

    def _defer_hardware(self, pending, seconds):
        pending.retry_at = add_seconds(storage.now(), seconds)
        with self.db.transaction(True) as store:
            store.save(pending)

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
                store.sql(
                    "DELETE FROM records WHERE kind='PendingHardware' AND id=:id",
                    id=pending.id,
                )
            if result.state == "cancelled":
                finish_task(store, current, "cancelled", clear_cancel_intent=True)
            elif result.state == "reconciling":
                if reconcile_error and reconcile_error != ErrorCode.NETWORK_ERROR:
                    store.save(
                        ReconcileHint(id=attempt_id(current), error=reconcile_error)
                    )
                current.next_attempt_at = add_seconds(at, 30)
                current.status = "reconciling"
                current.error = result.error
                store.transition(current, "task.updated", True)
            elif (
                at >= current.deadline and result.state != "succeeded"
            ) or result.state == "timed_out":
                finish_task(
                    store, current, "timed_out", "timeout", clear_cancel_intent=True
                )
            elif result.state == "failed":
                finish_task(
                    store, current, "failed", result.error, clear_cancel_intent=True
                )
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
                    metrics=empty_metrics(),
                    rate=unavailable_rate(),
                    estimated_cu=0.0,
                    started_at=at,
                    uptime_seconds=0,
                    claim_by=add_seconds(at, config.claim_minutes * 60),
                    stop_at=add_seconds(at, config.run_minutes * 60),
                    ended_at=None,
                    watchdog="armed"
                    if pending and pending.protected
                    else "unavailable",
                    access="unavailable",
                )
                store.transition(session, "session.updated", True)
                if current.template_id:
                    try:
                        with store.conn.begin_nested():
                            self._create_deployment_fn(
                                store, sid, current.template_id, automatic=True
                            )
                    except Exception:  # noqa: BLE001 - preserve ownership on deployment failure
                        store.emit("deployment.failed", sid)
                        if config.release_on_deploy_failure:
                            session.status = "releasing"
                            store.transition(session, "session.stopping", True)
            record_result(store, current, result)

    async def trigger_auto_schedule(self, window, vault_id):
        if not self.access.allow_allocate:
            return
        self.access.cache = None
        try:
            account, inventory = await asyncio.to_thread(self.access.read)
        except Problem as exc:
            transient = exc.code in auto_schedule.TRANSIENT_ERRORS
            with self.db.transaction(True) as store:
                at_err = storage.now()
                sched = auto_schedule.load(store)
                if not sched.enabled:
                    return
                current, _ = auto_schedule.evaluate_windows(sched, at_err)
                if (
                    not current
                    or current.key != window.key
                    or auto_schedule.is_window_consumed(sched, current)
                ):
                    return
                retry_until = None
                if exc.code == "rate_limited":
                    stored = store.retry_at(vault_id)
                    floor = add_seconds(at_err, auto_schedule.TRANSIENT_BACKOFF_SECONDS)
                    retry_until = max(stored, floor) if stored else floor
                auto_schedule.record_outcome(
                    store,
                    window,
                    "skipped_error" if transient else "skipped_blocked",
                    at=at_err,
                    error=exc.code,
                    retry_at=retry_until,
                    consume_window=not transient,
                )
            return
        low_balance_alert = False
        with self.db.transaction(True) as store:
            at = storage.now()
            sched = auto_schedule.load(store)
            if not sched.enabled:
                return
            current, _ = auto_schedule.evaluate_windows(sched, at)
            if (
                not current
                or current.key != window.key
                or auto_schedule.is_window_consumed(sched, current)
            ):
                return
            if (current.end - at).total_seconds() < auto_schedule.MIN_REMAINING_SECONDS:
                return
            if store.active(Task) or store.active(Session):
                auto_schedule.record_outcome(
                    store,
                    window,
                    "skipped_busy",
                    at=at,
                    error="conflict",
                    consume_window=True,
                )
                return
            live_vault = store.sql(
                "SELECT id FROM records WHERE kind='Vault' ORDER BY rowid DESC LIMIT 1"
            ).scalar()
            if not account or account.id != vault_id or live_vault != vault_id:
                auto_schedule.record_outcome(
                    store,
                    window,
                    "skipped_no_account",
                    at=at,
                    error="auth_expired",
                    consume_window=False,
                )
                return
            if until := store.retry_at(account.id):
                auto_schedule.record_outcome(
                    store,
                    window,
                    "skipped_error",
                    at=at,
                    error="rate_limited",
                    retry_at=max(
                        until, add_seconds(at, auto_schedule.TRANSIENT_BACKOFF_SECONDS)
                    ),
                    consume_window=False,
                )
                return
            if sched.template_id:
                try:
                    deployments.validate(store.get(Template, sched.template_id))
                except Problem as exc:
                    auto_schedule.record_outcome(
                        store,
                        window,
                        "skipped_blocked",
                        at=at,
                        error=exc.code,
                        consume_window=True,
                    )
                    return
            config = store.settings()
            policy = (sched.policy or config.policy).model_copy(deep=True)
            try:
                validate_policy(policy)
            except Problem as exc:
                auto_schedule.record_outcome(
                    store,
                    window,
                    "skipped_blocked",
                    at=at,
                    error=exc.code,
                    consume_window=True,
                )
                return
            report = billing.evaluate(
                "colab",
                account,
                len(inventory),
                config,
                policy,
                {},
                busy=False,
                allow_allocate=self.access.allow_allocate,
            )
            if not report.allowed:
                code = report.blockers[0]
                low_balance_alert = "low_balance" in report.blockers
                transient = code in auto_schedule.TRANSIENT_ERRORS
                outcome = (
                    "skipped_busy"
                    if code == "conflict"
                    else "skipped_error"
                    if transient
                    else "skipped_blocked"
                )
                auto_schedule.record_outcome(
                    store,
                    window,
                    outcome,
                    at=at,
                    error=code,
                    consume_window=not transient,
                )
            else:
                policy.max_wait_seconds = ceil((window.end - at).total_seconds())
                task = Task(
                    id=uuid4().hex,
                    account_id=account.id,
                    policy=policy,
                    template_id=sched.template_id,
                    status="queued",
                    created_at=at,
                    deadline=window.end,
                    next_attempt_at=at,
                    attempts=0,
                    current_gpu=None,
                    session_id=None,
                    error=None,
                    finished_at=None,
                )
                created = store.transition(task, "task.started", True, "auto_schedule")
                auto_schedule.record_outcome(
                    store,
                    window,
                    "triggered",
                    at=at,
                    task_id=created.id,
                    consume_window=True,
                )
        if low_balance_alert:
            self.access.alert(account.id, "account.low_balance", True)
