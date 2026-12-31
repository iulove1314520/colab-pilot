import pytest
from fastapi.testclient import TestClient

from contract import paths
from main import create_app
from test_contract import check
from web_auth import PUBLIC_AUTH_PATHS


def test_fail_closed():
    with pytest.raises(ValueError):
        create_app("")
    with TestClient(create_app("a" * 32, mode="disabled")) as client:
        for path in paths:
            if path in PUBLIC_AUTH_PATHS:
                continue
            res = client.get(path.replace("{id}", "demo"))
            assert res.status_code == 401
            assert res.json()["request_id"] == res.headers["X-Request-ID"]


def test_disabled_mode():
    with TestClient(
        create_app("a" * 32, mode="disabled"),
        headers={"Authorization": "Bearer " + "a" * 32},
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
    token = "a" * 32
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
