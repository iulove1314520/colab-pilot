"""Unit tests for shared Colab 401 / RefreshError and 429 error policy."""

from contextlib import contextmanager

import pytest
import requests
from colab_cli import client
from google.auth.exceptions import RefreshError
from oauthlib.oauth2 import OAuth2Error

from colab_errors import DEFAULT_RATE_LIMIT_SECONDS, handle_colab_error


class FakeStore:
    def __init__(self):
        self.deferred: list[tuple[str, int]] = []

    def defer(self, account_id: str, seconds: int) -> None:
        self.deferred.append((account_id, seconds))


class FakeDB:
    def __init__(self):
        self.store = FakeStore()
        self.write_flags: list[bool] = []

    @contextmanager
    def transaction(self, write: bool = False):
        self.write_flags.append(write)
        yield self.store


def _colab_error(status: int | None, headers: dict[str, str] | None = None):
    if status is None:
        return client.ColabRequestError("no response", request=None, response=None)
    response = requests.Response()
    response.status_code = status
    if headers:
        response.headers.update(headers)
    return client.ColabRequestError(f"http {status}", request=None, response=response)


def test_http_401_emits_auth_expired_alert():
    alerts: list[tuple[str, str, bool]] = []
    db = FakeDB()

    outcome = handle_colab_error(
        _colab_error(401),
        account_id="acct-1",
        alert=lambda acc, event, active: alerts.append((acc, event, active)),
        db=db,
    )

    assert outcome == "auth_expired"
    assert alerts == [("acct-1", "account.auth_expired", True)]
    assert db.store.deferred == []
    assert db.write_flags == []


def test_refresh_error_emits_auth_expired_alert():
    alerts: list[tuple[str, str, bool]] = []
    db = FakeDB()

    outcome = handle_colab_error(
        RefreshError("token expired"),
        account_id="acct-2",
        alert=lambda acc, event, active: alerts.append((acc, event, active)),
        db=db,
    )

    assert outcome == "auth_expired"
    assert alerts == [("acct-2", "account.auth_expired", True)]
    assert db.store.deferred == []
    assert db.write_flags == []


def test_oauth2_error_emits_auth_expired_alert():
    alerts: list[tuple[str, str, bool]] = []
    db = FakeDB()

    outcome = handle_colab_error(
        OAuth2Error(description="invalid grant"),
        account_id="acct-2b",
        alert=lambda acc, event, active: alerts.append((acc, event, active)),
        db=db,
    )

    assert outcome == "auth_expired"
    assert alerts == [("acct-2b", "account.auth_expired", True)]
    assert db.store.deferred == []
    assert db.write_flags == []


def test_http_429_with_retry_after_defers_for_parsed_seconds():
    alerts: list[tuple[str, str, bool]] = []
    db = FakeDB()

    outcome = handle_colab_error(
        _colab_error(429, {"Retry-After": "120"}),
        account_id="acct-3",
        alert=lambda acc, event, active: alerts.append((acc, event, active)),
        db=db,
    )

    assert outcome == "rate_limited"
    assert alerts == []
    assert db.store.deferred == [("acct-3", 120)]
    assert db.write_flags == [True]


@pytest.mark.parametrize("fallback_on_zero_delay", [True, False])
@pytest.mark.parametrize("headers", [None, {}, {"Retry-After": ""}, {"Retry-After": "bad"}])
def test_http_429_missing_or_invalid_retry_after_uses_default(
    fallback_on_zero_delay, headers
):
    alerts: list[tuple[str, str, bool]] = []
    db = FakeDB()

    outcome = handle_colab_error(
        _colab_error(429, headers),
        account_id="acct-4",
        alert=lambda acc, event, active: alerts.append((acc, event, active)),
        db=db,
        fallback_on_zero_delay=fallback_on_zero_delay,
    )

    assert outcome == "rate_limited"
    assert alerts == []
    assert db.store.deferred == [("acct-4", DEFAULT_RATE_LIMIT_SECONDS)]
    assert db.write_flags == [True]


@pytest.mark.parametrize(
    ("fallback_on_zero_delay", "expected_delay"),
    [(True, DEFAULT_RATE_LIMIT_SECONDS), (False, 0)],
)
def test_http_429_zero_retry_after_respects_fallback_mode(
    fallback_on_zero_delay, expected_delay
):
    alerts: list[tuple[str, str, bool]] = []
    db = FakeDB()

    outcome = handle_colab_error(
        _colab_error(429, {"Retry-After": "0"}),
        account_id="acct-5",
        alert=lambda acc, event, active: alerts.append((acc, event, active)),
        db=db,
        fallback_on_zero_delay=fallback_on_zero_delay,
    )

    assert outcome == "rate_limited"
    assert alerts == []
    assert db.store.deferred == [("acct-5", expected_delay)]
    assert db.write_flags == [True]


@pytest.mark.parametrize(
    "exc",
    [
        _colab_error(403),
        _colab_error(404),
        _colab_error(500),
        _colab_error(None),
        OSError("connection reset"),
        ValueError("bad payload"),
    ],
)
def test_non_matching_errors_have_no_side_effects(exc):
    alerts: list[tuple[str, str, bool]] = []
    db = FakeDB()

    outcome = handle_colab_error(
        exc,
        account_id="acct-6",
        alert=lambda acc, event, active: alerts.append((acc, event, active)),
        db=db,
    )

    assert outcome is None
    assert alerts == []
    assert db.store.deferred == []
    assert db.write_flags == []
