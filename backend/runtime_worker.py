"""Local simulation worker loop, session maintenance, dispatch, and result application."""

import asyncio
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import auto_schedule
import auto_schedule_outcomes
import billing
import deployments
import primitives
from models import (
    AutoScheduleOutcome,
    ErrorCode,
    Gpu,
    Metrics,
    Schedule,
    Session,
    Task,
)
from primitives import Problem
from runtime_common import (
    add_seconds,
    attempt_id,
    finish_task,
    record_result,
    reserve_attempt,
    warn_if_stopping,
)
from scheduler import attempt


@dataclass(frozen=True)
class RuntimeOps:
    """Mock runtime operations injected by ``runtime.py`` to keep imports acyclic."""

    vram: dict[str, int]
    hourly: int
    rate: Callable[[Any], Any]
    snapshot: Callable[[Any, Any], Any]
    account: Callable[[Any], Any]
    schedule: Callable[..., Any]
    budget_stop: Callable[[Any, Any], Any]
    release: Callable[[Any, Any], Any]


def _maintain_session(store, session, at, ops: RuntimeOps):
    if session.ownership != "pilot" or session.account_id != "mock":
        auto_schedule.mark_busy_if_pending(store, at)
        return
    if session.stop_at <= at or (session.claim_by and session.claim_by <= at):
        ops.release(store, session)
        return
    auto_schedule.mark_busy_if_pending(store, at)
    if current := deployments.running(store, session.id):
        result = deployments.advance(store, session, current)
        if result.status == "failed" and store.settings().release_on_deploy_failure:
            ops.release(store, session)
            return
    warn_if_stopping(store, session, at)


def _trigger_auto_schedule(store, at, ops: RuntimeOps):
    sched = auto_schedule.load(store)
    window = auto_schedule.pending_window(sched, at)
    if not window:
        return
    try:
        with store.savepoint():
            policy = sched.policy.model_copy(deep=True) if sched.policy else None
            created = ops.schedule(
                store,
                Schedule(
                    account_id="mock", policy=policy, template_id=sched.template_id
                ),
                deadline=window.end,
            )
    except Problem as exc:
        if exc.code == "low_balance":
            store.emit("account.low_balance", "mock")
        retry_until = store.retry_at("mock") if exc.code == "rate_limited" else None
        auto_schedule_outcomes.record_failure(
            store,
            window,
            ErrorCode(exc.code),
            at=at,
            retry_until=retry_until,
        )
        return
    auto_schedule.record_outcome(
        store,
        window,
        AutoScheduleOutcome.TRIGGERED,
        at=at,
        task_id=created.id,
        consume_window=True,
    )


def _dispatch_task(store, task, at, ops: RuntimeOps):
    if task.status == "reconciling":
        auto_schedule.mark_busy_if_pending(store, at)
        return None
    if task.status == "requesting":
        auto_schedule.mark_busy_if_pending(store, at)
        task.status = "reconciling"
        task.error = "allocation_uncertain"
        record_result(store, task)
        store.transition(task, "task.updated", True)
        return None
    if task.deadline <= at:
        finish_task(store, task, "timed_out", "timeout")
        return None
    auto_schedule.mark_busy_if_pending(store, at)
    if task.status == "paused" or (task.next_attempt_at and task.next_attempt_at > at):
        return None
    if until := store.retry_at("mock"):
        task.next_attempt_at = min(task.deadline, until)
        store.save(task, True)
        return None
    report = billing.evaluate(
        "mock",
        ops.account(store),
        0,
        store.settings(),
        task.policy,
        {g: ops.rate(ops.hourly) for g in Gpu},
    )
    if not report.allowed:
        if "low_balance" in report.blockers:
            store.emit("account.low_balance", "mock")
        finish_task(store, task, "failed", report.blockers[0])
        return None
    return reserve_attempt(store, task, at)


def reserve(db, ops: RuntimeOps):
    with db.transaction(True) as store:
        at = primitives.now()
        if session := ops.snapshot(store.active(Session), at):
            _maintain_session(store, session, at, ops)
            return None
        task = store.active(Task)
        if not task:
            _trigger_auto_schedule(store, at, ops)
            return None
        return _dispatch_task(store, task, at, ops)


def complete(db, task, result, ops: RuntimeOps):
    with db.transaction(True) as store:
        current = store.active(Task)
        if not current or current.id != task.id or current.status != "requesting":
            return
        if current.attempts != task.attempts:
            return
        apply_result(store, task, result, ops)
        record_result(store, task, result)


def apply_result(store, task, result, ops: RuntimeOps):
    at = primitives.now()
    if result.retry_after is not None:
        store.defer("mock", result.retry_after)
    if result.error == "hardware_mismatch":
        return finish_task(store, task, "failed", result.error)
    if result.state == "reconciling":
        task.status = result.state
        task.error = result.error
        return store.transition(task, "task.updated", True)
    if at >= task.deadline and result.allocation:
        task.status = "reconciling"
        task.error = "allocation_uncertain"
        return store.transition(task, "task.updated", True)
    if at >= task.deadline or result.state == "timed_out":
        return finish_task(store, task, "timed_out", "timeout")
    if result.state == "failed":
        return finish_task(store, task, "failed", result.error)
    if result.state != "succeeded":
        task.status = result.state
        task.error = result.error
        task.next_attempt_at = (
            min(task.deadline, add_seconds(at, result.delay)) if result.delay else None
        )
        return store.transition(task, "task.updated", True)
    config = store.settings()
    task.session_id = result.allocation.endpoint
    finish_task(store, task, "succeeded")
    metrics = Metrics(
        source="mock",
        sampled_at=at,
        gpu_name="Mock " + task.current_gpu,
        vram_total_mib=result.allocation.vram_mib,
        vram_used_mib=None,
        gpu_percent=None,
        cpu_percent=None,
        memory_percent=None,
        disk_percent=None,
    )
    stop_at = add_seconds(at, config.run_minutes * 60)
    session = Session(
        id=task.session_id,
        task_id=task.id,
        account_id="mock",
        ownership="pilot",
        status="unclaimed",
        gpu=task.current_gpu,
        region=None,
        metrics=metrics,
        rate=ops.rate(ops.hourly),
        estimated_cu=0,
        started_at=at,
        uptime_seconds=0,
        claim_by=add_seconds(at, config.claim_minutes * 60),
        stop_at=stop_at,
        ended_at=None,
        watchdog="unavailable",
        access="unavailable",
    )
    session.stop_at = min(stop_at, ops.budget_stop(store, session))
    store.transition(session, "session.updated", True)
    if task.template_id:
        item = deployments.deploy(store, session.id, task.template_id, automatic=True)
        if item.status == "failed" and config.release_on_deploy_failure:
            ops.release(store, session)
    return None


async def tick(db, provider, ops: RuntimeOps):
    task = await asyncio.to_thread(reserve, db, ops)
    if task:
        if provider is None:
            from colab_attempt import simulation

            provider = simulation(attempt_id(task), ops.vram)
        result = await attempt(
            provider,
            task.policy,
            task.attempts - 1,
            (task.deadline - primitives.now()).total_seconds(),
        )
        await asyncio.to_thread(complete, db, task, result, ops)


async def worker(db, provider, ops: RuntimeOps):
    while True:
        await tick(db, provider, ops)
        await asyncio.sleep(1)
