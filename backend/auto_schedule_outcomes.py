"""Shared Layer 2 auto-schedule failure classification, backoff floor, and recording helpers."""

from datetime import datetime

import auto_schedule
from models import AutoScheduleOutcome, ErrorCode
from runtime_common import add_seconds


def retry_floor(at: datetime, until: datetime | None = None) -> datetime:
    """Return the effective retry timestamp floored at ``TRANSIENT_BACKOFF_SECONDS``."""
    floor = add_seconds(at, auto_schedule.TRANSIENT_BACKOFF_SECONDS)
    return max(until, floor) if until else floor


def classify_error(
    code: ErrorCode,
    *,
    map_conflict_to_busy: bool = True,
) -> tuple[AutoScheduleOutcome, bool]:
    """Map an error code to ``(outcome, consume_window)``."""
    transient = code in auto_schedule.TRANSIENT_ERRORS
    if map_conflict_to_busy and code == ErrorCode.CONFLICT:
        return (AutoScheduleOutcome.SKIPPED_BUSY, True)
    return (
        AutoScheduleOutcome.SKIPPED_ERROR
        if transient
        else AutoScheduleOutcome.SKIPPED_BLOCKED,
        not transient,
    )


def record_failure(
    store,
    window: auto_schedule.WindowSlot,
    code: ErrorCode,
    *,
    at: datetime,
    retry_until: datetime | None = None,
    map_conflict_to_busy: bool = True,
) -> auto_schedule.AutoScheduleState:
    """Classify an auto-schedule failure and record its outcome via ``auto_schedule``."""
    outcome, consume_window = classify_error(
        code, map_conflict_to_busy=map_conflict_to_busy
    )
    retry_at = retry_floor(at, retry_until) if code == "rate_limited" else None
    return auto_schedule.record_outcome(
        store,
        window,
        outcome,
        at=at,
        error=code,
        retry_at=retry_at,
        consume_window=consume_window,
    )
