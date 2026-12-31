"""Colab live HTTP transport, credentials, and internal persistence models."""

import json
from datetime import datetime
from typing import Any, Protocol
from urllib.parse import urlsplit
from uuid import UUID

from colab_cli import client
from google.auth.transport.requests import AuthorizedSession
from google.oauth2.credentials import Credentials
from pydantic import BaseModel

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


class TransportClient(Protocol):
    def executor(self, session_id: str) -> colab_exec.RuntimeExecutor: ...

    def credentials(self) -> tuple[str, str, str, Credentials]: ...

    def save_if_refreshed(
        self, vault_id: str, email: str, raw: str, creds: Credentials
    ) -> None: ...

    def unassign_remote(self, endpoint: str, account_id: str) -> None: ...

    def lookup_attempt(self, task: Any) -> Any: ...


class DeploymentCreator(Protocol):
    def create_deployment(
        self,
        store: Any,
        session_id: str,
        template_id: str | None,
        config: Any = None,
        automatic: bool = False,
    ) -> Any: ...


class SessionReleaser(Protocol):
    def release_owned(
        self, session_id: str, *, only_if_expired: bool = False
    ) -> Any: ...


class AttemptCompleter(Protocol):
    def complete_attempt(
        self,
        reserved: Any,
        result: Any,
        balance: float | None,
        pending: Any = None,
        reconcile_error: Any = None,
    ) -> None: ...


class ColabTransport:
    """Encapsulates vault credentials, proxy executors, and remote Colab calls."""

    def __init__(self, access):
        self.access = access
        self.db = access.db

    def executor(self, session_id):
        info = self.access.proxy_for(session_id)
        if not info:
            self.access.cache = None
            self.access.read()
            info = self.access.proxy_for(session_id)
        if not info:
            raise Problem("provider_unavailable", 503)
        return colab_exec.RuntimeExecutor(info[0], info[1])

    def credentials(self):
        vault = self.access.vault()
        if not vault:
            raise Problem("auth_expired", 403)
        raw, email = json.loads(self.access.cipher.decrypt(vault.ciphertext.encode()))
        creds = Credentials.from_authorized_user_info(json.loads(raw))
        return vault.id, email, raw, creds

    def save_if_refreshed(self, vault_id, email, raw, creds):
        if creds.to_json() != raw:
            with self.db.transaction(True) as store:
                store.save(self.access.seal(vault_id, creds, email))

    def unassign_remote(self, endpoint, account_id):
        vault_id, email, raw, creds = self.credentials()
        if vault_id != account_id:
            raise Problem("ownership_unknown", 403)
        with LiveSession(creds) as session:
            api = client.Client(client.Prod(), session, logger=SILENT_LOGGER)
            api.unassign(endpoint)
        self.save_if_refreshed(vault_id, email, raw, creds)
        self.access.cache = None

    def lookup_attempt(self, task):
        vault_id, email, raw, creds = self.credentials()
        if vault_id != task.account_id:
            raise Problem("ownership_unknown", 403)
        with LiveSession(creds) as http:
            api = client.Client(client.Prod(), http, logger=SILENT_LOGGER)
            result = api._get_assignment(
                notebook_hash=UUID(attempt_id(task)),
                variant=client.Variant.GPU,
                accelerator=client.Accelerator(task.current_gpu.value),
            )
        self.save_if_refreshed(vault_id, email, raw, creds)
        return result
