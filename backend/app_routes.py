"""Application-level FastAPI routes and pure settings/dashboard helpers."""

import asyncio

from fastapi import APIRouter, Request

import auto_schedule
import deployments
import mock_api
import runtime
import telemetry
from contract import VERSION
from http_security import command_context
from models import (
    Account,
    AutoSchedule,
    AutoScheduleInput,
    Dashboard,
    Deployment,
    Health,
    Kind,
    Session,
    Settings,
    Task,
    Telegram,
    Toggle,
)
from plugin_schemas import catalog
from runtime_common import add_seconds, validate_policy
from storage import Problem, now


def build_health(mode: str, *, job=None, polling=None) -> Health:
    return Health(
        status="degraded" if any(w and w.done() for w in (job, polling)) else "ok",
        version=VERSION,
        provider=mode,
    )


def assemble_dashboard(
    *,
    health: Health,
    account: Account | None = None,
    task: Task | None = None,
    session: Session | None = None,
    last_deployment: Deployment | None = None,
    at=None,
    enrich_telemetry: bool = False,
) -> Dashboard:
    snap = runtime.snapshot(session, at or now()) if session is not None else None
    if snap is not None and enrich_telemetry:
        snap = telemetry.enrich(snap)
    return Dashboard(
        health=health,
        account=account,
        task=task,
        session=snap,
        last_deployment=last_deployment,
    )


def only_raised_session_cu(
    current: Settings,
    updated: Settings,
    *,
    active_task: Task | None,
    active_session: Session | None,
) -> bool:
    return (
        not active_task
        and active_session is not None
        and active_session.status == "active"
        and updated.max_session_cu > current.max_session_cu
        and updated.model_copy(update={"max_session_cu": current.max_session_cu})
        == current
    )


def validate_settings_update(
    current: Settings,
    updated: Settings,
    *,
    active_task: Task | None,
    active_session: Session | None,
    at=None,
) -> None:
    if (active_task or active_session) and not only_raised_session_cu(
        current,
        updated,
        active_task=active_task,
        active_session=active_session,
    ):
        raise Problem()
    validate_policy(updated.policy)
    add_seconds(at or now(), max(updated.claim_minutes, updated.run_minutes) * 60)


def router(*, mode: str, db, access, bot) -> APIRouter:
    api = APIRouter()

    @api.get("/api/v1/system/health")
    async def health(request: Request) -> Health:
        return build_health(
            mode,
            job=request.app.state.job,
            polling=request.app.state.polling,
        )

    @api.get("/api/v1/dashboard")
    async def dashboard(request: Request) -> Dashboard:
        info = build_health(
            mode,
            job=request.app.state.job,
            polling=request.app.state.polling,
        )
        if db:
            if access:
                account, _ = await asyncio.to_thread(access.read)

                def read_local():
                    with db.transaction() as store:
                        return (
                            store.active(Task),
                            store.active(Session),
                            deployments.latest(store),
                        )

                active_task, active_session, last_dep = await asyncio.to_thread(
                    read_local
                )
                return assemble_dashboard(
                    health=info,
                    account=account,
                    task=active_task,
                    session=active_session,
                    last_deployment=last_dep,
                    enrich_telemetry=True,
                )

            def read():
                with db.transaction() as store:
                    return assemble_dashboard(
                        health=info,
                        account=runtime.account(store),
                        task=store.active(Task),
                        session=store.active(Session),
                        last_deployment=deployments.latest(store),
                    )

            return await asyncio.to_thread(read)
        return assemble_dashboard(health=info)

    @api.get("/api/v1/settings")
    def settings() -> Settings:
        if db:
            with db.transaction() as store:
                return store.settings()
        return Settings()

    @api.get("/api/v1/scheduler/schedule")
    def scheduler_schedule() -> AutoSchedule:
        if db:
            with db.transaction() as store:
                return auto_schedule.view(auto_schedule.load(store), now())
        return AutoSchedule()

    @api.get("/api/v1/plugins/schemas")
    def schemas(page: mock_api.Pagination, kind: Kind | None = None):
        return page(
            catalog(mode, kind, allow_allocate=bool(access and access.allow_allocate))
        )

    @api.get("/api/v1/telegram")
    def telegram() -> Telegram:
        if bot:
            return bot.status()
        return Telegram(configured=False, enabled=False, connected=False)

    if db:

        @api.put("/api/v1/settings")
        def update_settings(request: Request, data: Settings):
            def update(store):
                validate_settings_update(
                    store.settings(),
                    data,
                    active_task=store.active(Task),
                    active_session=store.active(Session),
                )
                store.emit("settings.updated")
                return store.save(data)

            return db.mutate(command_context(request), data, update)

        @api.put("/api/v1/scheduler/schedule")
        def update_scheduler_schedule(request: Request, data: AutoScheduleInput):
            allow_enable = not access or access.allow_allocate
            return db.mutate(
                command_context(request),
                data,
                lambda store: auto_schedule.save_input(
                    store, data, allow_enable=allow_enable
                ),
            )

    if bot:

        @api.post("/api/v1/telegram/test")
        async def test_push(request: Request):
            return await bot.test_push(command_context(request))

        @api.put("/api/v1/telegram")
        def toggle(request: Request, data: Toggle):
            return bot.toggle(command_context(request), data)

    return api
