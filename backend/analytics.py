from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from models import Bucket
from primitives import now

_HOUR_KEYS = tuple(f"{hour:02d}" for hour in range(24))
_WEEKDAY_HOUR_KEYS = tuple(
    f"{day}-{hour:02d}" for day in range(1, 8) for hour in range(24)
)


@dataclass
class Totals:
    requests: int = 0
    successes: int = 0
    wait: float = 0
    runtime: float = 0
    estimated: float | None = 0

    def bucket(self, key):
        return Bucket(
            key=key,
            requests=self.requests,
            successes=self.successes,
            success_ratio=self.successes / self.requests if self.requests else None,
            average_wait_seconds=self.wait / self.successes if self.successes else None,
            runtime_seconds=int(self.runtime),
            estimated_cu=self.estimated,
            measured_cu=None,
        )


def resolve_timezone(zone: str):
    if zone == "UTC":
        return UTC
    if (
        not zone
        or len(zone) > 64
        or zone.startswith("/")
        or "\\" in zone
        or ".." in zone
    ):
        raise ValueError("invalid_timezone")
    try:
        return ZoneInfo(zone)
    except (ZoneInfoNotFoundError, KeyError, ValueError) as exc:
        raise ValueError("invalid_timezone") from exc


def _bucket_key(at: datetime, gpu: str | None, group: str, tz) -> str:
    if group == "gpu":
        if gpu is None:
            raise ValueError("gpu is required when grouping by gpu")
        return gpu
    local = at.astimezone(tz)
    if group == "weekday_hour":
        return f"{local.isoweekday()}-{local.hour:02d}"
    if group == "hour":
        return f"{local.hour:02d}"
    if group == "day":
        return f"{local.year:04d}-{local.month:02d}-{local.day:02d}"
    return f"{local.year:04d}-{local.month:02d}"


def _add_runtime(
    item: Totals, seconds: float, price: float | None, rate_source: str | None
) -> None:
    item.runtime += seconds
    if price is None or rate_source == "unavailable":
        item.estimated = None
    elif item.estimated is not None:
        item.estimated += seconds * price / 3600


def _next_calendar_boundary(local: datetime, group: str, tz) -> datetime:
    if group == "day":
        nxt = local.date() + timedelta(days=1)
        return datetime(nxt.year, nxt.month, nxt.day, tzinfo=tz, fold=0).astimezone(UTC)
    year = local.year + (1 if local.month == 12 else 0)
    month = 1 if local.month == 12 else local.month + 1
    return datetime(year, month, 1, tzinfo=tz, fold=0).astimezone(UTC)


def _accumulate_calendar(totals, cur, end, group, tz, price, rate_source):
    while cur < end:
        local = cur.astimezone(tz)
        key = (
            f"{local.year:04d}-{local.month:02d}-{local.day:02d}"
            if group == "day"
            else f"{local.year:04d}-{local.month:02d}"
        )
        next_utc = _next_calendar_boundary(local, group, tz)
        if next_utc <= cur:
            next_utc = cur.replace(minute=0, second=0, microsecond=0) + timedelta(
                hours=1
            )
        stop = min(end, next_utc)
        _add_runtime(totals[key], (stop - cur).total_seconds(), price, rate_source)
        cur = stop


def _next_hour_stop(cur: datetime, end: datetime, tz) -> datetime:
    if tz is UTC:
        return min(
            end,
            cur.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1),
        )
    local = cur.astimezone(tz)
    remaining = timedelta(hours=1) - timedelta(
        minutes=local.minute,
        seconds=local.second,
        microseconds=local.microsecond,
    )
    stop = min(end, cur + remaining)
    local_offset = local.utcoffset()
    if stop.astimezone(tz).utcoffset() == local_offset:
        return stop
    local_bucket = (local.date(), local.hour)
    lo = 1
    hi = int((stop - cur) // timedelta(microseconds=1))
    while lo < hi:
        mid = (lo + hi) // 2
        probe = (cur + timedelta(microseconds=mid)).astimezone(tz)
        if (
            probe.utcoffset() != local_offset
            or (probe.date(), probe.hour) != local_bucket
        ):
            hi = mid
        else:
            lo = mid + 1
    return cur + timedelta(microseconds=lo)


def _step_hourly(totals, cur, end, group, tz, price, rate_source):
    while cur < end:
        stop = _next_hour_stop(cur, end, tz)
        local = cur.astimezone(tz)
        key = (
            f"{local.isoweekday()}-{local.hour:02d}"
            if group == "weekday_hour"
            else f"{local.hour:02d}"
        )
        _add_runtime(totals[key], (stop - cur).total_seconds(), price, rate_source)
        cur = stop
    return cur


def _fold_full_blocks(totals, cur, end, group, tz, block, price, rate_source):
    if tz is UTC:
        full_blocks = int((end - cur) // block)
        return full_blocks, cur + full_blocks * block
    full_blocks = 0
    while cur + block <= end:
        nxt = cur + block
        if cur.astimezone(tz).utcoffset() == nxt.astimezone(tz).utcoffset():
            full_blocks += 1
            cur = nxt
        else:
            cur = _step_hourly(totals, cur, nxt, group, tz, price, rate_source)
    return full_blocks, cur


def _accumulate_periodic(totals, cur, end, group, tz, price, rate_source):
    block = timedelta(days=7) if group == "weekday_hour" else timedelta(hours=24)
    full_blocks, cur = _fold_full_blocks(
        totals, cur, end, group, tz, block, price, rate_source
    )
    if full_blocks:
        seconds = full_blocks * 3600.0
        keys = _WEEKDAY_HOUR_KEYS if group == "weekday_hour" else _HOUR_KEYS
        for key in keys:
            _add_runtime(totals[key], seconds, price, rate_source)
    if cur < end:
        _step_hourly(totals, cur, end, group, tz, price, rate_source)


def _accumulate_requests(store, totals, period, group, tz, metric, gpu):
    rows = (
        store.analytics_attempts(start=period.start, end=period.end, gpu=gpu)
        if metric == "attempts"
        else store.analytics_tasks(start=period.start, end=period.end, gpu=gpu)
    )
    for row in rows:
        if not period(row.started_at) or (gpu and row.gpu != gpu):
            continue
        item = totals[_bucket_key(row.started_at, row.gpu, group, tz)]
        item.requests += 1
        if row.status == "succeeded":
            item.successes += 1
            item.wait += (row.finished_at - row.started_at).total_seconds()


def _accumulate_sessions(store, totals, period, group, tz, gpu, at):
    sessions = store.analytics_sessions(
        start=period.start,
        end=period.end or at,
        gpu=gpu,
        require_gpu=group == "gpu",
    )
    for session in sessions:
        if (group == "gpu" and not session.gpu) or (gpu and session.gpu != gpu):
            continue
        start = max(session.started_at, period.start or session.started_at).astimezone(
            UTC
        )
        end = min(session.ended_at or at, period.end or at).astimezone(UTC)
        if start >= end:
            continue
        if group == "gpu":
            _add_runtime(
                totals[session.gpu],
                (end - start).total_seconds(),
                session.cu_per_hour,
                session.rate_source,
            )
        elif group in ("day", "month"):
            _accumulate_calendar(
                totals, start, end, group, tz, session.cu_per_hour, session.rate_source
            )
        else:
            _accumulate_periodic(
                totals, start, end, group, tz, session.cu_per_hour, session.rate_source
            )


def aggregate(store, period, group, metric="tasks", zone="UTC", gpu=None):
    totals = defaultdict(Totals)
    tz = resolve_timezone(zone)
    if group == "weekday_hour":
        for key in _WEEKDAY_HOUR_KEYS:
            totals[key] = Totals()
    _accumulate_requests(store, totals, period, group, tz, metric, gpu)
    _accumulate_sessions(store, totals, period, group, tz, gpu, now())
    return [
        totals[k].bucket(k) for k in sorted(totals, reverse=group != "weekday_hour")
    ]
