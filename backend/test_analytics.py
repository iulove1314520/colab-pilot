from collections import defaultdict
from datetime import UTC, datetime, timedelta, timezone

import pytest

import analytics
from analytics import Totals, aggregate, resolve_timezone
from api_common import Period
from database import Database
from models import (
    AttemptRecord,
    Candidate,
    Metrics,
    Policy,
    Rate,
    Session,
    Task,
)
from storage import Store


def _make_task(
    task_id: str,
    *,
    gpu: str = "A100",
    status: str = "succeeded",
    created_at: datetime,
    finished_at: datetime | None,
) -> Task:
    return Task(
        id=task_id,
        account_id="acct-1",
        policy=Policy(priority=[Candidate(gpu=gpu)]),
        template_id=None,
        status=status,
        created_at=created_at,
        deadline=created_at + timedelta(hours=2),
        next_attempt_at=None,
        attempts=1,
        current_gpu=gpu,
        session_id=None,
        error=None,
        finished_at=finished_at,
    )


def _make_attempt(
    attempt_id: str,
    *,
    task_id: str = "task-1",
    gpu: str = "A100",
    status: str = "succeeded",
    started_at: datetime,
    finished_at: datetime | None,
    error: str | None = None,
    allocated_gpu: str | None = None,
) -> AttemptRecord:
    return AttemptRecord(
        id=attempt_id,
        task_id=task_id,
        number=1,
        gpu=gpu,
        status=status,
        started_at=started_at,
        finished_at=finished_at,
        error=error,
        allocated_gpu=allocated_gpu,
    )


def _make_session(
    session_id: str,
    *,
    gpu: str | None = "A100",
    started_at: datetime | None,
    ended_at: datetime | None,
    cu_per_hour: float | None = 2.5,
    rate_source: str = "estimated",
) -> Session:
    return Session(
        id=session_id,
        account_id="acct-1",
        task_id="task-1",
        ownership="pilot",
        status="released" if ended_at else "active",
        gpu=gpu,
        region="us-central1",
        metrics=Metrics(
            source="unavailable",
            sampled_at=None,
            gpu_name=None,
            vram_total_mib=None,
            vram_used_mib=None,
            gpu_percent=None,
            cpu_percent=None,
            memory_percent=None,
            disk_percent=None,
        ),
        rate=Rate(source=rate_source, cu_per_hour=cu_per_hour, observed_at=started_at),
        estimated_cu=None,
        started_at=started_at,
        uptime_seconds=None,
        claim_by=None,
        stop_at=None,
        ended_at=ended_at,
        watchdog="unavailable",
        access="unavailable",
    )


def _reference_key(at: datetime, gpu: str | None, group: str, tz) -> str:
    localized = at.astimezone(tz)
    if group == "weekday_hour":
        return f"{localized.isoweekday()}-{localized.hour:02d}"
    if group == "gpu":
        return gpu
    fmt = {"hour": "%H", "day": "%Y-%m-%d", "month": "%Y-%m"}[group]
    return localized.strftime(fmt)


def _reference_requests(store, totals, period, group, tz, metric, gpu):
    attempts = metric == "attempts"
    for record in store.all(AttemptRecord if attempts else Task):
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
            sample = (record.started_at, record.gpu) if counted else None
        elif record.status in ("succeeded", "failed", "timed_out"):
            sample = (record.created_at, record.policy.priority[0].gpu)
        else:
            sample = None
        if sample is None:
            continue
        start, requested = sample
        if not record.finished_at or not period(start) or (gpu and requested != gpu):
            continue
        item = totals[_reference_key(start, requested, group, tz)]
        item.requests += 1
        if record.status == "succeeded":
            item.successes += 1
            item.wait += (record.finished_at - start).total_seconds()


def _reference_sessions(store, totals, period, group, tz, gpu, at):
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
            item = totals[_reference_key(start, session.gpu, group, tz)]
            seconds = (stop - start).total_seconds()
            item.runtime += seconds
            price = session.rate.cu_per_hour
            if price is None or session.rate.source == "unavailable":
                item.estimated = None
            elif item.estimated is not None:
                item.estimated += seconds * price / 3600
            start = stop


def _reference_aggregate(store, period, group, metric, zone, gpu, at):
    totals = defaultdict(Totals)
    tz = resolve_timezone(zone)
    if group == "weekday_hour":
        for day in range(1, 8):
            for hour in range(24):
                totals[f"{day}-{hour:02d}"] = Totals()
    _reference_requests(store, totals, period, group, tz, metric, gpu)
    _reference_sessions(store, totals, period, group, tz, gpu, at)
    return [
        totals[k].bucket(k) for k in sorted(totals, reverse=group != "weekday_hour")
    ]


def _assert_buckets_match(actual, expected):
    assert [b.key for b in actual] == [b.key for b in expected]
    for got, exp in zip(actual, expected, strict=True):
        assert got.requests == exp.requests
        assert got.successes == exp.successes
        assert got.runtime_seconds == exp.runtime_seconds
        assert got.measured_cu == exp.measured_cu
        if exp.success_ratio is None:
            assert got.success_ratio is None
        else:
            assert got.success_ratio == pytest.approx(exp.success_ratio)
        if exp.average_wait_seconds is None:
            assert got.average_wait_seconds is None
        else:
            assert got.average_wait_seconds == pytest.approx(exp.average_wait_seconds)
        if exp.estimated_cu is None:
            assert got.estimated_cu is None
        else:
            assert got.estimated_cu == pytest.approx(exp.estimated_cu, rel=1e-9)


def _seed_parity_dataset(store: Store, fixed_now: datetime):
    base = datetime(2025, 1, 20, 10, 15, 30, tzinfo=UTC)
    tasks = [
        _make_task(
            "t-ok-a100",
            gpu="A100",
            status="succeeded",
            created_at=base,
            finished_at=base + timedelta(seconds=45),
        ),
        _make_task(
            "t-fail-a100",
            gpu="A100",
            status="failed",
            created_at=base + timedelta(days=5, hours=3),
            finished_at=base + timedelta(days=5, hours=3, seconds=90),
        ),
        _make_task(
            "t-timeout-t4",
            gpu="T4",
            status="timed_out",
            created_at=base + timedelta(days=20),
            finished_at=base + timedelta(days=20, minutes=5),
        ),
        _make_task(
            "t-cancelled",
            gpu="A100",
            status="cancelled",
            created_at=base + timedelta(days=1),
            finished_at=base + timedelta(days=1, seconds=10),
        ),
        _make_task(
            "t-unfinished",
            gpu="A100",
            status="succeeded",
            created_at=base + timedelta(days=2),
            finished_at=None,
        ),
    ]
    attempts = [
        _make_attempt(
            "a-ok",
            gpu="A100",
            status="succeeded",
            started_at=base + timedelta(minutes=1),
            finished_at=base + timedelta(minutes=1, seconds=20),
        ),
        _make_attempt(
            "a-cap",
            gpu="A100",
            status="failed",
            error="capacity_exhausted",
            started_at=base + timedelta(days=2, hours=4),
            finished_at=base + timedelta(days=2, hours=4, seconds=12),
        ),
        _make_attempt(
            "a-unavail-counted",
            gpu="T4",
            status="waiting",
            error="provider_unavailable",
            allocated_gpu=None,
            started_at=base + timedelta(days=12, hours=1),
            finished_at=base + timedelta(days=12, hours=1, seconds=8),
        ),
        _make_attempt(
            "a-unavail-allocated",
            gpu="T4",
            status="waiting",
            error="provider_unavailable",
            allocated_gpu="T4",
            started_at=base + timedelta(days=12, hours=2),
            finished_at=base + timedelta(days=12, hours=2, seconds=8),
        ),
        _make_attempt(
            "a-net-ignored",
            gpu="T4",
            status="failed",
            error="network_error",
            started_at=base + timedelta(days=12, hours=3),
            finished_at=base + timedelta(days=12, hours=3, seconds=8),
        ),
        _make_attempt(
            "a-unfinished",
            gpu="A100",
            status="succeeded",
            started_at=base + timedelta(days=12, hours=4),
            finished_at=None,
        ),
    ]
    sessions = [
        # Multi-month session spanning Jan -> Mar
        _make_session(
            "s-multimonth",
            gpu="A100",
            started_at=datetime(2025, 1, 25, 14, 20, 10, tzinfo=UTC),
            ended_at=datetime(2025, 3, 4, 6, 45, 0, tzinfo=UTC),
            cu_per_hour=3.2,
        ),
        # Active session (ended_at=None)
        _make_session(
            "s-active",
            gpu="T4",
            started_at=fixed_now - timedelta(days=2, hours=5, minutes=17),
            ended_at=None,
            cu_per_hour=1.5,
        ),
        # Session with gpu=None (excluded in group=gpu, included otherwise when gpu filter is None)
        _make_session(
            "s-nogpu",
            gpu=None,
            started_at=datetime(2025, 2, 10, 8, 30, 0, tzinfo=UTC),
            ended_at=datetime(2025, 2, 11, 11, 15, 0, tzinfo=UTC),
            cu_per_hour=0.0,
        ),
        # Session with started_at=None (always excluded)
        _make_session(
            "s-nostart",
            gpu="H100",
            started_at=None,
            ended_at=None,
            cu_per_hour=5.0,
        ),
        # Session with unavailable rate source (poisons estimated_cu in Feb 14-15)
        _make_session(
            "s-unavail-source",
            gpu="T4",
            started_at=datetime(2025, 2, 14, 22, 0, 0, tzinfo=UTC),
            ended_at=datetime(2025, 2, 15, 3, 0, 0, tzinfo=UTC),
            cu_per_hour=2.0,
            rate_source="unavailable",
        ),
        # Session with future end (tests future-bounded period parity)
        _make_session(
            "s-future",
            gpu="H100",
            started_at=fixed_now - timedelta(hours=1),
            ended_at=fixed_now + timedelta(hours=3),
            cu_per_hour=4.0,
        ),
    ]
    for obj in [*tasks, *attempts, *sessions]:
        store.save(obj)


def test_parity_all_group_modes_metrics_and_filters(tmp_path, monkeypatch):
    fixed_now = datetime(2025, 3, 10, 12, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(analytics, "now", lambda: fixed_now)

    db = Database(tmp_path / "parity.db")
    with db.transaction(True) as store:
        _seed_parity_dataset(store, fixed_now)

    periods = [
        Period(None, None),
        Period(datetime(2025, 2, 1, 0, 0, 0, tzinfo=UTC), None),
        Period(None, datetime(2025, 2, 20, 12, 30, 0, tzinfo=UTC)),
        Period(
            datetime(2025, 1, 26, 5, 10, 0, tzinfo=UTC),
            datetime(2025, 3, 2, 18, 0, 0, tzinfo=UTC),
        ),
        Period(
            fixed_now - timedelta(hours=2),
            fixed_now + timedelta(hours=5),
        ),
    ]

    with db.transaction() as store:
        for group in ("gpu", "day", "month", "hour", "weekday_hour"):
            for metric in ("tasks", "attempts"):
                for gpu in (None, "A100", "T4", "H100"):
                    for period in periods:
                        actual = aggregate(
                            store, period, group, metric=metric, zone="UTC", gpu=gpu
                        )
                        expected = _reference_aggregate(
                            store, period, group, metric, "UTC", gpu, fixed_now
                        )
                        _assert_buckets_match(actual, expected)


@pytest.mark.parametrize(
    ("zone", "start", "end"),
    [
        # US spring-forward (2025-03-09 02:00) spanning > 2 weeks (exercises block folding + DST)
        (
            "America/New_York",
            datetime(2025, 3, 1, 1, 15, 0, tzinfo=UTC),
            datetime(2025, 3, 20, 7, 45, 0, tzinfo=UTC),
        ),
        # US fall-back (2025-11-02 02:00) spanning > 2 weeks
        (
            "America/New_York",
            datetime(2025, 10, 25, 3, 30, 0, tzinfo=UTC),
            datetime(2025, 11, 12, 9, 20, 0, tzinfo=UTC),
        ),
        # Midnight spring-forward in America/Havana (2025-03-09 00:00 -> 01:00)
        (
            "America/Havana",
            datetime(2025, 3, 7, 22, 10, 0, tzinfo=UTC),
            datetime(2025, 3, 18, 6, 40, 0, tzinfo=UTC),
        ),
        # Midnight fall-back in America/Havana (2025-11-02 01:00 -> 00:00)
        (
            "America/Havana",
            datetime(2025, 10, 31, 20, 0, 0, tzinfo=UTC),
            datetime(2025, 11, 10, 8, 30, 0, tzinfo=UTC),
        ),
        # Midnight fall-back in America/Santiago (2025-04-06 00:00 -> 2025-04-05 23:00)
        (
            "America/Santiago",
            datetime(2025, 4, 4, 18, 45, 0, tzinfo=UTC),
            datetime(2025, 4, 15, 5, 15, 0, tzinfo=UTC),
        ),
        # Midnight spring-forward in America/Santiago (2025-09-07 00:00 -> 01:00)
        (
            "America/Santiago",
            datetime(2025, 9, 5, 19, 0, 0, tzinfo=UTC),
            datetime(2025, 9, 16, 4, 0, 0, tzinfo=UTC),
        ),
    ],
)
def test_dst_spring_forward_and_fall_back_parity(
    tmp_path, monkeypatch, zone, start, end
):
    fixed_now = end + timedelta(days=1)
    monkeypatch.setattr(analytics, "now", lambda: fixed_now)

    db = Database(tmp_path / "dst.db")
    with db.transaction(True) as store:
        store.save(
            _make_session(
                "s-dst",
                gpu="A100",
                started_at=start,
                ended_at=end,
                cu_per_hour=2.4,
            )
        )
        store.save(
            _make_task(
                "t-dst",
                gpu="A100",
                status="succeeded",
                created_at=start + timedelta(days=2, hours=3),
                finished_at=start + timedelta(days=2, hours=3, seconds=30),
            )
        )

    period = Period(None, None)
    with db.transaction() as store:
        for group in ("gpu", "day", "month", "hour", "weekday_hour"):
            actual = aggregate(store, period, group, zone=zone)
            expected = _reference_aggregate(
                store, period, group, "tasks", zone, None, fixed_now
            )
            _assert_buckets_match(actual, expected)


def test_half_hour_timezone_calendar_and_periodic(tmp_path, monkeypatch):
    # Asia/Kolkata (+05:30): 2025-03-01 18:00 UTC is 2025-03-01 23:30 IST.
    start = datetime(2025, 3, 1, 18, 0, 0, tzinfo=UTC)
    end = datetime(2025, 3, 2, 19, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(analytics, "now", lambda: end)

    db = Database(tmp_path / "ist.db")
    with db.transaction(True) as store:
        store.save(
            _make_session(
                "s-ist",
                gpu="A100",
                started_at=start,
                ended_at=end,
                cu_per_hour=3.6,
            )
        )

    with db.transaction() as store:
        day_buckets = {
            b.key: b
            for b in aggregate(store, Period(None, None), "day", zone="Asia/Kolkata")
        }
        assert day_buckets["2025-03-01"].runtime_seconds == 1800
        assert day_buckets["2025-03-02"].runtime_seconds == 86400
        assert day_buckets["2025-03-03"].runtime_seconds == 1800
        assert sum(b.runtime_seconds for b in day_buckets.values()) == 25 * 3600

        hour_buckets = aggregate(store, Period(None, None), "hour", zone="Asia/Kolkata")
        assert sum(b.runtime_seconds for b in hour_buckets) == 25 * 3600


def test_unavailable_cu_rate_poisoning(tmp_path, monkeypatch):
    fixed_now = datetime(2025, 4, 20, 0, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(analytics, "now", lambda: fixed_now)

    db = Database(tmp_path / "poison.db")
    with db.transaction(True) as store:
        # Clean session on Apr 1
        store.save(
            _make_session(
                "s-clean",
                gpu="A100",
                started_at=datetime(2025, 4, 1, 10, 0, 0, tzinfo=UTC),
                ended_at=datetime(2025, 4, 1, 12, 0, 0, tzinfo=UTC),
                cu_per_hour=4.0,
            )
        )
        # Poisoned via cu_per_hour=None on Apr 2 (spans 8 days so weekday_hour folds a full week)
        store.save(
            _make_session(
                "s-none-price",
                gpu="T4",
                started_at=datetime(2025, 4, 2, 0, 0, 0, tzinfo=UTC),
                ended_at=datetime(2025, 4, 10, 0, 0, 0, tzinfo=UTC),
                cu_per_hour=None,
                rate_source="estimated",
            )
        )
        # Poisoned via source="unavailable" on Apr 15
        store.save(
            _make_session(
                "s-unavail",
                gpu="H100",
                started_at=datetime(2025, 4, 15, 5, 0, 0, tzinfo=UTC),
                ended_at=datetime(2025, 4, 15, 7, 0, 0, tzinfo=UTC),
                cu_per_hour=5.0,
                rate_source="unavailable",
            )
        )

    with db.transaction() as store:
        by_day = {b.key: b for b in aggregate(store, Period(None, None), "day")}
        assert by_day["2025-04-01"].estimated_cu == pytest.approx(8.0)
        assert by_day["2025-04-02"].estimated_cu is None
        assert by_day["2025-04-09"].estimated_cu is None
        assert by_day["2025-04-15"].estimated_cu is None

        by_gpu = {b.key: b for b in aggregate(store, Period(None, None), "gpu")}
        assert by_gpu["A100"].estimated_cu == pytest.approx(8.0)
        assert by_gpu["T4"].estimated_cu is None
        assert by_gpu["H100"].estimated_cu is None

        # All 168 weekday_hour buckets are touched by the 8-day poisoned session
        wh = aggregate(store, Period(None, None), "weekday_hour")
        assert len(wh) == 168
        assert all(b.estimated_cu is None for b in wh)


def test_sqlite_julianday_microsecond_boundaries(tmp_path, monkeypatch):
    # SQLite julianday() has ~0.1 ms precision; 1 microsecond boundaries must still match Python Period.
    start = datetime(2025, 5, 1, 0, 0, 0, tzinfo=UTC)
    end = datetime(2025, 5, 2, 0, 0, 0, tzinfo=UTC)
    fixed_now = datetime(2025, 5, 3, 0, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(analytics, "now", lambda: fixed_now)

    plus8 = timezone(timedelta(hours=8))
    db = Database(tmp_path / "bounds.db")
    with db.transaction(True) as store:
        # Tasks around start and end boundaries (including +08:00 offset)
        store.save(
            _make_task(
                "t-before-start",
                created_at=start - timedelta(microseconds=1),
                finished_at=start + timedelta(seconds=10),
            )
        )
        store.save(
            _make_task(
                "t-at-start",
                created_at=start.astimezone(plus8),
                finished_at=(start + timedelta(seconds=10)).astimezone(plus8),
            )
        )
        store.save(
            _make_task(
                "t-before-end",
                created_at=end - timedelta(microseconds=1),
                finished_at=end + timedelta(seconds=10),
            )
        )
        store.save(
            _make_task(
                "t-at-end",
                created_at=end,
                finished_at=end + timedelta(seconds=10),
            )
        )
        # Attempts around boundaries
        store.save(
            _make_attempt(
                "a-before-start",
                started_at=start - timedelta(microseconds=1),
                finished_at=start + timedelta(seconds=5),
            )
        )
        store.save(
            _make_attempt(
                "a-at-start",
                started_at=start,
                finished_at=start + timedelta(seconds=5),
            )
        )
        store.save(
            _make_attempt(
                "a-before-end",
                started_at=end - timedelta(microseconds=1),
                finished_at=end + timedelta(seconds=5),
            )
        )
        store.save(
            _make_attempt(
                "a-at-end",
                started_at=end,
                finished_at=end + timedelta(seconds=5),
            )
        )
        # Sessions ending at/just after start, and starting just before/at end
        store.save(
            _make_session(
                "s-ends-at-start",
                started_at=start - timedelta(hours=1),
                ended_at=start,
                cu_per_hour=2.0,
            )
        )
        store.save(
            _make_session(
                "s-ends-after-start",
                started_at=start - timedelta(hours=1),
                ended_at=start + timedelta(seconds=2),
                cu_per_hour=2.0,
            )
        )
        store.save(
            _make_session(
                "s-starts-before-end",
                started_at=end - timedelta(seconds=3),
                ended_at=end + timedelta(hours=1),
                cu_per_hour=2.0,
            )
        )
        store.save(
            _make_session(
                "s-starts-at-end",
                started_at=end,
                ended_at=end + timedelta(hours=1),
                cu_per_hour=2.0,
            )
        )

    period = Period(start, end)
    with db.transaction() as store:
        for metric in ("tasks", "attempts"):
            actual = aggregate(store, period, "day", metric=metric)
            expected = _reference_aggregate(
                store, period, "day", metric, "UTC", None, fixed_now
            )
            _assert_buckets_match(actual, expected)
            assert len(actual) == 1
            assert actual[0].requests == 2
            assert actual[0].successes == 2
            assert actual[0].runtime_seconds == 5


def test_aggregate_never_calls_store_all(tmp_path, monkeypatch):
    fixed_now = datetime(2025, 3, 10, 12, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(analytics, "now", lambda: fixed_now)

    db = Database(tmp_path / "no_all.db")
    with db.transaction(True) as store:
        _seed_parity_dataset(store, fixed_now)

    def _forbid_all(self, model):
        raise AssertionError(f"store.all({model.__name__}) must not be called")

    monkeypatch.setattr(Store, "all", _forbid_all)

    period = Period(
        datetime(2025, 2, 1, 0, 0, 0, tzinfo=UTC),
        datetime(2025, 3, 10, 0, 0, 0, tzinfo=UTC),
    )
    with db.transaction() as store:
        for group in ("gpu", "day", "month", "hour", "weekday_hour"):
            for metric in ("tasks", "attempts"):
                buckets = aggregate(store, period, group, metric=metric, gpu="A100")
                assert isinstance(buckets, list)


def test_non_integer_offset_hourly_and_weekday_hour_bucketing(tmp_path, monkeypatch):
    # 2026-01-01 is Thursday (ISO weekday 4).
    start = datetime(2026, 1, 1, 0, 0, 0, tzinfo=UTC)
    end = datetime(2026, 1, 1, 1, 0, 0, tzinfo=UTC)
    monkeypatch.setattr(analytics, "now", lambda: end)

    db = Database(tmp_path / "non_integer_tz.db")
    with db.transaction(True) as store:
        store.save(
            _make_session(
                "s-offset",
                gpu="A100",
                started_at=start,
                ended_at=end,
                cu_per_hour=4.0,
            )
        )

    with db.transaction() as store:
        # Asia/Kolkata (+05:30): 00:00Z-01:00Z = 05:30-06:30 IST.
        ist_hour = {
            b.key: b
            for b in aggregate(store, Period(None, None), "hour", zone="Asia/Kolkata")
        }
        assert set(ist_hour) == {"05", "06"}
        assert ist_hour["05"].runtime_seconds == 1800
        assert ist_hour["06"].runtime_seconds == 1800
        assert ist_hour["05"].estimated_cu == pytest.approx(2.0)
        assert ist_hour["06"].estimated_cu == pytest.approx(2.0)

        ist_wh = {
            b.key: b
            for b in aggregate(
                store, Period(None, None), "weekday_hour", zone="Asia/Kolkata"
            )
        }
        assert ist_wh["4-05"].runtime_seconds == 1800
        assert ist_wh["4-06"].runtime_seconds == 1800
        assert ist_wh["4-05"].estimated_cu == pytest.approx(2.0)
        assert ist_wh["4-06"].estimated_cu == pytest.approx(2.0)
        assert sum(b.runtime_seconds for b in ist_wh.values()) == 3600

        # Asia/Kathmandu (+05:45): 00:00Z-01:00Z = 05:45-06:45 NPT.
        npt_hour = {
            b.key: b
            for b in aggregate(store, Period(None, None), "hour", zone="Asia/Kathmandu")
        }
        assert set(npt_hour) == {"05", "06"}
        assert npt_hour["05"].runtime_seconds == 900
        assert npt_hour["06"].runtime_seconds == 2700
        assert npt_hour["05"].estimated_cu == pytest.approx(1.0)
        assert npt_hour["06"].estimated_cu == pytest.approx(3.0)

        npt_wh = {
            b.key: b
            for b in aggregate(
                store, Period(None, None), "weekday_hour", zone="Asia/Kathmandu"
            )
        }
        assert npt_wh["4-05"].runtime_seconds == 900
        assert npt_wh["4-06"].runtime_seconds == 2700
        assert sum(b.runtime_seconds for b in npt_wh.values()) == 3600


def test_pacific_chatham_mid_hour_dst_transitions(tmp_path, monkeypatch):
    # Spring-forward: 2026-09-27 (Sunday, weekday 7) 02:45+12:45 -> 03:45+13:45 at 14:00Z.
    spring_start = datetime(2026, 9, 26, 13, 15, 0, tzinfo=UTC)
    spring_end = datetime(2026, 9, 26, 15, 15, 0, tzinfo=UTC)
    monkeypatch.setattr(analytics, "now", lambda: spring_end)

    db_spring = Database(tmp_path / "chatham_spring.db")
    with db_spring.transaction(True) as store:
        store.save(
            _make_session(
                "s-chatham-spring",
                gpu="A100",
                started_at=spring_start,
                ended_at=spring_end,
                cu_per_hour=4.0,
            )
        )

    with db_spring.transaction() as store:
        spring_hour = {
            b.key: b
            for b in aggregate(
                store, Period(None, None), "hour", zone="Pacific/Chatham"
            )
        }
        assert set(spring_hour) == {"02", "03", "04"}
        assert spring_hour["02"].runtime_seconds == 2700
        assert spring_hour["03"].runtime_seconds == 900
        assert spring_hour["04"].runtime_seconds == 3600
        assert spring_hour["02"].estimated_cu == pytest.approx(3.0)
        assert spring_hour["03"].estimated_cu == pytest.approx(1.0)
        assert spring_hour["04"].estimated_cu == pytest.approx(4.0)
        assert sum(b.runtime_seconds for b in spring_hour.values()) == 7200

        spring_wh = {
            b.key: b
            for b in aggregate(
                store, Period(None, None), "weekday_hour", zone="Pacific/Chatham"
            )
        }
        assert spring_wh["7-02"].runtime_seconds == 2700
        assert spring_wh["7-03"].runtime_seconds == 900
        assert spring_wh["7-04"].runtime_seconds == 3600
        assert sum(b.runtime_seconds for b in spring_wh.values()) == 7200

    # Fall-back: 2026-04-05 (Sunday, weekday 7) 03:45+13:45 -> 02:45+12:45 at 14:00Z.
    fall_start = datetime(2026, 4, 4, 13, 15, 0, tzinfo=UTC)
    fall_end = datetime(2026, 4, 4, 15, 15, 0, tzinfo=UTC)
    monkeypatch.setattr(analytics, "now", lambda: fall_end)

    db_fall = Database(tmp_path / "chatham_fall.db")
    with db_fall.transaction(True) as store:
        store.save(
            _make_session(
                "s-chatham-fall",
                gpu="A100",
                started_at=fall_start,
                ended_at=fall_end,
                cu_per_hour=4.0,
            )
        )

    with db_fall.transaction() as store:
        fall_hour = {
            b.key: b
            for b in aggregate(
                store, Period(None, None), "hour", zone="Pacific/Chatham"
            )
        }
        assert set(fall_hour) == {"02", "03"}
        assert fall_hour["02"].runtime_seconds == 900
        assert fall_hour["03"].runtime_seconds == 6300
        assert fall_hour["02"].estimated_cu == pytest.approx(1.0)
        assert fall_hour["03"].estimated_cu == pytest.approx(7.0)
        assert sum(b.runtime_seconds for b in fall_hour.values()) == 7200

        fall_wh = {
            b.key: b
            for b in aggregate(
                store, Period(None, None), "weekday_hour", zone="Pacific/Chatham"
            )
        }
        assert fall_wh["7-02"].runtime_seconds == 900
        assert fall_wh["7-03"].runtime_seconds == 6300
        assert sum(b.runtime_seconds for b in fall_wh.values()) == 7200


def test_new_york_fall_back_fold_boundary(tmp_path, monkeypatch):
    # America/New_York fall-back: 2026-11-01 (Sunday, weekday 7) 06:00Z transitions
    # from 01:59:59-04:00 (fold=0) to 01:00:00-05:00 (fold=1).
    start = datetime(2026, 11, 1, 5, 30, 0, tzinfo=UTC)
    end = datetime(2026, 11, 1, 7, 30, 0, tzinfo=UTC)
    monkeypatch.setattr(analytics, "now", lambda: end)

    db = Database(tmp_path / "ny_fallback.db")
    with db.transaction(True) as store:
        store.save(
            _make_session(
                "s-ny-fall",
                gpu="A100",
                started_at=start,
                ended_at=end,
                cu_per_hour=4.0,
            )
        )

    with db.transaction() as store:
        by_hour = {
            b.key: b
            for b in aggregate(
                store, Period(None, None), "hour", zone="America/New_York"
            )
        }
        assert set(by_hour) == {"01", "02"}
        assert by_hour["01"].runtime_seconds == 5400
        assert by_hour["02"].runtime_seconds == 1800
        assert by_hour["01"].estimated_cu == pytest.approx(6.0)
        assert by_hour["02"].estimated_cu == pytest.approx(2.0)
        assert sum(b.runtime_seconds for b in by_hour.values()) == 7200

        by_wh = {
            b.key: b
            for b in aggregate(
                store, Period(None, None), "weekday_hour", zone="America/New_York"
            )
        }
        assert by_wh["7-01"].runtime_seconds == 5400
        assert by_wh["7-02"].runtime_seconds == 1800
        assert sum(b.runtime_seconds for b in by_wh.values()) == 7200


def test_analytics_sessions_union_all_parity_and_no_duplicates(tmp_path):
    base = datetime(2026, 6, 10, 12, 0, 0, tzinfo=UTC)
    plus8 = timezone(timedelta(hours=8))
    minus5 = timezone(timedelta(hours=-5))

    seeded = [
        # Closed well before window
        _make_session(
            "s-old-closed",
            gpu="A100",
            started_at=base - timedelta(days=20),
            ended_at=base - timedelta(days=19),
            cu_per_hour=3.0,
        ),
        # Closed straddling start (stored with +08:00 offset)
        _make_session(
            "s-straddle-start",
            gpu="A100",
            started_at=(base - timedelta(days=3)).astimezone(plus8),
            ended_at=(base - timedelta(days=1, hours=23)).astimezone(plus8),
            cu_per_hour=3.5,
        ),
        # Closed fully inside window (stored with -05:00 offset)
        _make_session(
            "s-inside-closed",
            gpu="T4",
            started_at=(base - timedelta(days=1)).astimezone(minus5),
            ended_at=(base - timedelta(hours=12)).astimezone(minus5),
            cu_per_hour=1.5,
        ),
        # Active started before window
        _make_session(
            "s-active-old",
            gpu="T4",
            started_at=base - timedelta(days=10),
            ended_at=None,
            cu_per_hour=1.5,
        ),
        # Active started inside window (stored with +08:00 offset)
        _make_session(
            "s-active-inside",
            gpu="A100",
            started_at=(base - timedelta(hours=6)).astimezone(plus8),
            ended_at=None,
            cu_per_hour=4.0,
        ),
        # Active started after end
        _make_session(
            "s-active-future",
            gpu="A100",
            started_at=base + timedelta(hours=2),
            ended_at=None,
            cu_per_hour=4.0,
        ),
        # Active and closed sessions with gpu=None
        _make_session(
            "s-active-nogpu",
            gpu=None,
            started_at=base - timedelta(hours=3),
            ended_at=None,
            cu_per_hour=0.0,
        ),
        _make_session(
            "s-closed-nogpu",
            gpu=None,
            started_at=base - timedelta(days=1),
            ended_at=base - timedelta(hours=1),
            cu_per_hour=0.0,
        ),
        # Missing started_at (must always be excluded)
        _make_session(
            "s-no-start",
            gpu="A100",
            started_at=None,
            ended_at=None,
            cu_per_hour=2.0,
        ),
    ]

    db = Database(tmp_path / "sessions_union.db")
    with db.transaction(True) as store:
        for session in seeded:
            store.save(session)

    window_start = (base - timedelta(days=2)).astimezone(plus8)
    window_end = base.astimezone(minus5)
    margin = timedelta(seconds=1)

    def expected_rows(start, end, gpu, require_gpu):
        out = []
        for s in seeded:
            if s.started_at is None:
                continue
            if gpu and s.gpu != gpu:
                continue
            if not gpu and require_gpu and not s.gpu:
                continue
            if end and s.started_at > end + margin:
                continue
            if start and s.ended_at is not None and s.ended_at < start - margin:
                continue
            out.append(
                (
                    s.started_at,
                    s.ended_at,
                    s.gpu,
                    s.rate.cu_per_hour,
                    s.rate.source,
                )
            )
        return sorted(
            out,
            key=lambda r: (r[0], r[1] or datetime.max.replace(tzinfo=UTC), r[2] or ""),
        )

    with db.transaction() as store:
        for start, end in (
            (None, None),
            (window_start, None),
            (None, window_end),
            (window_start, window_end),
        ):
            for gpu in (None, "A100", "T4"):
                for require_gpu in (False, True):
                    actual = store.analytics_sessions(
                        start=start, end=end, gpu=gpu, require_gpu=require_gpu
                    )
                    actual_tuples = sorted(
                        [
                            (
                                r.started_at,
                                r.ended_at,
                                r.gpu,
                                r.cu_per_hour,
                                r.rate_source,
                            )
                            for r in actual
                        ],
                        key=lambda r: (
                            r[0],
                            r[1] or datetime.max.replace(tzinfo=UTC),
                            r[2] or "",
                        ),
                    )
                    exp = expected_rows(start, end, gpu, require_gpu)
                    assert actual_tuples == exp
                    assert len(actual_tuples) == len(set(actual_tuples))
