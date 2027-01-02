"""Off-lock parallel Colab fetch, OAuth helpers, and single-flight state for GoogleAccess."""

import functools
import hashlib
import json
import threading
from concurrent.futures import FIRST_EXCEPTION, ThreadPoolExecutor, wait
from datetime import timedelta
from importlib.resources import files
from uuid import uuid4

import requests
from colab_cli import auth, client
from cryptography.fernet import InvalidToken
from google.auth.exceptions import RefreshError, TransportError
from google.auth.transport.requests import Request as GoogleAuthRequest
from google_auth_oauthlib.flow import InstalledAppFlow
from oauthlib.oauth2 import OAuth2Error
from pydantic import BaseModel, ValidationError

import runtime_common
from colab_exec import parse_region
from models import Account, Gpu, Hardware, OAuth, Rate, Session
from primitives import Problem, now

SCOPES = [
    s
    for s in auth.PUBLIC_SCOPES
    if s == "openid" or s.endswith(("/userinfo.email", "/colaboratory"))
]

READ_ERRORS = (
    InvalidToken,
    ValueError,
    ValidationError,
    client.ColabRequestError,
    requests.RequestException,
    RefreshError,
    OAuth2Error,
    TransportError,
    AttributeError,
)

COMPLETE_ERRORS = (
    OAuth2Error,
    requests.RequestException,
    RefreshError,
    TransportError,
    ValueError,
    KeyError,
)


class Vault(BaseModel):
    id: str
    ciphertext: str


def remote_session(account_id, item):
    identifier = runtime_common.session_id_for(account_id, item.endpoint)
    gpu = item.accelerator.value
    return Session(
        id=identifier,
        account_id=account_id,
        task_id=None,
        ownership="external",
        status="unknown",
        gpu=gpu if gpu in Gpu else None,
        region=parse_region(getattr(item.runtime_proxy_info, "url", None)),
        metrics=runtime_common.empty_metrics(),
        rate=runtime_common.unavailable_rate(),
        estimated_cu=None,
        started_at=None,
        uptime_seconds=None,
        claim_by=None,
        stop_at=None,
        ended_at=None,
        watchdog="unavailable",
        access="unavailable",
    )


def start_flow():
    config = json.loads(
        files("colab_cli").joinpath("oauth_config.json").read_text(encoding="utf8")
    )
    flow = InstalledAppFlow.from_client_config(
        config, SCOPES, autogenerate_code_verifier=True
    )
    flow.redirect_uri = auth.REMOTE_REDIRECT_URI
    url, _ = flow.authorization_url(prompt="consent", token_usage="remote")
    return flow, OAuth(
        flow_id=uuid4().hex,
        authorization_url=url,
        expires_at=now() + timedelta(minutes=5),
    )


def exchange(flow, code):
    flow.oauth2session.scope = None
    token = flow.fetch_token(code=code, timeout=15)
    flow.oauth2session.scope = token.get("scope")
    creds = flow.credentials
    if not creds.refresh_token:
        raise Problem("auth_expired", 403)
    return creds


def translate(exc):
    if isinstance(exc, (RefreshError, OAuth2Error)):
        return Problem("auth_expired", 403)
    if isinstance(exc, client.ColabRequestError):
        status = exc.response.status_code
        if status == 401:
            return Problem("auth_expired", 403)
        if status == 403:
            return Problem("permission_denied", 403)
        if status == 429:
            problem = Problem("rate_limited", 429)
            problem.retry_after = exc.response.headers.get("Retry-After", "60")
            return problem
    if isinstance(exc, (requests.RequestException, TransportError)):
        return Problem("network_error", 503)
    return Problem("provider_unavailable", 503)


class InflightRead:
    """Single-flight coordination state for one cache epoch."""

    def __init__(self, epoch: int):
        self.epoch = epoch
        self.event = threading.Event()
        self.result = None
        self.error: BaseException | None = None

    def wait_result(self):
        self.event.wait()
        if self.error is not None:
            raise self.error
        return self.result


def _fetch_usage(creds, session_cls):
    with session_cls(creds) as session:
        api = client.Client(client.Prod(), session, logger=runtime_common.SILENT_LOGGER)
        return api.get_consumption_user_info()


def _fetch_assignments(creds, session_cls):
    with session_cls(creds) as session:
        api = client.Client(client.Prod(), session, logger=runtime_common.SILENT_LOGGER)
        return api.list_assignments()


def refresh_credentials(creds):
    """Refresh expired OAuth credentials once with a 15-second timeout."""
    if not creds.valid and creds.refresh_token:
        with requests.Session() as refresh_session:
            creds.refresh(
                functools.partial(GoogleAuthRequest(refresh_session), timeout=15)
            )


def fetch_userinfo(creds, session_cls):
    """Fetch and hash the authenticated Google user's subject and email."""
    with session_cls(creds) as session:
        result = session.get("https://openidconnect.googleapis.com/v1/userinfo")
        result.raise_for_status()
        profile = result.json()
    identifier = hashlib.sha256(profile["sub"].encode()).hexdigest()[:32]
    return identifier, profile.get("email")


def fetch_colab_snapshot(creds, session_cls):
    """Refresh expired credentials once, then fetch usage and assignments in parallel."""
    ensure_fresh = getattr(session_cls, "ensure_fresh", None)
    if ensure_fresh is not None:
        ensure_fresh(creds)
    with ThreadPoolExecutor(max_workers=2) as pool:
        usage_fut = pool.submit(_fetch_usage, creds, session_cls)
        assign_fut = pool.submit(_fetch_assignments, creds, session_cls)
        done, not_done = wait((usage_fut, assign_fut), return_when=FIRST_EXCEPTION)
        for fut in done:
            exc = fut.exception()
            if exc is not None:
                for other in not_done:
                    other.cancel()
                raise exc
        return usage_fut.result(), assign_fut.result()


def build_snapshot(account_id, email, usage, raw_assignments, *, remote_session_fn):
    """Construct Account, Session list, and proxy mapping from Colab responses."""
    sessions = [remote_session_fn(account_id, item) for item in raw_assignments]
    proxies: dict[str, tuple[str, str]] = {}
    for item, sess in zip(raw_assignments, sessions, strict=True):
        info = getattr(item, "runtime_proxy_info", None)
        if info and info.url and info.token:
            proxies[sess.id] = (info.url, info.token)
    at = now()
    account = Account(
        id=account_id,
        email=email,
        status="connected",
        balance_cu=usage.paid_compute_units_balance,
        rate=Rate(
            source="provider_reported",
            cu_per_hour=usage.consumption_rate_hourly,
            observed_at=at,
        ),
        assignment_count=usage.assignments_count,
        sampled_at=at,
    )
    return account, sessions, proxies


def list_hardware(allow_allocate: bool):
    return [
        Hardware(
            gpu=g,
            selectable=allow_allocate,
            vram_options_mib=[],
            rate=runtime_common.unavailable_rate(),
        )
        for g in Gpu
    ]


def build_degraded_account(
    account_id: str, email: str | None, problem: Problem
) -> Account:
    """Synthesize a degraded Account when Vault exists but Google refresh/fetch fails."""
    status = (
        "expired"
        if problem.code in ("auth_expired", "permission_denied")
        else "unavailable"
    )
    return Account(
        id=account_id,
        email=email,
        status=status,
        balance_cu=None,
        rate=runtime_common.unavailable_rate(),
        assignment_count=None,
        sampled_at=None,
    )


def read_degraded(access):
    """Read Google account/sessions, degrading Problem failures to an Account snapshot."""
    try:
        return access.read()
    except Problem as problem:
        vault = access.vault()
        if not vault:
            return None, []
        email = None
        try:
            _, email = json.loads(access.cipher.decrypt(vault.ciphertext.encode()))
        except (InvalidToken, ValueError, TypeError):
            email = None
        return build_degraded_account(vault.id, email, problem), []


def _partition_remote_sessions(
    by_id: dict[str, Session], local_statuses: dict[str, str], status: str | None
) -> tuple[set[str], list[str], list[str], list[Session]]:
    replaced: set[str] = set()
    include_ids: list[str] = []
    exclude_ids: list[str] = []
    trailing: list[Session] = []
    for sid, item in by_id.items():
        local_status = local_statuses.get(sid)
        if local_status is None:
            if not status or item.status == status:
                trailing.append(item)
        elif local_status == "released":
            replaced.add(sid)
            if status:
                (include_ids if item.status == status else exclude_ids).append(sid)
    return replaced, include_ids, exclude_ids, trailing


def merged_sessions_page(
    access, *, limit: int, offset: int, status: str | None = None
) -> tuple[int, list[Session]]:
    _, remote = (getattr(access, "read_degraded", None) or access.read)()
    by_id = {s.id: s for s in remote}
    with access.db.transaction() as store:
        local_statuses = store.statuses_by_id(Session, by_id) if by_id else {}
        replaced, inc, exc, trailing = _partition_remote_sessions(
            by_id, local_statuses, status
        )
        local_total, local_page = store.sessions_page(
            limit=limit, offset=offset, status=status, include_ids=inc, exclude_ids=exc
        )
    items = [by_id[s.id] if s.id in replaced else s for s in local_page]
    rem_off = max(0, offset - local_total)
    items.extend(trailing[rem_off : rem_off + max(0, limit - len(items))])
    return local_total + len(trailing), items
