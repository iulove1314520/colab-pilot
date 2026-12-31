"""Colab remote assignment reconciliation and hardware/VRAM verification."""

import asyncio
from random import random
from uuid import UUID

from colab_cli import client
from google.auth.exceptions import RefreshError, TransportError

import colab_exec
import storage
from colab_attempt import retry_seconds
from colab_transport import (
    AttemptCompleter,
    CancelIntent,
    PendingHardware,
    ReconcileHint,
    TransportClient,
)
from models import AttemptRecord, Task
from runtime_common import (
    add_seconds,
    attempt_id,
    finish_task,
    record_result,
    session_id_for,
)
from scheduler import Allocation, Result, retry_delay
from storage import Problem


class ColabHardwareVerifier:
    """Owns remote assignment reconciliation and post-allocation VRAM/hardware verification."""

    def __init__(
        self,
        access,
        transport: TransportClient,
        completer: AttemptCompleter | None = None,
    ):
        self.access = access
        self.db = access.db
        self._transport = transport
        self._completer = completer

    def set_completer(self, completer: AttemptCompleter) -> None:
        self._completer = completer

    def _reconcile_error(self, task, code):
        with self.db.transaction(True) as store:
            current = store.active(Task)
            if (
                current
                and current.id == task.id
                and current.status == "reconciling"
                and current.error != code
            ):
                current.error = code
                store.transition(current, "task.updated", True)

    async def reconcile(self, task):
        # Match the original notebook hash, never infer ownership from a GPU name.
        self.access.cache = None
        try:
            account, inventory = await asyncio.to_thread(self.access.read)
        except Problem as exc:
            if exc.code in ("auth_expired", "permission_denied"):
                self._reconcile_error(task, exc.code)
            return
        if not account or account.id != task.account_id:
            return
        try:
            lookup = await asyncio.to_thread(self._transport.lookup_attempt, task)
        except (client.ColabRequestError, RefreshError) as exc:
            if isinstance(exc, RefreshError) or (
                exc.response is not None and exc.response.status_code == 401
            ):
                self.access.alert(task.account_id, "account.auth_expired", True)
                self._reconcile_error(task, "auth_expired")
                return
            if exc.response is not None and exc.response.status_code == 403:
                self._reconcile_error(task, "permission_denied")
                return
            if exc.response is not None and exc.response.status_code == 429:
                with self.db.transaction(True) as store:
                    store.defer(
                        task.account_id,
                        retry_seconds(exc.response.headers.get("Retry-After")) or 60,
                    )
            return
        with self.db.transaction(True) as store:
            current = store.active(Task)
            if not current or current.id != task.id or current.status != "reconciling":
                return
            record = store.get(AttemptRecord, attempt_id(task), False)
            if not record:
                return
            cancelling = store.get(CancelIntent, current.id, False) is not None
            previous_count = record.observed_count
            record.observed_count = len(inventory)
            store.save(record)
            if isinstance(lookup, client.Assignment):
                sid = session_id_for(task.account_id, lookup.endpoint)
                remote = next((s for s in inventory if s.id == sid), None)
                if not remote or not remote.gpu:
                    return
                store.sql(
                    "DELETE FROM records WHERE kind='ReconcileHint' AND id=:id",
                    id=record.id,
                )
                pending = PendingHardware(
                    id=record.id,
                    endpoint=lookup.endpoint,
                    gpu=remote.gpu,
                    allocated_at=record.started_at,
                    release_reason="cancelled" if cancelling else None,
                    balance=account.balance_cu,
                )
                store.save(pending)
                current.status = "requesting"
                current.error = None
                current.next_attempt_at = None
                store.transition(current, "task.updated", True)
            elif (inventory or account.assignment_count) and not (
                cancelling or storage.now() >= current.deadline
            ):
                if current.error != "ownership_unknown":
                    current.error = "ownership_unknown"
                    store.transition(current, "task.updated", True)
                return
            elif (
                (previous_count == len(inventory) == account.assignment_count)
                and record.finished_at
                and storage.now() >= add_seconds(record.finished_at, 60)
                and lookup.token
                and lookup.nbh == client.uuid_to_web_safe_base64(UUID(record.id))
                and lookup.acc.upper() == task.current_gpu.value
                and lookup.variant == client.Variant.GPU
            ):
                hint = store.get(ReconcileHint, record.id, False)
                store.sql(
                    "DELETE FROM records WHERE kind='ReconcileHint' AND id=:id",
                    id=record.id,
                )
                if cancelling:
                    finish_task(store, current, "cancelled", clear_cancel_intent=True)
                elif storage.now() >= current.deadline:
                    finish_task(
                        store, current, "timed_out", "timeout", clear_cancel_intent=True
                    )
                else:
                    delay = retry_delay(task.policy, task.attempts - 1, None, random())
                    current.status = "waiting"
                    current.error = hint.error if hint else "network_error"
                    current.next_attempt_at = min(
                        current.deadline, add_seconds(storage.now(), delay)
                    )
                    store.transition(current, "task.updated", True)
                record_result(store, current)
                return
            else:
                return
        await self.verify_hardware(current, pending, lookup.runtime_proxy_info)

    async def verify_hardware(self, task, pending, proxy=None):
        target = task.policy.priority[(task.attempts - 1) % len(task.policy.priority)]
        floor = max(target.min_vram_mib, task.policy.min_vram_mib)
        sid = session_id_for(task.account_id, pending.endpoint)
        with self.db.transaction() as store:
            settings = store.settings()
            cooldown = store.retry_at(task.account_id)
            if store.get(CancelIntent, task.id, False):
                pending.release_reason = "cancelled"
        cutoff = min(
            task.deadline,
            add_seconds(
                pending.allocated_at,
                min(90, settings.run_minutes * 60, settings.claim_minutes * 60),
            ),
        )
        # Allow a completed probe to renew the lease without racing the local watchdog.
        lease_deadline = min(
            task.deadline,
            add_seconds(
                pending.allocated_at,
                min(120, settings.run_minutes * 60, settings.claim_minutes * 60),
            ),
        )
        if not pending.release_reason and pending.gpu != target.gpu:
            pending.release_reason = "hardware_mismatch"
        executor = None
        if (
            floor
            and not pending.release_reason
            and pending.vram_mib is None
            and (not cooldown or proxy)
            and storage.now() < cutoff
        ):
            try:
                executor = (
                    colab_exec.RuntimeExecutor(proxy.url, proxy.token)
                    if proxy
                    else await asyncio.to_thread(self._transport.executor, sid)
                )
                if not pending.protected:
                    pending.protected, _ = await asyncio.to_thread(
                        colab_exec.arm_watchdog,
                        executor,
                        sid,
                        lease_deadline.timestamp(),
                        add_seconds(
                            pending.allocated_at, settings.run_minutes * 60
                        ).timestamp(),
                    )
                    with self.db.transaction(True) as store:
                        store.save(pending)
                if pending.protected and storage.now() < cutoff:
                    pending.vram_mib = await asyncio.to_thread(
                        colab_exec.probe_vram, executor, pending.gpu.value
                    )
            except Exception:  # noqa: BLE001 - kernel startup errors are transient
                pass
        allocation = Allocation(pending.endpoint, pending.gpu, pending.vram_mib)
        if not pending.release_reason:
            if storage.now() >= task.deadline:
                pending.release_reason = "timeout"
            elif storage.now() >= lease_deadline or (
                storage.now() >= cutoff and pending.vram_mib is None
            ):
                pending.release_reason = "provider_unavailable"
            elif floor and pending.vram_mib is None:
                pending.retry_at = min(cutoff, add_seconds(storage.now(), 10))
                with self.db.transaction(True) as store:
                    store.save(pending)
                return
            elif floor and pending.vram_mib < floor:
                pending.release_reason = "hardware_mismatch"
            elif pending.protected:
                expires = add_seconds(
                    pending.allocated_at,
                    min(settings.claim_minutes, settings.run_minutes) * 60,
                )
                try:
                    ok, _ = await asyncio.to_thread(
                        colab_exec.renew_watchdog, executor, sid, expires.timestamp()
                    )
                except Exception:  # noqa: BLE001 - do not accept an expiring runtime
                    ok = False
                if not ok or storage.now() >= lease_deadline:
                    pending.release_reason = "provider_unavailable"
            if not pending.release_reason:
                self._completer.complete_attempt(
                    task,
                    Result("succeeded", allocation=allocation),
                    pending.balance,
                    pending,
                )
                return

        # Persist the decision before the remote side effect. Never re-admit this endpoint.
        with self.db.transaction(True) as store:
            until = store.retry_at(task.account_id)
            if until:
                pending.retry_at = until
                store.save(pending)
                task.error = "rate_limited"
                task.next_attempt_at = until
                store.transition(task, "task.updated", True)
                return
        self._defer_hardware(pending, 30)
        try:
            if not pending.release_acknowledged:
                try:
                    await asyncio.to_thread(
                        self._transport.unassign_remote,
                        pending.endpoint,
                        task.account_id,
                    )
                except client.ColabRequestError as exc:
                    if exc.response is None or exc.response.status_code != 404:
                        raise
                pending.release_acknowledged = True
                self._defer_hardware(pending, 30)
            self.access.cache = None
            account, inventory = await asyncio.to_thread(self.access.read)
            if not account or account.id != task.account_id:
                return
            if any(s.id == sid for s in inventory):
                pending.release_acknowledged = False
                self._defer_hardware(pending, 30)
                return
        except (client.ColabRequestError, RefreshError) as exc:
            if isinstance(exc, RefreshError) or (
                exc.response is not None and exc.response.status_code == 401
            ):
                self.access.alert(task.account_id, "account.auth_expired", True)
                return
            if exc.response is not None and exc.response.status_code == 429:
                delay = retry_seconds(exc.response.headers.get("Retry-After")) or 60
                with self.db.transaction(True) as store:
                    store.defer(task.account_id, delay)
            return
        except (Problem, OSError, TransportError, ValueError):
            return
        reason = pending.release_reason
        if reason == "cancelled":
            result = Result("cancelled", allocation=allocation)
        elif reason == "hardware_mismatch":
            delay = retry_delay(task.policy, task.attempts - 1, None, random())
            result = Result("waiting", reason, delay=delay, allocation=allocation)
        else:
            result = Result("failed", reason, allocation=allocation)
        self._completer.complete_attempt(task, result, pending.balance, pending)

    def _defer_hardware(self, pending, seconds):
        pending.retry_at = add_seconds(storage.now(), seconds)
        with self.db.transaction(True) as store:
            store.save(pending)
