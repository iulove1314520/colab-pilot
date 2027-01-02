"""Lease locks, CU budget accounting, and pure lease state transition helpers."""

import threading
from dataclasses import dataclass, field

import billing
import deployments
from colab_transport import OwnedEndpoint
from models import Session
from primitives import Problem
from runtime_common import add_seconds, unavailable_rate


@dataclass
class LeaseLocks:
    """Shared synchronization locks for lease, release, and keepalive/deploy probing."""

    lease: threading.Lock = field(default_factory=threading.Lock)
    release: threading.Lock = field(default_factory=threading.Lock)
    probe: threading.Lock = field(default_factory=threading.Lock)


def mark_sync_needed(session, owned):
    owned.watchdog_started |= session.watchdog == "armed"
    owned.watchdog_retry_at = None
    session.watchdog = "failed"


def remaining_seconds(session, owned, account, config):
    if (
        owned.sampled_at
        and account.sampled_at
        and account.sampled_at < owned.sampled_at
    ):
        return None
    balance = account.balance_cu
    previous = (
        owned.last_balance_cu
        if owned.last_balance_cu is not None
        else owned.start_balance_cu
    )
    if owned.balance_spent_cu is None:
        owned.balance_spent_cu = session.estimated_cu or 0.0
    if balance is not None:
        if previous is not None:
            owned.balance_spent_cu = round(
                owned.balance_spent_cu + max(0, previous - balance), 6
            )
        owned.last_balance_cu = balance
    sampled = account.sampled_at
    since = owned.sampled_at or session.started_at
    if sampled and since and sampled > since:
        if account.assignment_count == 1 and account.rate.cu_per_hour:
            owned.rate_spent_cu += (
                (sampled - since).total_seconds() * account.rate.cu_per_hour / 3600
            )
        owned.sampled_at = sampled
    spent = max(owned.balance_spent_cu, owned.rate_spent_cu)
    session.estimated_cu = spent
    budget = billing.available_budget(balance, config)
    if spent >= config.max_session_cu or budget == 0:
        return 0
    if budget is None or account.assignment_count != 1:
        return None
    return billing.affordable_seconds(
        min(config.max_session_cu - spent, budget), account.rate.cu_per_hour
    )


def _is_expired(session, at):
    return bool(
        (session.stop_at and session.stop_at <= at)
        or (session.claim_by and session.claim_by <= at)
    )


def _require_pilot_session(store, session_id):
    session = store.get(Session, session_id, False)
    owned = store.get(OwnedEndpoint, session_id, False)
    if not session or not owned or session.ownership != "pilot":
        raise Problem("ownership_unknown", 403)
    return session, owned


def _begin_release(store, session):
    if dep := deployments.running(store, session.id):
        deployments.cancel(store, dep)
    session.status = "releasing"
    store.transition(session, "session.stopping", True)


def _mark_released(store, session, at):
    if session.started_at:
        session.uptime_seconds = max(0, int((at - session.started_at).total_seconds()))
    session.status = "released"
    session.ended_at = at
    session.claim_by = None
    session.stop_at = None
    return store.transition(session, "session.released", False)


def _needs_watchdog_sync(session, owned, at):
    return session.watchdog != "armed" and (
        not owned.watchdog_retry_at or owned.watchdog_retry_at <= at
    )


def evaluate_live_reconcile(current, owned, account, remote_item, config, at) -> bool:
    if owned.missing_since:
        owned.missing_since = None
    if remote_item and remote_item.region and not current.region:
        current.region = remote_item.region
    current.rate = account.rate if account.assignment_count == 1 else unavailable_rate()
    seconds = remaining_seconds(current, owned, account, config)
    if seconds == 0:
        return True
    if seconds and current.stop_at and seconds < (current.stop_at - at).total_seconds():
        current.stop_at = add_seconds(at, seconds)
        mark_sync_needed(current, owned)
    return False


def compute_poll_actions(
    store, current, owned, should_release, at, *, has_deploy_task, has_watchdog_task
):
    need_watchdog = not should_release and _needs_watchdog_sync(current, owned, at)
    running_dep = deployments.running(store, current.id)
    pending_dep_id = (
        running_dep.id if running_dep and not has_deploy_task(running_dep.id) else None
    )
    probe_task_id = (
        owned.task_id
        if (
            not should_release
            and current.status == "active"
            and current.watchdog == "armed"
            and current.stop_at is not None
            and current.stop_at > at
            and (current.claim_by is None or current.claim_by > at)
            and not need_watchdog
            and not running_dep
            and not has_watchdog_task(current.id)
            and (owned.next_probe_at is None or owned.next_probe_at <= at)
        )
        else None
    )
    return should_release, need_watchdog, pending_dep_id, probe_task_id
