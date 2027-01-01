"""HTTP security middleware, error envelope formatting, and exception handlers."""

import asyncio
from secrets import compare_digest
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from auth_schemas import COOKIE_NAME, PUBLIC_AUTH_PATHS
from models import Error
from primitives import CommandContext, Problem


def command_context(request: Request) -> CommandContext:
    return CommandContext(
        idempotency_key=request.headers["idempotency-key"],
        method=request.method,
        path=request.url.path,
        request_id=getattr(request.state, "request_id", None),
    )


def failure(
    request: Request, status: int, code: str, delay: int | None = None
) -> JSONResponse:
    error = Error(
        request_id=request.state.request_id,
        code=code,
        message=code,
        retry_after_seconds=delay,
    )
    return JSONResponse(error.model_dump(), status_code=status)


async def unsupported(request: Request) -> JSONResponse:
    return failure(request, 501, "unsupported")


def _handle_problem(request: Request, exc: Problem) -> JSONResponse:
    delay = None
    if exc.status == 429:
        from colab_attempt import retry_seconds

        delay = retry_seconds(exc.retry_after)
        if delay is None:
            delay = 60
    response = failure(request, exc.status, exc.code, delay)
    if delay is not None:
        response.headers["Retry-After"] = str(delay)
    return response


def _is_cross_site_mutation(
    request: Request, *, bearer_ok: bool, allowed_origin: str | None
) -> bool:
    if request.method in {"GET", "HEAD"} or bearer_ok:
        return False
    origin = request.headers.get("origin")
    return (origin is not None and origin != allowed_origin) or (
        request.headers.get("sec-fetch-site") == "cross-site"
    )


def _missing_idempotency_key(request: Request, *, is_public: bool) -> bool:
    return (
        request.method not in {"GET", "HEAD"}
        and not is_public
        and not request.url.path.startswith("/api/v1/auth/passkey")
        and not 16 <= len(request.headers.get("idempotency-key", "")) <= 128
    )


async def _reject_request(
    request: Request, *, secret: str, auth_svc
) -> JSONResponse | None:
    is_public = request.url.path in PUBLIC_AUTH_PATHS
    bearer_ok = compare_digest(
        request.headers.get("authorization", "").encode(),
        f"Bearer {secret}".encode(),
    )
    if _is_cross_site_mutation(
        request, bearer_ok=bearer_ok, allowed_origin=auth_svc.origin
    ):
        return failure(request, 403, "forbidden")
    if not is_public and not bearer_ok:
        raw_cookie = request.cookies.get(COOKIE_NAME)
        cookie_ok = bool(raw_cookie) and await asyncio.to_thread(
            auth_svc.verify_cookie, raw_cookie
        )
        if not cookie_ok:
            response = failure(request, 401, "unauthorized")
            response.headers["WWW-Authenticate"] = "Bearer"
            return response
    if _missing_idempotency_key(request, is_public=is_public):
        return failure(request, 400, "invalid_request")
    return None


def register(app: FastAPI, *, secret: str, auth_svc) -> None:
    @app.exception_handler(Problem)
    async def problem(request: Request, exc: Problem):
        return _handle_problem(request, exc)

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, _exc: RequestValidationError):
        return failure(request, 422, "invalid_request")

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException):
        return failure(
            request,
            exc.status_code,
            "not_found" if exc.status_code == 404 else "invalid_request",
        )

    @app.middleware("http")
    async def secure(request: Request, call_next):
        request.state.request_id = uuid4().hex
        response = await _reject_request(request, secret=secret, auth_svc=auth_svc)
        if response is None:
            try:
                response = await call_next(request)
            except Exception:  # noqa: BLE001 - never expose provider errors to clients
                response = failure(request, 500, "internal_error")
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Request-ID"] = request.state.request_id
        return response
