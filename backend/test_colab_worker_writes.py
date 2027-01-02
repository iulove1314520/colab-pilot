"""Regression tests for read-first worker SQLite write gating and live uptime."""

import asyncio
from datetime import UTC, datetime, timedelta
from pathlib import Path
from time import monotonic

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import event

import colab_lease_accounting as la
import google_access as ga
import primitives
import runtime_common as rc
from colab_transport import OwnedEndpoint
from database import Database
from main import create_app
from models import Account, Rate, Session, Task
from test_runtime import TOKEN


class _SqlCounter:
    def __init__(self, db: Database, db_path: Path):
        self.db = db
        self.wal_path = Path(f"{db_path}-wal")
        self.begin_immediate = 0
        self.record_upserts = 0
        event.listen(db.engine, "before_cursor_execute", self._on_execute)

    def _on_execute(self, conn, cursor, statement, parameters, context, executemany):
        normalized = " ".join(statement.strip().upper().split())
        if normalized.startswith("BEGIN IMMEDIATE"):
            self.begin_immediate += 1
        elif normalized.startswith("INSERT INTO RECORDS"):
            self.record_upserts += 1

    def reset(self):
        self.begin_immediate = 0
        self.record_upserts = 0

    def wal_bytes(self) -> int:
        return self.wal_path.stat().st_size if self.wal_path.exists() else 0

    def close(self):
        event.remove(self.db.engine, "before_cursor_execute", self._on_execute)


def _make_access(tmp_path: Path, *, allow_allocate: bool = True):
    key = tmp_path / "vault.key"
    key.write_bytes(Fernet.generate_key())
    db_path = tmp_path / "pilot.db"
    db = Database(db_path)
    access = ga.GoogleAccess(db, str(key), allow_allocate=allow_allocate)
    return access, db, db_path


def _seed_live_session(db: Database, *, at: datetime, stop_minutes: int = 60):
    sid = "sess-live-1"
    owned = OwnedEndpoint(
        id=sid,
        account_id="acc-1",
        endpoint="m-s-t4-live",
        task_id="task-1",
        start_balance_cu=100.0,
        next_probe_at=at + timedelta(hours=1),
    )
    session = Session(
        id=sid,
        task_id="task-1",
        account_id="acc-1",
        ownership="pilot",
        status="active",
        gpu="T4",
        region="us-central1",
        metrics=rc.empty_metrics(),
        rate=rc.unavailable_rate(),
        estimated_cu=0.0,
        started_at=at,
        uptime_seconds=0,
        claim_by=None,
        stop_at=at + timedelta(minutes=stop_minutes),
        ended_at=None,
        watchdog="armed",
        access="unavailable",
    )
    with db.transaction(True) as store:
        store.save(owned)
        store.save(session, True)
    return session, owned


def _make_snapshot(
    session_id: str,
    *,
    sampled_at: datetime,
    balance_cu: float = 100.0,
    cu_per_hour: float = 1.96,
):
    account = Account(
        id="acc-1",
        email="owner@example.invalid",
        status="connected",
        balance_cu=balance_cu,
        rate=Rate(
            source="provider_reported",
            cu_per_hour=cu_per_hour,
            observed_at=sampled_at,
        ),
        assignment_count=1,
        sampled_at=sampled_at,
    )
    remote_item = Session(
        id=session_id,
        task_id=None,
        account_id="acc-1",
        ownership="external",
        status="active",
        gpu="T4",
        region="us-central1",
        metrics=rc.empty_metrics(),
        rate=account.rate,
        estimated_cu=0.0,
        started_at=None,
        uptime_seconds=None,
        claim_by=None,
        stop_at=None,
        ended_at=None,
        watchdog="unavailable",
        access="unavailable",
    )
    return account, [remote_item]


def test_idle_and_unchanged_active_ticks_execute_zero_sqlite_writes(
    tmp_path, monkeypatch
):
    base = datetime(2027, 1, 2, 12, 0, tzinfo=UTC)
    clock = [base]
    monkeypatch.setattr(primitives, "now", lambda: clock[0])

    access, db, db_path = _make_access(tmp_path)
    counter = _SqlCounter(db, db_path)
    try:
        # 1. 10 idle ticks: 0 BEGIN IMMEDIATE, 0 upserts, 0 WAL growth.
        wal_before = counter.wal_bytes()
        for _ in range(10):
            clock[0] = clock[0] + timedelta(seconds=2)
            asyncio.run(access.runtime.tick())
        assert counter.begin_immediate == 0
        assert counter.record_upserts == 0
        assert counter.wal_bytes() - wal_before == 0

        # 2. Seed an active Pilot-owned session with a 15-second cached snapshot.
        session, _ = _seed_live_session(db, at=clock[0])
        snap_at = clock[0]
        access.cache = (
            monotonic() + 60,
            _make_snapshot(session.id, sampled_at=snap_at, balance_cu=100.0),
        )

        # First tick persists initial rate & accounting state.
        counter.reset()
        asyncio.run(access.runtime.tick())
        assert counter.begin_immediate == 1
        assert counter.record_upserts == 2

        # Next 10 ticks with unchanged cached snapshot: 0 write locks, 0 upserts, 0 WAL bytes.
        counter.reset()
        wal_before = counter.wal_bytes()
        for _ in range(10):
            clock[0] = clock[0] + timedelta(seconds=2)
            asyncio.run(access.runtime.tick())
        assert counter.begin_immediate == 0
        assert counter.record_upserts == 0
        assert counter.wal_bytes() - wal_before == 0

        # 3. Advance cached Account snapshot -> exactly 1 BEGIN IMMEDIATE persisting updated fields.
        clock[0] = clock[0] + timedelta(seconds=15)
        fresh_at = clock[0]
        access.cache = (
            monotonic() + 60,
            _make_snapshot(
                session.id,
                sampled_at=fresh_at,
                balance_cu=99.5,
                cu_per_hour=2.1,
            ),
        )
        counter.reset()
        asyncio.run(access.runtime.tick())
        assert counter.begin_immediate == 1
        assert counter.record_upserts == 2

        with db.transaction(False) as store:
            saved_session = store.get(Session, session.id)
            saved_owned = store.get(OwnedEndpoint, session.id)
        assert saved_session.rate.cu_per_hour == 2.1
        assert saved_session.estimated_cu >= 0.5
        assert saved_owned.sampled_at == fresh_at
        assert saved_owned.last_balance_cu == 99.5
    finally:
        counter.close()


def test_paused_and_deferred_task_reserve_uses_zero_write_locks(tmp_path, monkeypatch):
    base = datetime(2027, 1, 2, 12, 0, tzinfo=UTC)
    monkeypatch.setattr(primitives, "now", lambda: base)

    access, db, db_path = _make_access(tmp_path)
    with db.transaction(True) as store:
        task = rc.create_task(store, "acc-1", at=base)
        task.status = "paused"
        store.save(task, True)

    counter = _SqlCounter(db, db_path)
    try:
        assert access.runtime._reserve() == ("none", None)
        assert counter.begin_immediate == 0
        assert counter.record_upserts == 0

        # Deferred waiting task also needs 0 writes.
        with db.transaction(True) as store:
            t = store.active(Task)
            t.status = "waiting"
            t.next_attempt_at = base + timedelta(seconds=30)
            store.save(t, True)
        counter.reset()
        assert access.runtime._reserve() == ("none", None)
        assert counter.begin_immediate == 0
        assert counter.record_upserts == 0
    finally:
        counter.close()


def test_stopping_warning_and_budget_exhaustion_escalate_to_write(
    tmp_path, monkeypatch
):
    base = datetime(2027, 1, 2, 12, 0, tzinfo=UTC)
    clock = [base]
    monkeypatch.setattr(primitives, "now", lambda: clock[0])

    access, db, db_path = _make_access(tmp_path)
    session, _ = _seed_live_session(db, at=base, stop_minutes=10)
    access.cache = (
        monotonic() + 300,
        _make_snapshot(session.id, sampled_at=base, balance_cu=100.0),
    )

    counter = _SqlCounter(db, db_path)
    try:
        # Initial reconciliation persists rate/accounting.
        asyncio.run(access.runtime.tick())

        # Advance into the 5-minute stopping window without changing snapshot.
        clock[0] = base + timedelta(minutes=6)
        counter.reset()
        asyncio.run(access.runtime.tick())
        assert counter.begin_immediate == 1

        # Next tick in the same stopping window: warning already recorded -> 0 writes.
        clock[0] = clock[0] + timedelta(seconds=2)
        counter.reset()
        asyncio.run(access.runtime.tick())
        assert counter.begin_immediate == 0
        assert counter.record_upserts == 0

        # Budget exhaustion escalates to write and transitions to releasing.
        released = []
        monkeypatch.setattr(
            access.runtime._lease,
            "release_owned",
            lambda sid, **kw: released.append(sid),
        )
        access.cache = (
            monotonic() + 300,
            _make_snapshot(session.id, sampled_at=clock[0], balance_cu=0.0),
        )
        counter.reset()
        asyncio.run(access.runtime.tick())
        assert counter.begin_immediate == 1
        assert released == [session.id]
        with db.transaction(False) as store:
            assert store.get(Session, session.id).status == "releasing"
    finally:
        counter.close()


def test_dynamic_live_uptime_on_read_and_final_uptime_on_release(tmp_path, monkeypatch):
    base = datetime(2027, 1, 2, 12, 0, tzinfo=UTC)
    clock = [base]
    monkeypatch.setattr(primitives, "now", lambda: clock[0])
    monkeypatch.setattr(ga, "now", lambda: clock[0])
    monkeypatch.setattr("app_routes.now", lambda: clock[0])

    key = tmp_path / "vault.key"
    key.write_bytes(Fernet.generate_key())
    monkeypatch.setenv("PILOT_KEY_FILE", str(key))
    monkeypatch.setenv("PILOT_COLAB_ALLOW_ALLOCATE", "true")

    captured = {}
    real_init = ga.GoogleAccess.__init__

    def capture_access(self, *args, **kwargs):
        real_init(self, *args, **kwargs)
        captured["access"] = self

    monkeypatch.setattr(ga.GoogleAccess, "__init__", capture_access)

    app = create_app(TOKEN, mode="colab", data_dir=tmp_path, run_worker=False)
    headers = {"Authorization": f"Bearer {TOKEN}"}
    with TestClient(app) as client:
        access = captured["access"]
        db = access.db
        db_path = tmp_path / "pilot.db"
        session, _ = _seed_live_session(db, at=base)
        access.cache = (
            monotonic() + 300,
            _make_snapshot(session.id, sampled_at=base, balance_cu=100.0),
        )

        counter = _SqlCounter(db, db_path)
        try:
            clock[0] = base + timedelta(seconds=42)
            counter.reset()
            r_list = client.get("/api/v1/sessions", headers=headers)
            r_one = client.get(f"/api/v1/sessions/{session.id}", headers=headers)
            r_dash = client.get("/api/v1/dashboard", headers=headers)
            assert r_list.status_code == 200
            assert r_one.status_code == 200
            assert r_dash.status_code == 200
            assert r_list.json()["items"][0]["uptime_seconds"] == 42
            assert r_one.json()["uptime_seconds"] == 42
            assert r_dash.json()["session"]["uptime_seconds"] == 42
            assert counter.begin_immediate == 0

            # Advance time and verify uptime increases without any SQLite write.
            clock[0] = base + timedelta(seconds=125)
            assert (
                client.get("/api/v1/sessions", headers=headers).json()["items"][0][
                    "uptime_seconds"
                ]
                == 125
            )
            assert (
                client.get(f"/api/v1/sessions/{session.id}", headers=headers).json()[
                    "uptime_seconds"
                ]
                == 125
            )
            assert (
                client.get("/api/v1/dashboard", headers=headers).json()["session"][
                    "uptime_seconds"
                ]
                == 125
            )
            assert counter.begin_immediate == 0

            # Explicit release persists frozen final uptime_seconds.
            monkeypatch.setattr(
                access.runtime._transport, "unassign_remote", lambda ep, acc: None
            )
            released = access.runtime.release_owned(session.id)
            assert released.status == "released"
            assert released.uptime_seconds == 125

            # Advancing time after release keeps uptime_seconds frozen.
            clock[0] = base + timedelta(seconds=300)
            access.cache = (monotonic() + 300, (access.cache[1][0], []))
            assert (
                client.get(f"/api/v1/sessions/{session.id}", headers=headers).json()[
                    "uptime_seconds"
                ]
                == 125
            )
        finally:
            counter.close()


def test_disconnect_release_persists_final_uptime(tmp_path, monkeypatch):
    base = datetime(2027, 1, 2, 12, 0, tzinfo=UTC)
    clock = [base]
    monkeypatch.setattr(primitives, "now", lambda: clock[0])

    access, db, _ = _make_access(tmp_path)
    session, _ = _seed_live_session(db, at=base)
    account = Account(
        id="acc-1",
        email="owner@example.invalid",
        status="connected",
        balance_cu=100.0,
        rate=rc.unavailable_rate(),
        assignment_count=0,
        sampled_at=base,
    )

    # First missing poll marks missing_since.
    t1 = base + timedelta(seconds=50)
    access.runtime._lease._handle_missing_session(session.id, account, [], t1)
    # Second missing poll >= 20s later disconnects and persists final uptime.
    t2 = base + timedelta(seconds=75)
    access.runtime._lease._handle_missing_session(session.id, account, [], t2)

    with db.transaction(False) as store:
        saved = store.get(Session, session.id)
    assert saved.status == "released"
    assert saved.ended_at == t2
    assert saved.uptime_seconds == 75


def test_escalation_rereads_committed_state_under_concurrent_mutations(
    tmp_path, monkeypatch
):
    base = datetime(2027, 1, 2, 12, 0, tzinfo=UTC)
    clock = [base]
    monkeypatch.setattr(primitives, "now", lambda: clock[0])

    access, db, _ = _make_access(tmp_path)
    # 1. Task cancelled concurrently between reserve() read pass and write pass.
    with db.transaction(True) as store:
        task = rc.create_task(store, "acc-1", at=base)
    clock[0] = task.deadline + timedelta(seconds=1)

    real_eval = access.runtime._allocator._evaluate_reserve

    def cancel_before_write(store, at, *, mutate):
        res = real_eval(store, at, mutate=mutate)
        if not mutate:
            with db.transaction(True) as wstore:
                cur = wstore.active(Task)
                if cur:
                    rc.finish_task(wstore, cur, "cancelled")
        return res

    monkeypatch.setattr(
        access.runtime._allocator, "_evaluate_reserve", cancel_before_write
    )
    assert access.runtime._reserve() == ("none", None)
    with db.transaction(False) as store:
        assert store.get(Task, task.id).status == "cancelled"

    # 2. Session stopped concurrently between _reconcile_live_session() read pass and write pass.
    session, _ = _seed_live_session(db, at=clock[0])
    account, items = _make_snapshot(session.id, sampled_at=clock[0], balance_cu=100.0)
    real_reconcile = la.evaluate_live_reconcile
    intercepted = {"done": False}

    def stop_before_write(current, owned, acc, remote_item, config, at):
        result = real_reconcile(current, owned, acc, remote_item, config, at)
        if not intercepted["done"]:
            intercepted["done"] = True
            with db.transaction(True) as wstore:
                s = wstore.get(Session, session.id)
                la._mark_released(wstore, s, at)
        return result

    monkeypatch.setattr(la, "evaluate_live_reconcile", stop_before_write)
    assert (
        access.runtime._lease._reconcile_live_session(
            session.id, account, items[0], clock[0]
        )
        is None
    )
    with db.transaction(False) as store:
        assert store.get(Session, session.id).status == "released"
