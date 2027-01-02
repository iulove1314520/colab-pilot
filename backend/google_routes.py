"""FastAPI routes for Google OAuth and Colab provider endpoints."""

from fastapi import APIRouter, Request

import primitives
import runtime
import templates
from api_common import (
    Pagination,
    mount_mutations,
    mount_provider_queries,
    mount_readonly,
    mount_session_queries,
)
from google_refresh import list_hardware, merged_sessions_page
from http_security import command_context
from models import Exchange, Session
from telemetry import enrich


def router(access, *, probe_dir: str | None = None):
    api = APIRouter(prefix="/api/v1")

    @api.post("/auth/google/start")
    def start(request: Request):
        return access.start(command_context(request))

    @api.post("/auth/google/complete")
    def complete(request: Request, data: Exchange):
        return access.complete(command_context(request), data)

    @api.post("/accounts/{id}/logout")
    def logout(request: Request, id: str):
        return access.logout(command_context(request), id)

    def read_account():
        return access.read_degraded()[0]

    def get_session(id: str):
        with access.db.transaction() as store:
            local = store.get(Session, id, False)
        if local is not None and local.status != "released":
            return local
        _, remote = access.read_degraded()
        match = next((item for item in remote if item.id == id), local)
        if match is None:
            raise primitives.Problem("not_found", 404)
        return match

    mount_provider_queries(
        api,
        get_account=read_account,
        list_hardware=lambda: list_hardware(access.allow_allocate),
        preflight=access.runtime.preflight,
    )
    mount_session_queries(
        api,
        sessions_page=lambda **kw: merged_sessions_page(access, **kw),
        get_session=get_session,
        project_session=lambda item: enrich(
            runtime.snapshot(item, primitives.now()), probe_dir=probe_dir
        ),
    )
    if access.allow_allocate:
        mount_mutations(
            api,
            schedule=access.runtime.schedule,
            control=access.runtime.control,
            adjust_wait=access.runtime.adjust_wait,
            manage=access.runtime.manage,
        )

    mount_readonly(
        api,
        access.db,
        session_exists=lambda sid: any(
            item.id == sid for item in access.read_degraded()[1]
        ),
    )
    templates.mount(
        api,
        access.db,
        Pagination,
        allow_deploy=access.allow_allocate,
        deploy_handlers=(
            access.runtime.start_deployment,
            access.runtime.cancel_deployment,
            access.runtime.redeploy,
        )
        if access.allow_allocate
        else None,
    )
    return api
