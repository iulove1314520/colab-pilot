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
from storage import now

__all__ = ["Page", "Pagination", "Period", "Window", "mount_readonly", "router"]


def router(db):
    api = APIRouter(prefix="/api/v1")

    def read_account():
        with db.transaction() as store:
            return rt.account(store)

    def run_preflight(data):
        with db.transaction() as store:
            return rt.preflight(store, data)

    def list_sessions():
        with db.transaction() as store:
            return store.all(Session)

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
        list_sessions=list_sessions,
        get_session=get_session,
        project_session=lambda item: rt.snapshot(item, now()),
    )
    mount_mutations(
        api,
        schedule=lambda request, data: db.mutate(
            request, data, lambda s: rt.schedule(s, data)
        ),
        control=lambda request, id, action: db.mutate(
            request, None, lambda s: rt.control(s, id, action)
        ),
        manage=lambda request, id, action, data=None: db.mutate(
            request, data, lambda s: rt.manage(s, id, action, data)
        ),
    )
    mount_readonly(api, db)
    templates.mount(api, db, Pagination)
    return api
