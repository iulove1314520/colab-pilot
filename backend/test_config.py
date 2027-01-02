"""Unit and startup tests for backend/pilot_env.py and backend/config.py."""

import pytest
from fastapi.testclient import TestClient

import pilot_env
import runtime_common
import telemetry
from config import PilotConfig
from main import create_app

VALID_TOKEN = "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6"


def test_pilot_env_validators_parity():
    assert pilot_env.valid_token(VALID_TOKEN)
    assert not pilot_env.valid_token("a" * 32)
    assert not pilot_env.valid_token("a1b2c3d" * 5)  # only 7 unique chars
    assert not pilot_env.valid_token("short12345678")
    assert not pilot_env.valid_token("a1b2c3d4" * 3 + "e5f6g7-!")

    assert pilot_env.valid_origin("https://pilot.example.invalid")
    assert pilot_env.valid_origin("http://127.0.0.1:18765")
    assert pilot_env.valid_origin("http://localhost:18766")
    assert not pilot_env.valid_origin("http://pilot.example.invalid")
    assert not pilot_env.valid_origin("https://pilot.example.invalid/path")
    assert not pilot_env.valid_origin("https://pilot.example.invalid:0")
    assert not pilot_env.valid_origin("https://pilot.example.invalid\nEVIL=1")

    assert pilot_env.valid_trusted_proxies("")
    assert pilot_env.valid_trusted_proxies("127.0.0.1,::1,172.16.0.0/12")
    assert not pilot_env.valid_trusted_proxies("   ")
    assert not pilot_env.valid_trusted_proxies("127.0.0.1,")
    assert not pilot_env.valid_trusted_proxies("172.16.0.0/99")
    assert not pilot_env.valid_trusted_proxies("not-a-cidr")

    assert pilot_env.valid_provider("disabled")
    assert pilot_env.valid_provider("mock")
    assert pilot_env.valid_provider("colab")
    assert not pilot_env.valid_provider("unknown")

    assert pilot_env.valid_timezone("Asia/Taipei")
    assert pilot_env.valid_timezone("UTC")
    assert pilot_env.valid_timezone("America/New_York")
    assert not pilot_env.valid_timezone("")
    assert not pilot_env.valid_timezone("   ")
    assert not pilot_env.valid_timezone("Invalid/Zone")
    assert not pilot_env.valid_timezone("../Asia/Taipei")
    assert not pilot_env.valid_timezone("Asia/Taipei ")

    assert pilot_env.valid_telegram_user_id("12345")
    assert pilot_env.valid_telegram_user_id(12345)
    assert not pilot_env.valid_telegram_user_id("0")
    assert not pilot_env.valid_telegram_user_id("-5")
    assert not pilot_env.valid_telegram_user_id("abc")
    assert not pilot_env.valid_telegram_user_id(True)


def test_pilot_config_from_env_defaults_and_overrides(tmp_path):
    cfg = PilotConfig.from_env({"PILOT_TOKEN": VALID_TOKEN})
    assert cfg.token == VALID_TOKEN
    assert cfg.provider == pilot_env.DEFAULT_PROVIDER == "disabled"
    assert cfg.colab_allow_allocate is False
    assert cfg.data_dir.name == pilot_env.DEFAULT_DATA_DIR
    assert cfg.origin is None
    assert cfg.trusted_proxies == pilot_env.DEFAULT_TRUSTED_PROXIES
    assert cfg.key_file is None
    assert cfg.bot_token_file is None
    assert cfg.bot_token is None
    assert cfg.telegram_user_id == 0
    assert cfg.timezone == pilot_env.DEFAULT_TIMEZONE == "Asia/Taipei"
    assert cfg.probe_dir is None

    # Secrets must not appear in repr().
    rendered = repr(cfg)
    assert VALID_TOKEN not in rendered

    token_file = tmp_path / "telegram.key"
    token_file.write_text("123456:secret-from-file\n", encoding="utf-8")
    full = PilotConfig.from_env(
        {
            "PILOT_TOKEN": VALID_TOKEN,
            "PILOT_PROVIDER": "mock",
            "PILOT_COLAB_ALLOW_ALLOCATE": "true",
            "PILOT_DATA_DIR": str(tmp_path),
            "PILOT_ORIGIN": "https://pilot.example.invalid",
            "PILOT_TRUSTED_PROXIES": "127.0.0.1, 10.0.0.0/24",
            "PILOT_KEY_FILE": "/run/pilot/colab.key",
            "PILOT_BOT_TOKEN_FILE": str(token_file),
            "PILOT_BOT_TOKEN": "999999:ignored-raw-fallback",
            "PILOT_TELEGRAM_USER_ID": "42",
            "PILOT_TIMEZONE": "America/New_York",
            "PILOT_PROBE_DIR": "/run/pilot-probes",
        }
    )
    assert full.provider == "mock"
    assert full.colab_allow_allocate is True
    assert full.origin == "https://pilot.example.invalid"
    assert full.trusted_proxies == ("127.0.0.1", "10.0.0.0/24")
    assert full.telegram_user_id == 42
    assert full.timezone == "America/New_York"
    assert full.probe_dir == "/run/pilot-probes"
    assert full.resolve_bot_token() == "123456:secret-from-file"
    assert "ignored-raw-fallback" not in repr(full)


@pytest.mark.parametrize(
    ("overrides", "expected_fragment"),
    [
        ({"PILOT_TOKEN": "a" * 32}, "PILOT_TOKEN"),
        ({"PILOT_ORIGIN": "http://pilot.example.invalid"}, "PILOT_ORIGIN"),
        ({"PILOT_ORIGIN": "https://pilot.example.invalid/path"}, "PILOT_ORIGIN"),
        ({"PILOT_TRUSTED_PROXIES": "172.16.0.0/99"}, "PILOT_TRUSTED_PROXIES"),
        ({"PILOT_TRUSTED_PROXIES": "127.0.0.1,"}, "PILOT_TRUSTED_PROXIES"),
        ({"PILOT_TIMEZONE": "Invalid/Zone"}, "PILOT_TIMEZONE"),
        ({"PILOT_PROVIDER": "bogus"}, "Unsupported provider"),
        ({"PILOT_TELEGRAM_USER_ID": "not-a-number"}, "PILOT_TELEGRAM_USER_ID"),
    ],
)
def test_create_app_rejects_invalid_env_and_redacts_secrets(
    tmp_path, monkeypatch, overrides, expected_fragment
):
    secret_candidate = overrides.get("PILOT_TOKEN", VALID_TOKEN)
    monkeypatch.setenv("PILOT_TOKEN", VALID_TOKEN)
    monkeypatch.setenv("PILOT_PROVIDER", "disabled")
    for key, value in overrides.items():
        monkeypatch.setenv(key, value)

    with pytest.raises(ValueError) as exc_info:
        create_app(data_dir=tmp_path, run_worker=False)
    message = str(exc_info.value)
    assert expected_fragment in message
    assert secret_candidate not in message


def test_create_app_wires_startup_config_without_per_request_env_reads(
    tmp_path, monkeypatch
):
    monkeypatch.setenv("PILOT_ORIGIN", "https://pilot.example.invalid")
    monkeypatch.setenv("PILOT_TRUSTED_PROXIES", "10.0.0.0/24")
    monkeypatch.setenv("PILOT_TIMEZONE", "America/New_York")
    monkeypatch.setenv("PILOT_PROBE_DIR", str(tmp_path))

    app = create_app(VALID_TOKEN, mode="mock", data_dir=tmp_path, run_worker=False)
    assert app.state.config.trusted_proxies == ("10.0.0.0/24",)
    assert runtime_common.resolve_wait_timezone().key == "America/New_York"
    assert telemetry._configured_probe_dir == str(tmp_path)

    # Mutating env vars after startup must not change running auth_routes proxy rules.
    monkeypatch.setenv("PILOT_TRUSTED_PROXIES", "192.0.2.0/24")
    with TestClient(
        app, base_url="https://pilot.example.invalid", client=("10.0.0.5", 50000)
    ) as client:
        for _ in range(30):
            res = client.post(
                "/api/v1/auth/session/login",
                json={"token": "wrong"},
                headers={"X-Forwarded-For": "203.0.113.10"},
            )
            assert res.status_code == 401
        blocked = client.post(
            "/api/v1/auth/session/login",
            json={"token": "wrong"},
            headers={"X-Forwarded-For": "203.0.113.10"},
        )
        assert blocked.status_code == 429
        # Different forwarded IP behind the startup-configured 10.0.0.0/24 proxy still succeeds.
        ok = client.post(
            "/api/v1/auth/session/login",
            json={"token": VALID_TOKEN},
            headers={"X-Forwarded-For": "203.0.113.11"},
        )
        assert ok.status_code == 200
