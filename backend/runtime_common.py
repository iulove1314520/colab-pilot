"""Shared runtime and scheduling primitives used across mock and live Colab runtimes."""

import hashlib
import logging
from datetime import timedelta
from uuid import UUID, uuid5

import storage
from models import AttemptRecord, Rate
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


def session_id_for(account_id, endpoint):
    return hashlib.sha256(f"{account_id}/{endpoint}".encode()).hexdigest()[:32]


def attempt_id(task):
    return uuid5(UUID(task.id), str(task.attempts)).hex


def finish_task(store, task, status, error=None, *, clear_cancel_intent=False):
    if clear_cancel_intent:
        store.sql(
            "DELETE FROM records WHERE kind='CancelIntent' AND id=:id", id=task.id
        )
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
