"""FastAPI routes for operator session cookies and WebAuthn passkeys."""

from ipaddress import ip_address, ip_network
from secrets import compare_digest
from typing import Literal

from fastapi import APIRouter, Request, Response

from auth_schemas import (
    COOKIE_NAME,
    AuthSessionStatus,
    PasskeyLoginVerify,
    PasskeyRegisterVerify,
    PasskeySummary,
    TokenLogin,
)
from models import Ack
from pilot_env import DEFAULT_TRUSTED_PROXIES
from primitives import Problem
from web_auth import SessionCookie, WebAuth


def _is_trusted_proxy(host: str, allowlist: tuple[str, ...]) -> bool:
    if host in allowlist:
        return True
    try:
        addr = ip_address(host)
    except ValueError:
        return False
    for entry in allowlist:
        if addr in ip_network(entry, strict=False):
            return True
    return False


def _forwarded_client(header: str, allowlist: tuple[str, ...]) -> str | None:
    hops = [part.strip() for part in header.split(",") if part.strip()]
    for hop in reversed(hops):
        if not _is_trusted_proxy(hop, allowlist):
            return hop[:128]
    return hops[0][:128] if hops else None


def _client_key(
    request: Request, trusted_proxies: tuple[str, ...] = DEFAULT_TRUSTED_PROXIES
) -> str:
    peer = request.client.host.strip() if request.client and request.client.host else ""
    if not peer:
        return "unknown"
    if not _is_trusted_proxy(peer, trusted_proxies):
        return peer
    forwarded = _forwarded_client(
        request.headers.get("x-forwarded-for", ""), trusted_proxies
    )
    return forwarded or peer


def _apply_cookie(response: Response, cookie: SessionCookie) -> None:
    response.set_cookie(
        key=cookie.name,
        value=cookie.value,
        max_age=cookie.max_age,
        path=cookie.path,
        httponly=cookie.httponly,
        secure=cookie.secure,
        samesite=cookie.samesite,
    )


def _clear_cookie(response: Response, *, secure: bool) -> None:
    response.delete_cookie(
        key=COOKIE_NAME,
        path="/api/v1",
        httponly=True,
        secure=secure,
        samesite="strict",
    )


def _session_status(auth: WebAuth, request: Request) -> AuthSessionStatus:
    bearer = compare_digest(
        request.headers.get("authorization", "").encode(),
        f"Bearer {auth.secret}".encode(),
    )
    cookie_ok = auth.verify_cookie(request.cookies.get(COOKIE_NAME))
    method: Literal["bearer", "cookie", "none"] = (
        "bearer" if bearer else "cookie" if cookie_ok else "none"
    )
    keys = auth.passkeys()
    return AuthSessionStatus(
        authenticated=bearer or cookie_ok,
        method=method,
        passkey_registered=bool(keys),
        passkey_supported=bool(auth.db and auth.rp_id and auth.origin),
        rp_id=auth.rp_id,
    )


def _mount_session_routes(
    api: APIRouter, auth: WebAuth, *, trusted_proxies: tuple[str, ...]
) -> None:
    @api.get("/auth/session")
    def session_status(request: Request) -> AuthSessionStatus:
        return _session_status(auth, request)

    @api.post("/auth/session/login")
    def token_login(
        data: TokenLogin, request: Request, response: Response
    ) -> AuthSessionStatus:
        auth.limit_login(_client_key(request, trusted_proxies))
        if not compare_digest(data.token.encode(), auth.secret.encode()):
            raise Problem("unauthorized", 401)
        _apply_cookie(response, auth.issue_cookie())
        return AuthSessionStatus(
            authenticated=True,
            method="cookie",
            passkey_registered=bool(auth.passkeys()),
            passkey_supported=bool(auth.db and auth.rp_id and auth.origin),
            rp_id=auth.rp_id,
        )

    @api.post("/auth/session/logout")
    def session_logout(request: Request, response: Response) -> Ack:
        auth.revoke_cookie(request.cookies.get(COOKIE_NAME))
        _clear_cookie(response, secure=auth.secure_cookie)
        return Ack(id="session", ok=True)


def _mount_passkey_routes(
    api: APIRouter, auth: WebAuth, *, trusted_proxies: tuple[str, ...]
) -> None:
    @api.post("/auth/passkey/login/options")
    def passkey_login_options(request: Request):
        key = _client_key(request, trusted_proxies)
        auth.limit_login(key)
        return auth.login_options(key)

    @api.post("/auth/passkey/login/verify")
    def passkey_login_verify(
        data: PasskeyLoginVerify, request: Request, response: Response
    ):
        auth.limit_login(_client_key(request, trusted_proxies))
        status, cookie = auth.login_verify(data)
        _apply_cookie(response, cookie)
        return status

    @api.post("/auth/passkey/register/options")
    def passkey_register_options():
        return auth.register_options()

    @api.post("/auth/passkey/register/verify")
    def passkey_register_verify(data: PasskeyRegisterVerify) -> PasskeySummary:
        return auth.register_verify(data)

    @api.get("/auth/passkeys")
    def list_passkeys():
        items = [
            PasskeySummary(
                id=p.id,
                label=p.label,
                created_at=p.created_at,
                last_used_at=p.last_used_at,
            )
            for p in auth.passkeys()
        ]
        return {"total": len(items), "items": items}

    @api.delete("/auth/passkeys/{id}")
    def delete_passkey(id: str) -> Ack:
        return auth.delete_passkey(id)


def router(
    auth: WebAuth, *, trusted_proxies: tuple[str, ...] = DEFAULT_TRUSTED_PROXIES
) -> APIRouter:
    api = APIRouter(prefix="/api/v1")
    _mount_session_routes(api, auth, trusted_proxies=trusted_proxies)
    _mount_passkey_routes(api, auth, trusted_proxies=trusted_proxies)
    return api
