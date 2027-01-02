"""Synthetic OpenAPI request and response example builders."""

import models as m
from plugin_schemas import catalog

FORMAT_SAMPLES = {
    "date-time": "2026-01-01T00:00:00Z",
    "uri": "https://example.invalid/authorize",
}
PRIMITIVE_SAMPLES = {"integer": 1, "number": 1, "boolean": False, "string": "demo"}
AUTOSCHEDULE_BASE = {
    "start_time": "02:00",
    "end_time": "08:00",
    "weekdays": [1, 2, 3, 4, 5, 6, 7],
    "policy": None,
    "template_id": None,
}


def _sample_ref_or_union(schema, schemas):
    if schema.get("$ref") == "#/components/schemas/Rate":
        return {"source": "unavailable", "cu_per_hour": None, "observed_at": None}
    if "$ref" in schema:
        return sample(schemas[schema["$ref"].split("/")[-1]], schemas)
    if {"type": "null"} in schema["anyOf"]:
        return None
    return sample(schema["anyOf"][0], schemas)


def sample(schema, schemas):
    if "default" in schema:
        return schema["default"]
    if "$ref" in schema or "anyOf" in schema:
        return _sample_ref_or_union(schema, schemas)
    if "const" in schema:
        return schema["const"]
    if "enum" in schema:
        return schema["enum"][0]
    if schema.get("format") in FORMAT_SAMPLES:
        return FORMAT_SAMPLES[schema["format"]]
    if schema["type"] == "object":
        return {k: sample(v, schemas) for k, v in schema.get("properties", {}).items()}
    if schema["type"] == "array":
        return [sample(schema["items"], schemas)]
    return PRIMITIVE_SAMPLES[schema["type"]]


def media(schema, value):
    return {"application/json": {"schema": schema, "example": value}}


def _preflight_example(example, _method, _path, _version):
    example.update(
        provider="mock",
        account_id="mock",
        allowed=True,
        balance_cu=1000,
        reserve_cu=50,
        budget_cu=30,
        run_minutes=120,
        claim_minutes=15,
        blockers=[],
        candidates=[
            {
                "gpu": c.gpu.value,
                "min_vram_mib": c.min_vram_mib,
                "rate": {
                    "source": "estimated",
                    "cu_per_hour": 10,
                    "observed_at": example["checked_at"],
                },
                "affordable_seconds": 10800,
                "projected_cu": 20,
                "blockers": [],
            }
            for c in m.Policy().priority
        ],
    )
    return example


def _autoschedule_example(example, method, _path, _version):
    example.update(
        **AUTOSCHEDULE_BASE,
        enabled=method == "put",
        timezone="Asia/Taipei" if method == "put" else "UTC",
        active_now=False,
        current_window_start=None,
        current_window_end=None,
        next_window_start=None,
        next_window_end=None,
        last_window_key=None,
        last_triggered_at=None,
        last_task_id=None,
        last_checked_at=None,
        last_outcome=None,
        last_error=None,
        updated_at="2026-01-01T00:00:00Z" if method == "put" else None,
    )
    return example


def _deployment_example(example, _method, path, _version):
    example["stages"] = [
        {"name": name.value, "status": "pending"} for name in m.StageName
    ]
    if path == "deployments/{id}/cancel":
        example["status"] = "cancelled"
        example["finished_at"] = example["created_at"]
        for stage in example["stages"]:
            stage["status"] = "cancelled"
    return example


def _task_example(example, _method, path, _version):
    example.update(
        attempts=0,
        deadline="2026-01-01T02:00:00Z",
        status={"pause": "paused", "cancel": "cancelled"}.get(
            path.split("/")[-1], "queued"
        ),
    )
    return example


def _session_example(example, _method, path, _version):
    example.update(
        status={"claim": "active", "stop": "releasing", "extend": "active"}.get(
            path.split("/")[-1], "verifying"
        )
    )
    return example


def _deployment_plan_example(_example, _method, _path, _version):
    return m.DeploymentPlan(
        kind="llama_cpp",
        deployable=True,
        required_files=["/content/models/demo.gguf"],
        services=["127.0.0.1:8080"],
        skipped_stages=["download_model"],
        blockers=[],
    ).model_dump(mode="json")


ITEM_EXAMPLES = {
    m.Task: _task_example,
    m.Preflight: _preflight_example,
    m.Health: lambda ex, _m, _p, ver: {**ex, "version": ver},
    m.Session: _session_example,
    m.Dashboard: lambda ex, _m, _p, ver: {
        **ex,
        "health": {**ex["health"], "version": ver},
    },
    m.DeploymentPlan: _deployment_plan_example,
    m.Telegram: lambda ex, _m, _p, _ver: {**ex, "events": m.notifications()},
    m.AutoSchedule: _autoschedule_example,
    m.Deployment: _deployment_example,
}


def response_example(out, method, path, page, response, schemas, version):
    if page:
        if out == m.Bucket:
            return {
                "total": 168,
                "items": [
                    {
                        "key": "1-14",
                        "requests": 4,
                        "successes": 3,
                        "success_ratio": 0.75,
                        "average_wait_seconds": 75,
                        "runtime_seconds": 360,
                        "estimated_cu": 1,
                        "measured_cu": None,
                    }
                ],
            }
        if out == m.PluginSchema:
            items = [item.model_dump(mode="json") for item in catalog("mock")]
            return {"items": items, "total": len(items)}
        return {"items": [], "total": 0}
    example = sample(response, schemas)
    builder = ITEM_EXAMPLES.get(out)
    return builder(example, method, path, version) if builder else example


def request_body_spec(body, ref, schemas):
    schema = ref(body)
    request = sample(schema, schemas)
    if body == m.Toggle:
        request["events"] = {"task.started": False, "task.succeeded": True}
    elif body == m.Schedule:
        request["policy"] = m.Policy().model_dump(mode="json")
        request["account_id"] = "mock"
    elif body == m.AutoScheduleInput:
        request.update(enabled=True, timezone="Asia/Taipei", **AUTOSCHEDULE_BASE)
    elif body == m.AdjustWait:
        request.update(value="1h", timezone=None)
    return {"required": body != m.Redeploy, "content": media(schema, request)}, request
