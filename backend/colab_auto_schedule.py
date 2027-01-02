"""Colab auto-schedule window reservation and task triggering."""

import asyncio

import auto_schedule
import auto_schedule_outcomes
import billing
import deployments
import primitives
from models import AutoScheduleOutcome, ErrorCode, Session, Task, Template
from primitives import Problem
from runtime_common import add_seconds, create_task, validate_policy


def _active_window(store, window, at):
    sched = auto_schedule.load(store)
    if not sched.enabled:
        return None
    current, _ = auto_schedule.evaluate_windows(sched, at)
    if (
        not current
        or current.key != window.key
        or auto_schedule.is_window_consumed(sched, current)
    ):
        return None
    return sched, current


def _check_account_ready(store, sched, window, account_id, at) -> bool:
    if not account_id:
        auto_schedule.record_outcome(
            store,
            window,
            AutoScheduleOutcome.SKIPPED_NO_ACCOUNT,
            at=at,
            error=ErrorCode.AUTH_EXPIRED,
            consume_window=False,
        )
        return False
    if until := store.retry_at(account_id):
        auto_schedule_outcomes.record_failure(
            store,
            window,
            ErrorCode.RATE_LIMITED,
            at=at,
            retry_until=until,
        )
        return False
    if sched.template_id:
        try:
            deployments.validate(store.get(Template, sched.template_id))
        except Problem as exc:
            auto_schedule.record_outcome(
                store,
                window,
                AutoScheduleOutcome.SKIPPED_BLOCKED,
                at=at,
                error=ErrorCode(exc.code),
            )
            return False
    return True


class ColabAutoScheduler:
    """Owns auto-schedule reservation checks and scheduled task creation."""

    def __init__(self, access):
        self.access = access
        self.db = access.db

    def has_pending_window(self, store, at) -> bool:
        if not self.access.allow_allocate:
            return False
        return auto_schedule.pending_window(auto_schedule.load(store), at) is not None

    def reserve_window(self, store, at):
        if not self.access.allow_allocate:
            return ("none", None)
        sched = auto_schedule.load(store)
        window = auto_schedule.pending_window(sched, at)
        if not window:
            return ("none", None)
        vault_id = store.latest_id("Vault")
        if not _check_account_ready(store, sched, window, vault_id, at):
            return ("none", None)
        sched.next_check_at = add_seconds(at, 30)
        store.save(sched)
        return ("auto_schedule", (window, vault_id))

    def _record_read_error(self, window, vault_id, exc):
        with self.db.transaction(True) as store:
            at_err = primitives.now()
            if not _active_window(store, window, at_err):
                return
            retry_until = (
                store.retry_at(vault_id) if exc.code == "rate_limited" else None
            )
            auto_schedule_outcomes.record_failure(
                store,
                window,
                exc.code,
                at=at_err,
                retry_until=retry_until,
                map_conflict_to_busy=False,
            )

    def _validate_trigger_preconditions(
        self, store, sched, window, vault_id, account, at
    ):
        if store.active(Task) or store.active(Session):
            auto_schedule.record_outcome(
                store, window, "skipped_busy", at=at, error="conflict"
            )
            return None
        live_vault = store.latest_id("Vault")
        account_id = (
            account.id
            if account and account.id == vault_id and live_vault == vault_id
            else None
        )
        if not _check_account_ready(store, sched, window, account_id, at):
            return None
        config = store.settings()
        policy = (sched.policy or config.policy).model_copy(deep=True)
        try:
            validate_policy(policy)
        except Problem as exc:
            auto_schedule.record_outcome(
                store, window, "skipped_blocked", at=at, error=exc.code
            )
            return None
        return config, policy

    def _evaluate_and_trigger(
        self, store, sched, window, account, inventory, config, policy, at
    ):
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
            auto_schedule_outcomes.record_failure(
                store,
                window,
                report.blockers[0],
                at=at,
            )
            return "low_balance" in report.blockers
        created = create_task(
            store,
            account.id,
            policy,
            template_id=sched.template_id,
            deadline=window.end,
            at=at,
            message="auto_schedule",
        )
        auto_schedule.record_outcome(
            store, window, "triggered", at=at, task_id=created.id
        )
        return False

    def _commit_trigger(self, store, window, vault_id, account, inventory) -> bool:
        at = primitives.now()
        active = _active_window(store, window, at)
        if not active:
            return False
        sched, current = active
        if (current.end - at).total_seconds() < auto_schedule.MIN_REMAINING_SECONDS:
            return False
        validated = self._validate_trigger_preconditions(
            store, sched, window, vault_id, account, at
        )
        if validated is None:
            return False
        config, policy = validated
        return self._evaluate_and_trigger(
            store, sched, window, account, inventory, config, policy, at
        )

    async def trigger_auto_schedule(self, window, vault_id):
        if not self.access.allow_allocate:
            return
        self.access.invalidate_cache()
        try:
            account, inventory = await asyncio.to_thread(self.access.read)
        except Problem as exc:
            await asyncio.to_thread(self._record_read_error, window, vault_id, exc)
            return
        low_balance_alert = await self.db.run_transaction(
            lambda store: self._commit_trigger(
                store, window, vault_id, account, inventory
            ),
            write=True,
        )
        if low_balance_alert:
            await asyncio.to_thread(
                self.access.alert, account.id, "account.low_balance", True
            )
