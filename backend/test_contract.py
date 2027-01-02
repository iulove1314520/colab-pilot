import json

import pytest
from cryptography.fernet import Fernet
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, FormatChecker
from openapi_spec_validator import validate

import contract as c
from main import create_app

TEST_TOKEN = "a1b2c3d4" * 4


def test_artifacts():
    validate(c.spec)
    for name, value in c.artifacts().items():
        assert json.loads((c.ROOT / name).read_text(encoding="utf8")) == value


def check(schema, value):
    Draft202012Validator(
        {"components": c.spec["components"], **schema}, format_checker=FormatChecker()
    ).validate(value)


def _response_schema(path: str, method: str, status: int) -> dict:
    op = c.paths[path][method.lower()]
    if str(status) == "200":
        return op["responses"]["200"]["content"]["application/json"]["schema"]
    return c.errors[str(status)]["content"]["application/json"]["schema"]


def _iter_api_routes(routes):
    for route in routes:
        if isinstance(route, APIRoute):
            yield route
        elif hasattr(route, "original_router"):
            yield from _iter_api_routes(route.original_router.routes)
        elif hasattr(route, "routes"):
            yield from _iter_api_routes(route.routes)


def _app_http_routes(app) -> tuple[set[tuple[str, str]], set[tuple[str, str]]]:
    all_routes: set[tuple[str, str]] = set()
    implemented_routes: set[tuple[str, str]] = set()
    for route in _iter_api_routes(app.routes):
        for method in route.methods:
            lower = method.lower()
            if lower in {"head", "options"}:
                continue
            key = (route.path, lower)
            all_routes.add(key)
            if getattr(route.endpoint, "__name__", None) != "unsupported":
                implemented_routes.add(key)
    return all_routes, implemented_routes


def _spec_http_routes() -> set[tuple[str, str]]:
    return {
        (path, method.lower())
        for path, methods in c.paths.items()
        for method in methods
    }


def _make_app(mode: str, tmp_path, monkeypatch):
    if mode == "colab":
        key = tmp_path / "pilot.key"
        if not key.exists():
            key.write_bytes(Fernet.generate_key())
        monkeypatch.setenv("PILOT_KEY_FILE", str(key))
    return create_app(TEST_TOKEN, mode=mode, data_dir=tmp_path / mode, run_worker=False)


def _request_and_validate(
    client: TestClient,
    method: str,
    spec_path: str,
    actual_path: str | None = None,
    *,
    json_body=None,
    expected_status: int = 200,
    idem_key: str | None = None,
):
    headers = {}
    if idem_key is not None:
        headers["Idempotency-Key"] = idem_key
    res = client.request(
        method,
        actual_path or spec_path,
        json=json_body,
        headers=headers,
    )
    assert res.status_code == expected_status, (
        f"{method.upper()} {actual_path or spec_path} returned {res.status_code}: {res.text}"
    )
    payload = res.json()
    check(_response_schema(spec_path, method, res.status_code), payload)
    return payload


def test_examples():
    for path, methods in c.paths.items():
        assert path.startswith("/api/v1/")
        for method, op in methods.items():
            if method != "get" and not path.startswith(
                ("/api/v1/auth/session", "/api/v1/auth/passkey")
            ):
                assert any(
                    p["name"] == "Idempotency-Key" and p["required"]
                    for p in op["parameters"]
                )
            for section in [
                op["responses"]["200"],
                op.get("requestBody"),
                *c.errors.values(),
            ]:
                if section:
                    media = section["content"]["application/json"]
                    check(media["schema"], media["example"])
    check(c.ref("Event"), c.artifacts()["examples/event.json"])


@pytest.mark.parametrize("mode", ["mock", "colab"])
def test_live_fastapi_route_parity(mode, tmp_path, monkeypatch):
    app = _make_app(mode, tmp_path, monkeypatch)
    app_routes, implemented_routes = _app_http_routes(app)
    spec_routes = _spec_http_routes()

    assert implemented_routes, f"Expected implemented HTTP routes in {mode} mode"
    undocumented_implemented = sorted(implemented_routes - spec_routes)
    assert not undocumented_implemented, (
        f"Implemented FastAPI routes missing from contracts/openapi.json in {mode} mode: "
        f"{undocumented_implemented}"
    )

    extra_in_app = sorted(app_routes - spec_routes)
    missing_from_app = sorted(spec_routes - app_routes)
    assert not extra_in_app, (
        f"Undocumented FastAPI routes in {mode} mode: {extra_in_app}"
    )
    assert not missing_from_app, (
        f"OpenAPI routes missing from FastAPI app in {mode} mode: {missing_from_app}"
    )


def test_live_mock_mode_responses_match_openapi_schemas(tmp_path, monkeypatch):
    app = _make_app("mock", tmp_path, monkeypatch)
    with TestClient(app, headers={"Authorization": "Bearer " + TEST_TOKEN}) as client:
        for path in [
            "/api/v1/system/health",
            "/api/v1/dashboard",
            "/api/v1/settings",
            "/api/v1/scheduler/schedule",
            "/api/v1/telegram",
            "/api/v1/plugins/schemas",
            "/api/v1/accounts",
            "/api/v1/gpus",
            "/api/v1/scheduler/tasks",
            "/api/v1/sessions",
            "/api/v1/templates",
            "/api/v1/deployments",
            "/api/v1/history",
            "/api/v1/analytics",
            "/api/v1/auth/session",
            "/api/v1/auth/passkeys",
        ]:
            _request_and_validate(client, "get", path)

        accounts = _request_and_validate(client, "get", "/api/v1/accounts")
        account_id = accounts["items"][0]["id"]
        _request_and_validate(
            client, "get", "/api/v1/accounts/{id}", f"/api/v1/accounts/{account_id}"
        )

        settings_data = _request_and_validate(client, "get", "/api/v1/settings")
        _request_and_validate(
            client,
            "put",
            "/api/v1/settings",
            json_body=settings_data,
            idem_key="contract-settings-put-0001",
        )

        _request_and_validate(
            client,
            "put",
            "/api/v1/scheduler/schedule",
            json_body={
                "enabled": True,
                "timezone": "Asia/Taipei",
                "start_time": "02:00",
                "end_time": "08:00",
                "weekdays": [1, 2, 3, 4, 5],
                "policy": None,
                "template_id": None,
            },
            idem_key="contract-autosched-put-0001",
        )

        _request_and_validate(
            client,
            "post",
            "/api/v1/scheduler/preflight",
            json_body={"account_id": account_id},
            idem_key="contract-preflight-post-0001",
        )

        task = _request_and_validate(
            client,
            "post",
            "/api/v1/scheduler/tasks",
            json_body={"account_id": account_id},
            idem_key="contract-task-create-0001",
        )
        task_id = task["id"]
        _request_and_validate(
            client,
            "get",
            "/api/v1/scheduler/tasks/{id}",
            f"/api/v1/scheduler/tasks/{task_id}",
        )
        _request_and_validate(
            client,
            "get",
            "/api/v1/scheduler/tasks/{id}/logs",
            f"/api/v1/scheduler/tasks/{task_id}/logs",
        )
        _request_and_validate(
            client,
            "get",
            "/api/v1/scheduler/tasks/{id}/attempts",
            f"/api/v1/scheduler/tasks/{task_id}/attempts",
        )
        _request_and_validate(
            client,
            "post",
            "/api/v1/scheduler/tasks/{id}/pause",
            f"/api/v1/scheduler/tasks/{task_id}/pause",
            idem_key="contract-task-pause-0001",
        )
        _request_and_validate(
            client,
            "post",
            "/api/v1/scheduler/tasks/{id}/resume",
            f"/api/v1/scheduler/tasks/{task_id}/resume",
            idem_key="contract-task-resume-0001",
        )
        _request_and_validate(
            client,
            "post",
            "/api/v1/scheduler/tasks/{id}/adjust-wait",
            f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
            json_body={"value": "1h"},
            idem_key="contract-task-adjust-wait-0001",
        )
        _request_and_validate(
            client,
            "post",
            "/api/v1/scheduler/tasks/{id}/cancel",
            f"/api/v1/scheduler/tasks/{task_id}/cancel",
            idem_key="contract-task-cancel-0001",
        )

        tpl = _request_and_validate(
            client,
            "post",
            "/api/v1/templates",
            json_body={
                "name": "Contract Clean",
                "kind": "clean",
                "parameters": {},
                "plugin": None,
            },
            idem_key="contract-tpl-create-0001",
        )
        tpl_id = tpl["id"]
        _request_and_validate(
            client, "get", "/api/v1/templates/{id}", f"/api/v1/templates/{tpl_id}"
        )
        _request_and_validate(
            client,
            "get",
            "/api/v1/templates/{id}/export",
            f"/api/v1/templates/{tpl_id}/export",
        )
        _request_and_validate(
            client,
            "get",
            "/api/v1/templates/{id}/plan",
            f"/api/v1/templates/{tpl_id}/plan",
        )
        _request_and_validate(
            client,
            "delete",
            "/api/v1/templates/{id}",
            f"/api/v1/templates/{tpl_id}",
            idem_key="contract-tpl-delete-0001",
        )

        _request_and_validate(
            client,
            "post",
            "/api/v1/auth/session/login",
            json_body={"token": TEST_TOKEN},
        )
        _request_and_validate(client, "post", "/api/v1/auth/session/logout")


def test_live_colab_mode_responses_match_openapi_schemas(tmp_path, monkeypatch):
    app = _make_app("colab", tmp_path, monkeypatch)
    with TestClient(app, headers={"Authorization": "Bearer " + TEST_TOKEN}) as client:
        for path in [
            "/api/v1/system/health",
            "/api/v1/dashboard",
            "/api/v1/settings",
            "/api/v1/scheduler/schedule",
            "/api/v1/telegram",
            "/api/v1/plugins/schemas",
            "/api/v1/accounts",
            "/api/v1/gpus",
            "/api/v1/scheduler/tasks",
            "/api/v1/sessions",
            "/api/v1/templates",
            "/api/v1/deployments",
            "/api/v1/history",
            "/api/v1/analytics",
            "/api/v1/auth/session",
            "/api/v1/auth/passkeys",
        ]:
            _request_and_validate(client, "get", path)

        _request_and_validate(
            client,
            "put",
            "/api/v1/scheduler/schedule",
            json_body={
                "enabled": False,
                "timezone": "UTC",
                "start_time": "02:00",
                "end_time": "08:00",
                "weekdays": [1, 2, 3, 4, 5, 6, 7],
                "policy": None,
                "template_id": None,
            },
            idem_key="contract-colab-sched-0001",
        )
        _request_and_validate(
            client,
            "get",
            "/api/v1/deployments/last",
            expected_status=404,
        )


@pytest.mark.parametrize(
    ("mode", "allow_env", "expected"),
    [
        ("mock", None, False),
        ("mock", "1", False),
        ("colab", None, False),
        ("colab", "false", False),
        ("colab", "1", True),
        ("colab", "true", True),
    ],
)
def test_health_exposes_colab_allow_allocate(
    mode, allow_env, expected, tmp_path, monkeypatch
):
    if allow_env is None:
        monkeypatch.delenv("PILOT_COLAB_ALLOW_ALLOCATE", raising=False)
    else:
        monkeypatch.setenv("PILOT_COLAB_ALLOW_ALLOCATE", allow_env)
    app = _make_app(mode, tmp_path, monkeypatch)
    with TestClient(app, headers={"Authorization": "Bearer " + TEST_TOKEN}) as client:
        health = _request_and_validate(client, "get", "/api/v1/system/health")
        assert health["provider"] == mode
        assert health["colab_allow_allocate"] is expected
        dashboard = _request_and_validate(client, "get", "/api/v1/dashboard")
        assert dashboard["health"]["colab_allow_allocate"] is expected
