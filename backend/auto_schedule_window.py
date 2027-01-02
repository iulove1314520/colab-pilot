"""Pure DST-safe calendar and time-window calculations for auto-scheduling."""

from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Any, NamedTuple, Protocol

from analytics import resolve_timezone

MIN_REMAINING_SECONDS = 60


class WindowSlot(NamedTuple):
    key: str
    start: datetime
    end: datetime


class ScheduleWindowState(Protocol):
    enabled: bool
    timezone: str
    start_time: str
    end_time: str
    last_window_key: str | None
    consumed_window_key: str | None
    last_outcome: Any
    next_check_at: datetime | None

    @property
    def weekdays(self) -> Sequence[int]: ...


def parse_hm(value: str) -> tuple[int, int]:
    hour, minute = value.split(":")
    return int(hour), int(minute)


def parse_window_key(key: str | None) -> tuple[datetime, datetime] | None:
    if not key:
        return None
    parts = key.split("/")
    if len(parts) != 2:
        return None
    try:
        start = datetime.fromisoformat(parts[0].replace("Z", "+00:00"))
        end = datetime.fromisoformat(parts[1].replace("Z", "+00:00"))
    except ValueError:
        return None
    if start.tzinfo is None or end.tzinfo is None:
        return None
    start, end = start.astimezone(UTC), end.astimezone(UTC)
    return (start, end) if end > start else None


def local_to_utc(d: date, hour: int, minute: int, tz) -> datetime:
    naive = datetime(d.year, d.month, d.day, hour, minute)
    u0 = naive.replace(tzinfo=tz, fold=0).astimezone(UTC)
    if u0.astimezone(tz).replace(tzinfo=None) == naive:
        return u0
    # Nonexistent wall-clock time during DST spring-forward: resolve to earliest UTC instant >= naive.
    u1 = naive.replace(tzinfo=tz, fold=1).astimezone(UTC)
    lo, hi = (
        min(int(u1.timestamp()), int(u0.timestamp())),
        max(int(u1.timestamp()), int(u0.timestamp())),
    )
    while lo < hi:
        mid = (lo + hi) // 2
        if (
            datetime.fromtimestamp(mid, UTC).astimezone(tz).replace(tzinfo=None)
            >= naive
        ):
            hi = mid
        else:
            lo = mid + 1
    return datetime.fromtimestamp(hi, UTC)


def window_for_date(
    d: date, sh: int, sm: int, eh: int, em: int, tz
) -> WindowSlot | None:
    end_date = d + timedelta(days=1) if (eh, em) < (sh, sm) else d
    start_utc = local_to_utc(d, sh, sm, tz)
    end_utc = local_to_utc(end_date, eh, em, tz)
    if end_utc <= start_utc:
        return None
    key = (
        f"{start_utc.strftime('%Y-%m-%dT%H:%MZ')}/{end_utc.strftime('%Y-%m-%dT%H:%MZ')}"
    )
    return WindowSlot(key=key, start=start_utc, end=end_utc)


def evaluate_windows(
    state: ScheduleWindowState, at: datetime
) -> tuple[WindowSlot | None, WindowSlot | None]:
    try:
        tz = resolve_timezone(state.timezone)
    except ValueError:
        tz = UTC
    sh, sm = parse_hm(state.start_time)
    eh, em = parse_hm(state.end_time)
    at_utc = at.astimezone(UTC)
    local_today = at_utc.astimezone(tz).date()
    allowed = set(state.weekdays)
    current = None
    upcoming = None
    for offset in range(-1, 16):
        d = local_today + timedelta(days=offset)
        if d.isoweekday() not in allowed:
            continue
        slot = window_for_date(d, sh, sm, eh, em, tz)
        if not slot:
            continue
        if current is None and slot.start <= at_utc < slot.end:
            current = slot
        if upcoming is None and slot.start > at_utc:
            upcoming = slot
        if offset >= 1 and upcoming is not None:
            break
    return current, upcoming


def is_window_consumed(state: ScheduleWindowState, slot: WindowSlot) -> bool:
    if state.last_window_key and state.last_window_key == slot.key:
        return True
    consumed = (
        state.consumed_window_key
        if state.consumed_window_key is not None
        else (
            state.last_window_key
            if state.last_outcome in ("triggered", "skipped_busy")
            else None
        )
    )
    if not consumed:
        return False
    if consumed == slot.key:
        return True
    bounds = parse_window_key(consumed)
    return bool(bounds and slot.start < bounds[1] and bounds[0] < slot.end)


def pending_window(state: ScheduleWindowState, at: datetime) -> WindowSlot | None:
    if not state.enabled:
        return None
    at_utc = at.astimezone(UTC)
    if state.next_check_at and state.next_check_at > at_utc:
        return None
    current, _ = evaluate_windows(state, at_utc)
    if not current or is_window_consumed(state, current):
        return None
    if (current.end - at_utc).total_seconds() < MIN_REMAINING_SECONDS:
        return None
    return current
