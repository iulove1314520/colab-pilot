from fastapi import APIRouter

import runtime as rt
import templates
from api_common import (
    Page,
    Pagination,
    Period,
    Window,
    mount_mutations,
    mount_provider_queries,
    mount_readonly,
    mount_session_queries,
)
from models import Session
from primitives import now

__all__ = ["Page", "Pagination", "Period", "Window", "mount_readonly", "router"]


def router(db):
    api = APIRouter(prefix="/api/v1")

    def read_account():
        with db.transaction() as store:
            return rt.account(store)

    def run_preflight(data):
        with db.transaction() as store:
            return rt.preflight(store, data)

    def sessions_page(*, limit: int, offset: int, status=None):
        with db.transaction() as store:
            return store.sessions_page(limit=limit, offset=offset, status=status)

    def get_session(id: str):
        with db.transaction() as store:
            return store.get(Session, id)

    mount_provider_queries(
        api,
        get_account=read_account,
        list_hardware=rt.hardware,
        preflight=run_preflight,
    )
    mount_session_queries(
        api,
        sessions_page=sessions_page,
        get_session=get_session,
        project_session=lambda item: rt.snapshot(item, now()),
    )
    mount_mutations(
        api,
        schedule=lambda ctx, data: db.mutate(ctx, data, lambda s: rt.schedule(s, data)),
        control=lambda ctx, id, action: db.mutate(
            ctx, None, lambda s: rt.control(s, id, action)
        ),
        adjust_wait=lambda ctx, id, data: db.mutate(
            ctx, data, lambda s: rt.adjust_wait(s, id, data)
        ),
        manage=lambda ctx, id, action, data=None: db.mutate(
            ctx, data, lambda s: rt.manage(s, id, action, data)
        ),
    )
    mount_readonly(api, db)
    templates.mount(api, db, Pagination)
    return api
