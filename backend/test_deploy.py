import importlib.util
import os
import stat
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from cryptography.fernet import Fernet

ROOT = Path(__file__).resolve().parents[1]


def load_deploy_module(name):
    path = ROOT / "deploy" / f"{name}.py"
    spec = importlib.util.spec_from_file_location(f"deploy_{name}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


validation_mod = load_deploy_module("validation")
bootstrap_mod = load_deploy_module("bootstrap")
preflight_mod = load_deploy_module("preflight")


def valid_compose(
    root, *, mode="colab", token="a1b2c3d4" * 4, origin="https://pilot.example.invalid"
):
    env = {
        "PILOT_TOKEN": token,
        "PILOT_PROVIDER": mode,
        "PILOT_DATA_DIR": "/data",
        "PILOT_ORIGIN": origin,
    }
    volumes = [{"type": "volume", "source": "pilot_data", "target": "/data"}]
    if mode == "colab":
        env["PILOT_KEY_FILE"] = "/run/pilot/colab.key"
        volumes.append(
            {
                "type": "bind",
                "source": str(root / "secrets"),
                "target": "/run/pilot",
                "read_only": True,
            }
        )
    return {
        "name": "colab-pilot",
        "services": {
            "backend": {
                "read_only": True,
                "cap_drop": ["ALL"],
                "security_opt": ["no-new-privileges:true"],
                "ports": [
                    {"host_ip": "127.0.0.1", "published": "18765", "target": 8000}
                ],
                "environment": env,
                "volumes": volumes,
            }
        },
    }


def test_bootstrap_creates_private_files_without_echoing_secrets(tmp_path, capsys):
    created = bootstrap_mod.bootstrap(
        tmp_path,
        provider="colab",
        port=18765,
        origin="https://pilot.example.invalid",
        telegram_user_id="123456",
        telemetry=True,
    )
    assert set(created) == {".env", "secrets/colab.key", "probes/"}
    env_text = (tmp_path / ".env").read_text(encoding="ascii")
    key_bytes = (tmp_path / "secrets" / "colab.key").read_bytes().strip()
    Fernet(key_bytes)
    token = [
        line.split("=", 1)[1]
        for line in env_text.splitlines()
        if line.startswith("PILOT_TOKEN=")
    ][0]
    assert len(token) == 64 and token.isalnum()
    assert "PILOT_KEY_FILE=/run/pilot/colab.key" in env_text
    assert "PILOT_BOT_TOKEN_FILE=/run/pilot/telegram.key" in env_text
    assert "PILOT_TELEGRAM_USER_ID=123456" in env_text
    captured = capsys.readouterr()
    assert token not in captured.out + captured.err
    assert key_bytes.decode() not in captured.out + captured.err
    with pytest.raises(FileExistsError):
        bootstrap_mod.bootstrap(
            tmp_path, provider="colab", origin="https://pilot.example.invalid"
        )
    assert (tmp_path / "secrets" / "colab.key").read_bytes().strip() == key_bytes


@pytest.mark.parametrize(
    "kwargs",
    [
        {"provider": "colab", "origin": ""},
        {"provider": "colab", "origin": "http://pilot.example.invalid"},
        {"provider": "colab", "origin": "https://pilot.example.invalid/path"},
        {"provider": "mock", "origin": "http://127.0.0.1:18765", "port": 80},
        {
            "provider": "mock",
            "origin": "http://127.0.0.1:18765",
            "telegram_user_id": "abc",
        },
        {
            "provider": "mock",
            "origin": "http://127.0.0.1:18765",
            "trusted_proxies": "not-an-ip",
        },
        {
            "provider": "mock",
            "origin": "http://127.0.0.1:18765",
            "trusted_proxies": "172.16.0.0/33",
        },
        {
            "provider": "mock",
            "origin": "http://127.0.0.1:18765",
            "trusted_proxies": "127.0.0.1,",
        },
        {
            "provider": "mock",
            "origin": "http://127.0.0.1:18765",
            "trusted_proxies": "127.0.0.1\nPILOT_TOKEN=evil",
        },
    ],
)
def test_bootstrap_rejects_unsafe_inputs(tmp_path, kwargs):
    with pytest.raises(ValueError):
        bootstrap_mod.bootstrap(tmp_path, **kwargs)
    assert not (tmp_path / ".env").exists()


def expected_bootstrap_errors(tmp_path):
    if sys.platform.startswith("linux"):
        return ["container user 10001 cannot read colab.key"]
    if os.name == "posix":
        return []
    return ["world-accessible colab.key"]


def test_preflight_inspect_config(tmp_path, monkeypatch):
    monkeypatch.setattr(preflight_mod, "ROOT", tmp_path)
    bootstrap_mod.bootstrap(
        tmp_path, provider="colab", origin="https://pilot.example.invalid"
    )
    config = valid_compose(tmp_path)
    errors, port = preflight_mod.inspect_config(config)
    assert errors == expected_bootstrap_errors(tmp_path) and port == 18765

    # Public bind is rejected.
    bad_bind = valid_compose(tmp_path)
    bad_bind["services"]["backend"]["ports"][0]["host_ip"] = "0.0.0.0"
    assert (
        "management binding must be loopback only"
        in preflight_mod.inspect_config(bad_bind)[0]
    )

    # Repetitive token is rejected.
    weak = valid_compose(tmp_path, token="a" * 32)
    assert any("token" in e for e in preflight_mod.inspect_config(weak)[0])

    # Missing colab key is rejected.
    no_key = valid_compose(tmp_path)
    no_key["services"]["backend"]["environment"].pop("PILOT_KEY_FILE")
    assert "missing Colab encryption key" in preflight_mod.inspect_config(no_key)[0]


def test_bootstrap_with_web_and_preflight(tmp_path, monkeypatch):
    monkeypatch.setattr(preflight_mod, "ROOT", tmp_path)
    created = bootstrap_mod.bootstrap(
        tmp_path,
        provider="colab",
        port=18765,
        web_port=18766,
        origin="https://pilot.example.invalid",
        with_web=True,
        allow_allocate=True,
    )
    assert set(created) == {".env", "secrets/colab.key"}
    env_text = (tmp_path / ".env").read_text(encoding="ascii")
    assert (
        "COMPOSE_FILE=docker-compose.yml:deploy/integrations.yml:deploy/web.yml"
        in env_text
    )
    assert "PILOT_WEB_PORT=18766" in env_text
    assert "PILOT_COLAB_ALLOW_ALLOCATE=true" in env_text

    config = valid_compose(tmp_path)
    config["services"]["web"] = {
        "read_only": True,
        "cap_drop": ["ALL"],
        "security_opt": ["no-new-privileges:true"],
        "ports": [{"host_ip": "127.0.0.1", "published": "18766", "target": 8080}],
    }
    errors, port = preflight_mod.inspect_config(config)
    assert errors == expected_bootstrap_errors(tmp_path) and port == 18765

    # Public web bind is rejected.
    config["services"]["web"]["ports"][0]["host_ip"] = "0.0.0.0"
    assert (
        "web binding must be loopback only" in preflight_mod.inspect_config(config)[0]
    )


def test_linux_preflight_permissions_for_secrets_and_probes(tmp_path, monkeypatch):
    monkeypatch.setattr(preflight_mod, "ROOT", tmp_path)
    monkeypatch.setattr(preflight_mod.sys, "platform", "linux")
    bootstrap_mod.bootstrap(
        tmp_path,
        provider="colab",
        origin="https://pilot.example.invalid",
        telemetry=True,
    )

    def norm(path):
        return os.path.normcase(os.path.abspath(str(path)))

    secrets_dir = norm(tmp_path / "secrets")
    key_file = norm(tmp_path / "secrets" / "colab.key")
    probes_dir = norm(tmp_path / "probes")

    config = valid_compose(tmp_path)
    config["services"]["backend"]["environment"]["PILOT_PROBE_DIR"] = (
        "/run/pilot-probes"
    )
    config["services"]["backend"]["volumes"].append(
        {
            "type": "bind",
            "source": str(tmp_path / "probes"),
            "target": "/run/pilot-probes",
            "read_only": True,
        }
    )

    real_stat = Path.stat
    overrides = {}

    def fake_stat(self, *args, **kwargs):
        key = norm(self)
        if key in overrides:
            return overrides[key]
        return real_stat(self, *args, **kwargs)

    monkeypatch.setattr(Path, "stat", fake_stat)

    # Stage 1: freshly bootstrapped (uid=1000, gid=1000, 0700/0600) fails Linux backend readability & probe setgid checks.
    overrides[secrets_dir] = SimpleNamespace(
        st_mode=stat.S_IFDIR | 0o700, st_uid=1000, st_gid=1000, st_size=4096
    )
    overrides[key_file] = SimpleNamespace(
        st_mode=stat.S_IFREG | 0o600, st_uid=1000, st_gid=1000, st_size=45
    )
    overrides[probes_dir] = SimpleNamespace(
        st_mode=stat.S_IFDIR | 0o750, st_uid=1000, st_gid=1000, st_size=4096
    )
    errors, _ = preflight_mod.inspect_config(config)
    assert "container user 10001 cannot read colab.key" in errors
    assert "invalid or writable probe mount" in errors

    # Stage 2: gid=10001 on probes WITHOUT setgid (0750) is still rejected.
    overrides[secrets_dir] = SimpleNamespace(
        st_mode=stat.S_IFDIR | 0o750, st_uid=1000, st_gid=10001, st_size=4096
    )
    overrides[key_file] = SimpleNamespace(
        st_mode=stat.S_IFREG | 0o640, st_uid=1000, st_gid=10001, st_size=45
    )
    overrides[probes_dir] = SimpleNamespace(
        st_mode=stat.S_IFDIR | 0o750, st_uid=1000, st_gid=10001, st_size=4096
    )
    assert preflight_mod.inspect_config(config)[0] == [
        "invalid or writable probe mount"
    ]

    # Stage 3: gid=10001 + 0750/0640 on secrets and gid=10001 + 2750 on probes passes cleanly.
    overrides[probes_dir] = SimpleNamespace(
        st_mode=stat.S_IFDIR | 0o2750, st_uid=1000, st_gid=10001, st_size=4096
    )
    assert preflight_mod.inspect_config(config)[0] == []


def test_shared_validation_module_and_trusted_proxies(tmp_path, monkeypatch):
    assert bootstrap_mod.valid_origin is preflight_mod.valid_origin
    assert bootstrap_mod.valid_trusted_proxies is preflight_mod.valid_trusted_proxies

    assert validation_mod.valid_origin("https://pilot.example.invalid")
    assert validation_mod.valid_origin("http://127.0.0.1:18765")
    assert not validation_mod.valid_origin("https://pilot.example.invalid:0")
    assert not validation_mod.valid_origin("https://pilot.example.invalid:abc")
    assert not validation_mod.valid_origin("http://pilot.example.invalid")
    assert not validation_mod.valid_origin("https://pilot.example.invalid\nEVIL=1")

    assert validation_mod.valid_trusted_proxies("")
    assert validation_mod.valid_trusted_proxies("127.0.0.1,::1,172.16.0.0/12")
    assert validation_mod.valid_trusted_proxies("10.0.0.1/24, fd00::/8")
    assert not validation_mod.valid_trusted_proxies("   ")
    assert not validation_mod.valid_trusted_proxies("127.0.0.1,")
    assert not validation_mod.valid_trusted_proxies("172.16.0.0/33")
    assert not validation_mod.valid_trusted_proxies("not-a-cidr")
    assert not validation_mod.valid_trusted_proxies("127.0.0.1\n::1")

    monkeypatch.setattr(preflight_mod, "ROOT", tmp_path)
    bootstrap_mod.bootstrap(
        tmp_path,
        provider="colab",
        origin="https://pilot.example.invalid",
        trusted_proxies="127.0.0.1, 172.16.0.0/12",
    )
    env_text = (tmp_path / ".env").read_text(encoding="ascii")
    assert "PILOT_TRUSTED_PROXIES=127.0.0.1,172.16.0.0/12" in env_text

    config = valid_compose(tmp_path)
    config["services"]["backend"]["environment"]["PILOT_TRUSTED_PROXIES"] = (
        "127.0.0.1,172.16.0.0/12"
    )
    assert preflight_mod.inspect_config(config)[0] == expected_bootstrap_errors(
        tmp_path
    )

    config["services"]["backend"]["environment"]["PILOT_TRUSTED_PROXIES"] = ""
    assert preflight_mod.inspect_config(config)[0] == expected_bootstrap_errors(
        tmp_path
    )

    bad_proxies = valid_compose(tmp_path)
    bad_proxies["services"]["backend"]["environment"]["PILOT_TRUSTED_PROXIES"] = (
        "172.16.0.0/99"
    )
    assert (
        "invalid PILOT_TRUSTED_PROXIES" in preflight_mod.inspect_config(bad_proxies)[0]
    )

    bad_origin = valid_compose(tmp_path, origin="https://pilot.example.invalid:0")
    assert (
        "invalid exact management origin" in preflight_mod.inspect_config(bad_origin)[0]
    )


def test_bootstrap_and_preflight_timezone_and_bot_token_guardrails(
    tmp_path, monkeypatch
):
    import pilot_env

    assert validation_mod.valid_origin is pilot_env.valid_origin
    assert bootstrap_mod.valid_origin is pilot_env.valid_origin
    assert preflight_mod.valid_origin is pilot_env.valid_origin

    monkeypatch.setattr(preflight_mod, "ROOT", tmp_path)
    bootstrap_mod.bootstrap(
        tmp_path,
        provider="colab",
        origin="https://pilot.example.invalid",
        timezone="America/New_York",
    )
    env_text = (tmp_path / ".env").read_text(encoding="ascii")
    assert "PILOT_TIMEZONE=America/New_York" in env_text

    with pytest.raises(ValueError, match="PILOT_TIMEZONE"):
        bootstrap_mod.bootstrap(
            tmp_path / "bad-tz",
            provider="mock",
            origin="https://pilot.example.invalid",
            timezone="Invalid/Zone",
        )

    bad_tz_cfg = valid_compose(tmp_path)
    bad_tz_cfg["services"]["backend"]["environment"]["PILOT_TIMEZONE"] = "Invalid/Zone"
    assert "invalid PILOT_TIMEZONE" in preflight_mod.inspect_config(bad_tz_cfg)[0]

    raw_bot_cfg = valid_compose(tmp_path)
    raw_bot_cfg["services"]["backend"]["environment"]["PILOT_BOT_TOKEN"] = "123:raw"
    assert any(
        "PILOT_BOT_TOKEN_FILE" in err
        for err in preflight_mod.inspect_config(raw_bot_cfg)[0]
    )


def test_deploy_defaults_match_pilot_env():
    import pilot_env

    install_sh = (ROOT / "deploy" / "install.sh").read_text(encoding="utf-8")
    assert f'PROVIDER="{pilot_env.INSTALL_DEFAULT_PROVIDER}"' in install_sh
    assert f'PORT="{pilot_env.DEFAULT_PORT}"' in install_sh
    assert f'WEB_PORT="{pilot_env.DEFAULT_WEB_PORT}"' in install_sh
    assert f":{pilot_env.CONTAINER_GID}" in install_sh

    compose = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    assert f"PILOT_PORT:-{pilot_env.DEFAULT_PORT}" in compose
    assert f"PILOT_PROVIDER:-{pilot_env.DEFAULT_PROVIDER}" in compose
    assert f"PILOT_TIMEZONE:-{pilot_env.DEFAULT_TIMEZONE}" in compose
    assert f"PILOT_DATA_DIR: {pilot_env.CONTAINER_DATA_DIR}" in compose

    web_yml = (ROOT / "deploy" / "web.yml").read_text(encoding="utf-8")
    assert f"PILOT_WEB_PORT:-{pilot_env.DEFAULT_WEB_PORT}" in web_yml

    telemetry_yml = (ROOT / "deploy" / "telemetry.yml").read_text(encoding="utf-8")
    assert f"PILOT_PROBE_DIR: {pilot_env.DEFAULT_PROBE_DIR}" in telemetry_yml

    integrations_yml = (ROOT / "deploy" / "integrations.yml").read_text(
        encoding="utf-8"
    )
    assert f"target: {pilot_env.CONTAINER_SECRETS_DIR}" in integrations_yml

    env_example = (ROOT / ".env.example").read_text(encoding="utf-8")
    assert f"PILOT_PORT={pilot_env.DEFAULT_PORT}" in env_example
    assert f"PILOT_WEB_PORT={pilot_env.DEFAULT_WEB_PORT}" in env_example
    assert f"PILOT_PROVIDER={pilot_env.DEFAULT_PROVIDER}" in env_example
    assert f"PILOT_TIMEZONE={pilot_env.DEFAULT_TIMEZONE}" in env_example
    assert f"PILOT_KEY_FILE={pilot_env.DEFAULT_COLAB_KEY_FILE}" in env_example
    assert f"PILOT_BOT_TOKEN_FILE={pilot_env.DEFAULT_TELEGRAM_KEY_FILE}" in env_example
    assert "PILOT_BOT_TOKEN=" in env_example


def test_deploy_scripts_run_with_stdlib_only_isolated_python():
    import subprocess

    for script in ("deploy/bootstrap.py", "deploy/preflight.py"):
        res = subprocess.run(
            [sys.executable, "-S", str(ROOT / script), "--help"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        assert res.returncode == 0, f"{script} failed under -S: {res.stderr}"
