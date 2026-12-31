from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from models import AttemptRecord, Bucket, Session, Task
from storage import now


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


def _bucket_key(at, gpu, group, tz):
    localized = at.astimezone(tz)
    if group == "weekday_hour":
        return f"{localized.isoweekday()}-{localized.hour:02d}"
    if group == "gpu":
        return gpu
    return localized.strftime({"hour": "%H", "day": "%Y-%m-%d", "month": "%Y-%m"}[group])


def _record_sample(record, attempts):
    if attempts:
        counted = (
            record.status == "succeeded"
            or record.error == "capacity_exhausted"
            or (
                record.status == "waiting"
                and record.error == "provider_unavailable"
                and record.allocated_gpu is None
            )
        )
        return (record.started_at, record.gpu) if counted else None
    if record.status not in ("succeeded", "failed", "timed_out"):
        return None
    return record.created_at, record.policy.priority[0].gpu


def _accumulate_requests(store, totals, period, group, tz, metric, gpu):
    attempts = metric == "attempts"
    for record in store.all(AttemptRecord if attempts else Task):
        sample = _record_sample(record, attempts)
        if sample is None:
            continue
        start, requested = sample
        if not record.finished_at or not period(start) or (gpu and requested != gpu):
            continue
        item = totals[_bucket_key(start, requested, group, tz)]
        item.requests += 1
        if record.status == "succeeded":
            item.successes += 1
            item.wait += (record.finished_at - start).total_seconds()


def _accumulate_sessions(store, totals, period, group, tz, gpu, at):
    for session in store.all(Session):
        if (
            not session.started_at
            or (group == "gpu" and not session.gpu)
            or (gpu and session.gpu != gpu)
        ):
            continue
        start = max(session.started_at, period.start or session.started_at).astimezone(
            UTC
        )
        end = min(session.ended_at or at, period.end or at)
        while start < end:
            stop = (
                end
                if group == "gpu"
                else min(
                    end,
                    start.replace(minute=0, second=0, microsecond=0)
                    + timedelta(hours=1),
                )
            )
            item = totals[_bucket_key(start, session.gpu, group, tz)]
            seconds = (stop - start).total_seconds()
            item.runtime += seconds
            price = session.rate.cu_per_hour
            if price is None or session.rate.source == "unavailable":
                item.estimated = None
            elif item.estimated is not None:
                item.estimated += seconds * price / 3600
            start = stop


def aggregate(store, period, group, metric="tasks", zone="UTC", gpu=None):
    totals = defaultdict(Totals)
    tz = resolve_timezone(zone)
    if group == "weekday_hour":
        for day in range(1, 8):
            for hour in range(24):
                totals[f"{day}-{hour:02d}"] = Totals()
    _accumulate_requests(store, totals, period, group, tz, metric, gpu)
    _accumulate_sessions(store, totals, period, group, tz, gpu, now())
    return [
        totals[k].bucket(k) for k in sorted(totals, reverse=group != "weekday_hour")
    ]
