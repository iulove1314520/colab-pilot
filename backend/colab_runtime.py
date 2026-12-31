"""Opt-in live Colab GPU scheduling and Pilot-owned runtime lifecycle."""

import asyncio
import logging

from colab_cli import client

import colab_exec
from colab_allocation import ColabAllocator
from colab_attempt import SingleAttempt
from colab_auto_schedule import ColabAutoScheduler
from colab_deployments import ColabDeploymentRunner
from colab_hardware import ColabHardwareVerifier
from colab_lease import (
    ColabLeaseManager,
    LeaseLocks,
    mark_sync_needed,
    remaining_seconds,
)
from colab_transport import (
    KEEPALIVE_INTERVAL_SECONDS,
    KEEPALIVE_RETRY_SECONDS,
    CancelIntent,
    ColabTransport,
    LiveSession,
    OwnedEndpoint,
    PendingHardware,
    ReconcileHint,
)
from colab_watchdog import ColabWatchdogProbe
from models import AttemptRecord, Session, Task
from runtime_common import empty_metrics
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
    """Public facade composing Colab transport, lease, deployment, watchdog, and allocation."""

    def __init__(self, access):
        self.access = access
        self.db = access.db
        self._locks = LeaseLocks()
        self._transport = ColabTransport(access)
        self._watchdog = ColabWatchdogProbe(access, self._transport, self._locks)
        self._deployments = ColabDeploymentRunner(access, self._transport, self._locks)
        self._lease = ColabLeaseManager(
            access,
            self._transport,
            self._watchdog,
            self._deployments,
            self._locks,
        )
        self._deployments.set_releaser(self._lease)
        self._auto_schedule = ColabAutoScheduler(access)
        self._hardware = ColabHardwareVerifier(access, self._transport)
        self._allocator = ColabAllocator(
            access,
            self._transport,
            self._deployments,
            self._auto_schedule,
            self._hardware,
        )
        self._hardware.set_completer(self._allocator)

    def _sync_watchdog(self, session_id):
        return self._watchdog.sync_watchdog(session_id)

    def _keepalive_probe_sync(self, session_id, expected_task_id):
        return self._watchdog.keepalive_probe_sync(session_id, expected_task_id)

    def _execute_deployment_sync(self, dep_id):
        return self._deployments.execute_deployment_sync(dep_id)

    def start_deployment(self, ctx, data):
        return self._deployments.start_deployment(ctx, data)

    def cancel_deployment(self, ctx, id):
        return self._deployments.cancel_deployment(ctx, id)

    def redeploy(self, ctx, id):
        return self._deployments.redeploy(ctx, id)

    def preflight(self, data):
        return self._allocator.preflight(data)

    def schedule(self, ctx, data, *, deadline=None):
        return self._allocator.schedule(ctx, data, deadline=deadline)

    def control(self, ctx, id, action):
        return self._allocator.control(ctx, id, action)

    def adjust_wait(self, ctx, id, data):
        return self._allocator.adjust_wait(ctx, id, data)

    def release_owned(self, session_id, *, only_if_expired=False):
        return self._lease.release_owned(session_id, only_if_expired=only_if_expired)

    def manage(self, ctx, id, action, body=None):
        return self._lease.manage(ctx, id, action, body)

    def _reserve(self):
        return self._allocator.reserve()

    async def _poll_session(self, session, owned):
        await self._lease.poll_session(session, owned)

    async def tick(self):
        kind, payload = await asyncio.to_thread(self._reserve)
        if kind == "session":
            await self._poll_session(*payload)
        elif kind == "reconcile":
            await self._hardware.reconcile(payload)
        elif kind == "hardware":
            await self._hardware.verify_hardware(*payload)
        elif kind == "task":
            await self._allocator.dispatch_task(payload)
        elif kind == "auto_schedule":
            await self._auto_schedule.trigger_auto_schedule(*payload)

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
