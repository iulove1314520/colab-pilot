"""Opt-in live Colab GPU scheduling and Pilot-owned runtime lifecycle."""

import asyncio
import logging

from colab_cli import client

import colab_exec
from colab_allocation import ColabAllocator
from colab_attempt import SingleAttempt
from colab_lease import ColabLeaseManager, mark_sync_needed, remaining_seconds
from colab_transport import (
    KEEPALIVE_INTERVAL_SECONDS,
    KEEPALIVE_RETRY_SECONDS,
    CancelIntent,
    ColabTransport,
    LiveSession,
    OwnedEndpoint,
    PendingHardware,
    ReconcileHint,
    empty_metrics,
)
from models import AttemptRecord, Session, Task
from storage import Problem, now

__all__ = [
    "AttemptRecord",
    "CancelIntent",
    "ColabRuntime",
    "KEEPALIVE_INTERVAL_SECONDS",
    "KEEPALIVE_RETRY_SECONDS",
    "LiveSession",
    "OwnedEndpoint",
    "PendingHardware",
    "Problem",
    "ReconcileHint",
    "Session",
    "SingleAttempt",
    "Task",
    "client",
    "colab_exec",
    "empty_metrics",
    "mark_sync_needed",
    "now",
    "remaining_seconds",
]


class ColabRuntime:
    """Public facade composing Colab transport, lease management, and task allocation."""

    def __init__(self, access):
        self.access = access
        self.db = access.db
        self._transport = ColabTransport(access)
        self._lease = ColabLeaseManager(
            access,
            self._transport,
            executor_factory=lambda session_id: self._executor(session_id),
            unassign_fn=lambda endpoint, account_id: self._unassign_remote(
                endpoint, account_id
            ),
        )
        self._allocator = ColabAllocator(
            access,
            self._transport,
            self._lease,
            executor_factory=lambda session_id: self._executor(session_id),
            unassign_fn=lambda endpoint, account_id: self._unassign_remote(
                endpoint, account_id
            ),
            create_deployment_fn=lambda *args, **kwargs: self._create_deployment(
                *args, **kwargs
            ),
        )
        self._lease_lock = self._lease._lease_lock
        self._release_lock = self._lease._release_lock
        self._probe_lock = self._lease._probe_lock
        self._deploy_tasks = self._lease._deploy_tasks
        self._probe_tasks = self._lease._probe_tasks

    def _executor(self, session_id):
        return self._transport.executor(session_id)

    def _unassign_remote(self, endpoint, account_id):
        return self._transport.unassign_remote(endpoint, account_id)

    def _create_deployment(
        self, store, session_id, template_id, config=None, automatic=False
    ):
        return self._lease.create_deployment(
            store, session_id, template_id, config=config, automatic=automatic
        )

    def _sync_watchdog(self, session_id):
        return self._lease.sync_watchdog(session_id)

    def _keepalive_probe_sync(self, session_id, expected_task_id):
        return self._lease.keepalive_probe_sync(session_id, expected_task_id)

    def _execute_deployment_sync(self, dep_id):
        return self._lease.execute_deployment_sync(dep_id)

    def start_deployment(self, request, data):
        return self._lease.start_deployment(request, data)

    def cancel_deployment(self, request, id):
        return self._lease.cancel_deployment(request, id)

    def redeploy(self, request, id):
        return self._lease.redeploy(request, id)

    def preflight(self, data):
        return self._allocator.preflight(data)

    def schedule(self, request, data, *, deadline=None):
        return self._allocator.schedule(request, data, deadline=deadline)

    def control(self, request, id, action):
        return self._allocator.control(request, id, action)

    def release_owned(self, session_id, *, only_if_expired=False):
        return self._lease.release_owned(session_id, only_if_expired=only_if_expired)

    def manage(self, request, id, action, body=None):
        return self._lease.manage(request, id, action, body)

    def _reserve(self):
        return self._allocator.reserve()

    async def _poll_session(self, session, owned):
        await self._lease.poll_session(session, owned)

    async def tick(self):
        kind, payload = await asyncio.to_thread(self._reserve)
        if kind == "session":
            await self._poll_session(*payload)
        elif kind == "reconcile":
            await self._allocator.reconcile(payload)
        elif kind == "hardware":
            await self._allocator.verify_hardware(*payload)
        elif kind == "task":
            await self._allocator.dispatch_task(payload)
        elif kind == "auto_schedule":
            await self._allocator.trigger_auto_schedule(*payload)

    async def worker(self):
        while True:
            try:
                await self.tick()
            except Exception as exc:  # noqa: BLE001 - retain the supervisor, redact exception text
                logging.getLogger(__name__).error(
                    "Scheduler tick failed (%s)", type(exc).__name__
                )
                await asyncio.sleep(10)
            else:
                await asyncio.sleep(2)
