"""Colab remote assignment reconciliation and hardware/VRAM verification."""

import asyncio
from random import random
from uuid import UUID

from colab_cli import client
from google.auth.exceptions import RefreshError, TransportError

import colab_exec
import colab_exec_probes
import colab_exec_watchdog as watchdog_exec
import primitives
from colab_errors import handle_colab_error
from colab_transport import (
    AttemptCompleter,
    CancelIntent,
    PendingHardware,
    ReconcileHint,
    TransportClient,
)
from models import AttemptRecord, Task
from primitives import Problem
from runtime_common import (
    add_seconds,
    attempt_id,
    finish_task,
    record_result,
    session_id_for,
)
from scheduler import Allocation, Result, retry_delay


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

    async def _lookup_reconcile_state(self, task):
        self.access.invalidate_cache()
        try:
            account, inventory = await asyncio.to_thread(self.access.read)
        except Problem as exc:
            if exc.code in ("auth_expired", "permission_denied"):
                await asyncio.to_thread(self._reconcile_error, task, exc.code)
            return None
        if not account or account.id != task.account_id:
            return None
        try:
            lookup = await asyncio.to_thread(self._transport.lookup_attempt, task)
        except (client.ColabRequestError, RefreshError) as exc:
            outcome = await asyncio.to_thread(
                handle_colab_error,
                exc,
                account_id=task.account_id,
                alert=self.access.alert,
                db=self.db,
            )
            if outcome == "auth_expired":
                await asyncio.to_thread(self._reconcile_error, task, "auth_expired")
            elif (
                isinstance(exc, client.ColabRequestError)
                and exc.response is not None
                and exc.response.status_code == 403
            ):
                await asyncio.to_thread(
                    self._reconcile_error, task, "permission_denied"
                )
            return None
        return account, inventory, lookup

    @staticmethod
    def _reconcile_unmatched(
        store,
        task,
        current,
        record,
        account,
        inventory,
        lookup,
        previous_count,
        cancelling,
    ):
        if (inventory or account.assignment_count) and not (
            cancelling or primitives.now() >= current.deadline
        ):
            if current.error != "ownership_unknown":
                current.error = "ownership_unknown"
                store.transition(current, "task.updated", True)
            return
        if not (
            (previous_count == len(inventory) == account.assignment_count)
            and record.finished_at
            and primitives.now() >= add_seconds(record.finished_at, 60)
            and lookup.token
            and lookup.nbh == client.uuid_to_web_safe_base64(UUID(record.id))
            and lookup.acc.upper() == task.current_gpu.value
            and lookup.variant == client.Variant.GPU
        ):
            return
        hint = store.get(ReconcileHint, record.id, False)
        store.delete(ReconcileHint, record.id)
        if cancelling:
            finish_task(store, current, "cancelled", clear_cancel_intent=True)
        elif primitives.now() >= current.deadline:
            finish_task(
                store, current, "timed_out", "timeout", clear_cancel_intent=True
            )
        else:
            delay = retry_delay(task.policy, task.attempts - 1, None, random())
            current.status = "waiting"
            current.error = hint.error if hint else "network_error"
            current.next_attempt_at = min(
                current.deadline, add_seconds(primitives.now(), delay)
            )
            store.transition(current, "task.updated", True)
        record_result(store, current)

    def _apply_reconcile(self, store, task, account, inventory, lookup):
        current = store.active(Task)
        if not current or current.id != task.id or current.status != "reconciling":
            return None
        record = store.get(AttemptRecord, attempt_id(task), False)
        if not record:
            return None
        cancelling = store.get(CancelIntent, current.id, False) is not None
        previous_count = record.observed_count
        record.observed_count = len(inventory)
        store.save(record)
        if not isinstance(lookup, client.Assignment):
            self._reconcile_unmatched(
                store,
                task,
                current,
                record,
                account,
                inventory,
                lookup,
                previous_count,
                cancelling,
            )
            return None
        sid = session_id_for(task.account_id, lookup.endpoint)
        remote = next((s for s in inventory if s.id == sid), None)
        if not remote or not remote.gpu:
            return None
        store.delete(ReconcileHint, record.id)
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
        return current, pending

    async def reconcile(self, task):
        # Match the original notebook hash, never infer ownership from a GPU name.
        state = await self._lookup_reconcile_state(task)
        if not state:
            return
        account, inventory, lookup = state
        matched = await self.db.run_transaction(
            lambda store: self._apply_reconcile(
                store, task, account, inventory, lookup
            ),
            write=True,
        )
        if matched:
            await self.verify_hardware(*matched, lookup.runtime_proxy_info)

    async def _probe_hardware(
        self, pending, sid, proxy, settings, lease_deadline, cutoff
    ):
        executor = None
        try:
            executor = (
                colab_exec.RuntimeExecutor(proxy.url, proxy.token)
                if proxy
                else await asyncio.to_thread(self._transport.executor, sid)
            )
            executor.__enter__()
            if not pending.protected:
                run_end = add_seconds(pending.allocated_at, settings.run_minutes * 60)
                pending.protected, _ = await asyncio.to_thread(
                    watchdog_exec.arm_watchdog,
                    executor,
                    sid,
                    lease_deadline.timestamp(),
                    run_end.timestamp(),
                )
                await self.db.run_transaction(
                    lambda store: store.save(pending), write=True
                )
            if pending.protected and primitives.now() < cutoff:
                pending.vram_mib = await asyncio.to_thread(
                    colab_exec_probes.probe_vram, executor, pending.gpu.value
                )
        except Exception:  # noqa: BLE001 - kernel startup errors are transient
            pass
        return executor

    async def _evaluate_hardware(
        self, task, pending, sid, floor, settings, cutoff, lease_deadline, executor
    ):
        if primitives.now() >= task.deadline:
            pending.release_reason = "timeout"
        elif primitives.now() >= lease_deadline or (
            primitives.now() >= cutoff and pending.vram_mib is None
        ):
            pending.release_reason = "provider_unavailable"
        elif floor and pending.vram_mib is None:
            pending.retry_at = min(cutoff, add_seconds(primitives.now(), 10))
            await self.db.run_transaction(lambda store: store.save(pending), write=True)
            return True
        elif floor and pending.vram_mib < floor:
            pending.release_reason = "hardware_mismatch"
        elif pending.protected:
            expires = add_seconds(
                pending.allocated_at,
                min(settings.claim_minutes, settings.run_minutes) * 60,
            )
            try:
                ok, _ = await asyncio.to_thread(
                    watchdog_exec.renew_watchdog, executor, sid, expires.timestamp()
                )
            except Exception:  # noqa: BLE001 - do not accept an expiring runtime
                ok = False
            if not ok or primitives.now() >= lease_deadline:
                pending.release_reason = "provider_unavailable"
        return False

    async def _confirm_unassigned(self, task, pending, sid):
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
                await asyncio.to_thread(self._defer_hardware, pending, 30)
            self.access.invalidate_cache()
            account, inventory = await asyncio.to_thread(self.access.read)
            if not account or account.id != task.account_id:
                return False
            if any(s.id == sid for s in inventory):
                pending.release_acknowledged = False
                await asyncio.to_thread(self._defer_hardware, pending, 30)
                return False
        except (client.ColabRequestError, RefreshError) as exc:
            await asyncio.to_thread(
                handle_colab_error,
                exc,
                account_id=task.account_id,
                alert=self.access.alert,
                db=self.db,
            )
            return False
        except (Problem, OSError, TransportError, ValueError):
            return False
        return True

    @staticmethod
    def _defer_if_rate_limited(store, task, pending) -> bool:
        until = store.retry_at(task.account_id)
        if not until:
            return False
        pending.retry_at = until
        store.save(pending)
        task.error, task.next_attempt_at = "rate_limited", until
        store.transition(task, "task.updated", True)
        return True

    async def _release_hardware(self, task, pending, sid, allocation):
        # Persist the decision before the remote side effect. Never re-admit this endpoint.
        if await self.db.run_transaction(
            lambda store: self._defer_if_rate_limited(store, task, pending), write=True
        ):
            return
        await asyncio.to_thread(self._defer_hardware, pending, 30)
        if not await self._confirm_unassigned(task, pending, sid):
            return
        reason = pending.release_reason
        if reason == "cancelled":
            result = Result("cancelled", allocation=allocation)
        elif reason == "hardware_mismatch":
            delay = retry_delay(task.policy, task.attempts - 1, None, random())
            result = Result("waiting", reason, delay=delay, allocation=allocation)
        else:
            result = Result("failed", reason, allocation=allocation)
        await asyncio.to_thread(
            self._completer.complete_attempt, task, result, pending.balance, pending
        )

    @staticmethod
    def _load_verify_state(store, task, pending):
        settings = store.settings()
        cooldown = store.retry_at(task.account_id)
        if store.get(CancelIntent, task.id, False):
            pending.release_reason = "cancelled"
        return settings, cooldown

    async def verify_hardware(self, task, pending, proxy=None):
        target = task.policy.priority[(task.attempts - 1) % len(task.policy.priority)]
        floor = max(target.min_vram_mib, task.policy.min_vram_mib)
        sid = session_id_for(task.account_id, pending.endpoint)
        settings, cooldown = await self.db.run_transaction(
            lambda store: self._load_verify_state(store, task, pending)
        )
        max_secs = min(settings.run_minutes * 60, settings.claim_minutes * 60)
        alloc = pending.allocated_at
        cutoff = min(task.deadline, add_seconds(alloc, min(90, max_secs)))
        # Allow a completed probe to renew the lease without racing the local watchdog.
        lease_end = min(task.deadline, add_seconds(alloc, min(120, max_secs)))
        if not pending.release_reason and pending.gpu != target.gpu:
            pending.release_reason = "hardware_mismatch"
        executor = None
        deferred = False
        try:
            if (
                floor
                and not pending.release_reason
                and pending.vram_mib is None
                and (not cooldown or proxy)
                and primitives.now() < cutoff
            ):
                executor = await self._probe_hardware(
                    pending, sid, proxy, settings, lease_end, cutoff
                )
            if not pending.release_reason:
                deferred = await self._evaluate_hardware(
                    task, pending, sid, floor, settings, cutoff, lease_end, executor
                )
        finally:
            if executor is not None:
                await asyncio.to_thread(executor.close)
        if deferred:
            return
        allocation = Allocation(pending.endpoint, pending.gpu, pending.vram_mib)
        if not pending.release_reason:
            result = Result("succeeded", allocation=allocation)
            await asyncio.to_thread(
                self._completer.complete_attempt, task, result, pending.balance, pending
            )
            return
        await self._release_hardware(task, pending, sid, allocation)

    def _defer_hardware(self, pending, seconds):
        pending.retry_at = add_seconds(primitives.now(), seconds)
        with self.db.transaction(True) as store:
            store.save(pending)
