"""Colab auto-schedule window reservation and task triggering."""

import asyncio

import auto_schedule
import billing
import deployments
import storage
from models import Session, Task, Template
from runtime_common import add_seconds, create_task, validate_policy
from storage import Problem


def _retry_floor(at, until=None):
    floor = add_seconds(at, auto_schedule.TRANSIENT_BACKOFF_SECONDS)
    return max(until, floor) if until else floor


def _record(store, window, outcome, at, *, consume_window=True, **kwargs):
    auto_schedule.record_outcome(
        store, window, outcome, at=at, consume_window=consume_window, **kwargs
    )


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
            _record(
                store,
                window,
                "skipped_no_account",
                at,
                error="auth_expired",
                consume_window=False,
            )
            return ("none", None)
        until = store.retry_at(vault_id)
        if until:
            _record(
                store,
                window,
                "skipped_error",
                at,
                error="rate_limited",
                retry_at=_retry_floor(at, until),
                consume_window=False,
            )
            return ("none", None)
        if sched.template_id:
            try:
                deployments.validate(store.get(Template, sched.template_id))
            except Problem as exc:
                _record(store, window, "skipped_blocked", at, error=exc.code)
                return ("none", None)
        sched.next_check_at = add_seconds(at, 30)
        store.save(sched)
        return ("auto_schedule", (window, vault_id))

    def _record_read_error(self, window, vault_id, exc):
        transient = exc.code in auto_schedule.TRANSIENT_ERRORS
        with self.db.transaction(True) as store:
            at_err = storage.now()
            if not _active_window(store, window, at_err):
                return
            retry_until = (
                _retry_floor(at_err, store.retry_at(vault_id))
                if exc.code == "rate_limited"
                else None
            )
            _record(
                store,
                window,
                "skipped_error" if transient else "skipped_blocked",
                at_err,
                error=exc.code,
                retry_at=retry_until,
                consume_window=not transient,
            )

    def _validate_trigger_preconditions(
        self, store, sched, window, vault_id, account, at
    ):
        if store.active(Task) or store.active(Session):
            _record(store, window, "skipped_busy", at, error="conflict")
            return None
        live_vault = store.latest_id("Vault")
        if not account or account.id != vault_id or live_vault != vault_id:
            _record(
                store,
                window,
                "skipped_no_account",
                at,
                error="auth_expired",
                consume_window=False,
            )
            return None
        if until := store.retry_at(account.id):
            _record(
                store,
                window,
                "skipped_error",
                at,
                error="rate_limited",
                retry_at=_retry_floor(at, until),
                consume_window=False,
            )
            return None
        if sched.template_id:
            try:
                deployments.validate(store.get(Template, sched.template_id))
            except Problem as exc:
                _record(store, window, "skipped_blocked", at, error=exc.code)
                return None
        config = store.settings()
        policy = (sched.policy or config.policy).model_copy(deep=True)
        try:
            validate_policy(policy)
        except Problem as exc:
            _record(store, window, "skipped_blocked", at, error=exc.code)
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
            code = report.blockers[0]
            transient = code in auto_schedule.TRANSIENT_ERRORS
            outcome = (
                "skipped_busy"
                if code == "conflict"
                else "skipped_error"
                if transient
                else "skipped_blocked"
            )
            _record(
                store,
                window,
                outcome,
                at,
                error=code,
                consume_window=not transient,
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
        _record(store, window, "triggered", at, task_id=created.id)
        return False

    def _commit_trigger(self, store, window, vault_id, account, inventory) -> bool:
        at = storage.now()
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
