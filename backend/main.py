import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.routing import APIRoute

import app_routes
import auth_routes
import http_security
import mock_api
import runtime
import runtime_common
import stream
import telemetry
import web_auth
from config import PilotConfig
from contract import paths
from database import Database


def _init_colab_access(db, cfg: PilotConfig):
    import google_access

    try:
        return google_access.GoogleAccess(
            db, cfg.key_file, allow_allocate=cfg.colab_allow_allocate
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
    app: FastAPI, *, cfg: PilotConfig, db, access, bot, auth_svc
) -> None:
    routers = [
        app_routes.router(
            mode=cfg.provider, db=db, access=access, bot=bot, probe_dir=cfg.probe_dir
        ),
        auth_routes.router(auth_svc, trusted_proxies=cfg.trusted_proxies),
    ]
    if db:
        if access:
            import google_routes

            routers.append(google_routes.router(access, probe_dir=cfg.probe_dir))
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
        stream.mount(app, db, cfg.token, cfg.origin, auth_svc)
    for path, operations in paths.items():
        for method in operations:
            if (path, method.upper()) not in implemented:
                app.add_api_route(
                    path, http_security.unsupported, methods=[method.upper()]
                )


def create_app(
    token: str | None = None,
    *,
    mode=None,
    data_dir=None,
    run_worker=True,
    config: PilotConfig | None = None,
):
    cfg = config or PilotConfig.from_env(token=token, mode=mode, data_dir=data_dir)
    runtime_common.configure_timezone(cfg.timezone)
    telemetry.configure_probe_dir(cfg.probe_dir)
    db = (
        Database(cfg.data_dir / f"{cfg.provider}.sqlite")
        if cfg.provider != "disabled"
        else None
    )
    access = _init_colab_access(db, cfg) if cfg.provider == "colab" else None
    bot = None
    if db:
        from telegram_bot import TelegramService

        bot = TelegramService(db, access, config=cfg)

    lifespan = _build_lifespan(
        mode=cfg.provider, db=db, access=access, bot=bot, run_worker=run_worker
    )
    app = FastAPI(lifespan=lifespan, openapi_url=None, docs_url=None, redoc_url=None)
    app.state.config = cfg
    app.state.db = db
    app.state.bot = bot
    app.state.polling = None
    app.state.job = None

    auth_svc = web_auth.WebAuth(db, cfg.token, cfg.origin)
    app.state.auth = auth_svc

    http_security.register(app, secret=cfg.token, auth_svc=auth_svc)
    _mount_routers(
        app,
        cfg=cfg,
        db=db,
        access=access,
        bot=bot,
        auth_svc=auth_svc,
    )
    return app
