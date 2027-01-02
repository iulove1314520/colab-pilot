"""Canonical WebSocket protocol contract constants, frame schemas, and artifact builder."""

from typing import Literal

from pydantic import Field, NonNegativeInt, TypeAdapter

from models import Model

WS_PATH = "/api/v1/ws"
WS_AUTH_TIMEOUT_SECONDS = 5
HEARTBEAT_INTERVAL_SECONDS = 25.0
WS_HEARTBEAT_TIMEOUT_MS = 60_000
WS_RECONNECT_MIN_MS = 1_000
WS_RECONNECT_MAX_MS = 30_000

WS_CLOSE_MALFORMED = 4400
WS_CLOSE_UNAUTHORIZED = 4401
WS_CLOSE_FORBIDDEN_ORIGIN = 4403


class WsAuthenticateTokenFrame(Model):
    type: Literal["authenticate"]
    token: str = Field(min_length=1)
    after: NonNegativeInt | None = Field(default_factory=lambda: None)


class WsAuthenticateCookieFrame(Model):
    type: Literal["authenticate"]
    use_cookie: Literal[True]
    after: NonNegativeInt | None = Field(default_factory=lambda: None)


class WsReadyFrame(Model):
    type: Literal["ready"]
    latest: NonNegativeInt


class WsHeartbeatFrame(Model):
    type: Literal["heartbeat"]


def _frame_schema(model: type[Model]) -> dict[str, object]:
    return TypeAdapter(model).json_schema()


def build_websocket_contract(version: str) -> dict[str, object]:
    """Build the machine-readable contracts/websocket.json artifact."""
    return {
        "version": version,
        "path": WS_PATH,
        "timing": {
            "auth_timeout_seconds": WS_AUTH_TIMEOUT_SECONDS,
            "heartbeat_interval_seconds": HEARTBEAT_INTERVAL_SECONDS,
            "heartbeat_timeout_ms": WS_HEARTBEAT_TIMEOUT_MS,
            "reconnect_min_ms": WS_RECONNECT_MIN_MS,
            "reconnect_max_ms": WS_RECONNECT_MAX_MS,
        },
        "close_codes": {
            "malformed_input": {
                "code": WS_CLOSE_MALFORMED,
                "retryable": True,
                "description": "Malformed client frame or invalid cursor",
            },
            "authentication_failed": {
                "code": WS_CLOSE_UNAUTHORIZED,
                "retryable": False,
                "close_reason": "auth_expired",
                "description": "Authentication failed or session cookie revoked",
            },
            "origin_denied": {
                "code": WS_CLOSE_FORBIDDEN_ORIGIN,
                "retryable": False,
                "close_reason": "origin_rejected",
                "description": "Origin header did not match allowlist",
            },
        },
        "frames": {
            "client": {
                "authenticate": {
                    "oneOf": [
                        _frame_schema(WsAuthenticateTokenFrame),
                        _frame_schema(WsAuthenticateCookieFrame),
                    ]
                }
            },
            "server": {
                "ready": _frame_schema(WsReadyFrame),
                "heartbeat": _frame_schema(WsHeartbeatFrame),
                "event": {"$ref": "openapi.json#/components/schemas/Event"},
            },
        },
    }
