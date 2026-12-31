"""Shared HTTP 401 / RefreshError / OAuth2Error and HTTP 429 error policy for Colab API calls."""

from collections.abc import Callable
from typing import Literal

from colab_cli import client
from google.auth.exceptions import RefreshError
from oauthlib.oauth2 import OAuth2Error

from colab_attempt import retry_seconds

DEFAULT_RATE_LIMIT_SECONDS = 60


def handle_colab_error(
    exc: BaseException,
    *,
    account_id: str,
    alert: Callable[[str, str, bool], None],
    db,
    fallback_on_zero_delay: bool = True,
) -> Literal["auth_expired", "rate_limited"] | None:
    """Apply shared auth-expiry alerting and rate-limit deferral for Colab errors.

    Returns ``"auth_expired"`` if a ``RefreshError``, ``OAuth2Error``, or HTTP 401
    was handled, ``"rate_limited"`` if an HTTP 429 was handled, or ``None`` otherwise.
    """
    response = exc.response if isinstance(exc, client.ColabRequestError) else None
    status = response.status_code if response is not None else None

    if isinstance(exc, (RefreshError, OAuth2Error)) or status == 401:
        alert(account_id, "account.auth_expired", True)
        return "auth_expired"

    if status == 429:
        headers = getattr(response, "headers", None) or {}
        delay = retry_seconds(headers.get("Retry-After"))
        if fallback_on_zero_delay:
            effective_delay = delay or DEFAULT_RATE_LIMIT_SECONDS
        else:
            effective_delay = (
                delay if delay is not None else DEFAULT_RATE_LIMIT_SECONDS
            )
        with db.transaction(True) as store:
            store.defer(account_id, effective_delay)
        return "rate_limited"

    return None
