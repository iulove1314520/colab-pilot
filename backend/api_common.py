"""Canonical shared FastAPI query dependencies and route mounters."""

from typing import Annotated, Literal

from fastapi import Depends, Query, Request
from pydantic import AwareDatetime

import runtime as rt
from analytics import aggregate, resolve_timezone
from http_security import command_context
from models import (
    AdjustWait,
    Deployment,
    Extend,
    Gpu,
    History,
    Schedule,
    Session,
    SessionState,
    Task,
    TaskState,
)
from primitives import Problem, now


class Page:
    def __init__(
        self,
        limit: Annotated[int, Query(ge=1, le=100)] = 20,
        offset: Annotated[int, Query(ge=0)] = 0,
    ):
        self.limit = limit
        self.offset = offset

    def __call__(self, items):
        return {
            "total": len(items),
            "items": items[self.offset : self.offset + self.limit],
        }


Pagination = Annotated[Page, Depends()]


class AnalyticsPage(Page):
    def __init__(
        self,
        limit: Annotated[int, Query(ge=1, le=168)] = 20,
        offset: Annotated[int, Query(ge=0)] = 0,
    ):
        super().__init__(limit, offset)


class Period:
    def __init__(
        self,
        start: Annotated[AwareDatetime | None, Query(alias="from")] = None,
        to: AwareDatetime | None = None,
    ):
        if start and to and start >= to:
            raise Problem("invalid_request", 422)
        self.start = start
        self.end = to

    def __call__(self, at):
        return (not self.start or at >= self.start) and (not self.end or at < self.end)


Window = Annotated[Period, Depends()]


def mount_provider_queries(api, *, get_account, list_hardware, preflight):
    """Mount canonical account, GPU hardware, and scheduler preflight routes."""

    @api.get("/accounts")
    def accounts(page: Pagination):
        item = get_account()
        return page([item] if item else [])

    @api.get("/accounts/{id}")
    def account(id: str):
        item = get_account()
        if not item or item.id != id:
            raise Problem("not_found", 404)
        return item

    @api.get("/gpus")
    def gpus(page: Pagination, account_id: str | None = None):
        if account_id is not None:
            account(account_id)
        return page(list_hardware())

    @api.post("/scheduler/preflight")
    def check_preflight(data: Schedule):
        return preflight(data)


def mount_session_queries(
    api,
    *,
    list_sessions=None,
    sessions_page=None,
    get_session=None,
    project_session=None,
):
    """Mount canonical session listing, lookup, and metrics routes."""
    project = project_session or (lambda item: item)

    @api.get("/sessions")
    def sessions(page: Pagination, status: SessionState | None = None):
        if sessions_page is not None:
            total, items = sessions_page(
                limit=page.limit, offset=page.offset, status=status
            )
            return {"total": total, "items": [project(s) for s in items]}
        items = list_sessions()
        result = page([s for s in items if not status or s.status == status])
        result["items"] = [project(s) for s in result["items"]]
        return result

    @api.get("/sessions/{id}")
    def session(id: str):
        if get_session is not None:
            return project(get_session(id))
        for item in list_sessions():
            if item.id == id:
                return project(item)
        raise Problem("not_found", 404)

    @api.get("/sessions/{id}/metrics")
    def metrics(id: str):
        return session(id).metrics


def mount_mutations(api, *, schedule, control, adjust_wait, manage):
    """Mount canonical task scheduling/control and session management routes."""

    @api.post("/scheduler/tasks")
    def create_task(request: Request, data: Schedule):
        return schedule(command_context(request), data)

    @api.post("/scheduler/tasks/{id}/pause")
    @api.post("/scheduler/tasks/{id}/resume")
    @api.post("/scheduler/tasks/{id}/cancel")
    def control_task(request: Request, id: str):
        action = request.url.path.split("/")[-1]
        return control(command_context(request), id, action)

    @api.post("/scheduler/tasks/{id}/adjust-wait")
    def adjust_task_wait_route(request: Request, id: str, data: AdjustWait):
        return adjust_wait(command_context(request), id, data)

    @api.post("/sessions/{id}/claim")
    @api.post("/sessions/{id}/stop")
    def manage_session(request: Request, id: str):
        action = request.url.path.split("/")[-1]
        return manage(command_context(request), id, action)

    @api.post("/sessions/{id}/extend")
    def extend_session(request: Request, id: str, data: Extend):
        return manage(command_context(request), id, "extend", data)


def _resolve_log_model(path: str):
    if "/scheduler/" in path:
        return Task
    if "/sessions/" in path:
        return Session
    return Deployment


def _query_resource_logs(
    store, model, id: str, page: Page, period: Period, session_exists
):
    if model is Session:
        if not store.get(Session, id, False):
            if session_exists and session_exists(id):
                return {"total": 0, "items": []}
            raise Problem("not_found", 404)
    else:
        store.get(model, id)
    total, items = store.logs_for_resource(
        id,
        limit=page.limit,
        offset=page.offset,
        start=period.start,
        end=period.end,
    )
    return {"total": total, "items": items}


def _query_history_page(
    store,
    page: Page,
    period: Period,
    gpu: Gpu | None,
    status: TaskState | None,
) -> dict:
    total, page_tasks = store.tasks_page(
        limit=page.limit,
        offset=page.offset,
        status=status,
        gpu=gpu,
        start=period.start,
        end=period.end,
    )
    session_ids = [t.session_id for t in page_tasks if t.session_id]
    sessions = store.get_many(Session, session_ids)
    at = now()
    items = []
    for t in page_tasks:
        s = None
        if t.session_id:
            session = sessions.get(t.session_id)
            if session is None:
                raise Problem("not_found", 404)
            s = rt.snapshot(session, at)
        items.append(
            History(
                task=t,
                session=s,
                measured_cu=None,
                wait_seconds=max(
                    0,
                    int(((t.finished_at or at) - t.created_at).total_seconds()),
                ),
            )
        )
    return {"total": total, "items": items}


def _mount_task_readonly(api, db):
    @api.get("/scheduler/tasks/{id}/attempts")
    def attempts(id: str, page: Pagination):
        with db.transaction() as store:
            store.get(Task, id)
            total, items = store.attempts_for_task(
                id, limit=page.limit, offset=page.offset
            )
            return {"total": total, "items": items}

    @api.get("/scheduler/tasks")
    def tasks(page: Pagination, status: TaskState | None = None):
        with db.transaction() as store:
            total, items = store.tasks_page(
                limit=page.limit, offset=page.offset, status=status
            )
            return {"total": total, "items": items}

    @api.get("/scheduler/tasks/{id}")
    def task(id: str):
        with db.transaction() as store:
            return store.get(Task, id)


def _mount_logs_and_reports(api, db, *, session_exists=None):
    @api.get("/sessions/{id}/logs")
    @api.get("/scheduler/tasks/{id}/logs")
    @api.get("/deployments/{id}/logs")
    def record_logs(request: Request, id: str, page: Pagination, period: Window):
        model = _resolve_log_model(request.url.path)
        with db.transaction() as store:
            return _query_resource_logs(store, model, id, page, period, session_exists)

    @api.get("/history")
    def history(
        page: Pagination,
        period: Window,
        gpu: Gpu | None = None,
        status: TaskState | None = None,
    ):
        with db.transaction() as store:
            return _query_history_page(store, page, period, gpu, status)

    @api.get("/analytics")
    def analytics(
        page: Annotated[AnalyticsPage, Depends()],
        period: Window,
        group_by: Literal["gpu", "day", "hour", "month", "weekday_hour"] = "gpu",
        metric: Literal["tasks", "attempts"] = "tasks",
        timezone: Annotated[str, Query(min_length=1, max_length=64)] = "UTC",
        gpu: Gpu | None = None,
    ):
        try:
            resolve_timezone(timezone)
        except ValueError:
            raise Problem("invalid_request", 422) from None
        with db.transaction() as store:
            return page(aggregate(store, period, group_by, metric, timezone, gpu))


def mount_readonly(api, db, *, session_exists=None):
    """Mount canonical read-only DB query routes shared across providers."""
    _mount_task_readonly(api, db)
    _mount_logs_and_reports(api, db, session_exists=session_exists)
