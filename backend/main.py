import asyncio
import os
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI
from fastapi.routing import APIRoute

import app_routes
import auth_routes
import http_security
import mock_api
import runtime
import stream
import web_auth
from contract import paths
from database import Database


def _validate_config(token: str | None, mode: str | None) -> tuple[str, str]:
    secret = token if token is not None else os.environ.get("PILOT_TOKEN", "")
    if len(secret) < 32 or not secret.isascii() or not secret.isalnum():
        raise ValueError("PILOT_TOKEN must contain at least 32 ASCII letters or digits")
    resolved_mode = mode or os.getenv("PILOT_PROVIDER", "disabled")
    if resolved_mode not in ("disabled", "mock", "colab"):
        raise ValueError("Unsupported provider")
    return secret, resolved_mode


def _init_colab_access(db):
    import google_access

    allow_allocate = os.getenv("PILOT_COLAB_ALLOW_ALLOCATE", "").lower() in {
        "1",
        "true",
        "yes",
    }
    try:
        return google_access.GoogleAccess(
            db, os.getenv("PILOT_KEY_FILE"), allow_allocate=allow_allocate
        )
    except (ValueError, OSError):
        db.engine.dispose()
        raise


def _start_worker(*, mode: str, db, access, run_worker: bool):
    if not run_worker:
        return None
    if mode == "mock":
        return asyncio.create_task(runtime.worker(db, None))
    if access and access.allow_allocate:
        return asyncio.create_task(access.runtime.worker())
    return None


def _build_lifespan(*, mode: str, db, access, bot, run_worker: bool):
    @asynccontextmanager
    async def lifespan(app):
        job = _start_worker(mode=mode, db=db, access=access, run_worker=run_worker)
        app.state.job = job
        polling = (
            asyncio.create_task(bot.run())
            if bot and bot.configured and run_worker
            else None
        )
        app.state.polling = polling
        try:
            yield
        finally:
            for work in (job, polling):
                if work:
                    work.cancel()
                    with suppress(asyncio.CancelledError):
                        await work
            if db:
                db.engine.dispose()

    return lifespan


def _mount_routers(
    app: FastAPI, *, mode: str, db, access, bot, secret: str, origin, auth_svc
) -> None:
    routers = [
        app_routes.router(mode=mode, db=db, access=access, bot=bot),
        auth_routes.router(auth_svc),
    ]
    if db:
        if access:
            import google_routes

            routers.append(google_routes.router(access))
        else:
            routers.append(mock_api.router(db))
    implemented = {
        (route.path, method)
        for router in routers
        for route in router.routes
        if isinstance(route, APIRoute)
        for method in route.methods or ()
    }
    for router in routers:
        app.include_router(router)
    if db:
        stream.mount(app, db, secret, origin, auth_svc)
    for path, operations in paths.items():
        for method in operations:
            if (path, method.upper()) not in implemented:
                app.add_api_route(
                    path, http_security.unsupported, methods=[method.upper()]
                )


def create_app(token: str | None = None, *, mode=None, data_dir=None, run_worker=True):
    secret, mode = _validate_config(token, mode)
    db = (
        Database(
            Path(data_dir or os.getenv("PILOT_DATA_DIR", "data")) / f"{mode}.sqlite"
        )
        if mode != "disabled"
        else None
    )
    access = _init_colab_access(db) if mode == "colab" else None
    bot = None
    if db:
        from telegram_bot import TelegramService

        bot = TelegramService(db, access)

    lifespan = _build_lifespan(
        mode=mode, db=db, access=access, bot=bot, run_worker=run_worker
    )
    app = FastAPI(lifespan=lifespan, openapi_url=None, docs_url=None, redoc_url=None)
    app.state.db = db
    app.state.bot = bot
    app.state.polling = None
    app.state.job = None

    origin = os.getenv("PILOT_ORIGIN")
    auth_svc = web_auth.WebAuth(db, secret, origin)
    app.state.auth = auth_svc

    http_security.register(app, secret=secret, auth_svc=auth_svc)
    _mount_routers(
        app,
        mode=mode,
        db=db,
        access=access,
        bot=bot,
        secret=secret,
        origin=origin,
        auth_svc=auth_svc,
    )
    return app
