"""Stdlib-only canonical PILOT_* constants, defaults, and strict validators.

Shared between the backend runtime (via ``backend/config.py``) and host-side
deployment scripts (``deploy/bootstrap.py``, ``deploy/preflight.py``) so both
environments enforce identical configuration rules without third-party imports.
"""

from ipaddress import ip_network
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

# Canonical PILOT_* environment variable names.
ENV_TOKEN = "PILOT_TOKEN"
ENV_PORT = "PILOT_PORT"
ENV_WEB_PORT = "PILOT_WEB_PORT"
ENV_PROVIDER = "PILOT_PROVIDER"
ENV_COLAB_ALLOW_ALLOCATE = "PILOT_COLAB_ALLOW_ALLOCATE"
ENV_DATA_DIR = "PILOT_DATA_DIR"
ENV_ORIGIN = "PILOT_ORIGIN"
ENV_TRUSTED_PROXIES = "PILOT_TRUSTED_PROXIES"
ENV_KEY_FILE = "PILOT_KEY_FILE"
ENV_BOT_TOKEN_FILE = "PILOT_BOT_TOKEN_FILE"
ENV_BOT_TOKEN = "PILOT_BOT_TOKEN"
ENV_TELEGRAM_USER_ID = "PILOT_TELEGRAM_USER_ID"
ENV_TIMEZONE = "PILOT_TIMEZONE"
ENV_PROBE_DIR = "PILOT_PROBE_DIR"

# Shared operational defaults and container constants.
DEFAULT_PORT = 18765
DEFAULT_WEB_PORT = 18766
MIN_PORT = 1024
MAX_PORT = 65535

PROVIDER_MODES: tuple[str, ...] = ("disabled", "mock", "colab")
DEFAULT_PROVIDER = "disabled"
INSTALL_DEFAULT_PROVIDER = "colab"
DEFAULT_DATA_DIR = "data"

CONTAINER_UID = 10001
CONTAINER_GID = 10001
CONTAINER_DATA_DIR = "/data"
CONTAINER_SECRETS_DIR = "/run/pilot"
COLAB_KEY_NAME = "colab.key"
TELEGRAM_KEY_NAME = "telegram.key"
DEFAULT_COLAB_KEY_FILE = f"{CONTAINER_SECRETS_DIR}/{COLAB_KEY_NAME}"
DEFAULT_TELEGRAM_KEY_FILE = f"{CONTAINER_SECRETS_DIR}/{TELEGRAM_KEY_NAME}"
DEFAULT_PROBE_DIR = "/run/pilot-probes"

DEFAULT_TIMEZONE = "Asia/Taipei"
DEFAULT_TRUSTED_PROXIES: tuple[str, ...] = ("127.0.0.1", "::1")
TRUTHY_VALUES: frozenset[str] = frozenset({"1", "true", "yes"})

MIN_TOKEN_LENGTH = 32
MIN_TOKEN_UNIQUE_CHARS = 8

COMPOSE_BASE_FILE = "docker-compose.yml"
COMPOSE_INTEGRATIONS_FILE = "deploy/integrations.yml"
COMPOSE_WEB_FILE = "deploy/web.yml"
COMPOSE_TELEMETRY_FILE = "deploy/telemetry.yml"
COMPOSE_OVERLAY_ORDER: tuple[str, ...] = (
    COMPOSE_BASE_FILE,
    COMPOSE_INTEGRATIONS_FILE,
    COMPOSE_WEB_FILE,
    COMPOSE_TELEMETRY_FILE,
)


def compose_files(
    *,
    integrations: bool = False,
    web: bool = False,
    telemetry: bool = False,
) -> list[str]:
    """Return Compose files in canonical overlay order."""
    files = [COMPOSE_BASE_FILE]
    if integrations:
        files.append(COMPOSE_INTEGRATIONS_FILE)
    if web:
        files.append(COMPOSE_WEB_FILE)
    if telemetry:
        files.append(COMPOSE_TELEMETRY_FILE)
    return files


def valid_port(port: int) -> bool:
    return (
        isinstance(port, int)
        and not isinstance(port, bool)
        and (MIN_PORT <= port <= MAX_PORT)
    )


def parse_bool(value: str | None) -> bool:
    return (value or "").strip().lower() in TRUTHY_VALUES


def valid_token(value: str) -> bool:
    return (
        isinstance(value, str)
        and len(value) >= MIN_TOKEN_LENGTH
        and value.isascii()
        and value.isalnum()
        and len(set(value)) >= MIN_TOKEN_UNIQUE_CHARS
    )


def validate_token(value: str) -> str:
    if not valid_token(value):
        raise ValueError(
            f"{ENV_TOKEN} must contain at least {MIN_TOKEN_LENGTH} ASCII letters "
            f"or digits with at least {MIN_TOKEN_UNIQUE_CHARS} unique characters"
        )
    return value


def valid_provider(value: str) -> bool:
    return isinstance(value, str) and value in PROVIDER_MODES


def validate_provider(value: str) -> str:
    if not valid_provider(value):
        raise ValueError("Unsupported provider")
    return value


def valid_origin(value: str) -> bool:
    if not isinstance(value, str) or "\r" in value or "\n" in value:
        return False
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError:
        return False
    if (
        not url.hostname
        or url.username
        or url.password
        or url.path
        or url.query
        or url.fragment
        or port == 0
    ):
        return False
    return url.scheme == "https" or (
        url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1"}
    )


def validate_origin(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    if not valid_origin(value):
        raise ValueError(f"Invalid {ENV_ORIGIN}")
    return value


def valid_trusted_proxies(value: str) -> bool:
    if not isinstance(value, str) or "\r" in value or "\n" in value:
        return False
    if not value.strip():
        return value == ""
    for part in value.split(","):
        entry = part.strip()
        if not entry:
            return False
        try:
            ip_network(entry, strict=False)
        except ValueError:
            return False
    return True


def parse_trusted_proxies(value: str | None) -> tuple[str, ...]:
    if value is None or value == "":
        return DEFAULT_TRUSTED_PROXIES
    if not valid_trusted_proxies(value):
        raise ValueError(f"Invalid {ENV_TRUSTED_PROXIES}")
    return tuple(part.strip() for part in value.split(","))


def valid_timezone(value: str) -> bool:
    if not isinstance(value, str) or "\r" in value or "\n" in value:
        return False
    cleaned = value.strip()
    if not cleaned or cleaned != value:
        return False
    try:
        ZoneInfo(cleaned)
    except (ZoneInfoNotFoundError, KeyError, ValueError):
        return False
    return True


def validate_timezone(value: str | None) -> str:
    if value is None or value == "":
        return DEFAULT_TIMEZONE
    if not valid_timezone(value):
        raise ValueError(f"Invalid {ENV_TIMEZONE}")
    return value


def valid_telegram_user_id(value: str | int) -> bool:
    if isinstance(value, bool):
        return False
    text = str(value)
    if not text or "\r" in text or "\n" in text:
        return False
    return text.isascii() and text.isdecimal() and int(text) > 0


def parse_telegram_user_id(value: str | int | None) -> int:
    if value is None or value == "":
        return 0
    if not valid_telegram_user_id(value):
        raise ValueError(f"Invalid {ENV_TELEGRAM_USER_ID}")
    return int(value)
