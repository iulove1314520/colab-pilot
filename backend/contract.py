"""OpenAPI and WebSocket contract assembly and artifact emission."""

import json
from pathlib import Path

from pydantic import TypeAdapter

import auth_schemas as w
import models as m
from contract_examples import sample
from contract_routes import register_routes
from ws_contract import build_websocket_contract

ROOT = Path(__file__).resolve().parents[1] / "contracts"
VERSION = "0.9.0"

schemas: dict[str, object] = {}


def ref(t):
    if isinstance(t, str):
        return {"$ref": "#/components/schemas/" + t}
    schema = TypeAdapter(t).json_schema(ref_template="#/components/schemas/{model}")
    schemas.update(schema.pop("$defs", {}))
    if "$ref" in schema:
        return schema
    schemas[t.__name__] = schema
    return ref(t.__name__)


paths, errors, examples = register_routes(schemas, ref, VERSION)

spec = {
    "openapi": "3.1.0",
    "info": {
        "title": "Colab Pilot",
        "version": VERSION,
        "description": "Target contract. Example values are synthetic. See websocket.md and websocket.json for /api/v1/ws.",
    },
    "security": [{"Bearer": []}, {"SessionCookie": []}],
    "paths": paths,
    "components": {
        "securitySchemes": {
            "SessionCookie": {"type": "apiKey", "in": "cookie", "name": w.COOKIE_NAME},
            "Bearer": {"type": "http", "scheme": "bearer"},
        },
        "schemas": schemas,
        "responses": errors,
    },
}


def artifacts():
    return {
        "openapi.json": spec,
        "enums.json": {
            **{k: v["enum"] for k, v in schemas.items() if "enum" in v},
            **{
                f"{k}.{field}": prop["enum"]
                for k, v in schemas.items()
                for field, prop in v.get("properties", {}).items()
                if "enum" in prop
            },
            "analytics.group_by": ["gpu", "hour", "day", "month", "weekday_hour"],
            "analytics.metric": ["tasks", "attempts"],
        },
        "websocket.json": build_websocket_contract(VERSION),
        "examples/http.json": examples,
        "examples/event.json": {**sample(ref(m.Event), schemas), "resource_id": "demo"},
        "examples/error.json": errors["429"]["content"]["application/json"]["example"],
    }


if __name__ == "__main__":
    for name, data in artifacts().items():
        (ROOT / name).write_text(
            json.dumps(data, indent=2, ensure_ascii=False) + "\n",
            encoding="utf8",
            newline="\n",
        )
