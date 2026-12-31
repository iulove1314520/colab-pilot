"""Opt-in live Colab GPU scheduling and Pilot-owned runtime lifecycle facade."""

import asyncio
import logging
import threading

from colab_cli import client

import colab_exec
from colab_allocation import AllocationCoordinator
from colab_attempt import SingleAttempt
from colab_deployments import DeploymentRunner
from colab_gateway import (
    KEEPALIVE_INTERVAL_SECONDS,
    KEEPALIVE_RETRY_SECONDS,
    CancelIntent,
    LiveSession,
    OwnedEndpoint,
    PendingHardware,
    ReconcileHint,
    build_executor,
    empty_metrics,
    mark_sync_needed,
    remaining_seconds,
    unassign_remote,
)
from colab_scheduling import TaskScheduler
from colab_session import SessionLifecycle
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
    def __init__(self, access):
        self.access = access
        self.db = access.db
        self._lease_lock = threading.Lock()
        self._release_lock = threading.Lock()
        self._probe_lock = threading.Lock()
        self._deploy_tasks: set[str] = set()
        self._probe_tasks: set[str] = set()

        def get_executor(sid):
            return self._executor(sid)

        def unassign(ep, aid):
            return self._unassign_remote(ep, aid)

        def create_dep(*args, **kwargs):
            return self._create_deployment(*args, **kwargs)

        def exec_dep(did):
            return self._execute_deployment_sync(did)

        def release(sid, **kwargs):
            return self.release_owned(sid, **kwargs)

        self._deployments = DeploymentRunner(
            self.db,
            self.access,
            self._probe_lock,
            get_executor=get_executor,
            release_owned=release,
            create_deployment_hook=create_dep,
        )
        self._sessions = SessionLifecycle(
            self.db,
            self.access,
            lease_lock=self._lease_lock,
            release_lock=self._release_lock,
            probe_lock=self._probe_lock,
            deploy_tasks=self._deploy_tasks,
            probe_tasks=self._probe_tasks,
            get_executor=get_executor,
            unassign_remote=unassign,
            execute_deployment=exec_dep,
        )
        self._allocator = AllocationCoordinator(
            self.db,
            self.access,
            get_executor=get_executor,
            unassign_remote=unassign,
            create_deployment=create_dep,
        )
        self._scheduler = TaskScheduler(self.db, self.access)

    def _executor(self, session_id):
        return build_executor(self.access, session_id)

    def _unassign_remote(self, endpoint, account_id):
        return unassign_remote(self.db, self.access, endpoint, account_id)

    def _sync_watchdog(self, session_id):
        return self._sessions.sync_watchdog(session_id)

    def _keepalive_probe_sync(self, session_id, expected_task_id):
        return self._sessions.keepalive_probe_sync(session_id, expected_task_id)

    def _create_deployment(
        self, store, session_id, template_id, config=None, automatic=False
    ):
        return self._deployments.create(
            store, session_id, template_id, config=config, automatic=automatic
        )

    def start_deployment(self, request, data):
        return self._deployments.start(request, data)

    def cancel_deployment(self, request, id):
        return self._deployments.cancel(request, id)

    def redeploy(self, request, id):
        return self._deployments.redeploy(request, id)

    def _execute_deployment_sync(self, dep_id):
        return self._deployments.execute_sync(dep_id)

    def preflight(self, data):
        return self._scheduler.preflight(data)

    def schedule(self, request, data, *, deadline=None):
        return self._scheduler.schedule(request, data, deadline=deadline)

    def control(self, request, id, action):
        return self._scheduler.control(request, id, action)

    def release_owned(self, session_id, *, only_if_expired=False):
        return self._sessions.release_owned(session_id, only_if_expired=only_if_expired)

    def manage(self, request, id, action, body=None):
        return self._sessions.manage(request, id, action, body)

    def _reserve(self):
        return self._scheduler.reserve()

    async def _poll_session(self, session, owned):
        await self._sessions.poll_session(session, owned)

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
            await self._scheduler.trigger_auto_schedule(*payload)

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
