"""Unit tests for CommandContext, Database idempotency, Warning compatibility, and typed Store methods."""

from dataclasses import FrozenInstanceError
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import event

from auth_store import WebSession
from models import Ack, AttemptRecord, Gpu, Log, Settings
from storage import CommandContext, Database, Problem, Warning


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

        store.delete_expired_web_sessions()
        assert store.get(WebSession, "expired-sess", False) is None
        assert store.get(WebSession, "fresh-sess", False) is not None

        store.delete(WebSession, "fresh-sess")
        assert store.get(WebSession, "fresh-sess", False) is None

        store.delete_by_kind(AttemptRecord)
        assert store.all(AttemptRecord) == []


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
        if not upper.startswith(("BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE")):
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
