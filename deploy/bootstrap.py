"""Initialize .env and private secret files without overwriting existing state or echoing secrets."""

import argparse
import base64
import os
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_BACKEND_DIR = str(ROOT / "backend")
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from pilot_env import (  # noqa: E402
    COLAB_KEY_NAME,
    CONTAINER_GID,
    DEFAULT_COLAB_KEY_FILE,
    DEFAULT_PORT,
    DEFAULT_TELEGRAM_KEY_FILE,
    DEFAULT_TIMEZONE,
    DEFAULT_WEB_PORT,
    ENV_BOT_TOKEN_FILE,
    ENV_COLAB_ALLOW_ALLOCATE,
    ENV_KEY_FILE,
    ENV_ORIGIN,
    ENV_PORT,
    ENV_PROVIDER,
    ENV_TELEGRAM_USER_ID,
    ENV_TIMEZONE,
    ENV_TOKEN,
    ENV_TRUSTED_PROXIES,
    ENV_WEB_PORT,
    INSTALL_DEFAULT_PROVIDER,
    PROVIDER_MODES,
    compose_files,
    valid_origin,
    valid_port,
    valid_provider,
    valid_telegram_user_id,
    valid_timezone,
    valid_trusted_proxies,
)


def write_private(path, data):
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    if hasattr(os, "O_BINARY"):
        flags |= os.O_BINARY
    fd = os.open(path, flags, 0o600)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
    except Exception:
        path.unlink(missing_ok=True)
        raise
    if os.name == "posix":
        os.chmod(path, 0o600)


def _validate_bootstrap_args(
    *,
    provider,
    port,
    web_port,
    origin,
    trusted_proxies,
    telegram_user_id,
    timezone,
    with_web,
    allow_allocate,
):
    if not valid_provider(provider):
        raise ValueError("invalid provider")
    if not valid_port(port):
        raise ValueError("invalid port")
    if with_web and (not valid_port(web_port) or web_port == port):
        raise ValueError("invalid web port")
    if provider != "disabled":
        if not origin or not valid_origin(origin):
            raise ValueError(f"valid {ENV_ORIGIN} is required")
    elif origin and not valid_origin(origin):
        raise ValueError(f"invalid {ENV_ORIGIN}")
    if trusted_proxies and not valid_trusted_proxies(trusted_proxies):
        raise ValueError(f"invalid {ENV_TRUSTED_PROXIES}")
    if telegram_user_id is not None and not valid_telegram_user_id(telegram_user_id):
        raise ValueError("invalid Telegram user ID")
    if not valid_timezone(timezone):
        raise ValueError(f"invalid {ENV_TIMEZONE}")
    if allow_allocate and provider != "colab":
        raise ValueError("allow_allocate requires provider=colab")


def _prepare_directories_and_keys(root, *, provider, need_secrets, telemetry):
    created = []
    secrets_dir = root / "secrets"
    if need_secrets:
        secrets_dir.mkdir(exist_ok=True, mode=0o700)
        if os.name == "posix":
            os.chmod(secrets_dir, 0o700)

    if provider == "colab":
        key_path = secrets_dir / COLAB_KEY_NAME
        if not key_path.exists():
            key = base64.urlsafe_b64encode(secrets.token_bytes(32))
            write_private(key_path, key + b"\n")
            created.append(f"secrets/{COLAB_KEY_NAME}")

    if telemetry:
        probes_dir = root / "probes"
        probes_dir.mkdir(exist_ok=True, mode=0o750)
        if os.name == "posix":
            os.chmod(probes_dir, 0o750)
        created.append("probes/")

    return created


def _build_env_lines(
    *,
    provider,
    port,
    web_port,
    origin,
    trusted_proxies,
    telegram_user_id,
    timezone,
    telemetry,
    with_web,
    allow_allocate,
    need_secrets,
):
    overlays = compose_files(
        integrations=need_secrets,
        web=with_web,
        telemetry=telemetry,
    )
    lines = [
        f"COMPOSE_FILE={':'.join(overlays)}",
        f"{ENV_TOKEN}={secrets.token_hex(32)}",
        f"{ENV_PORT}={port}",
    ]
    if with_web:
        lines.append(f"{ENV_WEB_PORT}={web_port}")
    lines.extend(
        [
            f"{ENV_PROVIDER}={provider}",
            f"{ENV_COLAB_ALLOW_ALLOCATE}={'true' if allow_allocate else 'false'}",
            f"{ENV_ORIGIN}={origin}",
            f"{ENV_TIMEZONE}={timezone}",
        ]
    )
    if trusted_proxies:
        normalized_proxies = ",".join(
            part.strip() for part in trusted_proxies.split(",")
        )
        lines.append(f"{ENV_TRUSTED_PROXIES}={normalized_proxies}")
    if provider == "colab":
        lines.append(f"{ENV_KEY_FILE}={DEFAULT_COLAB_KEY_FILE}")
    if telegram_user_id is not None:
        lines.append(f"{ENV_BOT_TOKEN_FILE}={DEFAULT_TELEGRAM_KEY_FILE}")
        lines.append(f"{ENV_TELEGRAM_USER_ID}={telegram_user_id}")
    return lines


def bootstrap(
    root,
    *,
    provider=INSTALL_DEFAULT_PROVIDER,
    port=DEFAULT_PORT,
    web_port=DEFAULT_WEB_PORT,
    origin="",
    trusted_proxies="",
    telegram_user_id=None,
    timezone=DEFAULT_TIMEZONE,
    telemetry=False,
    with_web=False,
    allow_allocate=False,
):
    root = Path(root)
    _validate_bootstrap_args(
        provider=provider,
        port=port,
        web_port=web_port,
        origin=origin,
        trusted_proxies=trusted_proxies,
        telegram_user_id=telegram_user_id,
        timezone=timezone,
        with_web=with_web,
        allow_allocate=allow_allocate,
    )

    env_path = root / ".env"
    if env_path.exists():
        raise FileExistsError(".env already exists; refusing to overwrite")

    need_secrets = provider == "colab" or telegram_user_id is not None
    created = _prepare_directories_and_keys(
        root,
        provider=provider,
        need_secrets=need_secrets,
        telemetry=telemetry,
    )
    lines = _build_env_lines(
        provider=provider,
        port=port,
        web_port=web_port,
        origin=origin,
        trusted_proxies=trusted_proxies,
        telegram_user_id=telegram_user_id,
        timezone=timezone,
        telemetry=telemetry,
        with_web=with_web,
        allow_allocate=allow_allocate,
        need_secrets=need_secrets,
    )

    write_private(env_path, ("\n".join(lines) + "\n").encode("ascii"))
    created.append(".env")
    return created


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--provider", choices=PROVIDER_MODES, default=INSTALL_DEFAULT_PROVIDER
    )
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--web-port", type=int, default=DEFAULT_WEB_PORT)
    parser.add_argument("--web", action="store_true", help="Include deploy/web.yml")
    parser.add_argument(
        "--allow-allocate",
        action="store_true",
        help=f"Enable live Colab GPU allocation ({ENV_COLAB_ALLOW_ALLOCATE}=true)",
    )
    parser.add_argument("--origin", default="")
    parser.add_argument(
        "--trusted-proxies",
        default="",
        help=f"Comma-separated trusted proxy IPs/CIDRs ({ENV_TRUSTED_PROXIES})",
    )
    parser.add_argument("--telegram-user-id", default=None)
    parser.add_argument("--timezone", default=DEFAULT_TIMEZONE)
    parser.add_argument("--telemetry", action="store_true")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    try:
        created = bootstrap(
            args.root,
            provider=args.provider,
            port=args.port,
            web_port=args.web_port,
            origin=args.origin,
            trusted_proxies=args.trusted_proxies,
            telegram_user_id=args.telegram_user_id,
            timezone=args.timezone,
            telemetry=args.telemetry,
            with_web=args.web,
            allow_allocate=args.allow_allocate,
        )
    except (ValueError, FileExistsError, OSError) as exc:
        parser.exit(1, f"{exc}\n")
    print("Prepared: " + ", ".join(created))
    if args.telegram_user_id is not None:
        print(
            f"Place your BotFather token on one line in secrets/telegram.key (chmod 640, group {CONTAINER_GID})."
        )


if __name__ == "__main__":
    main()
