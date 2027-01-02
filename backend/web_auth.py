"""Operator HttpOnly session cookies and WebAuthn Passkey authentication."""

import base64
import hashlib
import hmac
import json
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
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.exceptions import (
    InvalidAuthenticationResponse,
    InvalidRegistrationResponse,
)
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from auth_schemas import (
    COOKIE_NAME,
    PUBLIC_AUTH_PATHS,
    AuthSessionStatus,
    PasskeyList,
    PasskeyLoginVerify,
    PasskeyOptions,
    PasskeyRegisterVerify,
    PasskeySummary,
    TokenLogin,
)
from auth_store import AuthStore, PasskeyRecord, SessionRevocationRegistry, WebSession
from models import Ack
from primitives import Problem, now

SESSION_TTL = 7 * 86400
CHALLENGE_TTL = 300
LOGIN_LIMIT = 30
LOGIN_WINDOW = 60
MAX_LOGIN_CLIENTS = 1024
MAX_CHALLENGES = 64
MAX_CLIENT_CHALLENGES = 16

__all__ = [
    "CHALLENGE_TTL",
    "COOKIE_NAME",
    "LOGIN_LIMIT",
    "LOGIN_WINDOW",
    "MAX_CHALLENGES",
    "MAX_CLIENT_CHALLENGES",
    "MAX_LOGIN_CLIENTS",
    "PUBLIC_AUTH_PATHS",
    "SESSION_TTL",
    "AuthSessionStatus",
    "AuthStore",
    "PasskeyList",
    "PasskeyLoginVerify",
    "PasskeyOptions",
    "PasskeyRecord",
    "PasskeyRegisterVerify",
    "PasskeySummary",
    "SessionCookie",
    "TokenLogin",
    "WebAuth",
    "WebSession",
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
        self.origin = (origin or "").rstrip("/") or None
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
        key = client_key or "default"
        with self._lock:
            at = now()
            for item in list(cache):
                entry = cache[item]
                if (entry[0] if isinstance(entry, tuple) else entry) <= at:
                    del cache[item]
            client_count = sum(
                1
                for e in cache.values()
                if (e[1] if isinstance(e, tuple) else "default") == key
            )
            if client_count >= MAX_CLIENT_CHALLENGES:
                raise _rate_limited()
            while len(cache) >= MAX_CHALLENGES:
                cache.pop(next(iter(cache)))
            cache[challenge] = (at + timedelta(seconds=CHALLENGE_TTL), key)

    def _consume(self, cache, credential):
        try:
            raw = credential["response"]["clientDataJSON"]
            if not isinstance(raw, str) or len(raw) > 16384:
                return None
            challenge = json.loads(base64url_to_bytes(raw))["challenge"]
            if not isinstance(challenge, str):
                return None
            key = base64url_to_bytes(challenge)
        except (KeyError, TypeError, ValueError, RecursionError):
            return None
        with self._lock:
            entry = cache.pop(key, None)
            expiry = entry[0] if isinstance(entry, tuple) else entry
            return key if expiry and expiry > now() else None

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
        if not self.db or not self.rp_id or not self.origin:
            raise Problem("unsupported", 501)
        return self.rp_id, self.origin

    def register_options(self) -> dict[str, Any]:
        rp_id, _ = self._require_rp()
        existing = [
            PublicKeyCredentialDescriptor(id=base64url_to_bytes(p.id))
            for p in self.passkeys()
        ]
        opts = generate_registration_options(
            rp_id=rp_id,
            rp_name="Colab Pilot",
            user_id=b"pilot-operator",
            user_name="operator",
            user_display_name="Colab Pilot Operator",
            exclude_credentials=existing,
            authenticator_selection=AuthenticatorSelectionCriteria(
                resident_key=ResidentKeyRequirement.PREFERRED,
                user_verification=UserVerificationRequirement.REQUIRED,
            ),
        )
        self._remember(self._reg_challenge, opts.challenge)
        return json.loads(options_to_json(opts))

    def register_verify(self, data: PasskeyRegisterVerify) -> PasskeySummary:
        rp_id, origin = self._require_rp()
        pending = self._consume(self._reg_challenge, data.credential)
        if not pending:
            raise Problem("invalid_request", 400)
        try:
            verified = verify_registration_response(
                credential=data.credential,
                expected_challenge=pending,
                expected_origin=origin,
                expected_rp_id=rp_id,
                require_user_verification=True,
            )
        except (InvalidRegistrationResponse, ValueError, KeyError, TypeError):
            raise Problem("invalid_request", 400) from None
        record = PasskeyRecord(
            id=bytes_to_base64url(verified.credential_id),
            public_key_b64=bytes_to_base64url(verified.credential_public_key),
            sign_count=verified.sign_count,
            label=data.label.strip() or "Passkey",
            created_at=now(),
        )
        self.store.save_passkey(record)
        return PasskeySummary(
            id=record.id,
            label=record.label,
            created_at=record.created_at,
            last_used_at=record.last_used_at,
        )

    def login_options(self, client_key: str = "default") -> dict[str, Any]:
        rp_id, _ = self._require_rp()
        keys = self.passkeys()
        if not keys:
            raise Problem("not_found", 404)
        allow = [
            PublicKeyCredentialDescriptor(id=base64url_to_bytes(p.id)) for p in keys
        ]
        opts = generate_authentication_options(
            rp_id=rp_id,
            allow_credentials=allow,
            user_verification=UserVerificationRequirement.REQUIRED,
        )
        self._remember(self._auth_challenge, opts.challenge, client_key=client_key)
        return json.loads(options_to_json(opts))

    def login_verify(
        self, data: PasskeyLoginVerify
    ) -> tuple[AuthSessionStatus, SessionCookie]:
        rp_id, origin = self._require_rp()
        pending = self._consume(self._auth_challenge, data.credential)
        if not pending:
            raise Problem("unauthorized", 401)
        cred_id = data.credential.get("id") or data.credential.get("rawId")
        if not isinstance(cred_id, str):
            raise Problem("unauthorized", 401)
        record = self.store.get_passkey(cred_id)
        if not record:
            raise Problem("unauthorized", 401)
        try:
            verified = verify_authentication_response(
                credential=data.credential,
                expected_challenge=pending,
                expected_origin=origin,
                expected_rp_id=rp_id,
                credential_public_key=base64url_to_bytes(record.public_key_b64),
                credential_current_sign_count=record.sign_count,
                require_user_verification=True,
            )
        except (InvalidAuthenticationResponse, ValueError, KeyError, TypeError):
            raise Problem("unauthorized", 401) from None
        self.store.update_passkey_usage(
            cred_id,
            expected_public_key_b64=record.public_key_b64,
            new_sign_count=verified.new_sign_count,
            used_at=now(),
        )
        cookie = self.issue_cookie()
        status = AuthSessionStatus(
            authenticated=True,
            method="cookie",
            passkey_registered=True,
            passkey_supported=True,
            rp_id=self.rp_id,
        )
        return status, cookie

    def delete_passkey(self, cred_id: str) -> Ack:
        self._require_rp()
        self.store.delete_passkey(cred_id)
        return Ack(id=cred_id, ok=True)
