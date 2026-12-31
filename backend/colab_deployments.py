"""Pilot-owned Colab deployment lifecycle and stage runner."""

from uuid import uuid4

import colab_exec
import deployments
import storage
from colab_gateway import OwnedEndpoint
from models import Deployment, Session, Stage, StageName, Template
from storage import Problem


class DeploymentRunner:
    def __init__(
        self,
        db,
        access,
        probe_lock,
        *,
        get_executor,
        release_owned,
        create_deployment_hook,
    ):
        self.db = db
        self.access = access
        self._probe_lock = probe_lock
        self._get_executor = get_executor
        self._release_owned = release_owned
        self._create_deployment_hook = create_deployment_hook

    def create(self, store, session_id, template_id, config=None, automatic=False):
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
        at = storage.now()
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

    def start(self, request, data):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)
        return self.db.mutate(
            request,
            data,
            lambda s: self._create_deployment_hook(
                s, data.session_id, data.template_id
            ),
        )

    def cancel(self, request, id):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)
        return self.db.mutate(
            request,
            None,
            lambda store: deployments.cancel(store, store.get(Deployment, id)),
        )

    def redeploy(self, request, id):
        if not self.access.allow_allocate:
            raise Problem("unsupported", 501)

        def repeat(store):
            item = store.get(Deployment, id)
            return self._create_deployment_hook(
                store, item.session_id, item.template_id, item.configuration
            )

        return self.db.mutate(request, None, repeat)

    def execute_sync(self, dep_id):
        with self.db.transaction() as store:
            dep = store.get(Deployment, dep_id, False)
            if not dep or dep.status != "running":
                return
            session_id = dep.session_id
            config = dep.configuration

        def on_stage(stage_name, status, detail):
            with self.db.transaction(True) as store:
                current = store.get(Deployment, dep_id, False)
                if not current or current.status != "running":
                    return False
                at = storage.now()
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

        failed_reason = None
        try:
            with self._probe_lock:
                executor = self._get_executor(session_id)
                ok = colab_exec.run_deployment_stages(executor, config, on_stage)
            if not ok:
                failed_reason = "deployment_failed"
        except Exception:  # noqa: BLE001
            failed_reason = "deployment_failed"

        should_release = False
        with self.db.transaction(True) as store:
            current = store.get(Deployment, dep_id, False)
            if not current or current.status != "running":
                return
            current.finished_at = storage.now()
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
        if should_release:
            try:
                self._release_owned(session_id)
            except Problem:
                pass
