"""Shared runtime and scheduling primitives used across mock and live Colab runtimes."""

import hashlib
import logging
from datetime import timedelta
from math import ceil
from uuid import UUID, uuid4, uuid5

import storage
from models import AttemptRecord, Metrics, Rate, Task
from storage import Problem

SILENT_LOGGER = logging.Logger("pilot.colab.silent")
SILENT_LOGGER.disabled = True


def add_seconds(at, seconds):
    try:
        return at + timedelta(seconds=seconds)
    except OverflowError:
        raise Problem("invalid_request", 422) from None


def validate_policy(policy):
    if policy.retry.cap_seconds < policy.retry.initial_seconds or len(
        {item.gpu for item in policy.priority}
    ) != len(policy.priority):
        raise Problem("invalid_request", 422)
    add_seconds(storage.now(), policy.max_wait_seconds)
    add_seconds(storage.now(), policy.retry.cap_seconds)


def unavailable_rate():
    return Rate(source="unavailable", cu_per_hour=None, observed_at=None)


def empty_metrics():
    return Metrics(**dict.fromkeys(Metrics.model_fields.keys() - {"source"}))


def session_id_for(account_id, endpoint):
    return hashlib.sha256(f"{account_id}/{endpoint}".encode()).hexdigest()[:32]


def attempt_id(task):
    return uuid5(UUID(task.id), str(task.attempts)).hex


def finish_task(store, task, status, error=None, *, clear_cancel_intent=False):
    if clear_cancel_intent:
        store.delete("CancelIntent", task.id)
    task.status = status
    task.error = error
    task.finished_at = storage.now()
    task.next_attempt_at = None
    return store.transition(
        task, "task.updated" if status == "cancelled" else "task." + status, False
    )


def record_result(store, task, result=None):
    record = store.get(AttemptRecord, attempt_id(task), False)
    if not record:
        return
    record.status = task.status
    record.finished_at = storage.now()
    record.error = task.error
    record.next_attempt_at = task.next_attempt_at
    if result and result.observed is not None:
        record.observed_count = len(result.observed)
    if result and result.allocation:
        record.allocated_gpu = result.allocation.gpu
        record.vram_mib = result.allocation.vram_mib
    store.save(record)


def create_task(
    store,
    account_id,
    policy=None,
    *,
    template_id=None,
    deadline=None,
    at=None,
    message=None,
):
    policy = (policy or store.settings().policy).model_copy(deep=True)
    at = at or storage.now()
    if deadline is not None:
        if deadline <= at:
            raise Problem("timeout")
        policy.max_wait_seconds = ceil((deadline - at).total_seconds())
    task = Task(
        id=uuid4().hex,
        account_id=account_id,
        policy=policy,
        template_id=template_id,
        status="queued",
        created_at=at,
        deadline=deadline or add_seconds(at, policy.max_wait_seconds),
        next_attempt_at=at,
        attempts=0,
        current_gpu=None,
        session_id=None,
        error=None,
        finished_at=None,
    )
    return store.transition(task, "task.started", True, message)


def control_task(store, task, action, *, clear_cancel_intent=False):
    if task.status not in ("queued", "waiting", "paused"):
        raise Problem()
    at = storage.now()
    if at >= task.deadline:
        return finish_task(
            store,
            task,
            "timed_out",
            "timeout",
            clear_cancel_intent=clear_cancel_intent,
        )
    if action == "cancel":
        return finish_task(
            store, task, "cancelled", clear_cancel_intent=clear_cancel_intent
        )
    if action == "pause" and task.status != "paused":
        task.status = "paused"
    elif action == "resume" and task.status == "paused":
        task.status = (
            "queued"
            if not task.next_attempt_at or task.next_attempt_at <= at
            else "waiting"
        )
    else:
        raise Problem()
    return store.transition(task, "task.updated", True)


def warn_if_stopping(store, session, at=None):
    at = at or storage.now()
    deadline = min(session.stop_at, session.claim_by or session.stop_at)
    if deadline <= at + timedelta(minutes=5) and store.record_warning(
        session.id, deadline
    ):
        store.emit("session.stopping", session.id)
        return True
    return False


def reserve_attempt(store, task, at=None):
    at = at or storage.now()
    choices = task.policy.priority
    task.current_gpu = choices[task.attempts % len(choices)].gpu
    task.attempts += 1
    task.next_attempt_at = None
    task.error = None
    task.status = "requesting"
    store.save(
        AttemptRecord(
            id=attempt_id(task),
            task_id=task.id,
            number=task.attempts,
            gpu=task.current_gpu,
            status=task.status,
            started_at=at,
        )
    )
    return store.transition(task, "task.updated", True)
