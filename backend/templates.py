from uuid import uuid4

from fastapi import Request

import auto_schedule
import deployments
from api_common import Pagination
from http_security import command_context
from launch_plan import preview
from models import (
    Ack,
    Deploy,
    Deployment,
    DeploymentState,
    Kind,
    Redeploy,
    Task,
    Template,
    TemplateInput,
)
from plugin_schemas import validate_form
from primitives import Problem, now


def _save_template(store, data, id=None):
    validate_form(data)
    old = store.get(Template, id) if id else None
    task = store.active(Task)
    if old and task and task.template_id == id:
        raise Problem()
    item = Template(
        **data.model_dump(),
        id=id or uuid4().hex,
        is_default=bool(old and old.is_default),
        updated_at=now(),
    )
    store.emit("template.updated", item.id)
    return store.save(item)


def _duplicate_template(store, id: str):
    data = deployments.configuration(store.get(Template, id))
    data.name = data.name[:93] + " (copy)"
    return _save_template(store, data)


def _set_default_template(store, id: str):
    item = store.get(Template, id)
    for other in store.all(Template):
        if other.is_default:
            other.is_default = False
            store.save(other)
    item.is_default = True
    item.updated_at = now()
    store.emit("template.updated", id)
    return store.save(item)


def _remove_template(store, id: str):
    store.get(Template, id)
    task = store.active(Task)
    if task and task.template_id == id:
        raise Problem()
    schedule = auto_schedule.load(store)
    if schedule.template_id == id:
        if schedule.enabled:
            raise Problem("conflict", 409)
        schedule.template_id = None
        store.save(schedule)
        store.emit("auto_schedule.updated")
    store.delete(Template, id)
    store.emit("template.updated", id)
    return Ack(id=id, ok=True)


def _redeploy_local(store, id: str, data: Redeploy | None = None):
    item = store.get(Deployment, id)
    target_session_id = data.session_id if data and data.session_id else item.session_id
    return deployments.deploy(
        store, target_session_id, item.template_id, item.configuration
    )


def _mount_template_queries(api, db, *, allow_deploy):
    @api.get("/templates")
    def templates(page: Pagination, kind: Kind | None = None):
        with db.transaction() as store:
            return page([t for t in store.all(Template) if not kind or t.kind == kind])

    @api.get("/templates/{id}")
    def template(id: str):
        with db.transaction() as store:
            return store.get(Template, id)

    @api.get("/templates/{id}/export")
    def export(id: str):
        return deployments.configuration(template(id))

    if allow_deploy:

        @api.get("/templates/{id}/plan")
        def plan(id: str):
            return preview(deployments.configuration(template(id)))


def _mount_template_mutations(api, db):
    @api.post("/templates")
    @api.post("/templates/import")
    def create(request: Request, data: TemplateInput):
        return db.mutate(
            command_context(request), data, lambda s: _save_template(s, data)
        )

    @api.put("/templates/{id}")
    def update(request: Request, id: str, data: TemplateInput):
        return db.mutate(
            command_context(request), data, lambda s: _save_template(s, data, id)
        )

    @api.post("/templates/{id}/copy")
    def copy(request: Request, id: str):
        return db.mutate(
            command_context(request), None, lambda s: _duplicate_template(s, id)
        )

    @api.post("/templates/{id}/default")
    def default(request: Request, id: str):
        return db.mutate(
            command_context(request), None, lambda s: _set_default_template(s, id)
        )

    @api.delete("/templates/{id}")
    def delete(request: Request, id: str):
        return db.mutate(
            command_context(request), None, lambda s: _remove_template(s, id)
        )


def _mount_deployment_queries(api, db):
    @api.get("/deployments")
    def list_deployments(
        page: Pagination,
        status: DeploymentState | None = None,
        session_id: str | None = None,
    ):
        with db.transaction() as store:
            return page(
                [
                    d
                    for d in store.all(Deployment)
                    if (not status or d.status == status)
                    and (not session_id or d.session_id == session_id)
                ]
            )

    @api.get("/deployments/last")
    def last():
        with db.transaction() as store:
            item = deployments.latest(store)
            if not item:
                raise Problem("not_found", 404)
            return item

    @api.get("/deployments/{id}")
    def deployment(id: str):
        with db.transaction() as store:
            return store.get(Deployment, id)


def _mount_deployment_mutations(api, db, deploy_handlers):
    if deploy_handlers:
        start_fn, cancel_fn, redeploy_fn = deploy_handlers

        @api.post("/deployments")
        def start(request: Request, data: Deploy):
            return start_fn(command_context(request), data)

        @api.post("/deployments/{id}/cancel")
        def cancel(request: Request, id: str):
            return cancel_fn(command_context(request), id)

        @api.post("/deployments/{id}/redeploy")
        def redeploy(request: Request, id: str, data: Redeploy | None = None):
            return redeploy_fn(command_context(request), id, data)

        return

    @api.post("/deployments")
    def start_local(request: Request, data: Deploy):
        return db.mutate(
            command_context(request),
            data,
            lambda s: deployments.deploy(s, data.session_id, data.template_id),
        )

    @api.post("/deployments/{id}/cancel")
    def cancel_local(request: Request, id: str):
        return db.mutate(
            command_context(request),
            None,
            lambda store: deployments.cancel(store, store.get(Deployment, id)),
        )

    @api.post("/deployments/{id}/redeploy")
    def redeploy_local(request: Request, id: str, data: Redeploy | None = None):
        return db.mutate(
            command_context(request),
            data,
            lambda store: _redeploy_local(store, id, data),
        )


def mount(api, db, page_type=Pagination, *, allow_deploy=True, deploy_handlers=None):
    del page_type
    _mount_template_queries(api, db, allow_deploy=allow_deploy)
    _mount_template_mutations(api, db)
    _mount_deployment_queries(api, db)
    if allow_deploy:
        _mount_deployment_mutations(api, db, deploy_handlers)
