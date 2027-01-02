"""Validate a first install without starting containers or printing resolved secrets."""

import argparse
import json
import os
import socket
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_BACKEND_DIR = str(ROOT / "backend")
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

import pilot_env as pe  # noqa: E402
from pilot_env import valid_origin, valid_trusted_proxies  # noqa: E402

_HOST_DOCKER_CMD = (
    "docker",
    "context",
    "inspect",
    "--format",
    "{{.Endpoints.docker.Host}}",
)
_PS_CMD = (
    "docker",
    "ps",
    "-aq",
    "--filter",
    "label=com.docker.compose.project=colab-pilot",
)
_VOL_CMD = ("docker", "volume", "ls", "-q", "--filter", "name=^colab-pilot_pilot_data$")


def readable_by_backend(path, directory=False):
    if not sys.platform.startswith("linux"):
        return True
    info = path.stat()
    bits = 5 if directory else 4
    shift = (
        6
        if info.st_uid == pe.CONTAINER_UID
        else 3
        if info.st_gid == pe.CONTAINER_GID
        else 0
    )
    return (info.st_mode >> shift) & bits == bits


def _check_web_service(web, backend_port, require):
    require(
        web.get("read_only")
        and not web.get("privileged")
        and "ALL" in web.get("cap_drop", [])
        and "no-new-privileges:true" in web.get("security_opt", []),
        "web container restrictions missing",
    )
    web_ports = web.get("ports", [])
    require(
        len(web_ports) == 1
        and web_ports[0].get("host_ip") == "127.0.0.1"
        and web_ports[0].get("target") == 8080,
        "web binding must be loopback only",
    )
    web_port = int(web_ports[0]["published"]) if web_ports else 0
    require(pe.valid_port(web_port) and web_port != backend_port, "invalid web port")


def _check_origin(origin, mode, errors, require):
    if origin:
        require(valid_origin(origin), "invalid exact management origin")
    elif mode != "disabled":
        errors.append(f"{pe.ENV_ORIGIN} missing")


def _check_trusted_proxies(env, require):
    trusted_proxies = env.get(pe.ENV_TRUSTED_PROXIES)
    if trusted_proxies is not None:
        require(
            valid_trusted_proxies(str(trusted_proxies)),
            f"invalid {pe.ENV_TRUSTED_PROXIES}",
        )


def _check_timezone(env, require):
    timezone = env.get(pe.ENV_TIMEZONE)
    if timezone is not None and timezone != "":
        require(pe.valid_timezone(str(timezone)), f"invalid {pe.ENV_TIMEZONE}")


def _check_mounts_and_secrets(app, env, mode, require):
    mounts = {v["target"]: v for v in app.get("volumes", [])}
    allowed_mounts = {
        pe.CONTAINER_DATA_DIR,
        pe.CONTAINER_SECRETS_DIR,
        pe.DEFAULT_PROBE_DIR,
    }
    require(
        set(mounts) <= allowed_mounts
        and mounts.get(pe.CONTAINER_DATA_DIR, {}).get("type") == "volume",
        "unexpected mounts or missing data volume",
    )
    probe = mounts.get(pe.DEFAULT_PROBE_DIR)
    if probe or env.get(pe.ENV_PROBE_DIR):
        directory = ROOT / "probes"
        require(
            mode == "colab"
            and env.get(pe.ENV_PROBE_DIR) == pe.DEFAULT_PROBE_DIR
            and probe
            and probe.get("type") == "bind"
            and probe.get("read_only")
            and Path(probe["source"]).resolve() == directory.resolve()
            and directory.is_dir()
            and not directory.is_symlink()
            and not directory.stat().st_mode & 0o022
            and readable_by_backend(directory, directory=True)
            and (
                not sys.platform.startswith("linux")
                or (
                    directory.stat().st_gid == pe.CONTAINER_GID
                    and directory.stat().st_mode & 0o2000
                )
            ),
            "invalid or writable probe mount",
        )
    secret_mount = mounts.get(pe.CONTAINER_SECRETS_DIR)
    if secret_mount:
        require(
            secret_mount.get("type") == "bind"
            and secret_mount.get("read_only")
            and Path(secret_mount["source"]).resolve() == (ROOT / "secrets").resolve(),
            "invalid private secret mount",
        )
    key, bot = env.get(pe.ENV_KEY_FILE), env.get(pe.ENV_BOT_TOKEN_FILE)
    user = env.get(pe.ENV_TELEGRAM_USER_ID) or ""
    require(
        not env.get(pe.ENV_BOT_TOKEN),
        f"use {pe.ENV_BOT_TOKEN_FILE} instead of raw {pe.ENV_BOT_TOKEN}",
    )
    if mode == "colab":
        require(bool(key), "missing Colab encryption key")
    if user or bot:
        require(
            bool(bot and pe.valid_telegram_user_id(user)),
            "incomplete Telegram configuration",
        )
    for value, name in ((key, pe.COLAB_KEY_NAME), (bot, pe.TELEGRAM_KEY_NAME)):
        if not value:
            continue
        path = ROOT / "secrets" / name
        require(
            secret_mount and value == f"{pe.CONTAINER_SECRETS_DIR}/{name}",
            "secret path must match read-only mount",
        )
        require(
            path.is_file() and not path.is_symlink() and path.stat().st_size > 0,
            "missing or invalid " + name,
        )
        if path.is_file():
            require(
                readable_by_backend(path.parent, directory=True)
                and readable_by_backend(path),
                f"container user {pe.CONTAINER_UID} cannot read {name}",
            )
            require(not path.stat().st_mode & 0o007, "world-accessible " + name)


def inspect_config(config):
    errors = []

    def require(condition, reason):
        if not condition:
            errors.append(reason)

    require(config.get("name") == "colab-pilot", "unexpected project name")
    services = config["services"]
    require(
        set(services) <= {"backend", "web"} and "backend" in services,
        "unexpected services",
    )
    app = services["backend"]
    require(
        app.get("read_only")
        and not app.get("privileged")
        and "ALL" in app.get("cap_drop", [])
        and "no-new-privileges:true" in app.get("security_opt", []),
        "container restrictions missing",
    )
    require(
        not app.get("network_mode")
        and not app.get("devices")
        and not app.get("cap_add"),
        "unsafe container settings",
    )
    ports = app.get("ports", [])
    require(
        len(ports) == 1
        and ports[0].get("host_ip") == "127.0.0.1"
        and ports[0].get("target") == 8000,
        "management binding must be loopback only",
    )
    port = int(ports[0]["published"]) if ports else 0
    require(pe.valid_port(port), "invalid management port")
    if "web" in services:
        _check_web_service(services["web"], port, require)
    env = app["environment"]
    token = env.get(pe.ENV_TOKEN) or ""
    require(pe.valid_token(token), "operator token missing, invalid or repetitive")
    mode = env.get(pe.ENV_PROVIDER)
    require(pe.valid_provider(mode), "invalid provider")
    _check_origin(env.get(pe.ENV_ORIGIN) or "", mode, errors, require)
    _check_trusted_proxies(env, require)
    _check_timezone(env, require)
    _check_mounts_and_secrets(app, env, mode, require)
    return errors, port


def command(args):
    result = subprocess.run(args, cwd=ROOT, timeout=30, capture_output=True, check=True)
    return result.stdout


def _build_compose_command(args):
    compose = (
        [str(args.compose_bin.resolve())] if args.compose_bin else ["docker", "compose"]
    )
    for filename in pe.compose_files(
        integrations=args.integrations, web=args.web, telemetry=args.telemetry
    ):
        compose += ["-f", filename]
    return compose


def _run_host_checks(port, web_port, errors):
    if sys.platform != "linux":
        errors.append("first install requires a Linux host")
    if os.environ.get("DOCKER_HOST") or not command(
        _HOST_DOCKER_CMD
    ).strip().startswith(b"unix://"):
        errors.append("local Docker socket required")
    elif command(_PS_CMD).strip():
        errors.append("existing Compose project detected")
    elif command(_VOL_CMD).strip():
        errors.append("existing database volume detected")
    for check_port, label in (
        (port, "management port unavailable"),
        *([(web_port, "web port unavailable")] if web_port else []),
    ):
        with socket.socket() as sock:
            try:
                sock.bind(("127.0.0.1", check_port))
            except OSError:
                errors.append(label)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--integrations", action="store_true")
    parser.add_argument("--web", action="store_true")
    parser.add_argument("--telemetry", action="store_true")
    parser.add_argument("--config-only", action="store_true")
    parser.add_argument("--compose-bin", type=Path, help="Standalone Compose v2 binary")
    args = parser.parse_args()
    compose = _build_compose_command(args)
    try:
        config = json.loads(command([*compose, "config", "--format", "json"]))
        errors, port = inspect_config(config)
        web_ports = config.get("services", {}).get("web", {}).get("ports", [])
        web_port = int(web_ports[0]["published"]) if web_ports else None
        env = ROOT / ".env"
        if env.is_file() and env.stat().st_mode & 0o077:
            errors.append("restrict .env to its owner")
        if not args.config_only:
            _run_host_checks(port, web_port, errors)
    except (
        OSError,
        subprocess.SubprocessError,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        AttributeError,
    ):
        parser.exit(
            2,
            "Preflight incomplete. Check Compose, environment, Docker access and configuration.\n",
        )
    if errors:
        parser.exit(1, "\n".join(errors) + "\n")
    print("Configuration valid" if args.config_only else "First-install checks passed")


if __name__ == "__main__":
    main()
