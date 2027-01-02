"""Colab remote assignment reconciliation for uncertain allocation attempts."""

import asyncio
from random import random
from uuid import UUID

from colab_cli import client
from google.auth.exceptions import RefreshError

import primitives
from colab_errors import handle_colab_error
from colab_transport import CancelIntent, PendingHardware, ReconcileHint
from models import AttemptRecord, Task
from primitives import Problem
from runtime_common import (
    add_seconds,
    attempt_id,
    finish_task,
    record_result,
    session_id_for,
)
from scheduler import retry_delay


def _reconcile_error(db, task, code):
    with db.transaction(True) as store:
        current = store.active(Task)
        if (
            current
            and current.id == task.id
            and current.status == "reconciling"
            and current.error != code
        ):
            current.error = code
            store.transition(current, "task.updated", True)


async def _lookup_reconcile_state(access, db, transport, task):
    access.invalidate_cache()
    try:
        account, inventory = await asyncio.to_thread(access.read)
    except Problem as exc:
        if exc.code in ("auth_expired", "permission_denied"):
            await asyncio.to_thread(_reconcile_error, db, task, exc.code)
        return None
    if not account or account.id != task.account_id:
        return None
    try:
        lookup = await asyncio.to_thread(transport.lookup_attempt, task)
    except (client.ColabRequestError, RefreshError) as exc:
        outcome = await asyncio.to_thread(
            handle_colab_error,
            exc,
            account_id=task.account_id,
            alert=access.alert,
            db=db,
        )
        if outcome == "auth_expired":
            await asyncio.to_thread(_reconcile_error, db, task, "auth_expired")
        elif (
            isinstance(exc, client.ColabRequestError)
            and exc.response is not None
            and exc.response.status_code == 403
        ):
            await asyncio.to_thread(_reconcile_error, db, task, "permission_denied")
        return None
    return account, inventory, lookup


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
        finish_task(store, current, "timed_out", "timeout", clear_cancel_intent=True)
    else:
        delay = retry_delay(task.policy, task.attempts - 1, None, random())
        current.status = "waiting"
        current.error = hint.error if hint else "network_error"
        current.next_attempt_at = min(
            current.deadline, add_seconds(primitives.now(), delay)
        )
        store.transition(current, "task.updated", True)
    record_result(store, current)


def _apply_reconcile(store, task, account, inventory, lookup):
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
        _reconcile_unmatched(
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


async def reconcile(access, db, transport, task, verify_hardware):
    # Match the original notebook hash, never infer ownership from a GPU name.
    state = await _lookup_reconcile_state(access, db, transport, task)
    if not state:
        return
    account, inventory, lookup = state
    matched = await db.run_transaction(
        lambda store: _apply_reconcile(store, task, account, inventory, lookup),
        write=True,
    )
    if matched:
        await verify_hardware(*matched, lookup.runtime_proxy_info)
