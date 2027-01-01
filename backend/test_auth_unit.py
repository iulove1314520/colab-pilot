"""Pure unit tests for AuthStore and WebAuth without booting FastAPI."""

import json
from datetime import timedelta
from types import SimpleNamespace

import pytest
from webauthn.helpers import bytes_to_base64url

import web_auth
from auth_schemas import PasskeyLoginVerify, PasskeyRegisterVerify
from auth_store import AuthStore, PasskeyRecord, WebSession
from database import Database
from primitives import Problem, now

SECRET = "a" * 32


def _make_credential(challenge_bytes: bytes, cred_id: str = "cred-1") -> dict:
    raw = json.dumps({"challenge": bytes_to_base64url(challenge_bytes)}).encode("utf-8")
    return {
        "id": cred_id,
        "response": {"clientDataJSON": bytes_to_base64url(raw)},
    }


def test_auth_store_in_memory_session_lifecycle():
    store = AuthStore(None)
    at = now()
    expired = WebSession(id="expired" + "0" * 25, expires_at=at - timedelta(seconds=10))
    active = WebSession(id="active" + "1" * 26, expires_at=at + timedelta(minutes=10))

    store.save_session(expired, current_time=at - timedelta(minutes=1))
    assert store.get_session(expired.id) == expired

    # Saving a new session prunes expired in-memory sessions.
    store.save_session(active, current_time=at)
    assert store.get_session(expired.id) is None
    assert store.get_session(active.id) == active

    store.delete_session(active.id)
    assert store.get_session(active.id) is None
    assert store.list_passkeys() == []
    assert store.get_passkey("missing") is None


def test_auth_store_sqlite_sessions_and_passkeys(tmp_path):
    db = Database(tmp_path / "auth.sqlite")
    try:
        store = AuthStore(db)
        at = now()
        expired = WebSession(id="e" * 32, expires_at=at - timedelta(seconds=5))
        valid = WebSession(id="v" * 32, expires_at=at + timedelta(hours=1))

        store.save_session(expired)
        store.save_session(valid)
        assert store.get_session(expired.id) is None
        assert store.get_session(valid.id) == valid

        # Legacy records containing the removed method field deserialize cleanly.
        legacy = WebSession.model_validate_json(
            json.dumps(
                {
                    "id": "l" * 32,
                    "expires_at": (at + timedelta(hours=1)).isoformat(),
                    "method": "passkey",
                }
            )
        )
        assert legacy.id == "l" * 32

        store.delete_session(valid.id)
        assert store.get_session(valid.id) is None

        rec = PasskeyRecord(
            id="cred-abc",
            public_key_b64=bytes_to_base64url(b"pubkey"),
            sign_count=1,
            label="Work Key",
            created_at=at,
        )
        store.save_passkey(rec)
        assert len(store.list_passkeys()) == 1
        assert store.get_passkey("cred-abc").label == "Work Key"

        updated = store.update_passkey_usage(
            "cred-abc",
            expected_public_key_b64=rec.public_key_b64,
            new_sign_count=2,
            used_at=at + timedelta(seconds=30),
        )
        assert updated.sign_count == 2
        assert updated.last_used_at is not None

        # Replay / non-increasing sign_count is rejected with 401.
        with pytest.raises(Problem) as exc_info:
            store.update_passkey_usage(
                "cred-abc",
                expected_public_key_b64=rec.public_key_b64,
                new_sign_count=2,
                used_at=at + timedelta(seconds=40),
            )
        assert exc_info.value.status == 401

        store.delete_passkey("cred-abc")
        assert store.list_passkeys() == []
        with pytest.raises(Problem) as missing_exc:
            store.delete_passkey("cred-abc")
        assert missing_exc.value.status == 404
    finally:
        db.engine.dispose()


def test_web_auth_cookie_signing_verification_and_revocation():
    auth = web_auth.WebAuth(None, SECRET, "https://pilot.example.invalid/")
    assert auth.origin == "https://pilot.example.invalid"
    assert auth.rp_id == "pilot.example.invalid"
    assert auth.secure_cookie is True

    cookie = auth.issue_cookie()
    assert cookie.name == web_auth.COOKIE_NAME
    assert cookie.max_age == web_auth.SESSION_TTL
    assert cookie.path == "/api/v1"
    assert cookie.httponly is True
    assert cookie.secure is True
    assert cookie.samesite == "strict"

    assert auth.verify_cookie(cookie.value) is True
    assert auth.verify_cookie(None) is False
    assert auth.verify_cookie("malformed") is False

    # Tampered signature or expiry must fail verification.
    sid, exp_s, sig = cookie.value.split(".")
    tampered_last = "B" if sig[-1] == "A" else "A"
    assert auth.verify_cookie(f"{sid}.{exp_s}.{sig[:-1]}{tampered_last}") is False
    assert auth.verify_cookie(f"{sid}.1.{sig}") is False

    # Different secret cannot verify the cookie.
    other = web_auth.WebAuth(None, "b" * 32, "http://localhost:8080")
    assert other.secure_cookie is False
    assert other.verify_cookie(cookie.value) is False

    auth.revoke_cookie(cookie.value)
    assert auth.verify_cookie(cookie.value) is False


def test_web_auth_challenge_consume_and_replay_protection():
    auth = web_auth.WebAuth(None, SECRET, "https://pilot.example.invalid")
    cache = {}
    challenge = b"challenge-bytes-123"
    auth._remember(cache, challenge)

    cred = _make_credential(challenge)
    assert auth._consume(cache, cred) == challenge
    # Replaying the same challenge must fail because it was popped.
    assert auth._consume(cache, cred) is None

    # Expired challenge returns None.
    cache[challenge] = now() - timedelta(seconds=1)
    assert auth._consume(cache, cred) is None

    # Malformed clientDataJSON returns None.
    assert auth._consume(cache, {"response": {"clientDataJSON": "!" * 20000}}) is None
    assert auth._consume(cache, {}) is None


def test_web_auth_challenge_cache_limit_and_passkey_login_returns_cookie(
    tmp_path, monkeypatch
):
    db = Database(tmp_path / "passkey.sqlite")
    try:
        auth = web_auth.WebAuth(db, SECRET, "https://pilot.example.invalid")
        cache = {}
        for idx in range(web_auth.MAX_CLIENT_CHALLENGES):
            auth._remember(cache, f"c-{idx}".encode("ascii"))
        with pytest.raises(Problem) as exc_info:
            auth._remember(cache, b"overflow")
        assert exc_info.value.status == 429

        monkeypatch.setattr(
            web_auth,
            "verify_registration_response",
            lambda **kwargs: SimpleNamespace(
                credential_id=b"cred-xyz",
                credential_public_key=b"pub-xyz",
                sign_count=1,
            ),
        )
        monkeypatch.setattr(
            web_auth,
            "verify_authentication_response",
            lambda **kwargs: SimpleNamespace(new_sign_count=2),
        )

        reg_opts = auth.register_options()
        summary = auth.register_verify(
            PasskeyRegisterVerify(
                credential=_make_credential(
                    web_auth.base64url_to_bytes(reg_opts["challenge"]),
                    bytes_to_base64url(b"cred-xyz"),
                ),
                label="Unit Passkey",
            )
        )
        assert summary.label == "Unit Passkey"

        login_opts = auth.login_options()
        status, cookie = auth.login_verify(
            PasskeyLoginVerify(
                credential=_make_credential(
                    web_auth.base64url_to_bytes(login_opts["challenge"]),
                    summary.id,
                )
            )
        )
        assert status.authenticated is True
        assert status.method == "cookie"
        assert auth.verify_cookie(cookie.value) is True
    finally:
        db.engine.dispose()


def test_web_auth_limit_login_per_client_isolation_and_bucket_eviction(monkeypatch):
    auth = web_auth.WebAuth(None, SECRET, "https://pilot.example.invalid")
    for _ in range(web_auth.LOGIN_LIMIT):
        auth.limit_login("198.51.100.10")
    with pytest.raises(Problem) as exc_info:
        auth.limit_login("198.51.100.10")
    assert exc_info.value.status == 429
    assert exc_info.value.retry_after == str(web_auth.LOGIN_WINDOW)

    # Another client is unaffected by the first client's exhausted bucket.
    auth.limit_login("203.0.113.20")

    # Bounded client map evicts oldest idle buckets instead of growing unbounded.
    monkeypatch.setattr(web_auth, "MAX_LOGIN_CLIENTS", 3)
    bounded = web_auth.WebAuth(None, SECRET, "https://pilot.example.invalid")
    for client in ("c1", "c2", "c3", "c4"):
        bounded.limit_login(client)
    assert list(bounded._attempts.keys()) == ["c2", "c3", "c4"]


def test_web_auth_challenge_cache_evicts_oldest_globally_without_starving_other_clients():
    auth = web_auth.WebAuth(None, SECRET, "https://pilot.example.invalid")
    cache = {}
    clients_needed = web_auth.MAX_CHALLENGES // web_auth.MAX_CLIENT_CHALLENGES
    for c_idx in range(clients_needed):
        for idx in range(web_auth.MAX_CLIENT_CHALLENGES):
            auth._remember(cache, f"c-{c_idx}-{idx}".encode("ascii"), f"client-{c_idx}")
    assert len(cache) == web_auth.MAX_CHALLENGES

    # A new client still succeeds by evicting the oldest global entry.
    auth._remember(cache, b"operator-challenge", "operator")
    assert len(cache) == web_auth.MAX_CHALLENGES
    assert b"c-0-0" not in cache
    assert (
        auth._consume(cache, _make_credential(b"operator-challenge"))
        == b"operator-challenge"
    )


def test_client_key_trusted_proxy_and_none_client(monkeypatch):
    import auth_routes

    def make_req(host: str | None, xff: str | None = None):
        client = SimpleNamespace(host=host) if host is not None else None
        headers = {"x-forwarded-for": xff} if xff is not None else {}
        return SimpleNamespace(client=client, headers=headers)

    monkeypatch.delenv("PILOT_TRUSTED_PROXIES", raising=False)
    assert auth_routes._client_key(make_req(None)) == "unknown"
    assert (
        auth_routes._client_key(make_req("198.51.100.5", "203.0.113.9"))
        == "198.51.100.5"
    )
    assert (
        auth_routes._client_key(make_req("127.0.0.1", "203.0.113.9")) == "203.0.113.9"
    )
    assert (
        auth_routes._client_key(make_req("::1", "1.2.3.4, 203.0.113.9"))
        == "203.0.113.9"
    )
    assert auth_routes._client_key(make_req("127.0.0.1")) == "127.0.0.1"

    monkeypatch.setenv("PILOT_TRUSTED_PROXIES", "10.0.0.0/24")
    assert (
        auth_routes._client_key(make_req("10.0.0.5", "203.0.113.20")) == "203.0.113.20"
    )
    assert auth_routes._client_key(make_req("127.0.0.1", "203.0.113.20")) == "127.0.0.1"


def test_web_auth_session_watcher_registry_notifies_and_handles_closed_loops():
    auth = web_auth.WebAuth(None, SECRET, "https://pilot.example.invalid")
    cookie1 = auth.issue_cookie()
    cookie2 = auth.issue_cookie()

    notified: list[str] = []

    class FakeLoop:
        def __init__(self, closed: bool = False):
            self.closed = closed

        def call_soon_threadsafe(self, fn):
            if self.closed:
                raise RuntimeError("Event loop is closed")
            fn()

    class FakeEvent:
        def __init__(self, name: str):
            self.name = name

        def set(self):
            notified.append(self.name)

    live_loop = FakeLoop()
    closed_loop = FakeLoop(closed=True)
    ev_tab1 = FakeEvent("tab1")
    ev_tab2 = FakeEvent("tab2")
    ev_unreg = FakeEvent("unreg")
    ev_other = FakeEvent("other")

    sid1 = auth.register_session_watcher(cookie1.value, live_loop, ev_tab1)
    assert sid1 is not None
    auth.register_session_watcher(cookie1.value, closed_loop, ev_tab2)
    auth.register_session_watcher(cookie1.value, live_loop, ev_unreg)
    sid2 = auth.register_session_watcher(cookie2.value, live_loop, ev_other)
    assert sid2 is not None and sid2 != sid1

    auth.unregister_session_watcher(sid1, live_loop, ev_unreg)
    auth.revoke_cookie(cookie1.value)

    assert notified == ["tab1"]
    assert auth.verify_cookie(cookie1.value) is False
    assert auth.verify_cookie(cookie2.value) is True
    # Unregistering after revocation is a safe no-op.
    auth.unregister_session_watcher(sid1, live_loop, ev_tab1)
    auth.unregister_session_watcher(sid2, live_loop, ev_other)
