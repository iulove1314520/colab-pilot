import json
from types import UnionType
from typing import Union, get_args, get_origin

import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from fastapi.routing import APIRoute, APIWebSocketRoute
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, FormatChecker, ValidationError
from openapi_spec_validator import validate
from pydantic import BaseModel, TypeAdapter

import contract as c
import stream
import ws_contract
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


def _collect_dependant_params(dependant):
    query_params = list(dependant.query_params)
    body_params = list(dependant.body_params)
    for sub in dependant.dependencies:
        sub_query, sub_body = _collect_dependant_params(sub)
        query_params.extend(sub_query)
        body_params.extend(sub_body)
    return query_params, body_params


def _unwrap_optional_annotation(annotation):
    origin = get_origin(annotation)
    if origin in (Union, UnionType):
        non_none = [arg for arg in get_args(annotation) if arg is not type(None)]
        if len(non_none) == 1:
            return non_none[0]
    return annotation


def _resolve_spec_schema(schema: dict) -> dict:
    if "$ref" in schema:
        name = schema["$ref"].split("/")[-1]
        return c.spec["components"]["schemas"][name]
    return schema


def _assert_route_contract_parity(
    route: APIRoute, method: str, spec_op: dict, *, mode: str
) -> None:
    query_params, body_params = _collect_dependant_params(route.dependant)
    app_query = {p.alias: bool(p.field_info.is_required()) for p in query_params}
    spec_query = {
        p["name"]: bool(p.get("required", False))
        for p in spec_op.get("parameters", [])
        if p.get("in") == "query"
    }
    assert app_query == spec_query, (
        f"Query parameter mismatch for {method.upper()} {route.path} in {mode} mode: "
        f"app={app_query} != spec={spec_query}"
    )

    spec_body = spec_op.get("requestBody")
    assert len(body_params) <= 1, (
        f"Expected at most one body model for {method.upper()} {route.path}, got {len(body_params)}"
    )
    assert bool(body_params) == bool(spec_body), (
        f"Request body presence mismatch for {method.upper()} {route.path} in {mode} mode: "
        f"app={bool(body_params)} != spec={bool(spec_body)}"
    )
    if not body_params:
        return

    body_param = body_params[0]
    assert bool(body_param.field_info.is_required()) == bool(
        spec_body.get("required", False)
    ), (
        f"Request body required mismatch for {method.upper()} {route.path} in {mode} mode: "
        f"app={body_param.field_info.is_required()} != spec={spec_body.get('required', False)}"
    )
    body_type = _unwrap_optional_annotation(body_param.field_info.annotation)
    app_schema = TypeAdapter(body_type).json_schema(
        ref_template="#/components/schemas/{model}"
    )
    app_schema.pop("$defs", None)
    spec_schema = _resolve_spec_schema(
        spec_body["content"]["application/json"]["schema"]
    )
    assert app_schema == spec_schema, (
        f"Request body schema mismatch for {method.upper()} {route.path} in {mode} mode"
    )


def _app_http_routes(
    app,
) -> tuple[set[tuple[str, str]], set[tuple[str, str]], dict[tuple[str, str], APIRoute]]:
    all_routes: set[tuple[str, str]] = set()
    implemented_routes: set[tuple[str, str]] = set()
    implemented_map: dict[tuple[str, str], APIRoute] = {}
    for route in _iter_api_routes(app.routes):
        for method in route.methods:
            lower = method.lower()
            if lower in {"head", "options"}:
                continue
            key = (route.path, lower)
            all_routes.add(key)
            if getattr(route.endpoint, "__name__", None) != "unsupported":
                implemented_routes.add(key)
                implemented_map[key] = route
    return all_routes, implemented_routes, implemented_map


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


@pytest.mark.parametrize(
    ("mode", "allow_allocate"),
    [("mock", False), ("colab", False), ("colab", True)],
)
def test_live_fastapi_route_parity(mode, allow_allocate, tmp_path, monkeypatch):
    if allow_allocate:
        monkeypatch.setenv("PILOT_COLAB_ALLOW_ALLOCATE", "1")
    else:
        monkeypatch.delenv("PILOT_COLAB_ALLOW_ALLOCATE", raising=False)
    app = _make_app(mode, tmp_path, monkeypatch)
    app_routes, implemented_routes, implemented_map = _app_http_routes(app)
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

    for (path, method), route in sorted(implemented_map.items()):
        _assert_route_contract_parity(route, method, c.paths[path][method], mode=mode)


def test_route_parity_detects_query_and_body_drift():
    class DriftedExtend(BaseModel):
        minutes: int
        extra_field: str = "drift"

    app = FastAPI()

    @app.get("/api/v1/gpus")
    def drifted_query_name(
        limit: int = 20, offset: int = 0, account: str | None = None
    ):
        return {"limit": limit, "offset": offset, "account": account}

    @app.get("/api/v1/accounts")
    def drifted_query_required(limit: int, offset: int = 0):
        return {"limit": limit, "offset": offset}

    @app.post("/api/v1/sessions/{id}/extend")
    def drifted_body(id: str, data: DriftedExtend):
        return {"id": id, "data": data}

    routes = {r.path: r for r in _iter_api_routes(app.routes)}
    with pytest.raises(AssertionError, match="Query parameter mismatch"):
        _assert_route_contract_parity(
            routes["/api/v1/gpus"], "get", c.paths["/api/v1/gpus"]["get"], mode="test"
        )
    with pytest.raises(AssertionError, match="Query parameter mismatch"):
        _assert_route_contract_parity(
            routes["/api/v1/accounts"],
            "get",
            c.paths["/api/v1/accounts"]["get"],
            mode="test",
        )
    with pytest.raises(AssertionError, match="Request body schema mismatch"):
        _assert_route_contract_parity(
            routes["/api/v1/sessions/{id}/extend"],
            "post",
            c.paths["/api/v1/sessions/{id}/extend"]["post"],
            mode="test",
        )


def test_websocket_contract(tmp_path, monkeypatch):
    ws_spec = json.loads((c.ROOT / "websocket.json").read_text(encoding="utf8"))
    assert ws_spec == c.artifacts()["websocket.json"]
    assert ws_spec["version"] == c.VERSION
    assert ws_spec["path"] == ws_contract.WS_PATH

    timing = ws_spec["timing"]
    assert timing["heartbeat_interval_seconds"] == stream.HEARTBEAT_INTERVAL_SECONDS
    assert timing["heartbeat_timeout_ms"] == ws_contract.WS_HEARTBEAT_TIMEOUT_MS
    assert timing["heartbeat_timeout_ms"] > timing["heartbeat_interval_seconds"] * 1000

    close_codes = ws_spec["close_codes"]
    assert close_codes["malformed_input"]["code"] == 4400
    assert close_codes["authentication_failed"]["code"] == 4401
    assert close_codes["origin_denied"]["code"] == 4403

    auth_validator = Draft202012Validator(ws_spec["frames"]["client"]["authenticate"])
    auth_validator.validate({"type": "authenticate", "token": TEST_TOKEN})
    auth_validator.validate({"type": "authenticate", "token": TEST_TOKEN, "after": 0})
    auth_validator.validate({"type": "authenticate", "use_cookie": True})
    auth_validator.validate({"type": "authenticate", "use_cookie": True, "after": 42})
    for bad_auth in (
        {"type": "authenticate"},
        {"type": "authenticate", "token": TEST_TOKEN, "use_cookie": True},
        {"type": "authenticate", "token": TEST_TOKEN, "after": -1},
        {"token": TEST_TOKEN},
    ):
        with pytest.raises(ValidationError):
            auth_validator.validate(bad_auth)

    ready_validator = Draft202012Validator(ws_spec["frames"]["server"]["ready"])
    ready_validator.validate({"type": "ready", "latest": 0})
    with pytest.raises(ValidationError):
        ready_validator.validate({"type": "ready"})

    hb_validator = Draft202012Validator(ws_spec["frames"]["server"]["heartbeat"])
    hb_validator.validate({"type": "heartbeat"})
    with pytest.raises(ValidationError):
        hb_validator.validate({"type": "heartbeat", "extra": True})

    app = _make_app("mock", tmp_path, monkeypatch)
    ws_paths = {r.path for r in app.routes if isinstance(r, APIWebSocketRoute)}
    assert ws_spec["path"] in ws_paths

    ws_doc = (c.ROOT / "websocket.md").read_text(encoding="utf8")
    for required_snippet in ("websocket.json", c.VERSION, "4400", "4401", "4403", "25"):
        assert required_snippet in ws_doc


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
