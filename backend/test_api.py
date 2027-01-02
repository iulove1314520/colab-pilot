from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from auth_schemas import PUBLIC_AUTH_PATHS
from contract import paths
from main import create_app
from models import (
    Candidate,
    Deployment,
    DeploymentState,
    Gpu,
    Kind,
    Metrics,
    Policy,
    Rate,
    Session,
    Task,
    TemplateInput,
)
from storage import Store
from test_contract import check

TEST_TOKEN = "a1b2c3d4" * 4


def test_fail_closed():
    with pytest.raises(ValueError):
        create_app("")
    with pytest.raises(ValueError):
        create_app("a" * 32, mode="disabled")
    with TestClient(create_app(TEST_TOKEN, mode="disabled")) as client:
        for path in paths:
            if path in PUBLIC_AUTH_PATHS:
                continue
            res = client.get(path.replace("{id}", "demo"))
            assert res.status_code == 401
            assert res.json()["request_id"] == res.headers["X-Request-ID"]


def test_disabled_mode():
    with TestClient(
        create_app(TEST_TOKEN, mode="disabled"),
        headers={"Authorization": "Bearer " + TEST_TOKEN},
    ) as client:
        assert client.post("/api/v1/scheduler/tasks").status_code == 400
        seen = set()
        for path, methods in paths.items():
            for method, op in methods.items():
                res = client.request(
                    method,
                    path.replace("{id}", "demo"),
                    headers={"Idempotency-Key": "x" * 16},
                )
                rid = res.headers["X-Request-ID"]
                assert rid not in seen
                seen.add(rid)
                if "requestBody" in op and path.startswith(
                    ("/api/v1/auth/passkey", "/api/v1/auth/session")
                ):
                    assert res.status_code == 422
                elif res.status_code == 200:
                    check(
                        op["responses"]["200"]["content"]["application/json"]["schema"],
                        res.json(),
                    )
                else:
                    assert (
                        res.status_code == 501 and res.json()["code"] == "unsupported"
                    )
        assert client.get("/api/v1/system/health").json()["provider"] == "disabled"


def test_query_dependency_direct_instantiation_defaults():
    from api_common import AnalyticsPage, Page, Period

    page = Page()
    assert page.limit == 20
    assert isinstance(page.limit, int)
    assert page.offset == 0
    assert isinstance(page.offset, int)
    assert page(list(range(25))) == {"total": 25, "items": list(range(20))}

    analytics_page = AnalyticsPage()
    assert analytics_page.limit == 20
    assert isinstance(analytics_page.limit, int)
    assert analytics_page.offset == 0
    assert isinstance(analytics_page.offset, int)

    period = Period()
    assert period.start is None
    assert period.end is None


def test_query_validation_bounds_and_aliases(tmp_path):
    token = TEST_TOKEN
    app = create_app(token, mode="mock", data_dir=tmp_path / "mock", run_worker=False)
    with TestClient(app, headers={"Authorization": "Bearer " + token}) as client:
        # Page bounds: limit in [1, 100], offset >= 0
        assert client.get("/api/v1/history?limit=1&offset=0").status_code == 200
        assert client.get("/api/v1/history?limit=100").status_code == 200
        assert client.get("/api/v1/history?limit=0").status_code == 422
        assert client.get("/api/v1/history?limit=101").status_code == 422
        assert client.get("/api/v1/history?offset=-1").status_code == 422

        # Period alias ("from") and range validation
        assert (
            client.get(
                "/api/v1/history?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z"
            ).status_code
            == 200
        )
        assert (
            client.get(
                "/api/v1/history?from=2026-01-02T00:00:00Z&to=2026-01-01T00:00:00Z"
            ).status_code
            == 422
        )

        # AnalyticsPage bounds (limit in [1, 168], offset >= 0) and timezone length [1, 64]
        assert client.get("/api/v1/analytics?limit=168&offset=0").status_code == 200
        assert client.get("/api/v1/analytics?limit=0").status_code == 422
        assert client.get("/api/v1/analytics?limit=169").status_code == 422
        assert client.get("/api/v1/analytics?offset=-1").status_code == 422
        assert client.get("/api/v1/analytics?timezone=").status_code == 422
        assert client.get("/api/v1/analytics?timezone=" + "A" * 65).status_code == 422


@contextmanager
def _capture_non_tx_queries(engine):
    statements: list[str] = []

    def before_cursor_execute(_conn, _cursor, statement, _params, _context, _many):
        upper = statement.lstrip().upper()
        if not upper.startswith(
            ("BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE")
        ):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", before_cursor_execute)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", before_cursor_execute)


def _seed_history_entry(
    store,
    index: int,
    *,
    gpu: Gpu,
    status: str,
    created_at: datetime,
    session_id: str | None = None,
    save_session: bool = True,
):
    finished_at = created_at + timedelta(seconds=30)
    task = Task(
        id=f"t-{index:03d}",
        account_id="mock",
        policy=Policy(priority=[Candidate(gpu=gpu)]),
        template_id=None,
        status=status,
        created_at=created_at,
        deadline=created_at + timedelta(hours=1),
        next_attempt_at=None,
        attempts=1,
        current_gpu=gpu,
        session_id=session_id,
        error="timeout" if status == "failed" else None,
        finished_at=finished_at,
    )
    store.save(task)
    if session_id and save_session:
        store.save(
            Session(
                id=session_id,
                account_id="mock",
                task_id=task.id,
                ownership="pilot",
                status="active",
                gpu=gpu,
                region=None,
                metrics=Metrics(
                    source="mock",
                    sampled_at=finished_at,
                    gpu_name=f"Mock {gpu}",
                    vram_total_mib=15000,
                    vram_used_mib=None,
                    gpu_percent=None,
                    cpu_percent=None,
                    memory_percent=None,
                    disk_percent=None,
                ),
                rate=Rate(source="estimated", cu_per_hour=10, observed_at=finished_at),
                estimated_cu=0,
                started_at=finished_at,
                uptime_seconds=0,
                claim_by=None,
                stop_at=finished_at + timedelta(hours=2),
                ended_at=None,
                watchdog="unavailable",
                access="unavailable",
            )
        )


def test_history_paginates_before_batch_loading_sessions_query_count(tmp_path):
    token = TEST_TOKEN
    app = create_app(token, mode="mock", data_dir=tmp_path / "mock", run_worker=False)
    base = datetime(2026, 12, 30, 0, 0, 0, tzinfo=UTC)

    with app.state.db.transaction(True) as store:
        for i in range(60):
            gpu = Gpu.G4 if i % 2 == 0 else Gpu.T4
            status = "failed" if 50 <= i < 55 else "succeeded"
            session_id = None if status == "failed" else f"s-{i:03d}"
            _seed_history_entry(
                store,
                i,
                gpu=gpu,
                status=status,
                created_at=base + timedelta(minutes=i),
                session_id=session_id,
            )

    with TestClient(app, headers={"Authorization": "Bearer " + token}) as client:
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/history?limit=20")
        assert res.status_code == 200
        assert len(queries) <= 2
        body = res.json()
        assert body["total"] == 60
        assert [item["task"]["id"] for item in body["items"]] == [
            f"t-{i:03d}" for i in range(59, 39, -1)
        ]
        first = body["items"][0]
        assert first["session"]["id"] == "s-059"
        assert first["session"]["uptime_seconds"] > 0
        assert first["session"]["estimated_cu"] > 0
        assert first["measured_cu"] is None
        assert first["wait_seconds"] == 30

        expected_g4 = [
            f"t-{i:03d}" for i in range(59, -1, -1) if i % 2 == 0 and not (50 <= i < 55)
        ]
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get(
                "/api/v1/history?gpu=G4&status=succeeded&limit=10&offset=5"
            )
        assert res.status_code == 200
        assert len(queries) <= 2
        filtered = res.json()
        assert filtered["total"] == len(expected_g4)
        assert [item["task"]["id"] for item in filtered["items"]] == expected_g4[5:15]

        start_iso = (base + timedelta(minutes=10)).isoformat().replace("+00:00", "Z")
        end_iso = (base + timedelta(minutes=20)).isoformat().replace("+00:00", "Z")
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get(f"/api/v1/history?from={start_iso}&to={end_iso}&limit=5")
        assert res.status_code == 200
        assert len(queries) <= 2
        windowed = res.json()
        assert windowed["total"] == 10
        assert [item["task"]["id"] for item in windowed["items"]] == [
            f"t-{i:03d}" for i in range(19, 14, -1)
        ]

        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/history?status=failed&limit=20")
        assert res.status_code == 200
        assert len(queries) == 1
        assert res.json()["total"] == 5

        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/history?limit=20&offset=200")
        assert res.status_code == 200
        assert len(queries) == 1
        assert res.json() == {"total": 60, "items": []}


def test_history_missing_session_returns_404_only_when_on_requested_page(tmp_path):
    token = TEST_TOKEN
    app = create_app(token, mode="mock", data_dir=tmp_path / "mock", run_worker=False)
    base = datetime(2026, 12, 30, 0, 0, 0, tzinfo=UTC)

    with app.state.db.transaction(True) as store:
        _seed_history_entry(
            store,
            0,
            gpu=Gpu.T4,
            status="succeeded",
            created_at=base,
            session_id="missing-session",
            save_session=False,
        )
        for i in range(1, 5):
            _seed_history_entry(
                store,
                i,
                gpu=Gpu.T4,
                status="succeeded",
                created_at=base + timedelta(minutes=i),
                session_id=f"s-{i:03d}",
            )

    with TestClient(app, headers={"Authorization": "Bearer " + token}) as client:
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/history?limit=2&offset=0")
        assert res.status_code == 200
        assert len(queries) <= 2
        assert res.json()["total"] == 5
        assert [item["task"]["id"] for item in res.json()["items"]] == [
            "t-004",
            "t-003",
        ]

        missing_res = client.get("/api/v1/history?limit=2&offset=4")
        assert missing_res.status_code == 404
        assert missing_res.json()["code"] == "not_found"


def test_history_and_scheduler_tasks_500_row_bounded_deserialization(
    tmp_path, monkeypatch
):
    token = TEST_TOKEN
    app = create_app(token, mode="mock", data_dir=tmp_path / "mock", run_worker=False)
    base = datetime(2026, 12, 20, 0, 0, 0, tzinfo=UTC)

    with app.state.db.transaction(True) as store:
        for i in range(500):
            gpu = Gpu.G4 if i % 2 == 0 else Gpu.T4
            status = "failed" if i % 10 == 0 else "succeeded"
            session_id = None if status == "failed" else f"s-{i:03d}"
            _seed_history_entry(
                store,
                i,
                gpu=gpu,
                status=status,
                created_at=base + timedelta(minutes=i),
                session_id=session_id,
            )

    orig_all = Store.all

    def guarded_all(self, model):
        if model is Task:
            raise AssertionError("store.all(Task) must not be called")
        return orig_all(self, model)

    orig_validate = Task.model_validate_json
    task_deserializations = 0

    def counting_validate(raw, *args, **kwargs):
        nonlocal task_deserializations
        task_deserializations += 1
        return orig_validate(raw, *args, **kwargs)

    monkeypatch.setattr(Store, "all", guarded_all)
    monkeypatch.setattr(Task, "model_validate_json", counting_validate)

    with TestClient(app, headers={"Authorization": "Bearer " + token}) as client:
        task_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/history?limit=20")
        assert res.status_code == 200
        assert len(queries) <= 2
        assert task_deserializations <= 20
        body = res.json()
        assert body["total"] == 500
        assert [item["task"]["id"] for item in body["items"]] == [
            f"t-{i:03d}" for i in range(499, 479, -1)
        ]

        task_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/history?limit=20&offset=600")
        assert res.status_code == 200
        assert len(queries) == 1
        assert task_deserializations == 0
        assert res.json() == {"total": 500, "items": []}

        task_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/scheduler/tasks?limit=20")
        assert res.status_code == 200
        assert len(queries) == 1
        assert task_deserializations <= 20
        tasks_body = res.json()
        assert tasks_body["total"] == 500
        assert [item["id"] for item in tasks_body["items"]] == [
            f"t-{i:03d}" for i in range(499, 479, -1)
        ]

        task_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/scheduler/tasks?status=failed&limit=10&offset=5")
        assert res.status_code == 200
        assert len(queries) == 1
        assert task_deserializations <= 10
        failed_ids = [f"t-{i:03d}" for i in range(490, -1, -10)]
        assert res.json()["total"] == 50
        assert [item["id"] for item in res.json()["items"]] == failed_ids[5:15]

        task_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/scheduler/tasks?limit=20&offset=600")
        assert res.status_code == 200
        assert len(queries) == 1
        assert task_deserializations == 0
        assert res.json() == {"total": 500, "items": []}


def test_sessions_and_deployments_500_row_bounded_deserialization(
    tmp_path, monkeypatch
):
    token = TEST_TOKEN
    app = create_app(token, mode="mock", data_dir=tmp_path / "mock", run_worker=False)
    base = datetime(2026, 12, 20, 0, 0, 0, tzinfo=UTC)

    with app.state.db.transaction(True) as store:
        for i in range(500):
            started = base + timedelta(minutes=i)
            ended = started + timedelta(minutes=5) if i % 5 != 0 else None
            store.save(
                Session(
                    id=f"s-{i:03d}",
                    account_id="mock",
                    task_id=f"t-{i:03d}",
                    ownership="pilot",
                    status="released" if ended else "active",
                    gpu=Gpu.T4,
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
                    rate=Rate(source="estimated", cu_per_hour=1.5, observed_at=started),
                    estimated_cu=None,
                    started_at=started,
                    uptime_seconds=300 if ended else 0,
                    claim_by=None,
                    stop_at=None,
                    ended_at=ended,
                    watchdog="unavailable",
                    access="unavailable",
                )
            )
            dep_status = (
                DeploymentState.FAILED if i % 10 == 0 else DeploymentState.SUCCEEDED
            )
            store.save(
                Deployment(
                    id=f"d-{i:03d}",
                    session_id=f"s-{i % 25:03d}",
                    template_id="tpl-1",
                    configuration=TemplateInput(name=f"tpl-{i}", kind=Kind.CLEAN),
                    status=dep_status,
                    created_at=started,
                    finished_at=started + timedelta(seconds=10),
                    error="timeout" if dep_status == DeploymentState.FAILED else None,
                )
            )

    orig_all = Store.all

    def guarded_all(self, model):
        if model in (Session, Deployment):
            raise AssertionError(f"store.all({model.__name__}) must not be called")
        return orig_all(self, model)

    orig_sess_validate = Session.model_validate_json
    orig_dep_validate = Deployment.model_validate_json
    sess_deserializations = 0
    dep_deserializations = 0

    def count_sess(raw, *args, **kwargs):
        nonlocal sess_deserializations
        sess_deserializations += 1
        return orig_sess_validate(raw, *args, **kwargs)

    def count_dep(raw, *args, **kwargs):
        nonlocal dep_deserializations
        dep_deserializations += 1
        return orig_dep_validate(raw, *args, **kwargs)

    monkeypatch.setattr(Store, "all", guarded_all)
    monkeypatch.setattr(Session, "model_validate_json", count_sess)
    monkeypatch.setattr(Deployment, "model_validate_json", count_dep)

    with TestClient(app, headers={"Authorization": "Bearer " + token}) as client:
        sess_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/sessions?limit=20")
        assert res.status_code == 200
        assert len(queries) == 1
        assert sess_deserializations <= 20
        body = res.json()
        assert body["total"] == 500
        assert [item["id"] for item in body["items"]] == [
            f"s-{i:03d}" for i in range(499, 479, -1)
        ]

        sess_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/sessions?status=active&limit=10&offset=5")
        assert res.status_code == 200
        assert len(queries) == 1
        assert sess_deserializations <= 10
        active_ids = [f"s-{i:03d}" for i in range(495, -1, -5)]
        assert res.json()["total"] == 100
        assert [item["id"] for item in res.json()["items"]] == active_ids[5:15]

        sess_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/sessions?limit=20&offset=600")
        assert res.status_code == 200
        assert len(queries) == 1
        assert sess_deserializations == 0
        assert res.json() == {"total": 500, "items": []}

        dep_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/deployments?limit=20")
        assert res.status_code == 200
        assert len(queries) == 1
        assert dep_deserializations <= 20
        dep_body = res.json()
        assert dep_body["total"] == 500
        assert [item["id"] for item in dep_body["items"]] == [
            f"d-{i:03d}" for i in range(499, 479, -1)
        ]

        dep_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get(
                "/api/v1/deployments?status=failed&session_id=s-000&limit=10&offset=1"
            )
        assert res.status_code == 200
        assert len(queries) == 1
        assert dep_deserializations <= 10
        matching = [
            f"d-{i:03d}" for i in range(499, -1, -1) if i % 10 == 0 and i % 25 == 0
        ]
        assert res.json()["total"] == len(matching)
        assert [item["id"] for item in res.json()["items"]] == matching[1:11]

        dep_deserializations = 0
        with _capture_non_tx_queries(app.state.db.engine) as queries:
            res = client.get("/api/v1/deployments?limit=20&offset=600")
        assert res.status_code == 200
        assert len(queries) == 1
        assert dep_deserializations == 0
        assert res.json() == {"total": 500, "items": []}
