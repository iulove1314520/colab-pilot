"""Unit tests for shared runtime and scheduling helpers in runtime_common.py."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

import colab_attempt
import colab_runtime
import primitives
import runtime_common
from colab_transport import CancelIntent
from database import Database
from models import AttemptRecord, Candidate, Gpu, Policy, Session, Task
from primitives import Problem
from runtime_common import (
    SILENT_LOGGER,
    attempt_id,
    control_task,
    create_task,
    empty_metrics,
    reserve_attempt,
    unavailable_rate,
    warn_if_stopping,
)


def _make_session(
    *,
    session_id: str = "sess-1",
    stop_at: datetime,
    claim_by: datetime | None = None,
) -> Session:
    return Session(
        id=session_id,
        task_id="task-1",
        account_id="acct-1",
        ownership="pilot",
        status="unclaimed" if claim_by else "active",
        gpu=Gpu.T4,
        region=None,
        metrics=empty_metrics(),
        rate=unavailable_rate(),
        estimated_cu=0.0,
        started_at=stop_at - timedelta(minutes=30),
        uptime_seconds=0,
        claim_by=claim_by,
        stop_at=stop_at,
        ended_at=None,
        watchdog="unavailable",
        access="unavailable",
    )


def test_empty_metrics_and_colab_runtime_reexport():
    metrics = empty_metrics()
    assert metrics.source == "unavailable"
    assert metrics.sampled_at is None
    assert metrics.gpu_name is None
    assert metrics.vram_total_mib is None
    assert colab_runtime.empty_metrics is runtime_common.empty_metrics


def test_colab_attempt_simulation_reuses_silent_logger():
    provider = colab_attempt.simulation(uuid4().hex, {"T4": 15000})
    assert provider.api.logger is SILENT_LOGGER
    assert SILENT_LOGGER.disabled is True


def test_create_task_default_and_deadline_override(tmp_path, monkeypatch):
    base = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    monkeypatch.setattr(primitives, "now", lambda: base)
    db = Database(tmp_path / "test.db")

    with db.transaction(True) as store:
        default_task = create_task(store, "acct-1")
        assert default_task.account_id == "acct-1"
        assert default_task.status == "queued"
        assert default_task.created_at == base
        assert default_task.next_attempt_at == base
        assert default_task.deadline == base + timedelta(
            seconds=default_task.policy.max_wait_seconds
        )
        control_task(store, default_task, "cancel")

    custom_policy = Policy(priority=[Candidate(gpu=Gpu.L4)], max_wait_seconds=600)
    override_deadline = base + timedelta(seconds=90, microseconds=500000)
    with db.transaction(True) as store:
        with pytest.raises(Problem) as exc_info:
            create_task(store, "acct-1", custom_policy, deadline=base)
        assert exc_info.value.code == "timeout"

        created = create_task(
            store,
            "acct-1",
            custom_policy,
            template_id="tpl-1",
            deadline=override_deadline,
            at=base,
            message="auto_schedule",
        )
        assert created.deadline == override_deadline
        assert created.policy.max_wait_seconds == 91
        assert custom_policy.max_wait_seconds == 600  # deep-copied, not mutated
        assert created.template_id == "tpl-1"
        _, logs = store.logs_for_resource(created.id, limit=5, offset=0)
        assert logs[0].message == "auto_schedule"


def test_control_task_pause_resume_cancel_and_timeout(tmp_path, monkeypatch):
    clock = [datetime(2026, 6, 1, 12, 0, tzinfo=UTC)]
    monkeypatch.setattr(primitives, "now", lambda: clock[0])
    db = Database(tmp_path / "test.db")

    with db.transaction(True) as store:
        task = create_task(store, "acct-1")
        task.next_attempt_at = clock[0] + timedelta(seconds=30)
        store.save(task, True)

        paused = control_task(store, task, "pause")
        assert paused.status == "paused"

        with pytest.raises(Problem):
            control_task(store, paused, "pause")

        resumed_waiting = control_task(store, paused, "resume")
        assert resumed_waiting.status == "waiting"

        paused_again = control_task(store, resumed_waiting, "pause")
        clock[0] = clock[0] + timedelta(seconds=45)
        resumed_queued = control_task(store, paused_again, "resume")
        assert resumed_queued.status == "queued"

        store.save(CancelIntent(id=resumed_queued.id))
        cancelled = control_task(
            store, resumed_queued, "cancel", clear_cancel_intent=True
        )
        assert cancelled.status == "cancelled"
        assert store.get(CancelIntent, cancelled.id, False) is None

    with db.transaction(True) as store:
        expiring = create_task(
            store, "acct-1", deadline=clock[0] + timedelta(seconds=10)
        )
        store.save(CancelIntent(id=expiring.id))
        clock[0] = clock[0] + timedelta(seconds=10)
        timed_out = control_task(store, expiring, "pause", clear_cancel_intent=True)
        assert timed_out.status == "timed_out"
        assert timed_out.error == "timeout"
        assert store.get(CancelIntent, timed_out.id, False) is None


def test_warn_if_stopping_records_once_per_deadline(tmp_path):
    base = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    db = Database(tmp_path / "test.db")

    with db.transaction(True) as store:
        far_session = _make_session(stop_at=base + timedelta(minutes=10))
        assert warn_if_stopping(store, far_session, base) is False

        near_session = _make_session(
            stop_at=base + timedelta(minutes=10),
            claim_by=base + timedelta(minutes=4),
        )
        assert warn_if_stopping(store, near_session, base) is True
        assert warn_if_stopping(store, near_session, base) is False

        near_session.claim_by = base + timedelta(minutes=3)
        assert warn_if_stopping(store, near_session, base) is True

        events = [e for e in store.events_after(0) if e.type == "session.stopping"]
        assert len(events) == 2


def test_reserve_attempt_rotates_gpu_and_saves_attempt_record(tmp_path, monkeypatch):
    base = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    monkeypatch.setattr(primitives, "now", lambda: base)
    db = Database(tmp_path / "test.db")
    policy = Policy(priority=[Candidate(gpu=Gpu.T4), Candidate(gpu=Gpu.L4)])

    with db.transaction(True) as store:
        task = create_task(store, "acct-1", policy)
        task.error = "capacity_exhausted"
        first = reserve_attempt(store, task, base)
        assert first.attempts == 1
        assert first.current_gpu == Gpu.T4
        assert first.status == "requesting"
        assert first.error is None
        assert first.next_attempt_at is None
        rec1 = store.get(AttemptRecord, attempt_id(first))
        assert rec1.number == 1
        assert rec1.gpu == Gpu.T4
        assert rec1.started_at == base

        second = reserve_attempt(store, first, base + timedelta(seconds=5))
        assert second.attempts == 2
        assert second.current_gpu == Gpu.L4
        rec2 = store.get(AttemptRecord, attempt_id(second))
        assert rec2.number == 2
        assert rec2.gpu == Gpu.L4
        assert store.active(Task).id == second.id
