"""Tests for degraded Google account read paths and strict write enforcement."""

from datetime import timedelta
from urllib.parse import urlparse

import pytest
import requests
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from google.auth.exceptions import RefreshError, TransportError
from oauthlib.oauth2 import OAuth2Error

import google_access as ga
import runtime_common as rc
from main import create_app
from models import Session, Task
from primitives import now
from test_integrations import authorize, fake_google, live_client
from test_runtime import TOKEN, send


def _live_alloc_client(tmp_path, monkeypatch):
    key = tmp_path / "key"
    if not key.exists():
        key.write_bytes(Fernet.generate_key())
    monkeypatch.setenv("PILOT_KEY_FILE", str(key))
    monkeypatch.setenv("PILOT_COLAB_ALLOW_ALLOCATE", "1")
    return TestClient(
        create_app(TOKEN, mode="colab", data_dir=tmp_path, run_worker=False),
        headers={"Authorization": "Bearer " + TOKEN},
    )


def _seed_local_session(db, account_id: str) -> tuple[str, str]:
    at = now()
    with db.transaction(True) as store:
        task = rc.create_task(store, account_id, policy=None)
        task.status = "succeeded"
        task.session_id = "sess_local_degraded"
        task.finished_at = at - timedelta(minutes=5)
        store.save(task, active=False)
        session = Session(
            id="sess_local_degraded",
            account_id=account_id,
            task_id=task.id,
            ownership="pilot",
            status="active",
            gpu="L4",
            region="us-central1",
            metrics=rc.empty_metrics(),
            rate=rc.unavailable_rate(),
            estimated_cu=1.2,
            started_at=at - timedelta(minutes=5),
            uptime_seconds=300,
            claim_by=None,
            stop_at=at + timedelta(minutes=55),
            ended_at=None,
            watchdog="armed",
            access="private_tunnel",
        )
        store.save(session, active=True)
    return task.id, session.id


@pytest.mark.parametrize(
    "exc_factory",
    [
        lambda: RefreshError("invalid_grant: token expired"),
        lambda: OAuth2Error(description="token revoked"),
    ],
)
def test_oauth_refresh_exceptions_return_expired_account_and_emit_alert(
    tmp_path, monkeypatch, exc_factory
):
    fake_google(monkeypatch, 200)
    with live_client(tmp_path, monkeypatch) as c:
        account_id = authorize(c)
        orig_request = ga.ReadSession.request

        def failing_request(self, method, url, **kwargs):
            if urlparse(url).path.endswith("/ccu-info"):
                raise exc_factory()
            return orig_request(self, method, url, **kwargs)

        monkeypatch.setattr(ga.ReadSession, "request", failing_request)

        res = c.get("/api/v1/accounts")
        assert res.status_code == 200
        item = res.json()["items"][0]
        assert item == {
            "id": account_id,
            "email": "demo@example.invalid",
            "status": "expired",
            "balance_cu": None,
            "rate": {
                "source": "unavailable",
                "cu_per_hour": None,
                "observed_at": None,
            },
            "assignment_count": None,
            "sampled_at": None,
        }

        single = c.get(f"/api/v1/accounts/{account_id}")
        assert single.status_code == 200
        assert single.json()["status"] == "expired"

        with c.app.state.db.transaction() as store:
            events = [e.type for e in store.events_after(0)]
        assert "account.auth_expired" in events


@pytest.mark.parametrize(
    "exc_factory",
    [
        lambda: requests.Timeout("connect timed out"),
        lambda: TransportError("connection reset"),
    ],
)
def test_network_and_503_errors_return_unavailable_account(
    tmp_path, monkeypatch, exc_factory
):
    fake_google(monkeypatch, 200)
    with live_client(tmp_path, monkeypatch) as c:
        account_id = authorize(c)
        orig_request = ga.ReadSession.request

        def failing_request(self, method, url, **kwargs):
            if urlparse(url).path.endswith("/ccu-info"):
                raise exc_factory()
            return orig_request(self, method, url, **kwargs)

        monkeypatch.setattr(ga.ReadSession, "request", failing_request)

        res = c.get("/api/v1/accounts")
        assert res.status_code == 200
        item = res.json()["items"][0]
        assert item["id"] == account_id
        assert item["email"] == "demo@example.invalid"
        assert item["status"] == "unavailable"
        assert item["balance_cu"] is None
        assert item["assignment_count"] is None
        assert item["sampled_at"] is None
        assert item["rate"]["source"] == "unavailable"


def test_http_503_returns_unavailable_account(tmp_path, monkeypatch):
    fake_google(monkeypatch, 503)
    with live_client(tmp_path, monkeypatch) as c:
        account_id = authorize(c)
        res = c.get("/api/v1/accounts")
        assert res.status_code == 200
        item = res.json()["items"][0]
        assert item["id"] == account_id
        assert item["status"] == "unavailable"


def test_dashboard_and_sessions_return_local_sqlite_state_when_auth_expired(
    tmp_path, monkeypatch
):
    fake_google(monkeypatch, 401)
    with _live_alloc_client(tmp_path, monkeypatch) as c:
        account_id = authorize(c)
        _, session_id = _seed_local_session(c.app.state.db, account_id)

        dash = c.get("/api/v1/dashboard")
        assert dash.status_code == 200
        payload = dash.json()
        assert payload["account"]["id"] == account_id
        assert payload["account"]["email"] == "demo@example.invalid"
        assert payload["account"]["status"] == "expired"
        assert payload["account"]["balance_cu"] is None
        assert payload["session"]["id"] == session_id

        sessions = c.get("/api/v1/sessions")
        assert sessions.status_code == 200
        assert sessions.json()["total"] == 1
        assert sessions.json()["items"][0]["id"] == session_id

        # Strict write/allocation endpoints must still reject expired credentials.
        preflight = c.post(
            "/api/v1/scheduler/preflight",
            json={"account_id": account_id},
            headers={"Idempotency-Key": "preflight-expired"},
        )
        assert preflight.status_code == 403
        assert preflight.json()["code"] == "auth_expired"

        create_task = send(
            c,
            "/api/v1/scheduler/tasks",
            {"account_id": account_id},
            status=403,
        )
        assert create_task["code"] == "auth_expired"

        with c.app.state.db.transaction() as store:
            assert len(store.all(Task)) == 1


def test_dashboard_returns_active_local_task_when_provider_unavailable(
    tmp_path, monkeypatch
):
    fake_google(monkeypatch, 503)
    with _live_alloc_client(tmp_path, monkeypatch) as c:
        account_id = authorize(c)
        with c.app.state.db.transaction(True) as store:
            task = rc.create_task(store, account_id, policy=None)

        dash = c.get("/api/v1/dashboard")
        assert dash.status_code == 200
        payload = dash.json()
        assert payload["account"]["id"] == account_id
        assert payload["account"]["status"] == "unavailable"
        assert payload["task"]["id"] == task.id


def test_degraded_snapshot_not_cached_and_oauth_complete_restores_connected(
    tmp_path, monkeypatch
):
    mode = {"code": 401}
    fake_google(monkeypatch, 200)
    orig_request = ga.ReadSession.request

    def dynamic_request(self, method, url, **kwargs):
        resp = orig_request(self, method, url, **kwargs)
        if urlparse(url).path.endswith("/ccu-info") and mode["code"] != 200:
            resp.status_code = mode["code"]
        return resp

    monkeypatch.setattr(ga.ReadSession, "request", dynamic_request)

    with live_client(tmp_path, monkeypatch) as c:
        account_id = authorize(c)

        # First read fails with 401 -> degraded expired account, NOT cached for 15s.
        first = c.get("/api/v1/accounts")
        assert first.status_code == 200
        assert first.json()["items"][0]["status"] == "expired"

        # Transient recovery (or re-auth) is observed immediately without waiting 15s.
        mode["code"] = 200
        info = send(c, "/api/v1/auth/google/start")
        send(
            c,
            "/api/v1/auth/google/complete",
            {"flow_id": info["flow_id"], "code": "reauth-code"},
        )
        recovered = c.get("/api/v1/accounts")
        assert recovered.status_code == 200
        assert recovered.json()["items"][0]["id"] == account_id
        assert recovered.json()["items"][0]["status"] == "connected"
        assert recovered.json()["items"][0]["balance_cu"] == 63.5
