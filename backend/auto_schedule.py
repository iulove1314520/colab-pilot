"""Persistent daily scheduled time-window auto-grab state and storage."""

from datetime import UTC, datetime, timedelta

from pydantic import BaseModel, ConfigDict, Field

import deployments
from analytics import resolve_timezone
from auto_schedule_window import (
    MIN_REMAINING_SECONDS,
    WindowSlot,
    evaluate_windows,
    is_window_consumed,
    local_to_utc,
    parse_hm,
    parse_window_key,
    pending_window,
    window_for_date,
)
from models import (
    AutoSchedule,
    AutoScheduleInput,
    AutoScheduleOutcome,
    ErrorCode,
    Policy,
    Task,
    Template,
)
from primitives import Problem, now
from runtime_common import validate_policy

TRANSIENT_BACKOFF_SECONDS = 60
TRANSIENT_ERRORS = frozenset({"network_error", "provider_unavailable", "rate_limited"})

__all__ = [
    "MIN_REMAINING_SECONDS",
    "TRANSIENT_BACKOFF_SECONDS",
    "TRANSIENT_ERRORS",
    "AutoScheduleState",
    "WindowSlot",
    "evaluate_windows",
    "is_window_consumed",
    "load",
    "local_to_utc",
    "mark_busy_if_pending",
    "parse_hm",
    "parse_window_key",
    "pending_window",
    "record_outcome",
    "save_input",
    "validate_input",
    "view",
    "window_for_date",
]


class AutoScheduleState(BaseModel):
    model_config = ConfigDict(validate_assignment=True)
    enabled: bool = False
    timezone: str = "UTC"
    start_time: str = "02:00"
    end_time: str = "08:00"
    weekdays: list[int] = Field(default_factory=lambda: [1, 2, 3, 4, 5, 6, 7])
    policy: Policy | None = None
    template_id: str | None = None
    last_window_key: str | None = None
    consumed_window_key: str | None = None
    last_triggered_at: datetime | None = None
    last_task_id: str | None = None
    last_checked_at: datetime | None = None
    last_outcome: AutoScheduleOutcome | None = None
    last_error: ErrorCode | None = None
    next_check_at: datetime | None = None
    updated_at: datetime | None = None


def view(state: AutoScheduleState, at: datetime) -> AutoSchedule:
    current, upcoming = evaluate_windows(state, at) if state.enabled else (None, None)
    return AutoSchedule(
        enabled=state.enabled,
        timezone=state.timezone,
        start_time=state.start_time,
        end_time=state.end_time,
        weekdays=list(state.weekdays),
        policy=state.policy.model_copy(deep=True) if state.policy else None,
        template_id=state.template_id,
        active_now=current is not None,
        current_window_start=current.start if current else None,
        current_window_end=current.end if current else None,
        next_window_start=upcoming.start if upcoming else None,
        next_window_end=upcoming.end if upcoming else None,
        last_window_key=state.last_window_key,
        last_triggered_at=state.last_triggered_at,
        last_task_id=state.last_task_id,
        last_checked_at=state.last_checked_at,
        last_outcome=state.last_outcome,
        last_error=state.last_error,
        updated_at=state.updated_at,
    )


def _infer_legacy_consumed_key(store, state: AutoScheduleState) -> str:
    if state.last_outcome == "skipped_busy" and state.last_window_key:
        return state.last_window_key
    task = store.get(Task, state.last_task_id, False) if state.last_task_id else None
    task_bounds = (
        (task.created_at.astimezone(UTC), task.deadline.astimezone(UTC))
        if task and task.created_at < task.deadline
        else None
    )
    if state.last_outcome == "triggered" and state.last_window_key:
        win_bounds = parse_window_key(state.last_window_key)
        if task_bounds and win_bounds:
            start = min(win_bounds[0], task_bounds[0])
            end = max(win_bounds[1], task_bounds[1])
            return f"{start.isoformat()}/{end.isoformat()}"
        return state.last_window_key
    if task_bounds:
        return f"{task_bounds[0].isoformat()}/{task_bounds[1].isoformat()}"
    return ""


def load(store) -> AutoScheduleState:
    state = store.get(AutoScheduleState, "settings", False) or AutoScheduleState()
    if state.consumed_window_key is None:
        state.consumed_window_key = _infer_legacy_consumed_key(store, state)
    return state


def validate_input(
    store,
    data: AutoScheduleInput,
    *,
    allow_enable: bool = True,
    old: AutoScheduleState | None = None,
) -> str | None:
    if data.enabled and not allow_enable:
        raise Problem("unsupported", 501)
    try:
        resolve_timezone(data.timezone)
    except ValueError:
        raise Problem("invalid_request", 422) from None
    if data.start_time == data.end_time:
        raise Problem("invalid_request", 422)
    if len(set(data.weekdays)) != len(data.weekdays):
        raise Problem("invalid_request", 422)
    if data.policy is not None:
        validate_policy(data.policy)
    if data.template_id is None:
        return None
    if not data.enabled and old is not None and data.template_id == old.template_id:
        tpl = store.get(Template, data.template_id, False)
        if not tpl:
            return None
        try:
            deployments.validate(tpl)
        except Problem:
            return None
        return data.template_id
    deployments.validate(store.get(Template, data.template_id))
    return data.template_id


def save_input(
    store,
    data: AutoScheduleInput,
    *,
    allow_enable: bool = True,
    at: datetime | None = None,
) -> AutoSchedule:
    old = load(store)
    template_id = validate_input(store, data, allow_enable=allow_enable, old=old)
    at = at or now()
    last_window_key = (
        old.last_window_key
        if old.last_outcome in ("triggered", "skipped_busy")
        else None
    )
    updated = AutoScheduleState(
        enabled=data.enabled,
        timezone=data.timezone,
        start_time=data.start_time,
        end_time=data.end_time,
        weekdays=sorted(data.weekdays),
        policy=data.policy.model_copy(deep=True) if data.policy else None,
        template_id=template_id,
        last_window_key=last_window_key,
        consumed_window_key=old.consumed_window_key or "",
        last_triggered_at=old.last_triggered_at,
        last_task_id=old.last_task_id,
        last_checked_at=old.last_checked_at,
        last_outcome=old.last_outcome,
        last_error=old.last_error,
        next_check_at=None,
        updated_at=at,
    )
    store.save(updated)
    store.emit("auto_schedule.updated")
    return view(updated, at)


def record_outcome(
    store,
    window: WindowSlot,
    outcome: AutoScheduleOutcome,
    *,
    at: datetime,
    error: ErrorCode | None = None,
    task_id: str | None = None,
    retry_at: datetime | None = None,
    consume_window: bool = True,
) -> AutoScheduleState:
    state = load(store)
    state.consumed_window_key = state.consumed_window_key or ""
    before = (
        state.last_window_key,
        state.last_outcome,
        state.last_error,
        state.last_task_id,
    )
    state.last_checked_at = at
    state.last_outcome = outcome
    state.last_error = error
    if consume_window:
        state.last_window_key = window.key
        if outcome in ("triggered", "skipped_busy"):
            state.consumed_window_key = window.key
        state.next_check_at = None
    else:
        state.next_check_at = retry_at or (
            at + timedelta(seconds=TRANSIENT_BACKOFF_SECONDS)
        )
    if outcome == "triggered":
        state.last_triggered_at = at
        state.last_task_id = task_id
    store.save(state)
    after = (
        state.last_window_key,
        state.last_outcome,
        state.last_error,
        state.last_task_id,
    )
    if after != before:
        store.emit("auto_schedule.updated")
    return state


def mark_busy_if_pending(store, at: datetime) -> bool:
    state = load(store)
    if not state.enabled:
        return False
    at_utc = at.astimezone(UTC)
    current, _ = evaluate_windows(state, at_utc)
    if not current or is_window_consumed(state, current):
        return False
    if (current.end - at_utc).total_seconds() < MIN_REMAINING_SECONDS:
        return False
    record_outcome(
        store,
        current,
        AutoScheduleOutcome.SKIPPED_BUSY,
        at=at,
        error=ErrorCode.CONFLICT,
        consume_window=True,
    )
    return True
