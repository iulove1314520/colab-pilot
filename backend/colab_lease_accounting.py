"""Lease locks, CU budget accounting, and pure lease state transition helpers."""

import threading
from dataclasses import dataclass, field

import billing
import deployments
from colab_transport import OwnedEndpoint
from models import Session
from primitives import Problem
from runtime_common import add_seconds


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
    session.status = "released"
    session.ended_at = at
    session.claim_by = None
    session.stop_at = None
    return store.transition(session, "session.released", False)


def _needs_watchdog_sync(session, owned, at):
    return session.watchdog != "armed" and (
        not owned.watchdog_retry_at or owned.watchdog_retry_at <= at
    )


def _apply_budget_check(store, current, owned, account, config, at):
    seconds = remaining_seconds(current, owned, account, config)
    if seconds == 0:
        _begin_release(store, current)
        return True
    if seconds and seconds < (current.stop_at - at).total_seconds():
        current.stop_at = add_seconds(at, seconds)
        mark_sync_needed(current, owned)
    return False
