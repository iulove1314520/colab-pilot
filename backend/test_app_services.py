"""Pure unit tests for settings validation and dashboard assembly without FastAPI."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

import app_routes
import telemetry
from models import (
    Account,
    Deployment,
    Gpu,
    Health,
    Metrics,
    Rate,
    Session,
    Settings,
    Task,
    TemplateInput,
)
from primitives import Problem


def _sample_metrics() -> Metrics:
    return Metrics(
        source="mock",
        sampled_at=None,
        gpu_name="Tesla T4",
        vram_total_mib=15360,
        vram_used_mib=1024,
        gpu_percent=10.0,
        cpu_percent=5.0,
        memory_percent=20.0,
        disk_percent=30.0,
    )


def _sample_session(*, status="active", account_id="mock", started_at=None) -> Session:
    at = started_at or datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    return Session(
        id="sess_1",
        task_id="task_1",
        account_id=account_id,
        ownership="pilot",
        status=status,
        gpu=Gpu.T4,
        region="us-central1",
        metrics=_sample_metrics(),
        rate=Rate(source="estimated", cu_per_hour=10, observed_at=at),
        started_at=at,
        claim_by=at + timedelta(minutes=15),
        stop_at=at + timedelta(hours=2),
        ended_at=None,
        uptime_seconds=0,
        estimated_cu=0,
        watchdog="armed",
        access="unavailable",
    )


def _sample_task() -> Task:
    at = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    return Task(
        id="task_1",
        account_id="mock",
        policy=Settings().policy,
        template_id=None,
        status="queued",
        created_at=at,
        deadline=at + timedelta(hours=1),
        next_attempt_at=None,
        attempts=0,
        current_gpu=None,
        session_id=None,
        error=None,
        finished_at=None,
    )


def test_only_raised_session_cu_rules():
    current = Settings()
    raised = current.model_copy(update={"max_session_cu": current.max_session_cu + 10})
    lowered = current.model_copy(update={"max_session_cu": current.max_session_cu - 1})
    other_change = current.model_copy(
        update={
            "max_session_cu": current.max_session_cu + 10,
            "reserve_cu": current.reserve_cu + 1,
        }
    )

    active_session = _sample_session(status="active")
    unclaimed_session = _sample_session(status="unclaimed")
    active_task = _sample_task()

    assert (
        app_routes.only_raised_session_cu(
            current,
            raised,
            active_task=None,
            active_session=active_session,
        )
        is True
    )
    assert (
        app_routes.only_raised_session_cu(
            current,
            lowered,
            active_task=None,
            active_session=active_session,
        )
        is False
    )
    assert (
        app_routes.only_raised_session_cu(
            current,
            other_change,
            active_task=None,
            active_session=active_session,
        )
        is False
    )
    assert (
        app_routes.only_raised_session_cu(
            current,
            raised,
            active_task=active_task,
            active_session=active_session,
        )
        is False
    )
    assert (
        app_routes.only_raised_session_cu(
            current,
            raised,
            active_task=None,
            active_session=unclaimed_session,
        )
        is False
    )


def test_validate_settings_update_accepts_idle_and_raised_cu_and_rejects_conflicts():
    current = Settings()
    raised = current.model_copy(update={"max_session_cu": current.max_session_cu + 5})
    changed_reserve = current.model_copy(update={"reserve_cu": current.reserve_cu + 5})
    active_session = _sample_session(status="active")

    # Idle: any valid settings update is allowed.
    app_routes.validate_settings_update(
        current,
        changed_reserve,
        active_task=None,
        active_session=None,
    )

    # Active session: raising only max_session_cu is allowed.
    app_routes.validate_settings_update(
        current,
        raised,
        active_task=None,
        active_session=active_session,
    )

    # Active session: modifying any other field raises 409 conflict.
    with pytest.raises(Problem) as exc_info:
        app_routes.validate_settings_update(
            current,
            changed_reserve,
            active_task=None,
            active_session=active_session,
        )
    assert exc_info.value.status == 409


def test_build_health_ok_and_degraded():
    running = SimpleNamespace(done=lambda: False)
    stopped = SimpleNamespace(done=lambda: True)

    ok = app_routes.build_health("mock", job=running, polling=None)
    assert ok.status == "ok"
    assert ok.provider == "mock"
    assert ok.colab_allow_allocate is False

    degraded = app_routes.build_health("colab", job=running, polling=stopped)
    assert degraded.status == "degraded"
    assert degraded.provider == "colab"
    assert degraded.colab_allow_allocate is False

    live_colab = app_routes.build_health(
        "colab", job=running, polling=None, colab_allow_allocate=True
    )
    assert live_colab.status == "ok"
    assert live_colab.provider == "colab"
    assert live_colab.colab_allow_allocate is True

    mock_ignores_flag = app_routes.build_health(
        "mock", job=running, polling=None, colab_allow_allocate=True
    )
    assert mock_ignores_flag.colab_allow_allocate is False


def test_assemble_dashboard_disabled_mock_and_colab_telemetry(monkeypatch):
    health = Health(status="ok", version="0.9.0", provider="disabled")
    empty = app_routes.assemble_dashboard(health=health)
    assert empty.account is None
    assert empty.task is None
    assert empty.session is None
    assert empty.last_deployment is None

    start = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    later = start + timedelta(minutes=30)
    mock_session = _sample_session(account_id="mock", started_at=start)
    account = Account(
        id="mock",
        email="demo@example.invalid",
        status="connected",
        balance_cu=100,
        rate=Rate(source="unavailable", cu_per_hour=None, observed_at=None),
        assignment_count=1,
        sampled_at=later,
    )
    dep = Deployment(
        id="dep_1",
        session_id="sess_1",
        template_id="tpl_1",
        configuration=TemplateInput(name="Clean", kind="clean"),
        status="succeeded",
        created_at=start,
        finished_at=later,
        error=None,
        stages=[],
    )

    mock_dash = app_routes.assemble_dashboard(
        health=Health(status="ok", version="0.9.0", provider="mock"),
        account=account,
        session=mock_session,
        last_deployment=dep,
        at=later,
        enrich_telemetry=False,
    )
    assert mock_dash.session is not None
    assert mock_dash.session.uptime_seconds == 1800
    assert mock_dash.session.estimated_cu == pytest.approx(5.0)
    assert mock_dash.last_deployment.id == "dep_1"

    enriched_calls = []

    def fake_enrich(sess):
        enriched_calls.append(sess.id)
        return sess.model_copy(
            update={
                "metrics": sess.metrics.model_copy(update={"gpu_name": "Enriched T4"})
            }
        )

    monkeypatch.setattr(telemetry, "enrich", fake_enrich)
    colab_session = _sample_session(account_id="colab_acct", started_at=start)
    colab_dash = app_routes.assemble_dashboard(
        health=Health(status="ok", version="0.9.0", provider="colab"),
        account=account,
        session=colab_session,
        at=later,
        enrich_telemetry=True,
    )
    assert enriched_calls == ["sess_1"]
    assert colab_dash.session.metrics.gpu_name == "Enriched T4"
    assert colab_dash.session.uptime_seconds == 1800
