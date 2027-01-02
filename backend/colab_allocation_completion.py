"""Colab allocation attempt completion, session creation, and auto-deploy wiring."""

from datetime import UTC

import auto_schedule
import colab_transport as ct
import primitives
import runtime_common as rc
from models import ErrorCode, Session, Task
from scheduler import Result


def _finish(store, task, status, error=None):
    rc.finish_task(store, task, status, error, clear_cancel_intent=True)


def has_busy_pending_window(store, at) -> bool:
    state = auto_schedule.load(store)
    if not state.enabled:
        return False
    at_utc = at.astimezone(UTC)
    current, _ = auto_schedule.evaluate_windows(state, at_utc)
    if not current or auto_schedule.is_window_consumed(state, current):
        return False
    return (current.end - at_utc).total_seconds() >= auto_schedule.MIN_REMAINING_SECONDS


def reserve_session(store, session, at, *, mutate: bool):
    owned = store.get(ct.OwnedEndpoint, session.id, False)
    if not owned or session.ownership != "pilot":
        if mutate:
            auto_schedule.mark_busy_if_pending(store, at)
            return False, ("none", None)
        return has_busy_pending_window(store, at), ("none", None)
    expiring = (
        session.status == "releasing"
        or (session.stop_at is not None and session.stop_at <= at)
        or (session.claim_by is not None and session.claim_by <= at)
    )
    if not expiring:
        if mutate:
            auto_schedule.mark_busy_if_pending(store, at)
        elif has_busy_pending_window(store, at):
            return True, None
    return False, ("session", (session, owned))


def reserve_inflight_task(store, task, at, *, mutate: bool):
    if mutate:
        auto_schedule.mark_busy_if_pending(store, at)
    elif has_busy_pending_window(store, at):
        return True, None
    if task.status == "reconciling":
        if store.retry_at(task.account_id) or (
            task.next_attempt_at and task.next_attempt_at > at
        ):
            return False, ("none", None)
        if not mutate:
            return True, None
        task.next_attempt_at = rc.add_seconds(at, 30)
        store.save(task, True)
        return False, ("reconcile", task)
    pending = store.get(ct.PendingHardware, rc.attempt_id(task), False)
    if pending:
        if pending.retry_at and pending.retry_at > at:
            return False, ("none", None)
        return False, ("hardware", (task, pending))
    if not mutate:
        return True, None
    task.status = "reconciling"
    task.error = "allocation_uncertain"
    rc.record_result(store, task)
    store.transition(task, "task.updated", True)
    return False, ("none", None)


def reserve_queued_task(store, task, at, *, mutate: bool):
    if task.deadline <= at:
        if not mutate:
            return True, None
        _finish(store, task, "timed_out", "timeout")
        return False, ("none", None)
    if mutate:
        auto_schedule.mark_busy_if_pending(store, at)
    elif has_busy_pending_window(store, at):
        return True, None
    if task.status == "paused" or (task.next_attempt_at and task.next_attempt_at > at):
        return False, ("none", None)
    if until := store.retry_at(task.account_id):
        if not mutate:
            return True, None
        task.next_attempt_at = min(task.deadline, until)
        store.save(task, True)
        return False, ("none", None)
    return False, ("task", task)


def _complete_succeeded(
    store, deployments_creator, current, result, balance, pending, at
):
    config = store.settings()
    at = pending.allocated_at if pending else at
    sid = rc.session_id_for(current.account_id, result.allocation.endpoint)
    current.session_id = sid
    _finish(store, current, "succeeded")
    store.save(
        ct.OwnedEndpoint(
            id=sid,
            account_id=current.account_id,
            endpoint=result.allocation.endpoint,
            task_id=current.id,
            start_balance_cu=balance,
        )
    )
    session = Session(
        id=sid,
        task_id=current.id,
        account_id=current.account_id,
        ownership="pilot",
        status="unclaimed",
        gpu=result.allocation.gpu,
        region=None,
        metrics=rc.empty_metrics(),
        rate=rc.unavailable_rate(),
        estimated_cu=0.0,
        started_at=at,
        uptime_seconds=0,
        claim_by=rc.add_seconds(at, config.claim_minutes * 60),
        stop_at=rc.add_seconds(at, config.run_minutes * 60),
        ended_at=None,
        watchdog="armed" if pending and pending.protected else "unavailable",
        access="unavailable",
    )
    store.transition(session, "session.updated", True)
    if current.template_id:
        try:
            with store.savepoint():
                deployments_creator.create_deployment(
                    store, sid, current.template_id, automatic=True
                )
        except Exception:  # noqa: BLE001 - preserve ownership on deployment failure
            store.emit("deployment.failed", sid)
            if config.release_on_deploy_failure:
                session.status = "releasing"
                store.transition(session, "session.stopping", True)


def _apply_attempt_result(
    store,
    deployments_creator,
    current,
    result,
    balance,
    pending,
    reconcile_error,
    at,
):
    if result.state == "cancelled":
        _finish(store, current, "cancelled")
    elif result.state == "reconciling":
        if reconcile_error and reconcile_error != ErrorCode.NETWORK_ERROR:
            store.save(
                ct.ReconcileHint(id=rc.attempt_id(current), error=reconcile_error)
            )
        current.next_attempt_at = rc.add_seconds(at, 30)
        current.status = "reconciling"
        current.error = result.error
        store.transition(current, "task.updated", True)
    elif (
        at >= current.deadline and result.state != "succeeded"
    ) or result.state == "timed_out":
        _finish(store, current, "timed_out", "timeout")
    elif result.state == "failed":
        _finish(store, current, "failed", result.error)
    elif result.state != "succeeded":
        current.status = result.state
        current.error = result.error
        current.next_attempt_at = (
            min(current.deadline, rc.add_seconds(at, result.delay))
            if result.delay
            else None
        )
        store.transition(current, "task.updated", True)
    else:
        _complete_succeeded(
            store, deployments_creator, current, result, balance, pending, at
        )


def complete_attempt(
    db,
    deployments_creator,
    reserved,
    result,
    balance,
    pending=None,
    reconcile_error=None,
):
    with db.transaction(True) as store:
        current = store.active(Task)
        if (
            not current
            or current.id != reserved.id
            or current.status != "requesting"
            or current.attempts != reserved.attempts
        ):
            return
        at = primitives.now()
        if result.error == "rate_limited" or result.retry_after is not None:
            store.defer(current.account_id, result.retry_after or 60)
        if store.get(ct.CancelIntent, current.id, False) and result.state not in (
            "cancelled",
            "reconciling",
        ):
            if pending and result.state == "succeeded":
                pending.release_reason = "cancelled"
                pending.retry_at = None
                store.save(pending)
                return
            result = Result("cancelled", allocation=result.allocation)
        if pending:
            store.delete(ct.PendingHardware, pending.id)
        _apply_attempt_result(
            store,
            deployments_creator,
            current,
            result,
            balance,
            pending,
            reconcile_error,
            at,
        )
        rc.record_result(store, current, result)
