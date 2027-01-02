"""Local simulation only. No credentials, subprocesses or remote connections."""

import billing
import deployments
import runtime_worker
from models import Account, Gpu, Hardware, Rate, Session, Task, Template
from primitives import Problem, now
from runtime_common import (
    add_seconds,
    adjust_task_wait,
    control_task,
    create_task,
    finish_task,
    validate_policy,
)

VRAM = {"T4": 15000, "L4": 23000, "G4": 95000, "H100": 81000, "A100": 81000}
HOURLY = 10


def rate(value):
    return Rate(source="estimated", cu_per_hour=value, observed_at=now())


def hardware():
    return [
        Hardware(gpu=gpu, selectable=True, vram_options_mib=[], rate=rate(HOURLY))
        for gpu in Gpu
    ]


def snapshot(session, at):
    if session and session.started_at and not session.ended_at:
        seconds = max(0, (at - session.started_at).total_seconds())
        session.uptime_seconds = int(seconds)
        if session.account_id == "mock":
            session.estimated_cu = seconds * HOURLY / 3600
    return session


def account(store):
    sessions = store.all(Session)
    at = now()
    spent = sum(snapshot(s, at).estimated_cu for s in sessions)
    count = sum(s.status != "released" for s in sessions)
    return Account(
        id="mock",
        email=None,
        status="connected",
        balance_cu=max(0, 1000 - spent),
        rate=rate(count * HOURLY),
        assignment_count=count,
        sampled_at=at,
    )


def preflight(store, data):
    if data.account_id != "mock":
        raise Problem("not_found", 404)
    if data.template_id:
        deployments.validate(store.get(Template, data.template_id))
    config = store.settings()
    policy = data.policy or config.policy
    validate_policy(policy)
    report = billing.evaluate(
        "mock",
        account(store),
        int(store.active(Session) is not None),
        config,
        policy,
        {g: rate(HOURLY) for g in Gpu},
        busy=bool(store.active(Task)),
    )
    report.retry_at = store.retry_at("mock")
    if report.retry_at:
        report.allowed = False
        report.blockers = [*report.blockers, "rate_limited"]
    return report


def schedule(store, data, *, deadline=None):
    store.check_throttle("mock")
    report = preflight(store, data)
    if not report.allowed:
        raise Problem(report.blockers[0])
    return create_task(
        store,
        "mock",
        data.policy,
        template_id=data.template_id,
        deadline=deadline,
    )


def control(store, id, action):
    task = store.get(Task, id)
    if task.status == "reconciling" and action == "cancel":
        # The local simulator has no external resources to orphan.
        return finish_task(store, task, "cancelled")
    return control_task(store, task, action)


def adjust_wait(store, id, data):
    return adjust_task_wait(
        store, store.get(Task, id), data.value, timezone=data.timezone
    )


def budget_stop(store, session):
    config = store.settings()
    prior = sum(s.estimated_cu for s in store.all(Session) if s.id != session.id)
    budget = billing.available_budget(1000 - prior, config)
    seconds = billing.affordable_seconds(budget, session.rate.cu_per_hour)
    return add_seconds(session.started_at, seconds or 0)


def release(store, session):
    at = now()
    current = deployments.running(store, session.id)
    if current:
        deployments.cancel(store, current)
    snapshot(session, at)
    session.status = "released"
    session.ended_at = at
    session.claim_by = None
    session.stop_at = None
    return store.transition(session, "session.released", False)


def manage(store, id, action, body=None):
    session = snapshot(store.get(Session, id), now())
    if session.ownership != "pilot" or session.account_id != "mock":
        raise Problem("ownership_unknown", 403)
    if session.status not in ("unclaimed", "active"):
        raise Problem()
    if action == "stop":
        return release(store, session)
    if session.stop_at <= now() or (session.claim_by and session.claim_by <= now()):
        raise Problem()
    if action == "claim" and session.status == "unclaimed":
        session.status = "active"
        session.claim_by = None
    elif action == "extend" and session.status == "active":
        proposed = add_seconds(session.stop_at, body.minutes * 60)
        if proposed > budget_stop(store, session):
            raise Problem("rate_exceeded")
        session.stop_at = proposed
    else:
        raise Problem()
    return store.transition(session, "session.updated", True)


_OPS = runtime_worker.RuntimeOps(
    vram=VRAM,
    hourly=HOURLY,
    rate=rate,
    snapshot=snapshot,
    account=account,
    schedule=schedule,
    budget_stop=budget_stop,
    release=release,
)


def reserve(db):
    return runtime_worker.reserve(db, _OPS)


def complete(db, task, result):
    return runtime_worker.complete(db, task, result, _OPS)


def apply_result(store, task, result):
    return runtime_worker.apply_result(store, task, result, _OPS)


async def tick(db, provider):
    await runtime_worker.tick(db, provider, _OPS)


async def worker(db, provider):
    await runtime_worker.worker(db, provider, _OPS)
