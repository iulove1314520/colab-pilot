"""Shared live Colab state models, authenticated transport, and CU budget math."""

import json
from datetime import datetime
from urllib.parse import urlsplit
from uuid import UUID

from colab_cli import client
from google.auth.transport.requests import AuthorizedSession
from google.oauth2.credentials import Credentials
from pydantic import BaseModel

import billing
import colab_exec
from models import ErrorCode, Gpu, Metrics
from runtime_common import SILENT_LOGGER, attempt_id
from storage import Problem

KEEPALIVE_INTERVAL_SECONDS = 240
KEEPALIVE_RETRY_SECONDS = 60


class OwnedEndpoint(BaseModel):
    id: str
    account_id: str
    endpoint: str
    task_id: str
    start_balance_cu: float | None = None
    last_balance_cu: float | None = None
    balance_spent_cu: float | None = None
    rate_spent_cu: float = 0
    sampled_at: datetime | None = None
    watchdog_started: bool = False
    watchdog_extend: bool = False
    watchdog_retry_at: datetime | None = None
    proxy_url: str | None = None
    release_retry_at: datetime | None = None
    missing_since: datetime | None = None
    next_probe_at: datetime | None = None


class CancelIntent(BaseModel):
    id: str


class ReconcileHint(BaseModel):
    id: str
    error: ErrorCode


class PendingHardware(BaseModel):
    id: str
    endpoint: str
    gpu: Gpu
    allocated_at: datetime
    balance: float | None
    retry_at: datetime | None = None
    release_reason: str | None = None
    vram_mib: int | None = None
    release_acknowledged: bool = False
    protected: bool = False


class LiveSession(AuthorizedSession):
    def request(self, method, url, **kwargs):
        parsed = urlsplit(url)
        allowed = (
            method == "GET"
            and url
            in {
                "https://openidconnect.googleapis.com/v1/userinfo",
                "https://colab.research.google.com/tun/m/ccu-info",
                "https://colab.research.google.com/tun/m/assignments",
            }
        ) or (
            method in {"GET", "POST"}
            and parsed.scheme == "https"
            and parsed.netloc == "colab.research.google.com"
            and (
                parsed.path == "/tun/m/assign"
                or parsed.path.startswith("/tun/m/unassign/")
            )
        )
        if not allowed:
            raise Problem("forbidden", 403)
        timeout = 90 if method == "POST" and parsed.path == "/tun/m/assign" else 30
        kwargs.update(timeout=timeout, allow_redirects=False)
        return super().request(method, url, **kwargs)


def empty_metrics():
    return Metrics(**dict.fromkeys(Metrics.model_fields.keys() - {"source"}))


def mark_sync_needed(session, owned):
    owned.watchdog_started |= session.watchdog == "armed"
    owned.watchdog_retry_at = None
    session.watchdog = "failed"


def remaining_seconds(session, owned, account, config):
    if (
        owned.sampled_at
        and account.sampled_at
        and account.sampled_at < owned.sampled_at
    ):
        return None
    balance = account.balance_cu
    previous = (
        owned.last_balance_cu
        if owned.last_balance_cu is not None
        else owned.start_balance_cu
    )
    if owned.balance_spent_cu is None:
        owned.balance_spent_cu = session.estimated_cu or 0.0
    if balance is not None:
        if previous is not None:
            owned.balance_spent_cu = round(
                owned.balance_spent_cu + max(0, previous - balance), 6
            )
        owned.last_balance_cu = balance
    sampled = account.sampled_at
    since = owned.sampled_at or session.started_at
    if sampled and since and sampled > since:
        if account.assignment_count == 1 and account.rate.cu_per_hour:
            owned.rate_spent_cu += (
                (sampled - since).total_seconds() * account.rate.cu_per_hour / 3600
            )
        owned.sampled_at = sampled
    spent = max(owned.balance_spent_cu, owned.rate_spent_cu)
    session.estimated_cu = spent
    budget = billing.available_budget(balance, config)
    if spent >= config.max_session_cu or budget == 0:
        return 0
    if budget is None or account.assignment_count != 1:
        return None
    return billing.affordable_seconds(
        min(config.max_session_cu - spent, budget), account.rate.cu_per_hour
    )


def decrypt_credentials(access):
    vault = access.vault()
    if not vault:
        raise Problem("auth_expired", 403)
    raw, email = json.loads(access.cipher.decrypt(vault.ciphertext.encode()))
    creds = Credentials.from_authorized_user_info(json.loads(raw))
    return vault.id, email, raw, creds


def save_refreshed_credentials(db, access, vault_id, email, raw, creds):
    if creds.to_json() != raw:
        with db.transaction(True) as store:
            store.save(access.seal(vault_id, creds, email))


def unassign_remote(db, access, endpoint, account_id):
    vault_id, email, raw, creds = decrypt_credentials(access)
    if vault_id != account_id:
        raise Problem("ownership_unknown", 403)
    with LiveSession(creds) as session:
        api = client.Client(client.Prod(), session, logger=SILENT_LOGGER)
        api.unassign(endpoint)
    save_refreshed_credentials(db, access, vault_id, email, raw, creds)
    access.cache = None


def lookup_attempt(db, access, task):
    vault_id, email, raw, creds = decrypt_credentials(access)
    if vault_id != task.account_id:
        raise Problem("ownership_unknown", 403)
    with LiveSession(creds) as http:
        api = client.Client(client.Prod(), http, logger=SILENT_LOGGER)
        result = api._get_assignment(
            notebook_hash=UUID(attempt_id(task)),
            variant=client.Variant.GPU,
            accelerator=client.Accelerator(task.current_gpu.value),
        )
    save_refreshed_credentials(db, access, vault_id, email, raw, creds)
    return result


def build_executor(access, session_id):
    info = access.proxy_for(session_id)
    if not info:
        access.cache = None
        access.read()
        info = access.proxy_for(session_id)
    if not info:
        raise Problem("provider_unavailable", 503)
    return colab_exec.RuntimeExecutor(info[0], info[1])
