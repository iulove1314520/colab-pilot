"""Initialize .env and private secret files without overwriting existing state or echoing secrets."""

import argparse
import base64
import os
import secrets
import sys
from pathlib import Path

try:
    from validation import valid_origin, valid_trusted_proxies
except ModuleNotFoundError:
    _deploy_dir = str(Path(__file__).resolve().parent)
    if _deploy_dir not in sys.path:
        sys.path.insert(0, _deploy_dir)
    from validation import valid_origin, valid_trusted_proxies

ROOT = Path(__file__).resolve().parents[1]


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
    with_web,
    allow_allocate,
):
    if provider not in {"disabled", "mock", "colab"}:
        raise ValueError("invalid provider")
    if not 1024 <= port <= 65535:
        raise ValueError("invalid port")
    if with_web and (not 1024 <= web_port <= 65535 or web_port == port):
        raise ValueError("invalid web port")
    if provider != "disabled":
        if not origin or not valid_origin(origin):
            raise ValueError("valid PILOT_ORIGIN is required")
    elif origin and not valid_origin(origin):
        raise ValueError("invalid PILOT_ORIGIN")
    if trusted_proxies and not valid_trusted_proxies(trusted_proxies):
        raise ValueError("invalid PILOT_TRUSTED_PROXIES")
    if telegram_user_id is not None and (
        not str(telegram_user_id).isdecimal() or int(telegram_user_id) <= 0
    ):
        raise ValueError("invalid Telegram user ID")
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
        key_path = secrets_dir / "colab.key"
        if not key_path.exists():
            key = base64.urlsafe_b64encode(secrets.token_bytes(32))
            write_private(key_path, key + b"\n")
            created.append("secrets/colab.key")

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
    telemetry,
    with_web,
    allow_allocate,
    need_secrets,
):
    compose_files = ["docker-compose.yml"]
    if need_secrets:
        compose_files.append("deploy/integrations.yml")
    if with_web:
        compose_files.append("deploy/web.yml")
    if telemetry:
        compose_files.append("deploy/telemetry.yml")

    lines = [
        f"COMPOSE_FILE={':'.join(compose_files)}",
        f"PILOT_TOKEN={secrets.token_hex(32)}",
        f"PILOT_PORT={port}",
    ]
    if with_web:
        lines.append(f"PILOT_WEB_PORT={web_port}")
    lines.extend(
        [
            f"PILOT_PROVIDER={provider}",
            f"PILOT_COLAB_ALLOW_ALLOCATE={'true' if allow_allocate else 'false'}",
            f"PILOT_ORIGIN={origin}",
        ]
    )
    if trusted_proxies:
        normalized_proxies = ",".join(
            part.strip() for part in trusted_proxies.split(",")
        )
        lines.append(f"PILOT_TRUSTED_PROXIES={normalized_proxies}")
    if provider == "colab":
        lines.append("PILOT_KEY_FILE=/run/pilot/colab.key")
    if telegram_user_id is not None:
        lines.append("PILOT_BOT_TOKEN_FILE=/run/pilot/telegram.key")
        lines.append(f"PILOT_TELEGRAM_USER_ID={telegram_user_id}")
    return lines


def bootstrap(
    root,
    *,
    provider="colab",
    port=18765,
    web_port=18766,
    origin="",
    trusted_proxies="",
    telegram_user_id=None,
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
        "--provider", choices=("disabled", "mock", "colab"), default="colab"
    )
    parser.add_argument("--port", type=int, default=18765)
    parser.add_argument("--web-port", type=int, default=18766)
    parser.add_argument("--web", action="store_true", help="Include deploy/web.yml")
    parser.add_argument(
        "--allow-allocate",
        action="store_true",
        help="Enable live Colab GPU allocation (PILOT_COLAB_ALLOW_ALLOCATE=true)",
    )
    parser.add_argument("--origin", default="")
    parser.add_argument(
        "--trusted-proxies",
        default="",
        help="Comma-separated trusted proxy IPs/CIDRs (PILOT_TRUSTED_PROXIES)",
    )
    parser.add_argument("--telegram-user-id", default=None)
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
            telemetry=args.telemetry,
            with_web=args.web,
            allow_allocate=args.allow_allocate,
        )
    except (ValueError, FileExistsError, OSError) as exc:
        parser.exit(1, f"{exc}\n")
    print("Prepared: " + ", ".join(created))
    if args.telegram_user_id is not None:
        print(
            "Place your BotFather token on one line in secrets/telegram.key (chmod 640, group 10001)."
        )


if __name__ == "__main__":
    main()
