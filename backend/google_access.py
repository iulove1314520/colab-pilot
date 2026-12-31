"""Read-only Colab integration. No assignment, execution or release methods."""

import json
import logging
import threading
from pathlib import Path
from time import monotonic

from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Request
from google.auth.transport.requests import AuthorizedSession
from google.oauth2.credentials import Credentials

import runtime_common
import templates
from api_common import (
    Pagination,
    mount_mutations,
    mount_provider_queries,
    mount_readonly,
    mount_session_queries,
)
from colab_errors import handle_colab_error
from colab_runtime import ColabRuntime
from google_refresh import (
    COMPLETE_ERRORS,
    READ_ERRORS,
    InflightRead,
    Vault,
    build_snapshot,
    fetch_colab_snapshot,
    fetch_userinfo,
    refresh_credentials,
    remote_session,
    start_flow,
    translate,
)
from google_refresh import SCOPES as SCOPES
from http_security import command_context
from models import Account, Ack, Exchange, Gpu, Hardware, Session, Task
from storage import CommandContext, Problem, now
from telemetry import enrich


class ReadSession(AuthorizedSession):
    def request(self, method, url, **kwargs):
        if method != "GET" or url not in {
            "https://openidconnect.googleapis.com/v1/userinfo",
            "https://colab.research.google.com/tun/m/ccu-info",
            "https://colab.research.google.com/tun/m/assignments",
        }:
            raise Problem("forbidden", 403)
        kwargs.update(timeout=15, allow_redirects=False)
        return super().request(method, url, **kwargs)

    @classmethod
    def ensure_fresh(cls, creds):
        if cls.request is _BASE_READ_REQUEST:
            refresh_credentials(creds)


_BASE_READ_REQUEST = ReadSession.request


def exchange(flow, code):
    flow.oauth2session.scope = None
    token = flow.fetch_token(code=code, timeout=15)
    flow.oauth2session.scope = token.get("scope")
    creds = flow.credentials
    if not creds.refresh_token:
        raise Problem("auth_expired", 403)
    return creds


class GoogleAccess:
    def __init__(self, db, key_file, *, allow_allocate=False):
        if not key_file:
            raise ValueError("PILOT_KEY_FILE is required for colab mode")
        for name in (
            "requests_oauthlib.oauth2_session",
            "oauthlib.oauth2.rfc6749.clients.base",
            "google.auth.transport.requests",
            "urllib3.connectionpool",
        ):
            logging.getLogger(name).setLevel(logging.WARNING)
        self.cipher = Fernet(Path(key_file).read_bytes().strip())
        self.db = db
        self.allow_allocate = allow_allocate
        self.runtime = ColabRuntime(self)
        self.lock = threading.RLock()
        self.flow = None
        self._cache = None
        self._proxies: dict[str, tuple[str, str]] = {}
        self._cache_epoch = 0
        self._inflight: InflightRead | None = None

        self.alerts = set()
        saved = self.vault()
        if saved:
            try:
                self.cipher.decrypt(saved.ciphertext.encode())
            except InvalidToken:
                raise ValueError(
                    "Cannot open stored Google credentials with PILOT_KEY_FILE"
                ) from None

    def vault(self):
        with self.db.transaction() as s:
            rows = s.all(Vault)
            return rows[0] if rows else None

    def seal(self, id, creds, email):
        data = json.dumps([creds.to_json(), email]).encode()
        return Vault(id=id, ciphertext=self.cipher.encrypt(data).decode())

    @property
    def cache(self):
        with self.lock:
            return self._cache

    @cache.setter
    def cache(self, value):
        if value is None:
            self.invalidate_cache()
            return
        with self.lock:
            self._cache = value

    def invalidate_cache(self):
        with self.lock:
            self._cache = None
            self._cache_epoch += 1
            self._inflight = None

    def _epoch_matches(self, epoch: int) -> bool:
        with self.lock:
            return self._cache_epoch == epoch

    def start(self, ctx: CommandContext):
        with self.lock:
            key = ctx.idempotency_key
            if self.flow and self.flow[2].expires_at > now() and self.flow[0] == key:
                return self.flow[2]
            self.db.reserve(ctx, None)
            flow, auth_info = start_flow()
            self.flow = (key, flow, auth_info)
            return auth_info

    def _claim_flow(self, ctx: CommandContext, data):
        with self.lock:
            if not self.flow or self.flow[2].flow_id != data.flow_id:
                return None, None
            cached = self.db.reserve(ctx, data)
            if cached is not None:
                return "cached", cached
            _, flow, info = self.flow
            self.flow = None
            return "flow", (flow, info)

    def complete(self, ctx: CommandContext, data):
        status, payload = self._claim_flow(ctx, data)
        if status is None:

            def reject(_):
                raise Problem("invalid_request", 422)

            return self.db.mutate(ctx, data, reject)
        if status == "cached":
            return payload
        flow, info = payload
        if info.expires_at <= now():
            raise Problem("auth_expired", 403)
        try:
            creds = exchange(flow, data.code)
            identifier, email = fetch_userinfo(creds, ReadSession)
        except COMPLETE_ERRORS as e:
            raise translate(e) from None

        sealed = self.seal(identifier, creds, email)

        def save(s):
            if any(v.id != identifier for v in s.all(Vault)):
                raise Problem()
            s.save(sealed)
            return Account(
                id=identifier,
                email=None,
                status="connected",
                balance_cu=None,
                rate=runtime_common.unavailable_rate(),
                assignment_count=None,
                sampled_at=None,
            )

        self.invalidate_cache()
        return self.db.mutate(ctx, data, save, finalize=True)

    def logout(self, ctx: CommandContext, id):
        with self.lock:

            def remove(s):
                if s.active(Task) or s.active(Session):
                    raise Problem()
                s.get(Vault, id)
                s.delete(Vault, id)
                return Ack(id=id, ok=True)

            result = self.db.mutate(ctx, None, remove)
            self._cache = self.flow = None
            self._proxies = {}
            self._cache_epoch += 1
            self._inflight = None
            self.alerts.clear()
            return result

    def alert(self, identifier, event, active):
        with self.lock:
            if not active:
                self.alerts.discard(event)
                return
            if event in self.alerts:
                return
            self.alerts.add(event)
        try:
            with self.db.transaction(True) as store:
                store.emit(event, identifier)
        except BaseException:
            with self.lock:
                self.alerts.discard(event)
            raise

    def proxy_for(self, session_id):
        with self.lock:
            return self._proxies.get(session_id)

    def _publish_snapshot(self, epoch, vault_id, account, sessions, proxies, sealed):
        with self.db.transaction() as store:
            reserve = store.settings().reserve_cu
        with self.lock:
            if self._cache_epoch != epoch:
                return
            self._proxies = proxies
            self._cache = (monotonic() + 15, (account, sessions))
        if sealed is not None:
            with self.db.transaction(True) as store:
                if store.get(Vault, vault_id, False) is not None:
                    store.save(sealed)
        self.alert(vault_id, "account.auth_expired", False)
        self.alert(vault_id, "account.low_balance", account.balance_cu <= reserve)

    def _refresh_read(self, epoch: int):
        vault = self.vault()
        if not vault:
            return None, []
        with self.db.transaction() as store:
            store.check_throttle(vault.id)
        try:
            raw, email = json.loads(self.cipher.decrypt(vault.ciphertext.encode()))
            creds = Credentials.from_authorized_user_info(json.loads(raw))
            usage, raw_assignments = fetch_colab_snapshot(creds, ReadSession)
            account, sessions, proxies = build_snapshot(
                vault.id, email, usage, raw_assignments, remote_session_fn=remote_session
            )
            sealed = (
                self.seal(vault.id, creds, email) if creds.to_json() != raw else None
            )
        except READ_ERRORS as exc:
            problem = translate(exc)
            if self._epoch_matches(epoch):
                handle_colab_error(
                    exc,
                    account_id=vault.id,
                    alert=self.alert,
                    db=self.db,
                    fallback_on_zero_delay=False,
                )
            raise problem from None
        self._publish_snapshot(epoch, vault.id, account, sessions, proxies, sealed)
        return account, sessions

    def read(self):
        with self.lock:
            if self._cache and monotonic() < self._cache[0]:
                return self._cache[1]
            inflight = self._inflight
            if inflight is None:
                inflight = InflightRead(self._cache_epoch)
                self._inflight = inflight
                is_leader = True
            else:
                is_leader = False

        if not is_leader:
            return inflight.wait_result()

        try:
            result = self._refresh_read(inflight.epoch)
            inflight.result = result
            return result
        except BaseException as exc:
            inflight.error = exc
            raise
        finally:
            with self.lock:
                if self._inflight is inflight:
                    self._inflight = None
            inflight.event.set()


def _list_hardware(allow_allocate: bool):
    return [
        Hardware(
            gpu=g,
            selectable=allow_allocate,
            vram_options_mib=[],
            rate=runtime_common.unavailable_rate(),
        )
        for g in Gpu
    ]


def _merged_sessions(access):
    _, remote = access.read()
    with access.db.transaction() as store:
        local = {s.id: s for s in store.all(Session)}
    by_id = {s.id: s for s in remote}
    merged = [
        item if item.status != "released" or sid not in by_id else by_id[sid]
        for sid, item in local.items()
    ]
    merged.extend(item for sid, item in by_id.items() if sid not in local)
    return merged


def router(access):
    api = APIRouter(prefix="/api/v1")

    @api.post("/auth/google/start")
    def start(request: Request):
        return access.start(command_context(request))

    @api.post("/auth/google/complete")
    def complete(request: Request, data: Exchange):
        return access.complete(command_context(request), data)

    @api.post("/accounts/{id}/logout")
    def logout(request: Request, id: str):
        return access.logout(command_context(request), id)

    def read_account():
        return access.read()[0]

    def merged_sessions():
        return _merged_sessions(access)

    mount_provider_queries(
        api,
        get_account=read_account,
        list_hardware=lambda: _list_hardware(access.allow_allocate),
        preflight=access.runtime.preflight,
    )
    mount_session_queries(
        api,
        list_sessions=merged_sessions,
        project_session=enrich,
    )
    if access.allow_allocate:
        mount_mutations(
            api,
            schedule=access.runtime.schedule,
            control=access.runtime.control,
            manage=access.runtime.manage,
        )

    mount_readonly(
        api,
        access.db,
        session_exists=lambda sid: any(item.id == sid for item in merged_sessions()),
    )
    templates.mount(
        api,
        access.db,
        Pagination,
        allow_deploy=access.allow_allocate,
        deploy_handlers=(
            access.runtime.start_deployment,
            access.runtime.cancel_deployment,
            access.runtime.redeploy,
        )
        if access.allow_allocate
        else None,
    )
    return api
