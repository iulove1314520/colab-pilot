"""OpenAPI path and operation declarations for Colab Pilot."""

import auth_schemas as w
import models as m
from contract_examples import media, request_body_spec, response_example

ERROR_STATUSES = [
    (400, "invalid_request"),
    (401, "unauthorized"),
    (403, "forbidden"),
    (404, "not_found"),
    (409, "conflict"),
    (422, "invalid_request"),
    (429, "rate_limited"),
    (500, "internal_error"),
    (501, "unsupported"),
    (503, "provider_unavailable"),
]

DATE_SCHEMA = {"type": "string", "format": "date-time"}
PERIOD_FILTERS = {"from": DATE_SCHEMA, "to": DATE_SCHEMA}
STRING_SCHEMA = {"type": "string"}
ANALYTICS_FILTERS = {
    **PERIOD_FILTERS,
    "gpu": m.Gpu,
    "metric": {
        "type": "string",
        "enum": ["tasks", "attempts"],
        "default": "tasks",
        "description": "Attempts count confirmed success and capacity_exhausted by attempt start time and requested GPU.",
    },
    "timezone": {
        "type": "string",
        "default": "UTC",
        "description": "IANA bucket timezone (e.g. UTC, Asia/Taipei, America/New_York). Range bounds remain absolute.",
    },
    "group_by": {
        "type": "string",
        "enum": ["gpu", "hour", "day", "month", "weekday_hour"],
        "default": "gpu",
    },
}


def param(name, schema, where="query"):
    return {"name": name, "in": where, "required": where != "query", "schema": schema}


def _page_schema(out, response, ref, schemas):
    name = out.__name__ + "Page"
    schemas[name] = {
        "type": "object",
        "required": ["items", "total"],
        "properties": {
            "items": {"type": "array", "items": response},
            "total": {"type": "integer", "minimum": 0},
        },
    }
    return ref(name)


def _route_params(method, path, page, filters, ref):
    params = []
    if "{id}" in path:
        params.append(param("id", {"type": "string", "minLength": 1}, "path"))
    if method != "get" and not path.startswith(("auth/session", "auth/passkey")):
        params.append(
            param(
                "Idempotency-Key",
                {"type": "string", "minLength": 16, "maxLength": 128},
                "header",
            )
        )
    if page:
        params.extend(
            [
                param(
                    "limit",
                    {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 168 if path == "analytics" else 100,
                        "default": 20,
                    },
                ),
                param("offset", {"type": "integer", "minimum": 0, "default": 0}),
            ]
        )
    for key, value in (filters or {}).items():
        params.append(param(key, value if isinstance(value, dict) else ref(value)))
    return params


def _error_responses(headers, ref, errors):
    responses = {}
    for status, code in ERROR_STATUSES:
        key = str(status)
        responses[key] = {"$ref": "#/components/responses/" + key}
        errors[key] = {
            "description": code,
            "headers": {
                **headers,
                **(
                    {"Retry-After": {"schema": {"type": "string"}}}
                    if status == 429
                    else {}
                ),
            },
            "content": media(
                ref(m.Error), {"code": code, "request_id": "req_demo", "message": code}
            ),
        }
    return responses


def _register_collection_routes(add_route):
    for path, out in [
        ("system/health", m.Health),
        ("dashboard", m.Dashboard),
        ("settings", m.Settings),
        ("telegram", m.Telegram),
        ("accounts/{id}", m.Account),
        ("sessions/{id}/metrics", m.Metrics),
        ("templates/{id}/export", m.TemplateInput),
        ("deployments/last", m.Deployment),
    ]:
        add_route("get", path, out)

    for path, out, filters in [
        ("accounts", m.Account, {}),
        ("gpus", m.Hardware, {"account_id": STRING_SCHEMA}),
        ("scheduler/tasks", m.Task, {"status": m.TaskState}),
        ("scheduler/tasks/{id}/attempts", m.AttemptRecord, {}),
        ("sessions", m.Session, {"status": m.SessionState}),
        ("templates", m.Template, {"kind": m.Kind}),
        (
            "deployments",
            m.Deployment,
            {"status": m.DeploymentState, "session_id": STRING_SCHEMA},
        ),
        ("history", m.History, {**PERIOD_FILTERS, "gpu": m.Gpu, "status": m.TaskState}),
        ("analytics", m.Bucket, ANALYTICS_FILTERS),
    ]:
        add_route("get", path, out, page=True, filters=filters)
        if path in ["scheduler/tasks", "sessions", "templates", "deployments"]:
            add_route("get", path + "/{id}", out)
            if path != "templates":
                add_route(
                    "get", path + "/{id}/logs", m.Log, page=True, filters=PERIOD_FILTERS
                )


def _register_mutation_and_auth_routes(add_route):
    for path, out, body in [
        ("auth/google/start", m.OAuth, None),
        ("auth/google/complete", m.Account, m.Exchange),
        ("accounts/{id}/logout", m.Ack, None),
        ("scheduler/tasks", m.Task, m.Schedule),
        ("scheduler/preflight", m.Preflight, m.Schedule),
        ("templates", m.Template, m.TemplateInput),
        ("templates/import", m.Template, m.TemplateInput),
        ("deployments", m.Deployment, m.Deploy),
        ("deployments/{id}/redeploy", m.Deployment, m.Redeploy),
    ]:
        add_route("post", path, out, body)

    for path, out, actions in [
        ("scheduler/tasks", m.Task, "pause resume cancel adjust-wait"),
        ("sessions", m.Session, "claim extend stop"),
        ("templates", m.Template, "copy default"),
    ]:
        for action in actions.split():
            add_route(
                "post",
                path + "/{id}/" + action,
                out,
                {"extend": m.Extend, "adjust-wait": m.AdjustWait}.get(action),
            )

    add_route("get", "templates/{id}/plan", m.DeploymentPlan)
    add_route("post", "deployments/{id}/cancel", m.Deployment)
    add_route("delete", "templates/{id}", m.Ack)
    add_route("put", "templates/{id}", m.Template, m.TemplateInput)
    add_route("put", "settings", m.Settings, m.Settings)
    add_route("get", "scheduler/schedule", m.AutoSchedule)
    add_route("put", "scheduler/schedule", m.AutoSchedule, m.AutoScheduleInput)
    add_route("put", "telegram", m.Telegram, m.Toggle)
    add_route(
        "get", "plugins/schemas", m.PluginSchema, page=True, filters={"kind": m.Kind}
    )
    add_route("post", "telegram/test", m.Ack)
    add_route("get", "auth/session", w.AuthSessionStatus)
    add_route("post", "auth/session/login", w.AuthSessionStatus, w.TokenLogin)
    add_route("post", "auth/session/logout", m.Ack)
    add_route("post", "auth/passkey/login/options", w.PasskeyOptions)
    add_route(
        "post", "auth/passkey/login/verify", w.AuthSessionStatus, w.PasskeyLoginVerify
    )
    add_route("post", "auth/passkey/register/options", w.PasskeyOptions)
    add_route(
        "post",
        "auth/passkey/register/verify",
        w.PasskeySummary,
        w.PasskeyRegisterVerify,
    )
    add_route("get", "auth/passkeys", w.PasskeyList)
    add_route("delete", "auth/passkeys/{id}", m.Ack)


def register_routes(schemas, ref, version):
    paths: dict[str, dict[str, object]] = {}
    errors: dict[str, object] = {}
    examples: dict[str, object] = {}

    def add_route(method, path, out, body=None, page=False, filters=None):
        method = method.lower()
        op = (
            method
            + "_"
            + path.replace("/{id}", "_by_id").replace("/", "_").replace("-", "_")
        )
        params = _route_params(method, path, page, filters, ref)
        response = _page_schema(out, ref(out), ref, schemas) if page else ref(out)
        example = response_example(out, method, path, page, response, schemas, version)
        headers = {"X-Request-ID": {"schema": {"type": "string"}}}
        responses = {
            "200": {
                "description": "Snapshot after acceptance",
                "headers": headers,
                "content": media(response, example),
            },
            **_error_responses(headers, ref, errors),
        }
        entry: dict[str, object] = {
            "operationId": op,
            "tags": [path.split("/")[0]],
            "parameters": params,
            "responses": responses,
        }
        if "/api/v1/" + path in w.PUBLIC_AUTH_PATHS:
            entry["security"] = []
        examples[op] = {"response": example}
        if body:
            entry["requestBody"], examples[op]["request"] = request_body_spec(
                body, ref, schemas
            )
        paths.setdefault("/api/v1/" + path, {})[method] = entry

    ref(m.Event)
    _register_collection_routes(add_route)
    _register_mutation_and_auth_routes(add_route)
    return paths, errors, examples
