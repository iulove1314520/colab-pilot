"""Unit tests for CommandContext, Database idempotency, Warning compatibility, and typed Store methods."""

import asyncio
from contextlib import contextmanager
from dataclasses import FrozenInstanceError
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import URL, create_engine, event, text

from auth_store import WebSession
from database import Database
from models import (
    Ack,
    AttemptRecord,
    Candidate,
    Deployment,
    DeploymentState,
    Gpu,
    Kind,
    Log,
    Metrics,
    Policy,
    Rate,
    Session,
    SessionState,
    Settings,
    Task,
    TaskState,
    TemplateInput,
)
from primitives import CommandContext, Problem
from storage import Warning


def test_command_context_is_immutable_and_has_internal_constructor():
    ctx = CommandContext.for_internal("/api/v1/scheduler/tasks")
    assert ctx.method == "POST"
    assert ctx.path == "/api/v1/scheduler/tasks"
    assert len(ctx.idempotency_key) == 32
    assert len(ctx.request_id) == 32

    with pytest.raises(FrozenInstanceError):
        ctx.path = "/other"


def test_database_mutate_reserve_and_replay_with_command_context(tmp_path):
    db = Database(tmp_path / "storage.sqlite")
    ctx = CommandContext(
        idempotency_key="k" * 20,
        method="POST",
        path="/api/v1/test",
        request_id="req-123",
    )
    data = Settings()

    # Reserve then finalize two-phase semantics.
    assert db.reserve(ctx, data) is None
    with pytest.raises(Problem) as exc_info:
        db.replay(ctx, data)
    assert exc_info.value.code == "idempotency_conflict"

    result = db.mutate(ctx, data, lambda _store: Ack(id="ok-1", ok=True), finalize=True)
    assert result == Ack(id="ok-1", ok=True)

    # Replay returns cached JSON response.
    replayed = db.replay(ctx, data)
    assert replayed == {"id": "ok-1", "ok": True}

    # Same key with different path causes conflict.
    different_path = CommandContext(
        idempotency_key=ctx.idempotency_key,
        method="POST",
        path="/api/v1/other",
        request_id="req-456",
    )
    with pytest.raises(Problem) as exc_info:
        db.replay(different_path, data)
    assert exc_info.value.code == "idempotency_conflict"


def test_warning_record_and_legacy_bare_timestamp_compatibility(tmp_path):
    db = Database(tmp_path / "warnings.sqlite")
    t1 = datetime(2026, 12, 31, 10, 0, 0, tzinfo=UTC)
    t2 = datetime(2026, 12, 31, 10, 15, 0, tzinfo=UTC)

    # Simulate a pre-existing legacy bare ISO timestamp row in SQLite.
    with db.transaction(True) as store:
        store._sql(
            "INSERT INTO records(kind,id,payload) VALUES('Warning',:id,:payload)",
            id="sess-legacy",
            payload=t1.isoformat(),
        )

    with db.transaction(True) as store:
        # Same deadline must NOT re-emit.
        assert store.record_warning("sess-legacy", t1) is False
        # Updated deadline MUST emit and upgrade row to typed Warning JSON.
        assert store.record_warning("sess-legacy", t2) is True
        saved = store.get(Warning, "sess-legacy")
        assert saved == Warning(id="sess-legacy", deadline=t2)
        # Subsequent call with same updated deadline must NOT re-emit.
        assert store.record_warning("sess-legacy", t2) is False


def test_typed_store_queries_and_deletions(tmp_path):
    db = Database(tmp_path / "queries.sqlite")
    t0 = datetime(2026, 12, 31, 8, 0, 0, tzinfo=UTC)

    with db.transaction(True) as store:
        store.save(
            AttemptRecord(
                id="a1",
                task_id="task-1",
                number=1,
                gpu=Gpu.T4,
                status="waiting",
                started_at=t0,
            )
        )
        store.save(
            AttemptRecord(
                id="a2",
                task_id="task-1",
                number=2,
                gpu=Gpu.L4,
                status="succeeded",
                started_at=t0 + timedelta(seconds=10),
            )
        )
        store.save(
            Log(
                id="l1",
                resource_id="task-1",
                at=t0,
                level="info",
                message="first",
                gpu=None,
                code=None,
            )
        )
        store.save(
            Log(
                id="l2",
                resource_id="task-1",
                at=t0 + timedelta(minutes=5),
                level="info",
                message="second",
                gpu=None,
                code=None,
            )
        )
        store.save(
            WebSession(
                id="expired-sess",
                expires_at=datetime(2020, 1, 1, tzinfo=UTC),
            )
        )
        store.save(
            WebSession(
                id="fresh-sess",
                expires_at=datetime(2099, 1, 1, tzinfo=UTC),
            )
        )
        store.emit("task.started", "task-1")
        store.emit("task.updated", "task-1")

    with db.transaction(True) as store:
        total_attempts, attempts = store.attempts_for_task("task-1", limit=1, offset=0)
        assert total_attempts == 2
        assert [a.id for a in attempts] == ["a2"]
        assert store.latest(AttemptRecord).id == "a2"
        assert store.latest_id(AttemptRecord) == "a2"

        total_logs, logs = store.logs_for_resource(
            "task-1",
            limit=10,
            offset=0,
            start=t0 + timedelta(minutes=1),
        )
        assert total_logs == 1
        assert [item.id for item in logs] == ["l2"]

        low, high = store.event_bounds()
        assert low == 1 and high == 2
        assert store.latest_event_sequence() == 2
        after = store.events_after(1, limit=10)
        assert [e.sequence for e in after] == [2]

        store.delete(WebSession, "expired-sess")
        assert store.get(WebSession, "expired-sess", False) is None
        assert store.get(WebSession, "fresh-sess", False) is not None

        store.delete(WebSession, "fresh-sess")
        assert store.get(WebSession, "fresh-sess", False) is None

        store.delete_by_kind(AttemptRecord)
        assert store.all(AttemptRecord) == []


def test_store_savepoint_isolates_rollback_inside_transaction(tmp_path):
    db = Database(tmp_path / "savepoint.sqlite")
    t0 = datetime(2026, 12, 31, 8, 0, 0, tzinfo=UTC)

    with db.transaction(True) as store:
        store.save(Warning(id="outer", deadline=t0))
        with pytest.raises(RuntimeError, match="boom"):
            with store.savepoint():
                store.save(Warning(id="inner-rb", deadline=t0))
                raise RuntimeError("boom")
        with store.savepoint():
            store.save(Warning(id="inner-ok", deadline=t0))

    with db.transaction() as store:
        assert store.get(Warning, "outer", False) is not None
        assert store.get(Warning, "inner-rb", False) is None
        assert store.get(Warning, "inner-ok", False) is not None


def test_store_get_many_handles_empty_duplicates_missing_and_multiple(tmp_path):
    db = Database(tmp_path / "get_many.sqlite")
    t0 = datetime(2026, 12, 31, 8, 0, 0, tzinfo=UTC)
    w1 = Warning(id="w1", deadline=t0)
    w2 = Warning(id="w2", deadline=t0 + timedelta(minutes=5))
    w3 = Warning(id="w3", deadline=t0 + timedelta(minutes=10))
    ws = WebSession(id="w1", expires_at=datetime(2099, 1, 1, tzinfo=UTC))

    with db.transaction(True) as store:
        for obj in (w1, w2, w3, ws):
            store.save(obj)

    queries: list[str] = []

    def before_cursor_execute(_conn, _cursor, statement, _params, _context, _many):
        upper = statement.lstrip().upper()
        if not upper.startswith(
            ("BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE")
        ):
            queries.append(statement)

    event.listen(db.engine, "before_cursor_execute", before_cursor_execute)
    try:
        with db.transaction() as store:
            assert store.get_many(Warning, []) == {}
            assert queries == []

            found = store.get_many(Warning, ["w1", "w1", "w3", "missing"])
            assert found == {"w1": w1, "w3": w3}
            assert len(queries) == 1

            queries.clear()
            assert store.get_many(Warning, ["missing-1", "missing-2"]) == {}
            assert len(queries) == 1

            queries.clear()
            sessions = store.get_many(WebSession, ["w1", "w2"])
            assert sessions == {"w1": ws}
            assert len(queries) == 1
    finally:
        event.remove(db.engine, "before_cursor_execute", before_cursor_execute)


@contextmanager
def _capture_sql(engine):
    captured: list[tuple[str, object]] = []

    def before_cursor_execute(_conn, _cursor, statement, params, _context, _many):
        upper = statement.lstrip().upper()
        if not upper.startswith(
            ("BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE")
        ):
            captured.append((statement, params))

    event.listen(engine, "before_cursor_execute", before_cursor_execute)
    try:
        yield captured
    finally:
        event.remove(engine, "before_cursor_execute", before_cursor_execute)


def _explain_details(conn, statement: str, params) -> list[str]:
    rows = conn.exec_driver_sql(f"EXPLAIN QUERY PLAN {statement}", params).fetchall()
    return [row[3] for row in rows]


def _assert_index_plan(conn, captured: list[tuple[str, object]], expected_index: str):
    assert captured
    for statement, params in captured:
        details = _explain_details(conn, statement, params)
        joined = "\n".join(details)
        assert expected_index in joined, f"Expected {expected_index} in:\n{joined}"
        assert "USE TEMP B-TREE FOR ORDER BY" not in joined, (
            f"Unexpected temp B-tree sort in:\n{joined}"
        )


def test_store_query_plans_use_records_indexes(tmp_path):
    db = Database(tmp_path / "query_plans.sqlite")
    t0 = datetime(2026, 12, 31, 8, 0, 0, tzinfo=UTC)

    with db.transaction(True) as store:
        store.save(
            Log(
                id="log-1",
                resource_id="sess-1",
                at=t0,
                level="info",
                message="started",
                gpu=None,
                code=None,
            )
        )
        store.save(
            AttemptRecord(
                id="att-1",
                task_id="task-1",
                number=1,
                gpu=Gpu.T4,
                status="waiting",
                started_at=t0,
            )
        )
        store._sql(
            "INSERT INTO events(sequence, payload) VALUES(99, :payload)",
            payload="{}",
        )

    with db.transaction(True) as store:
        with _capture_sql(db.engine) as log_queries:
            total, items = store.logs_for_resource("sess-1", limit=10, offset=0)
        assert total == 1 and [item.id for item in items] == ["log-1"]
        assert len(log_queries) == 2
        _assert_index_plan(store._conn, log_queries, "ix_records_log_resource_id")

        with _capture_sql(db.engine) as bounded_log_queries:
            total, items = store.logs_for_resource(
                "sess-1",
                limit=10,
                offset=0,
                start=t0 - timedelta(minutes=1),
                end=t0 + timedelta(minutes=1),
            )
        assert total == 1 and [item.id for item in items] == ["log-1"]
        assert len(bounded_log_queries) == 2
        _assert_index_plan(
            store._conn, bounded_log_queries, "ix_records_log_resource_id"
        )

        with _capture_sql(db.engine) as attempt_queries:
            total, items = store.attempts_for_task("task-1", limit=10, offset=0)
        assert total == 1 and [item.id for item in items] == ["att-1"]
        assert len(attempt_queries) == 2
        _assert_index_plan(store._conn, attempt_queries, "ix_records_attempt_task_id")

        with _capture_sql(db.engine) as emit_queries:
            store.emit("log.created", "sess-1")
        prune_queries = [
            (stmt, params)
            for stmt, params in emit_queries
            if stmt.lstrip().upper().startswith("DELETE FROM RECORDS")
        ]
        assert len(prune_queries) == 1
        prune_details = _explain_details(store._conn, *prune_queries[0])
        joined_prune = "\n".join(prune_details)
        assert joined_prune.count("COVERING INDEX ix_records_kind") >= 2, (
            f"Expected COVERING INDEX ix_records_kind for both subquery and DELETE:\n{joined_prune}"
        )
        assert "USE TEMP B-TREE FOR ORDER BY" not in joined_prune


def _alembic_config(conn) -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).parent / "migrations"))
    cfg.attributes["connection"] = conn
    return cfg


def test_migration_002_upgrades_legacy_001_db_with_non_json_warning(tmp_path):
    db_path = tmp_path / "legacy_001.sqlite"
    t0 = datetime(2026, 12, 31, 10, 0, 0, tzinfo=UTC)
    legacy_log = Log(
        id="log-legacy",
        resource_id="sess-legacy",
        at=t0,
        level="info",
        message="before upgrade",
        gpu=None,
        code=None,
    )
    legacy_attempt = AttemptRecord(
        id="att-legacy",
        task_id="task-legacy",
        number=1,
        gpu=Gpu.T4,
        status="waiting",
        started_at=t0,
    )

    engine = create_engine(URL.create("sqlite", database=str(db_path)))
    try:
        with engine.begin() as conn:
            command.upgrade(_alembic_config(conn), "001")
            conn.execute(
                text(
                    "INSERT INTO records(kind, id, payload) "
                    "VALUES('Warning', :id, :payload)"
                ),
                {"id": "sess-legacy", "payload": t0.isoformat()},
            )
            conn.execute(
                text(
                    "INSERT INTO records(kind, id, payload) "
                    "VALUES('Log', :id, :payload)"
                ),
                {"id": legacy_log.id, "payload": legacy_log.model_dump_json()},
            )
            conn.execute(
                text(
                    "INSERT INTO records(kind, id, payload) "
                    "VALUES('AttemptRecord', :id, :payload)"
                ),
                {"id": legacy_attempt.id, "payload": legacy_attempt.model_dump_json()},
            )
    finally:
        engine.dispose()

    expected_indexes = {
        "ix_records_log_resource_id",
        "ix_records_attempt_task_id",
        "ix_records_kind",
    }

    db = Database(db_path)
    try:
        with db.transaction(True) as store:
            version = store._sql("SELECT version_num FROM alembic_version").scalar()
            assert version == "004"
            existing_indexes = set(
                store._sql(
                    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='records'"
                ).scalars()
            )
            assert expected_indexes <= existing_indexes

            assert store.record_warning("sess-legacy", t0) is False
            total_logs, logs = store.logs_for_resource(
                "sess-legacy", limit=10, offset=0
            )
            assert total_logs == 1 and logs == [legacy_log]
            total_attempts, attempts = store.attempts_for_task(
                "task-legacy", limit=10, offset=0
            )
            assert total_attempts == 1 and attempts == [legacy_attempt]

        with db.engine.begin() as conn:
            command.downgrade(_alembic_config(conn), "001")
            remaining_indexes = set(
                conn.execute(
                    text(
                        "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='records'"
                    )
                ).scalars()
            )
            assert expected_indexes.isdisjoint(remaining_indexes)
    finally:
        db.engine.dispose()


def _make_session(
    session_id: str,
    *,
    gpu: str | None = "T4",
    started_at: datetime | None,
    ended_at: datetime | None,
) -> Session:
    return Session(
        id=session_id,
        account_id="mock",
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
        rate=Rate(source="estimated", cu_per_hour=1.5, observed_at=started_at),
        estimated_cu=None,
        started_at=started_at,
        uptime_seconds=None,
        claim_by=None,
        stop_at=None,
        ended_at=ended_at,
        watchdog="unavailable",
        access="unavailable",
    )


def test_migration_003_upgrades_legacy_002_db_with_non_json_warning(tmp_path):
    db_path = tmp_path / "legacy_002.sqlite"
    t0 = datetime(2026, 12, 31, 10, 0, 0, tzinfo=UTC)
    legacy_task = _make_task(1, status=TaskState.SUCCEEDED, gpu=Gpu.T4, created_at=t0)
    legacy_attempt = AttemptRecord(
        id="att-legacy-003",
        task_id="task-001",
        number=1,
        gpu=Gpu.T4,
        status="succeeded",
        started_at=t0,
        finished_at=t0 + timedelta(seconds=5),
    )
    active_session = _make_session("sess-active", started_at=t0, ended_at=None)
    closed_session = _make_session(
        "sess-closed", started_at=t0 - timedelta(hours=1), ended_at=t0
    )

    engine = create_engine(URL.create("sqlite", database=str(db_path)))
    try:
        with engine.begin() as conn:
            command.upgrade(_alembic_config(conn), "002")
            conn.execute(
                text(
                    "INSERT INTO records(kind, id, payload) "
                    "VALUES('Warning', :id, :payload)"
                ),
                {"id": "sess-legacy", "payload": t0.isoformat()},
            )
            for kind, obj in (
                ("Task", legacy_task),
                ("AttemptRecord", legacy_attempt),
                ("Session", active_session),
                ("Session", closed_session),
            ):
                conn.execute(
                    text(
                        "INSERT INTO records(kind, id, payload) "
                        "VALUES(:kind, :id, :payload)"
                    ),
                    {"kind": kind, "id": obj.id, "payload": obj.model_dump_json()},
                )
    finally:
        engine.dispose()

    indexes_002 = {
        "ix_records_log_resource_id",
        "ix_records_attempt_task_id",
        "ix_records_kind",
    }
    indexes_003 = {
        "ix_records_task_created_at",
        "ix_records_attempt_started_at",
        "ix_records_session_active_started_at",
        "ix_records_session_closed_ended_at",
    }

    db = Database(db_path)
    try:
        with db.transaction(True) as store:
            assert (
                store._sql("SELECT version_num FROM alembic_version").scalar() == "004"
            )
            existing_indexes = set(
                store._sql(
                    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='records'"
                ).scalars()
            )
            assert (indexes_002 | indexes_003) <= existing_indexes
            assert store.record_warning("sess-legacy", t0) is False
            total, tasks = store.tasks_page(
                limit=10,
                offset=0,
                start=t0 - timedelta(minutes=1),
                end=t0 + timedelta(minutes=1),
            )
            assert total == 1 and [t.id for t in tasks] == [legacy_task.id]
            assert len(store.analytics_tasks(start=t0 - timedelta(minutes=1))) == 1
            assert len(store.analytics_attempts(start=t0 - timedelta(minutes=1))) == 1
            assert len(store.analytics_sessions(start=t0 - timedelta(minutes=1))) == 2

        with db.engine.begin() as conn:
            command.downgrade(_alembic_config(conn), "002")
            assert (
                conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
                == "002"
            )
            remaining_indexes = set(
                conn.execute(
                    text(
                        "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='records'"
                    )
                ).scalars()
            )
            assert indexes_003.isdisjoint(remaining_indexes)
            assert indexes_002 <= remaining_indexes
    finally:
        db.engine.dispose()


def test_time_bounded_query_plans_use_timestamp_indexes(tmp_path):
    db = Database(tmp_path / "timestamp_plans.sqlite")
    t0 = datetime(2026, 12, 31, 12, 0, 0, tzinfo=UTC)

    with db.transaction(True) as store:
        store.save(_make_task(1, status=TaskState.SUCCEEDED, gpu=Gpu.T4, created_at=t0))
        store.save(
            AttemptRecord(
                id="att-1",
                task_id="task-001",
                number=1,
                gpu=Gpu.T4,
                status="succeeded",
                started_at=t0,
                finished_at=t0 + timedelta(seconds=5),
            )
        )
        store.save(_make_session("sess-active", started_at=t0, ended_at=None))
        store.save(
            _make_session(
                "sess-closed",
                started_at=t0 - timedelta(hours=1),
                ended_at=t0,
            )
        )

    start = t0 - timedelta(minutes=5)
    end = t0 + timedelta(minutes=5)

    with db.transaction() as store:
        with _capture_sql(db.engine) as task_page_queries:
            total, tasks = store.tasks_page(limit=10, offset=0, start=start, end=end)
        assert total == 1 and len(tasks) == 1 and len(task_page_queries) == 1
        plan = "\n".join(_explain_details(store._conn, *task_page_queries[0]))
        assert "ix_records_task_created_at" in plan
        assert "ix_records_kind" not in plan

        with _capture_sql(db.engine) as analytics_task_queries:
            rows = store.analytics_tasks(start=start, end=end)
        assert len(rows) == 1 and len(analytics_task_queries) == 1
        plan = "\n".join(_explain_details(store._conn, *analytics_task_queries[0]))
        assert "ix_records_task_created_at" in plan
        assert "ix_records_kind" not in plan

        with _capture_sql(db.engine) as analytics_attempt_queries:
            rows = store.analytics_attempts(start=start, end=end)
        assert len(rows) == 1 and len(analytics_attempt_queries) == 1
        plan = "\n".join(_explain_details(store._conn, *analytics_attempt_queries[0]))
        assert "ix_records_attempt_started_at" in plan
        assert "ix_records_kind" not in plan

        for session_kwargs in ({"start": start, "end": end}, {"start": start}):
            with _capture_sql(db.engine) as session_queries:
                sessions = store.analytics_sessions(**session_kwargs)
            assert len(sessions) == 2 and len(session_queries) == 1
            plan = "\n".join(_explain_details(store._conn, *session_queries[0]))
            assert "ix_records_session_active_started_at" in plan
            assert "ix_records_session_closed_ended_at" in plan
            assert "ix_records_kind" not in plan


def _make_task(
    index: int,
    *,
    status: TaskState,
    gpu: Gpu,
    created_at: datetime,
    fallback_gpu: Gpu | None = None,
) -> Task:
    candidates = [Candidate(gpu=gpu)]
    if fallback_gpu is not None:
        candidates.append(Candidate(gpu=fallback_gpu))
    return Task(
        id=f"task-{index:03d}",
        account_id="mock",
        policy=Policy(priority=candidates),
        template_id=None,
        status=status,
        created_at=created_at,
        deadline=created_at + timedelta(hours=1),
        next_attempt_at=None,
        attempts=1,
        current_gpu=gpu,
        session_id=None,
        error="timeout" if status == TaskState.FAILED else None,
        finished_at=created_at + timedelta(seconds=10),
    )


def test_tasks_page_filters_pagination_and_single_query(tmp_path, monkeypatch):
    db = Database(tmp_path / "tasks_page.sqlite")
    base = datetime(2026, 12, 30, 0, 0, 0, tzinfo=UTC)
    statuses = [TaskState.SUCCEEDED, TaskState.FAILED, TaskState.CANCELLED]
    gpus = [Gpu.T4, Gpu.L4, Gpu.G4]
    seeded: list[Task] = []

    with db.transaction(True) as store:
        for i in range(30):
            # Include a secondary fallback GPU to verify only priority[0].gpu matches.
            primary = gpus[i % len(gpus)]
            secondary = gpus[(i + 1) % len(gpus)]
            task = _make_task(
                i,
                status=statuses[i % len(statuses)],
                gpu=primary,
                fallback_gpu=secondary,
                created_at=base + timedelta(minutes=i),
            )
            store.save(task)
            seeded.append(task)

    # Reverse insertion order matches ORDER BY rowid DESC.
    all_desc = list(reversed(seeded))

    orig_validate = Task.model_validate_json
    deserialized = 0

    def counting_validate(raw, *args, **kwargs):
        nonlocal deserialized
        deserialized += 1
        return orig_validate(raw, *args, **kwargs)

    monkeypatch.setattr(Task, "model_validate_json", counting_validate)

    tz_plus_8 = timezone(timedelta(hours=8))
    cases = [
        {"limit": 5, "offset": 0},
        {"limit": 5, "offset": 10},
        {"limit": 5, "offset": 100},
        {"limit": 10, "offset": 0, "status": TaskState.FAILED},
        {"limit": 10, "offset": 2, "status": "succeeded"},
        {"limit": 10, "offset": 0, "gpu": Gpu.G4},
        {"limit": 10, "offset": 0, "gpu": "L4"},
        # Exact Period boundary semantics: >= start, < end (including non-UTC offset).
        {
            "limit": 10,
            "offset": 0,
            "start": (base + timedelta(minutes=10)).astimezone(tz_plus_8),
            "end": (base + timedelta(minutes=20)).astimezone(tz_plus_8),
        },
        {
            "limit": 4,
            "offset": 1,
            "status": TaskState.SUCCEEDED,
            "gpu": Gpu.T4,
            "start": base + timedelta(minutes=3),
            "end": base + timedelta(minutes=27),
        },
        {"limit": 10, "offset": 0, "status": TaskState.TIMED_OUT},
    ]

    with db.transaction() as store:
        for params in cases:
            expected_all = [
                t
                for t in all_desc
                if (not params.get("status") or t.status == params["status"])
                and (not params.get("gpu") or t.policy.priority[0].gpu == params["gpu"])
                and (not params.get("start") or t.created_at >= params["start"])
                and (not params.get("end") or t.created_at < params["end"])
            ]
            offset = params["offset"]
            limit = params["limit"]
            expected_page = expected_all[offset : offset + limit]

            deserialized = 0
            with _capture_sql(db.engine) as queries:
                total, items = store.tasks_page(**params)
            assert len(queries) == 1
            assert total == len(expected_all)
            assert [t.id for t in items] == [t.id for t in expected_page]
            assert deserialized == len(expected_page)
            assert deserialized <= limit


def test_recent_logs_bounds_deserialization_and_ordering(tmp_path, monkeypatch):
    db = Database(tmp_path / "recent_logs.sqlite")
    t0 = datetime(2026, 12, 31, 8, 0, 0, tzinfo=UTC)

    orig_validate = Log.model_validate_json
    deserialized = 0

    def counting_validate(raw, *args, **kwargs):
        nonlocal deserialized
        deserialized += 1
        return orig_validate(raw, *args, **kwargs)

    monkeypatch.setattr(Log, "model_validate_json", counting_validate)

    with db.transaction() as store:
        assert store.recent_logs() == []
        assert deserialized == 0

    with db.transaction(True) as store:
        for i in range(25):
            store.save(
                Log(
                    id=f"log-{i:03d}",
                    resource_id="task-1",
                    at=t0 + timedelta(seconds=i),
                    level="info",
                    message=f"msg-{i:03d}",
                    gpu=None,
                    code=None,
                )
            )

    with db.transaction() as store:
        deserialized = 0
        with _capture_sql(db.engine) as queries:
            latest8 = store.recent_logs()
        assert len(queries) == 1
        assert [item.id for item in latest8] == [
            f"log-{i:03d}" for i in range(24, 16, -1)
        ]
        assert deserialized == 8

        deserialized = 0
        with _capture_sql(db.engine) as queries:
            latest3 = store.recent_logs(3)
        assert len(queries) == 1
        assert [item.id for item in latest3] == ["log-024", "log-023", "log-022"]
        assert deserialized == 3


def test_event_notifications_fire_only_on_committed_emit_and_across_threads(tmp_path):
    db = Database(tmp_path / "event_notify.sqlite")

    async def scenario():
        loop = asyncio.get_running_loop()
        event, unsubscribe = db.subscribe_events(loop)
        try:
            # 1. Rolled-back transaction that called Store.emit() must NOT notify.
            with pytest.raises(RuntimeError, match="abort"):
                with db.transaction(True) as store:
                    store.emit("task.updated", "task-rb")
                    raise RuntimeError("abort")
            await asyncio.sleep(0.02)
            assert not event.is_set()

            # 2. Committed transaction without Store.emit() must NOT notify.
            with db.transaction(True) as store:
                store.save(Settings())
            await asyncio.sleep(0.02)
            assert not event.is_set()

            # 3. Cross-thread Database.run_transaction() with emit() wakes subscriber cleanly.
            await db.run_transaction(
                lambda store: store.emit("session.updated", "sess-1"), write=True
            )
            await asyncio.wait_for(event.wait(), timeout=0.05)
            assert event.is_set()

            # 4. Unsubscribing prevents further notifications.
            event.clear()
            unsubscribe()
            await db.run_transaction(
                lambda store: store.emit("session.updated", "sess-2"), write=True
            )
            await asyncio.sleep(0.02)
            assert not event.is_set()
        finally:
            unsubscribe()

    asyncio.run(scenario())


def _make_deployment(
    index: int,
    *,
    session_id: str,
    status: DeploymentState,
    created_at: datetime,
) -> Deployment:
    return Deployment(
        id=f"dep-{index:03d}",
        session_id=session_id,
        template_id="tpl-1",
        configuration=TemplateInput(name=f"tpl-{index}", kind=Kind.CLEAN),
        status=status,
        created_at=created_at,
        finished_at=created_at + timedelta(seconds=5)
        if status in (DeploymentState.SUCCEEDED, DeploymentState.FAILED)
        else None,
        error="timeout" if status == DeploymentState.FAILED else None,
    )


def test_migration_004_upgrades_legacy_003_db_with_non_json_warning(tmp_path):
    db_path = tmp_path / "legacy_003.sqlite"
    t0 = datetime(2026, 12, 31, 10, 0, 0, tzinfo=UTC)
    legacy_session = _make_session("sess-004", started_at=t0, ended_at=None)
    legacy_dep = _make_deployment(
        1, session_id="sess-004", status=DeploymentState.SUCCEEDED, created_at=t0
    )

    engine = create_engine(URL.create("sqlite", database=str(db_path)))
    try:
        with engine.begin() as conn:
            command.upgrade(_alembic_config(conn), "003")
            conn.execute(
                text(
                    "INSERT INTO records(kind, id, payload) "
                    "VALUES('Warning', :id, :payload)"
                ),
                {"id": "sess-legacy", "payload": t0.isoformat()},
            )
            for kind, obj in (("Session", legacy_session), ("Deployment", legacy_dep)):
                conn.execute(
                    text(
                        "INSERT INTO records(kind, id, payload) "
                        "VALUES(:kind, :id, :payload)"
                    ),
                    {"kind": kind, "id": obj.id, "payload": obj.model_dump_json()},
                )
    finally:
        engine.dispose()

    indexes_003 = {
        "ix_records_task_created_at",
        "ix_records_attempt_started_at",
        "ix_records_session_active_started_at",
        "ix_records_session_closed_ended_at",
    }
    indexes_004 = {
        "ix_records_session_status",
        "ix_records_deployment_status",
        "ix_records_deployment_session_id",
    }

    db = Database(db_path)
    try:
        with db.transaction(True) as store:
            assert (
                store._sql("SELECT version_num FROM alembic_version").scalar() == "004"
            )
            existing_indexes = set(
                store._sql(
                    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='records'"
                ).scalars()
            )
            assert (indexes_003 | indexes_004) <= existing_indexes
            assert store.record_warning("sess-legacy", t0) is False
            total_s, sessions = store.sessions_page(
                limit=10, offset=0, status=SessionState.ACTIVE
            )
            assert total_s == 1 and [s.id for s in sessions] == [legacy_session.id]
            total_d, deps = store.deployments_page(
                limit=10,
                offset=0,
                status=DeploymentState.SUCCEEDED,
                session_id="sess-004",
            )
            assert total_d == 1 and [d.id for d in deps] == [legacy_dep.id]

        with db.engine.begin() as conn:
            command.downgrade(_alembic_config(conn), "003")
            assert (
                conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
                == "003"
            )
            remaining_indexes = set(
                conn.execute(
                    text(
                        "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='records'"
                    )
                ).scalars()
            )
            assert indexes_004.isdisjoint(remaining_indexes)
            assert indexes_003 <= remaining_indexes
    finally:
        db.engine.dispose()


def test_session_and_deployment_query_plans_use_partial_indexes(tmp_path):
    db = Database(tmp_path / "session_dep_plans.sqlite")
    t0 = datetime(2026, 12, 31, 12, 0, 0, tzinfo=UTC)

    with db.transaction(True) as store:
        store.save(_make_session("sess-1", started_at=t0, ended_at=None))
        store.save(_make_session("sess-2", started_at=t0, ended_at=t0))
        store.save(
            _make_deployment(
                1, session_id="sess-1", status=DeploymentState.RUNNING, created_at=t0
            )
        )
        store.save(
            _make_deployment(
                2, session_id="sess-2", status=DeploymentState.SUCCEEDED, created_at=t0
            )
        )

    with db.transaction() as store:
        with _capture_sql(db.engine) as sess_queries:
            total, items = store.sessions_page(
                limit=10, offset=0, status=SessionState.ACTIVE
            )
        assert total == 1 and [s.id for s in items] == ["sess-1"]
        assert len(sess_queries) == 1
        _assert_index_plan(store._conn, sess_queries, "ix_records_session_status")

        with _capture_sql(db.engine) as dep_status_queries:
            total, items = store.deployments_page(
                limit=10, offset=0, status=DeploymentState.RUNNING
            )
        assert total == 1 and [d.id for d in items] == ["dep-001"]
        assert len(dep_status_queries) == 1
        _assert_index_plan(
            store._conn, dep_status_queries, "ix_records_deployment_status"
        )

        with _capture_sql(db.engine) as dep_sess_queries:
            total, items = store.deployments_page(
                limit=10, offset=0, session_id="sess-1"
            )
        assert total == 1 and [d.id for d in items] == ["dep-001"]
        assert len(dep_sess_queries) == 1
        _assert_index_plan(
            store._conn, dep_sess_queries, "ix_records_deployment_session_id"
        )

        with _capture_sql(db.engine) as dep_both_queries:
            total, items = store.deployments_page(
                limit=10,
                offset=0,
                status=DeploymentState.RUNNING,
                session_id="sess-1",
            )
        assert total == 1 and [d.id for d in items] == ["dep-001"]
        assert len(dep_both_queries) == 1
        plan = "\n".join(_explain_details(store._conn, *dep_both_queries[0]))
        assert (
            "ix_records_deployment_status" in plan
            or "ix_records_deployment_session_id" in plan
        )
        assert "USE TEMP B-TREE FOR ORDER BY" not in plan


def test_sessions_and_deployments_page_filters_pagination_and_single_query(
    tmp_path, monkeypatch
):
    db = Database(tmp_path / "sessions_deps_page.sqlite")
    base = datetime(2026, 12, 30, 0, 0, 0, tzinfo=UTC)
    dep_statuses = [
        DeploymentState.SUCCEEDED,
        DeploymentState.FAILED,
        DeploymentState.RUNNING,
    ]
    seeded_sessions: list[Session] = []
    seeded_deps: list[Deployment] = []

    with db.transaction(True) as store:
        for i in range(30):
            ended = base + timedelta(minutes=i + 1) if i % 3 != 0 else None
            sess = _make_session(
                f"sess-{i:03d}",
                started_at=base + timedelta(minutes=i),
                ended_at=ended,
            )
            store.save(sess)
            seeded_sessions.append(sess)
            dep = _make_deployment(
                i,
                session_id=f"sess-{i % 5:03d}",
                status=dep_statuses[i % len(dep_statuses)],
                created_at=base + timedelta(minutes=i),
            )
            store.save(dep)
            seeded_deps.append(dep)

    sessions_desc = list(reversed(seeded_sessions))
    deps_desc = list(reversed(seeded_deps))

    orig_sess_validate = Session.model_validate_json
    orig_dep_validate = Deployment.model_validate_json
    sess_deserialized = 0
    dep_deserialized = 0

    def count_sess(raw, *args, **kwargs):
        nonlocal sess_deserialized
        sess_deserialized += 1
        return orig_sess_validate(raw, *args, **kwargs)

    def count_dep(raw, *args, **kwargs):
        nonlocal dep_deserialized
        dep_deserialized += 1
        return orig_dep_validate(raw, *args, **kwargs)

    monkeypatch.setattr(Session, "model_validate_json", count_sess)
    monkeypatch.setattr(Deployment, "model_validate_json", count_dep)

    with db.transaction() as store:
        for params in (
            {"limit": 5, "offset": 0},
            {"limit": 5, "offset": 10},
            {"limit": 5, "offset": 100},
            {"limit": 6, "offset": 1, "status": SessionState.ACTIVE},
            {"limit": 6, "offset": 2, "status": SessionState.RELEASED},
            {"limit": 6, "offset": 0, "status": SessionState.UNKNOWN},
        ):
            expected = [
                s
                for s in sessions_desc
                if not params.get("status") or s.status == params["status"]
            ]
            offset, limit = params["offset"], params["limit"]
            expected_page = expected[offset : offset + limit]

            sess_deserialized = 0
            with _capture_sql(db.engine) as queries:
                total, items = store.sessions_page(**params)
            assert len(queries) == 1
            assert total == len(expected)
            assert [s.id for s in items] == [s.id for s in expected_page]
            assert sess_deserialized == len(expected_page) <= limit

        for params in (
            {"limit": 5, "offset": 0},
            {"limit": 5, "offset": 10},
            {"limit": 5, "offset": 100},
            {"limit": 6, "offset": 1, "status": DeploymentState.FAILED},
            {"limit": 6, "offset": 0, "session_id": "sess-002"},
            {
                "limit": 4,
                "offset": 1,
                "status": DeploymentState.SUCCEEDED,
                "session_id": "sess-000",
            },
        ):
            expected = [
                d
                for d in deps_desc
                if (not params.get("status") or d.status == params["status"])
                and (
                    not params.get("session_id") or d.session_id == params["session_id"]
                )
            ]
            offset, limit = params["offset"], params["limit"]
            expected_page = expected[offset : offset + limit]

            dep_deserialized = 0
            with _capture_sql(db.engine) as queries:
                total, items = store.deployments_page(**params)
            assert len(queries) == 1
            assert total == len(expected)
            assert [d.id for d in items] == [d.id for d in expected_page]
            assert dep_deserialized == len(expected_page) <= limit
