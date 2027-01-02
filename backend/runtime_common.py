"""Shared runtime and scheduling primitives used across mock and live Colab runtimes."""

import hashlib
import logging
import re
from datetime import timedelta
from math import ceil
from uuid import UUID, uuid4, uuid5
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import pilot_env
import primitives
from models import AttemptRecord, Metrics, Rate, Task
from primitives import Problem

SILENT_LOGGER = logging.Logger("pilot.colab.silent")
SILENT_LOGGER.disabled = True
QUEUE_TASK_STATES = ("queued", "waiting", "paused")
DEFAULT_WAIT_TIMEZONE = pilot_env.DEFAULT_TIMEZONE
_default_timezone = DEFAULT_WAIT_TIMEZONE
_CLOCK_WAIT_RE = re.compile(r"(?:[01]?[0-9]|2[0-3]):[0-5][0-9]")
_DURATION_WAIT_RE = re.compile(r"([0-9]{1,8})(h|m)")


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
    add_seconds(primitives.now(), policy.max_wait_seconds)
    add_seconds(primitives.now(), policy.retry.cap_seconds)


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
    task.finished_at = primitives.now()
    task.next_attempt_at = None
    return store.transition(
        task, "task.updated" if status == "cancelled" else "task." + status, False
    )


def record_result(store, task, result=None):
    record = store.get(AttemptRecord, attempt_id(task), False)
    if not record:
        return
    record.status = task.status
    record.finished_at = primitives.now()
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
    at = at or primitives.now()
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
    at = primitives.now()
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


def configure_timezone(timezone: str | None = None) -> ZoneInfo:
    global _default_timezone
    validated = pilot_env.validate_timezone(timezone)
    _default_timezone = validated
    return ZoneInfo(validated)


def resolve_wait_timezone(timezone: str | None = None) -> ZoneInfo:
    if timezone is not None:
        cleaned = timezone.strip()
        if not cleaned:
            raise Problem("invalid_request", 422)
        try:
            return ZoneInfo(cleaned)
        except (ZoneInfoNotFoundError, KeyError, ValueError):
            raise Problem("invalid_request", 422) from None
    return ZoneInfo(_default_timezone)


def parse_wait_value(value: str, at, *, timezone: str | None = None):
    cleaned = (value or "").strip().lower()
    if _CLOCK_WAIT_RE.fullmatch(cleaned):
        hour, minute = map(int, cleaned.split(":"))
        tz = resolve_wait_timezone(timezone)
        local = at.astimezone(tz)
        end = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if end <= local:
            end += timedelta(days=1)
        return None, end.astimezone(at.tzinfo)
    match = _DURATION_WAIT_RE.fullmatch(cleaned)
    if not match or not int(match[1]):
        raise ValueError("invalid wait duration")
    seconds = int(match[1]) * (3600 if match[2] == "h" else 60)
    return seconds, None


def adjust_task_wait(store, task, value: str, *, at=None, timezone: str | None = None):
    current_time = at if at is not None else primitives.now()
    if task.status not in QUEUE_TASK_STATES:
        raise Problem("conflict", 409)
    if task.deadline <= current_time:
        raise Problem("timeout", 409)
    try:
        seconds, end = parse_wait_value(value, current_time, timezone=timezone)
        deadline = end if end is not None else add_seconds(task.deadline, seconds)
    except (ValueError, OverflowError):
        raise Problem("invalid_request", 422) from None
    task.deadline = deadline
    task.policy.max_wait_seconds = max(
        1, ceil((deadline - task.created_at).total_seconds())
    )
    return store.transition(task, "task.updated", True)


def needs_stopping_warning(store, session, at=None):
    at = at or primitives.now()
    deadline = min(session.stop_at, session.claim_by or session.stop_at)
    return deadline <= at + timedelta(minutes=5) and store.needs_warning(
        session.id, deadline
    )


def warn_if_stopping(store, session, at=None):
    at = at or primitives.now()
    deadline = min(session.stop_at, session.claim_by or session.stop_at)
    if deadline <= at + timedelta(minutes=5) and store.record_warning(
        session.id, deadline
    ):
        store.emit("session.stopping", session.id)
        return True
    return False


def reserve_attempt(store, task, at=None):
    at = at or primitives.now()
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
