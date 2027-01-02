"""WebAuthn Passkey registration, login, deletion, and challenge cache helpers."""

import json
from collections.abc import Callable
from datetime import timedelta
from typing import Any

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

import primitives
from auth_schemas import (
    AuthSessionStatus,
    PasskeyLoginVerify,
    PasskeyRegisterVerify,
    PasskeySummary,
)
from auth_store import PasskeyRecord
from models import Ack
from primitives import Problem

CHALLENGE_TTL = 300
MAX_CHALLENGES = 64
MAX_CLIENT_CHALLENGES = 16
DEFAULT_RETRY_AFTER = "60"


def remember_challenge(
    lock,
    cache,
    challenge: bytes,
    client_key: str = "default",
    *,
    challenge_ttl: int = CHALLENGE_TTL,
    max_challenges: int = MAX_CHALLENGES,
    max_client_challenges: int = MAX_CLIENT_CHALLENGES,
    retry_after: str = DEFAULT_RETRY_AFTER,
) -> None:
    key = client_key or "default"
    with lock:
        at = primitives.now()
        for item in list(cache):
            entry = cache[item]
            if (entry[0] if isinstance(entry, tuple) else entry) <= at:
                del cache[item]
        client_count = sum(
            1
            for e in cache.values()
            if (e[1] if isinstance(e, tuple) else "default") == key
        )
        if client_count >= max_client_challenges:
            raise Problem("rate_limited", 429, retry_after=retry_after)
        while len(cache) >= max_challenges:
            cache.pop(next(iter(cache)))
        cache[challenge] = (at + timedelta(seconds=challenge_ttl), key)


def consume_challenge(lock, cache, credential) -> bytes | None:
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
    with lock:
        entry = cache.pop(key, None)
        expiry = entry[0] if isinstance(entry, tuple) else entry
        return key if expiry and expiry > primitives.now() else None


def require_rp(db, rp_id: str | None, origin: str | None) -> tuple[str, str]:
    if not db or not rp_id or not origin:
        raise Problem("unsupported", 501)
    return rp_id, origin


def register_options(auth) -> dict[str, Any]:
    rp_id, _ = require_rp(auth.db, auth.rp_id, auth.origin)
    existing = [
        PublicKeyCredentialDescriptor(id=base64url_to_bytes(p.id))
        for p in auth.passkeys()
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
    auth._remember(auth._reg_challenge, opts.challenge)
    return json.loads(options_to_json(opts))


def register_verify(
    auth,
    data: PasskeyRegisterVerify,
    *,
    verify_fn: Callable[..., Any] = verify_registration_response,
) -> PasskeySummary:
    rp_id, origin = require_rp(auth.db, auth.rp_id, auth.origin)
    pending = auth._consume(auth._reg_challenge, data.credential)
    if not pending:
        raise Problem("invalid_request", 400)
    try:
        verified = verify_fn(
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
        created_at=primitives.now(),
    )
    auth.store.save_passkey(record)
    return PasskeySummary(
        id=record.id,
        label=record.label,
        created_at=record.created_at,
        last_used_at=record.last_used_at,
    )


def login_options(auth, client_key: str = "default") -> dict[str, Any]:
    rp_id, _ = require_rp(auth.db, auth.rp_id, auth.origin)
    keys = auth.passkeys()
    if not keys:
        raise Problem("not_found", 404)
    allow = [PublicKeyCredentialDescriptor(id=base64url_to_bytes(p.id)) for p in keys]
    opts = generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=allow,
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    auth._remember(auth._auth_challenge, opts.challenge, client_key=client_key)
    return json.loads(options_to_json(opts))


def login_verify(
    auth,
    data: PasskeyLoginVerify,
    *,
    verify_fn: Callable[..., Any] = verify_authentication_response,
) -> tuple[AuthSessionStatus, Any]:
    rp_id, origin = require_rp(auth.db, auth.rp_id, auth.origin)
    pending = auth._consume(auth._auth_challenge, data.credential)
    if not pending:
        raise Problem("unauthorized", 401)
    cred_id = data.credential.get("id") or data.credential.get("rawId")
    if not isinstance(cred_id, str):
        raise Problem("unauthorized", 401)
    record = auth.store.get_passkey(cred_id)
    if not record:
        raise Problem("unauthorized", 401)
    try:
        verified = verify_fn(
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
    auth.store.update_passkey_usage(
        cred_id,
        expected_public_key_b64=record.public_key_b64,
        new_sign_count=verified.new_sign_count,
        used_at=primitives.now(),
    )
    cookie = auth.issue_cookie()
    status = AuthSessionStatus(
        authenticated=True,
        method="cookie",
        passkey_registered=True,
        passkey_supported=True,
        rp_id=auth.rp_id,
    )
    return status, cookie


def delete_passkey(auth, cred_id: str) -> Ack:
    require_rp(auth.db, auth.rp_id, auth.origin)
    auth.store.delete_passkey(cred_id)
    return Ack(id=cred_id, ok=True)
