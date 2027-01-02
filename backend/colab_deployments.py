"""Pilot-owned Colab deployment CRUD and stage execution."""

import asyncio
from contextlib import suppress
from uuid import uuid4

import colab_exec_deploy
import deployments
import primitives
from colab_transport import OwnedEndpoint, SessionReleaser, TransportClient
from models import Deployment, Session, Stage, StageName, Template
from primitives import Problem


class ColabDeploymentRunner:
    """Owns deployment creation, cancellation, redeployment, and remote stage execution."""

    def __init__(
        self,
        access,
        transport: TransportClient,
        locks,
        releaser: SessionReleaser | None = None,
    ):
        self.access = access
        self.db = access.db
        self._transport = transport
        self._locks = locks
        self._releaser = releaser
        self._deploy_tasks: set[str] = set()

    def set_releaser(self, releaser: SessionReleaser) -> None:
        self._releaser = releaser

    def has_task(self, dep_id: str) -> bool:
        return dep_id in self._deploy_tasks

    def schedule_execution(self, dep_id: str) -> None:
        self._deploy_tasks.add(dep_id)

        async def _run(did: str) -> None:
            try:
                await asyncio.to_thread(self.execute_deployment_sync, did)
            finally:
                self._deploy_tasks.discard(did)

        asyncio.create_task(_run(dep_id))

    def create_deployment(
        self, store, session_id, template_id, config=None, automatic=False
    ):
        session = store.get(Session, session_id, False)
        owned = store.get(OwnedEndpoint, session_id, False)
        if not session or not owned or session.ownership != "pilot":
            raise Problem("ownership_unknown", 403)
        if session.status != ("unclaimed" if automatic else "active"):
            raise Problem()
        if deployments.running(store, session_id):
            raise Problem()
        if config is None:
            if not template_id:
                raise Problem("invalid_request", 422)
            config = deployments.configuration(store.get(Template, template_id))
        deployments.validate(config)
        at = primitives.now()
        stages = [Stage(name=name, status="pending") for name in StageName]
        item = Deployment(
            id=uuid4().hex,
            session_id=session_id,
            template_id=template_id,
            status="running",
            configuration=config,
            stages=stages,
            created_at=at,
            finished_at=None,
            error=None,
        )
        return store.transition(item, "deployment.started", False, "running")

    def start_deployment(self, ctx, data):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)
        return self.db.mutate(
            ctx,
            data,
            lambda s: self.create_deployment(s, data.session_id, data.template_id),
        )

    def cancel_deployment(self, ctx, id):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)
        return self.db.mutate(
            ctx,
            None,
            lambda store: deployments.cancel(store, store.get(Deployment, id)),
        )

    def redeploy(self, ctx, id, data=None):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)

        def repeat(store):
            item = store.get(Deployment, id)
            target_session_id = (
                data.session_id if data and data.session_id else item.session_id
            )
            return self.create_deployment(
                store, target_session_id, item.template_id, item.configuration
            )

        return self.db.mutate(ctx, data, repeat)

    def _record_stage(self, dep_id, stage_name, status):
        with self.db.transaction(True) as store:
            current = store.get(Deployment, dep_id, False)
            if not current or current.status != "running":
                return False
            at = primitives.now()
            for stage in current.stages:
                if stage.name == stage_name:
                    stage.status = status
                    if status == "running" and not stage.started_at:
                        stage.started_at = at
                    if status in ("succeeded", "failed", "cancelled"):
                        stage.finished_at = at
                    if status == "failed":
                        stage.error = "deployment_failed"
                    break
            store.transition(
                current,
                "deployment.updated",
                False,
                f"{stage_name.value}: {status}",
            )
        return True

    def _finalize_deployment(self, dep_id, session_id, failed_reason):
        should_release = False
        with self.db.transaction(True) as store:
            current = store.get(Deployment, dep_id, False)
            if not current or current.status != "running":
                return False
            current.finished_at = primitives.now()
            if failed_reason:
                current.status = "failed"
                current.error = "deployment_failed"
                store.transition(current, "deployment.failed", False, failed_reason)
                should_release = store.settings().release_on_deploy_failure
                if should_release:
                    session = store.get(Session, session_id)
                    session.status = "releasing"
                    store.transition(session, "session.stopping", True)
            else:
                current.status = "succeeded"
                store.transition(current, "deployment.succeeded", False, "succeeded")
        return should_release

    def execute_deployment_sync(self, dep_id):
        with self.db.transaction() as store:
            dep = store.get(Deployment, dep_id, False)
            if not dep or dep.status != "running":
                return
            session_id = dep.session_id
            config = dep.configuration

        failed_reason = None
        try:
            with self._locks.probe:
                with self._transport.executor(session_id) as executor:
                    ok = colab_exec_deploy.run_deployment_stages(
                        executor,
                        config,
                        lambda stage_name, status: self._record_stage(
                            dep_id, stage_name, status
                        ),
                    )
            if not ok:
                failed_reason = "deployment_failed"
        except Exception:  # noqa: BLE001
            failed_reason = "deployment_failed"

        should_release = self._finalize_deployment(dep_id, session_id, failed_reason)
        if should_release and self._releaser is not None:
            with suppress(Problem):
                self._releaser.release_owned(session_id)
