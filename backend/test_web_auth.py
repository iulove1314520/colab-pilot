from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import web_auth
from auth_schemas import PUBLIC_AUTH_PATHS
from auth_store import WebSession
from main import create_app
from primitives import now
from test_runtime import TOKEN


def test_httponly_cookie_login_api_ws_and_logout(tmp_path, monkeypatch):
    origin = "https://pilot.example.invalid"
    monkeypatch.setenv("PILOT_ORIGIN", origin)
    with TestClient(
        create_app(TOKEN, mode="mock", data_dir=tmp_path, run_worker=False),
        base_url=origin,
    ) as c:
        # Unauthenticated status check is public and reveals no private data.
        st = c.get("/api/v1/auth/session")
        assert st.status_code == 200
        body = st.json()
        assert body["authenticated"] is False
        assert body["passkey_registered"] is False
        assert body["passkey_supported"] is True
        assert body["rp_id"] == "pilot.example.invalid"

        # Protected endpoints still reject unauthenticated requests.
        assert c.get("/api/v1/system/health").status_code == 401

        # Wrong token rejected.
        assert (
            c.post("/api/v1/auth/session/login", json={"token": "wrong"}).status_code
            == 401
        )

        # Valid token sets HttpOnly Secure SameSite=Strict cookie.
        res = c.post("/api/v1/auth/session/login", json={"token": TOKEN})
        assert res.status_code == 200
        assert res.json()["authenticated"] is True
        set_cookie = res.headers.get("set-cookie", "")
        assert "pilot_session=" in set_cookie
        assert "HttpOnly" in set_cookie
        assert "Secure" in set_cookie
        assert (
            "SameSite=strict" in set_cookie.lower()
            or "samesite=strict" in set_cookie.lower()
        )

        # Subsequent API calls work via cookie alone (no Bearer header).
        assert c.get("/api/v1/system/health").status_code == 200
        assert c.get("/api/v1/auth/session").json()["method"] == "cookie"

        # WebSocket accepts cookie auth with exact Origin.
        cookie_hdr = f"pilot_session={c.cookies['pilot_session']}"
        with c.websocket_connect(
            "/api/v1/ws", headers={"origin": origin, "cookie": cookie_hdr}
        ) as ws:
            ws.send_json({"type": "authenticate", "use_cookie": True})
            frame = ws.receive_json()
            assert frame["type"] == "ready"

        # Logout revokes cookie immediately.
        assert c.post("/api/v1/auth/session/logout").status_code == 200
        assert c.get("/api/v1/system/health").status_code == 401


def credential(options, identifier):
    import json

    raw = json.dumps({"challenge": options.json()["challenge"]}).encode()
    return {
        "id": identifier,
        "response": {"clientDataJSON": web_auth.bytes_to_base64url(raw)},
    }


def test_passkey_registration_and_login_flow(tmp_path, monkeypatch):
    origin = "https://pilot.example.invalid"
    monkeypatch.setenv("PILOT_ORIGIN", origin)
    monkeypatch.setattr(
        web_auth,
        "verify_registration_response",
        lambda **kwargs: SimpleNamespace(
            credential_id=b"cred-1234",
            credential_public_key=b"pubkey-5678",
            sign_count=1,
        ),
    )
    monkeypatch.setattr(
        web_auth,
        "verify_authentication_response",
        lambda **kwargs: SimpleNamespace(new_sign_count=2),
    )
    with TestClient(
        create_app(TOKEN, mode="mock", data_dir=tmp_path, run_worker=False),
        base_url=origin,
    ) as c:
        # Login with token first.
        assert (
            c.post("/api/v1/auth/session/login", json={"token": TOKEN}).status_code
            == 200
        )

        # Request registration options & verify.
        opts = c.post("/api/v1/auth/passkey/register/options")
        assert opts.status_code == 200
        assert opts.json()["rp"]["id"] == "pilot.example.invalid"

        reg = c.post(
            "/api/v1/auth/passkey/register/verify",
            json={"credential": credential(opts, "Y3JlZC0xMjM0"), "label": "1Password"},
        )
        assert reg.status_code == 200
        cred_id = reg.json()["id"]
        assert reg.json()["label"] == "1Password"
        assert c.get("/api/v1/auth/passkeys").json()["total"] == 1

        # Logout, then login with Passkey!
        assert c.post("/api/v1/auth/session/logout").status_code == 200
        assert c.get("/api/v1/auth/session").json()["passkey_registered"] is True
        assert c.get("/api/v1/system/health").status_code == 401

        login_opts = c.post("/api/v1/auth/passkey/login/options")
        assert login_opts.status_code == 200
        assert c.post("/api/v1/auth/passkey/login/options").status_code == 200
        assert login_opts.json()["rpId"] == "pilot.example.invalid"

        logged = c.post(
            "/api/v1/auth/passkey/login/verify",
            json={"credential": credential(login_opts, cred_id)},
        )
        assert logged.status_code == 200
        assert logged.json()["authenticated"] is True
        assert c.get("/api/v1/system/health").status_code == 200

        # Delete passkey cleanly.
        assert c.delete(f"/api/v1/auth/passkeys/{cred_id}").status_code == 200
        assert c.get("/api/v1/auth/passkeys").json()["total"] == 0


def test_cookie_origin_and_login_limit(tmp_path, monkeypatch):
    origin = "https://pilot.example.invalid"
    monkeypatch.setenv("PILOT_ORIGIN", origin)
    with TestClient(
        create_app(TOKEN, mode="mock", data_dir=tmp_path, run_worker=False),
        base_url=origin,
    ) as c:
        url = "/api/v1/auth/session/login"
        assert (
            c.post(url, json={"token": TOKEN}, headers={"Origin": origin}).status_code
            == 200
        )
        assert (
            c.post(
                "/api/v1/auth/session/logout", headers={"Origin": "https://bad.invalid"}
            ).status_code
            == 403
        )
        assert c.get("/api/v1/system/health").status_code == 200
        for _ in range(29):
            assert c.post(url, json={"token": "wrong"}).status_code == 401
        response = c.post(url, json={"token": "wrong"})
        assert response.status_code == 429 and response.headers["Retry-After"] == "60"


def test_auth_contract_covers_all_routes():
    import auth_routes
    from contract import paths

    for route in auth_routes.router(None).routes:
        for method in route.methods:
            operation = paths[route.path][method.lower()]
            assert (operation.get("security") == []) == (
                route.path in PUBLIC_AUTH_PATHS
            )
            assert not any(
                p["name"] == "Idempotency-Key" for p in operation["parameters"]
            )


def test_login_rate_limit_isolated_per_client_ip(tmp_path, monkeypatch):
    origin = "https://pilot.example.invalid"
    monkeypatch.setenv("PILOT_ORIGIN", origin)
    monkeypatch.delenv("PILOT_TRUSTED_PROXIES", raising=False)
    app = create_app(TOKEN, mode="mock", data_dir=tmp_path, run_worker=False)
    url = "/api/v1/auth/session/login"

    with (
        TestClient(app, base_url=origin, client=("198.51.100.10", 50001)) as attacker,
        TestClient(app, base_url=origin, client=("203.0.113.20", 50002)) as operator,
    ):
        for _ in range(30):
            assert attacker.post(url, json={"token": "wrong"}).status_code == 401
        blocked = attacker.post(url, json={"token": "wrong"})
        assert blocked.status_code == 429
        assert blocked.headers["Retry-After"] == "60"

        # Distinct client IP is unaffected and still signs in with HTTP 200.
        ok = operator.post(url, json={"token": TOKEN})
        assert ok.status_code == 200
        assert ok.json()["authenticated"] is True


def test_x_forwarded_for_ignored_for_untrusted_peer_and_trusted_for_proxy(
    tmp_path, monkeypatch
):
    origin = "https://pilot.example.invalid"
    monkeypatch.setenv("PILOT_ORIGIN", origin)
    monkeypatch.delenv("PILOT_TRUSTED_PROXIES", raising=False)
    app = create_app(TOKEN, mode="mock", data_dir=tmp_path, run_worker=False)
    url = "/api/v1/auth/session/login"

    # Untrusted peer cannot bypass its own rate limit by rotating X-Forwarded-For.
    with TestClient(app, base_url=origin, client=("198.51.100.99", 50003)) as untrusted:
        for idx in range(30):
            res = untrusted.post(
                url,
                json={"token": "wrong"},
                headers={"X-Forwarded-For": f"203.0.113.{idx + 1}"},
            )
            assert res.status_code == 401
        blocked = untrusted.post(
            url,
            json={"token": "wrong"},
            headers={"X-Forwarded-For": "203.0.113.250"},
        )
        assert blocked.status_code == 429
        assert blocked.headers["Retry-After"] == "60"

    # Trusted loopback proxy respects X-Forwarded-For to isolate distinct callers.
    with TestClient(app, base_url=origin, client=("127.0.0.1", 50004)) as proxy:
        for _ in range(30):
            res = proxy.post(
                url,
                json={"token": "wrong"},
                headers={"X-Forwarded-For": "198.51.100.10"},
            )
            assert res.status_code == 401
        blocked = proxy.post(
            url,
            json={"token": "wrong"},
            headers={"X-Forwarded-For": "198.51.100.10"},
        )
        assert blocked.status_code == 429
        assert blocked.headers["Retry-After"] == "60"

        ok = proxy.post(
            url,
            json={"token": TOKEN},
            headers={"X-Forwarded-For": "203.0.113.20"},
        )
        assert ok.status_code == 200
        assert ok.json()["authenticated"] is True


def test_passkey_login_options_exhaustion_isolated_per_client(tmp_path, monkeypatch):
    origin = "https://pilot.example.invalid"
    monkeypatch.setenv("PILOT_ORIGIN", origin)
    monkeypatch.delenv("PILOT_TRUSTED_PROXIES", raising=False)
    monkeypatch.setattr(
        web_auth,
        "verify_registration_response",
        lambda **kwargs: SimpleNamespace(
            credential_id=b"cred-iso",
            credential_public_key=b"pub-iso",
            sign_count=1,
        ),
    )
    monkeypatch.setattr(
        web_auth,
        "verify_authentication_response",
        lambda **kwargs: SimpleNamespace(new_sign_count=2),
    )
    app = create_app(TOKEN, mode="mock", data_dir=tmp_path, run_worker=False)

    with (
        TestClient(app, base_url=origin, client=("203.0.113.20", 50010)) as operator,
        TestClient(app, base_url=origin, client=("198.51.100.10", 50011)) as attacker,
    ):
        assert (
            operator.post(
                "/api/v1/auth/session/login", json={"token": TOKEN}
            ).status_code
            == 200
        )
        reg_opts = operator.post("/api/v1/auth/passkey/register/options")
        assert reg_opts.status_code == 200
        reg = operator.post(
            "/api/v1/auth/passkey/register/verify",
            json={"credential": credential(reg_opts, "Y3JlZC1pc28"), "label": "Op Key"},
        )
        assert reg.status_code == 200
        cred_id = reg.json()["id"]
        assert operator.post("/api/v1/auth/session/logout").status_code == 200

        # Attacker exhausts per-client passkey challenge limit.
        for _ in range(web_auth.MAX_CLIENT_CHALLENGES):
            assert (
                attacker.post("/api/v1/auth/passkey/login/options").status_code == 200
            )
        blocked = attacker.post("/api/v1/auth/passkey/login/options")
        assert blocked.status_code == 429
        assert blocked.headers["Retry-After"] == "60"

        # Operator can still obtain passkey login options and sign in.
        login_opts = operator.post("/api/v1/auth/passkey/login/options")
        assert login_opts.status_code == 200
        verified = operator.post(
            "/api/v1/auth/passkey/login/verify",
            json={"credential": credential(login_opts, cred_id)},
        )
        assert verified.status_code == 200
        assert verified.json()["authenticated"] is True


def _trigger_settings_event(client: TestClient, key: str) -> None:
    headers = {"Authorization": f"Bearer {TOKEN}"}
    current = client.get("/api/v1/settings", headers=headers)
    assert current.status_code == 200
    updated = client.put(
        "/api/v1/settings",
        headers={**headers, "Idempotency-Key": f"{key}-0000000000000000"},
        json=current.json(),
    )
    assert updated.status_code == 200


def test_ws_cookie_session_closes_on_logout_and_blocks_subsequent_events(
    tmp_path, monkeypatch
):
    origin = "https://pilot.example.invalid"
    monkeypatch.setenv("PILOT_ORIGIN", origin)
    app = create_app(TOKEN, mode="mock", data_dir=tmp_path, run_worker=False)
    with TestClient(app, base_url=origin) as c:
        res = c.post("/api/v1/auth/session/login", json={"token": TOKEN})
        assert res.status_code == 200
        cookie_hdr = f"pilot_session={c.cookies['pilot_session']}"
        ws_headers = {"origin": origin, "cookie": cookie_hdr}

        # A tab that already disconnected before logout must not break revocation.
        with c.websocket_connect("/api/v1/ws", headers=ws_headers) as ws_closed:
            ws_closed.send_json({"type": "authenticate", "use_cookie": True})
            assert ws_closed.receive_json()["type"] == "ready"

        # Multiple open tabs sharing the same pilot_session cookie must all close with 4401.
        with (
            c.websocket_connect("/api/v1/ws", headers=ws_headers) as ws1,
            c.websocket_connect("/api/v1/ws", headers=ws_headers) as ws2,
        ):
            ws1.send_json({"type": "authenticate", "use_cookie": True})
            ws2.send_json({"type": "authenticate", "use_cookie": True})
            assert ws1.receive_json()["type"] == "ready"
            assert ws2.receive_json()["type"] == "ready"

            assert c.post("/api/v1/auth/session/logout").status_code == 200
            _trigger_settings_event(c, "ws-logout-event")

            with pytest.raises(WebSocketDisconnect) as exc1:
                ws1.receive_json()
            assert exc1.value.code == 4401

            with pytest.raises(WebSocketDisconnect) as exc2:
                ws2.receive_json()
            assert exc2.value.code == 4401


def test_ws_cookie_session_closes_when_session_expires(tmp_path, monkeypatch):
    origin = "https://pilot.example.invalid"
    monkeypatch.setenv("PILOT_ORIGIN", origin)
    app = create_app(TOKEN, mode="mock", data_dir=tmp_path, run_worker=False)
    with TestClient(app, base_url=origin) as c:
        res = c.post("/api/v1/auth/session/login", json={"token": TOKEN})
        assert res.status_code == 200
        raw_cookie = c.cookies["pilot_session"]
        sid = raw_cookie.split(".")[0]
        ws_headers = {"origin": origin, "cookie": f"pilot_session={raw_cookie}"}

        with c.websocket_connect("/api/v1/ws", headers=ws_headers) as ws:
            ws.send_json({"type": "authenticate", "use_cookie": True})
            assert ws.receive_json()["type"] == "ready"

            # Mark the persisted WebSession as expired without calling logout.
            with app.state.auth.db.transaction(True) as store:
                store.save(WebSession(id=sid, expires_at=now() - timedelta(seconds=1)))

            _trigger_settings_event(c, "ws-expired-event")

            with pytest.raises(WebSocketDisconnect) as exc:
                ws.receive_json()
            assert exc.value.code == 4401


def test_ws_bearer_token_unaffected_by_cookie_logout(tmp_path, monkeypatch):
    origin = "https://pilot.example.invalid"
    monkeypatch.setenv("PILOT_ORIGIN", origin)
    app = create_app(TOKEN, mode="mock", data_dir=tmp_path, run_worker=False)
    with TestClient(app, base_url=origin) as c:
        res = c.post("/api/v1/auth/session/login", json={"token": TOKEN})
        assert res.status_code == 200
        cookie_hdr = f"pilot_session={c.cookies['pilot_session']}"

        with (
            c.websocket_connect("/api/v1/ws", headers={"origin": origin}) as bearer_ws,
            c.websocket_connect(
                "/api/v1/ws", headers={"origin": origin, "cookie": cookie_hdr}
            ) as cookie_ws,
        ):
            bearer_ws.send_json({"type": "authenticate", "token": TOKEN})
            cookie_ws.send_json({"type": "authenticate", "use_cookie": True})
            assert bearer_ws.receive_json()["type"] == "ready"
            assert cookie_ws.receive_json()["type"] == "ready"

            assert c.post("/api/v1/auth/session/logout").status_code == 200

            with pytest.raises(WebSocketDisconnect) as exc:
                cookie_ws.receive_json()
            assert exc.value.code == 4401

            _trigger_settings_event(c, "ws-bearer-event")
            event = bearer_ws.receive_json()
            assert event["type"] == "settings.updated"
