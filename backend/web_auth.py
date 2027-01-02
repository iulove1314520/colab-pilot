"""Operator HttpOnly session cookies, rate limiting, and WebAuth facade."""

import base64
import hashlib
import hmac
import threading
from collections import OrderedDict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta
from secrets import compare_digest
from time import monotonic
from typing import Any, Literal
from urllib.parse import urlsplit
from uuid import uuid4

from webauthn import (
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url

import web_auth_passkeys
from auth_schemas import (
    COOKIE_NAME,
    AuthSessionStatus,
    PasskeyLoginVerify,
    PasskeyRegisterVerify,
    PasskeySummary,
)
from auth_store import AuthStore, PasskeyRecord, SessionRevocationRegistry, WebSession
from models import Ack
from pilot_env import validate_origin
from primitives import Problem, now
from web_auth_passkeys import (
    CHALLENGE_TTL,
    MAX_CHALLENGES,
    MAX_CLIENT_CHALLENGES,
)

SESSION_TTL = 7 * 86400
LOGIN_LIMIT = 30
LOGIN_WINDOW = 60
MAX_LOGIN_CLIENTS = 1024

__all__ = [
    "CHALLENGE_TTL",
    "COOKIE_NAME",
    "LOGIN_LIMIT",
    "LOGIN_WINDOW",
    "MAX_CHALLENGES",
    "MAX_CLIENT_CHALLENGES",
    "MAX_LOGIN_CLIENTS",
    "SESSION_TTL",
    "AuthSessionStatus",
    "AuthStore",
    "PasskeyLoginVerify",
    "PasskeyRecord",
    "PasskeyRegisterVerify",
    "PasskeySummary",
    "SessionCookie",
    "WebAuth",
    "WebSession",
    "base64url_to_bytes",
    "bytes_to_base64url",
    "verify_authentication_response",
    "verify_registration_response",
]


def _rate_limited() -> Problem:
    return Problem("rate_limited", 429, retry_after=str(LOGIN_WINDOW))


@dataclass(frozen=True)
class SessionCookie:
    name: str
    value: str
    max_age: int
    path: str
    httponly: bool
    secure: bool
    samesite: Literal["strict", "lax", "none"]


class WebAuth:
    def __init__(
        self, db, secret: str, origin: str | None, store: AuthStore | None = None
    ):
        self.db = db
        self.store = store if store is not None else AuthStore(db)
        self.secret = secret
        normalized_origin = (origin or "").rstrip("/") or None
        self.origin = validate_origin(normalized_origin)
        parsed = urlsplit(self.origin) if self.origin else None
        self.rp_id = parsed.hostname if parsed and parsed.hostname else None
        self.secure_cookie = bool(self.origin and self.origin.startswith("https://"))
        self._lock = threading.RLock()
        self._reg_challenge: dict[bytes, tuple[datetime, str] | datetime] = {}
        self._auth_challenge: dict[bytes, tuple[datetime, str] | datetime] = {}
        self._attempts: OrderedDict[str, deque[float]] = OrderedDict()
        self._ws_sessions = SessionRevocationRegistry()

    def limit_login(self, client_key: str = "default") -> None:
        key = client_key or "default"
        with self._lock:
            at = monotonic()
            bucket = self._attempts.get(key)
            if bucket is None:
                if len(self._attempts) >= MAX_LOGIN_CLIENTS:
                    self._attempts.popitem(last=False)
                bucket = self._attempts[key] = deque()
            else:
                self._attempts.move_to_end(key)
            while bucket and bucket[0] <= at - LOGIN_WINDOW:
                bucket.popleft()
            if len(bucket) >= LOGIN_LIMIT:
                raise _rate_limited()
            bucket.append(at)

    def _remember(self, cache, challenge, client_key: str = "default") -> None:
        web_auth_passkeys.remember_challenge(
            self._lock,
            cache,
            challenge,
            client_key=client_key,
            challenge_ttl=CHALLENGE_TTL,
            max_challenges=MAX_CHALLENGES,
            max_client_challenges=MAX_CLIENT_CHALLENGES,
            retry_after=str(LOGIN_WINDOW),
        )

    def _consume(self, cache, credential):
        return web_auth_passkeys.consume_challenge(self._lock, cache, credential)

    def remember_registration_challenge(self, challenge: bytes) -> None:
        self._remember(self._reg_challenge, challenge)

    def consume_registration_challenge(self, credential) -> bytes | None:
        return self._consume(self._reg_challenge, credential)

    def remember_auth_challenge(
        self, challenge: bytes, client_key: str = "default"
    ) -> None:
        self._remember(self._auth_challenge, challenge, client_key=client_key)

    def consume_auth_challenge(self, credential) -> bytes | None:
        return self._consume(self._auth_challenge, credential)

    def _sign(self, sid: str, exp: int) -> str:
        payload = f"{sid}.{exp}".encode("ascii")
        sig = hmac.new(self.secret.encode("ascii"), payload, hashlib.sha256).digest()
        return (
            f"{sid}.{exp}.{base64.urlsafe_b64encode(sig).decode('ascii').rstrip('=')}"
        )

    def _parse_cookie(self, raw: str | None) -> str | None:
        if not raw or not raw.isascii():
            return None
        parts = raw.split(".")
        if len(parts) != 3:
            return None
        sid, exp_s, _ = parts
        if len(sid) != 32 or len(exp_s) > 12 or not exp_s.isdecimal():
            return None
        exp = int(exp_s)
        if exp <= int(now().timestamp()):
            return None
        expected = self._sign(sid, exp)
        if not compare_digest(raw.encode("ascii", "ignore"), expected.encode("ascii")):
            return None
        return sid

    def verify_cookie(self, raw: str | None) -> bool:
        sid = self._parse_cookie(raw)
        if not sid:
            return False
        sess = self.store.get_session(sid)
        return bool(sess and sess.expires_at > now())

    def issue_cookie(self) -> SessionCookie:
        sid = uuid4().hex
        expires_at = now() + timedelta(seconds=SESSION_TTL)
        self.store.save_session(WebSession(id=sid, expires_at=expires_at))
        value = self._sign(sid, int(expires_at.timestamp()))
        return SessionCookie(
            name=COOKIE_NAME,
            value=value,
            max_age=SESSION_TTL,
            path="/api/v1",
            httponly=True,
            secure=self.secure_cookie,
            samesite="strict",
        )

    def register_session_watcher(
        self, raw: str | None, loop: Any, event: Any
    ) -> str | None:
        sid = self._parse_cookie(raw)
        if sid:
            self._ws_sessions.register(sid, loop, event)
        return sid

    def unregister_session_watcher(
        self, sid: str | None, loop: Any, event: Any
    ) -> None:
        if sid:
            self._ws_sessions.unregister(sid, loop, event)

    def revoke_cookie(self, raw: str | None) -> None:
        sid = self._parse_cookie(raw)
        if sid:
            self.store.delete_session(sid)
            self._ws_sessions.notify(sid)

    def passkeys(self) -> list[PasskeyRecord]:
        return self.store.list_passkeys()

    def _require_rp(self) -> tuple[str, str]:
        return web_auth_passkeys.require_rp(self.db, self.rp_id, self.origin)

    def register_options(self) -> dict[str, Any]:
        return web_auth_passkeys.register_options(self)

    def register_verify(self, data: PasskeyRegisterVerify) -> PasskeySummary:
        return web_auth_passkeys.register_verify(
            self, data, verify_fn=verify_registration_response
        )

    def login_options(self, client_key: str = "default") -> dict[str, Any]:
        return web_auth_passkeys.login_options(self, client_key=client_key)

    def login_verify(
        self, data: PasskeyLoginVerify
    ) -> tuple[AuthSessionStatus, SessionCookie]:
        return web_auth_passkeys.login_verify(
            self, data, verify_fn=verify_authentication_response
        )

    def delete_passkey(self, cred_id: str) -> Ack:
        return web_auth_passkeys.delete_passkey(self, cred_id)
