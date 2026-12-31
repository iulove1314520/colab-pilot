"""Public OpenAPI authentication schemas and cookie/route constants."""

from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, Field

from models import Model

COOKIE_NAME = "pilot_session"

PUBLIC_AUTH_PATHS = frozenset(
    {
        "/api/v1/auth/session",
        "/api/v1/auth/session/login",
        "/api/v1/auth/session/logout",
        "/api/v1/auth/passkey/login/options",
        "/api/v1/auth/passkey/login/verify",
    }
)


class PasskeySummary(Model):
    id: str
    label: str
    created_at: AwareDatetime
    last_used_at: AwareDatetime | None = None


class AuthSessionStatus(Model):
    authenticated: bool
    method: Literal["bearer", "cookie", "none"]
    passkey_registered: bool
    passkey_supported: bool
    rp_id: str | None = None


class TokenLogin(Model):
    token: str = Field(min_length=1, max_length=256)


class PasskeyRegisterVerify(Model):
    credential: dict[str, Any]
    label: str = Field(default="1Password Passkey", min_length=1, max_length=64)


class PasskeyLoginVerify(Model):
    credential: dict[str, Any]


class PasskeyList(Model):
    total: int
    items: list[PasskeySummary]


class PasskeyOptions(BaseModel, extra="allow"):
    challenge: str
