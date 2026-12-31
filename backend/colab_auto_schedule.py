"""Colab auto-schedule window reservation and task triggering."""

import asyncio
from math import ceil
from uuid import uuid4

import auto_schedule
import billing
import deployments
import storage
from models import Session, Task, Template
from runtime_common import add_seconds, validate_policy
from storage import Problem


class ColabAutoScheduler:
    """Owns auto-schedule reservation checks and scheduled task creation."""

    def __init__(self, access):
        self.access = access
        self.db = access.db

    def reserve_window(self, store, at):
        if not self.access.allow_allocate:
            return ("none", None)
        sched = auto_schedule.load(store)
        window = auto_schedule.pending_window(sched, at)
        if not window:
            return ("none", None)
        vault_id = store.latest_id("Vault")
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
            live_vault = store.latest_id("Vault")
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
