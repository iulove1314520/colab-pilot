"""Task admission, control, work reservation, and auto-schedule triggering."""

import asyncio
from math import ceil
from uuid import uuid4

import auto_schedule
import billing
import deployments
import storage
from colab_gateway import CancelIntent, OwnedEndpoint, PendingHardware
from models import Session, Task, Template
from runtime_common import (
    add_seconds,
    attempt_id,
    finish_task,
    record_result,
    validate_policy,
)
from storage import Problem


class TaskScheduler:
    def __init__(self, db, access):
        self.db = db
        self.access = access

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
