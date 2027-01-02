from datetime import timedelta

import pytest

from launch_plan import service
from models import Session, TemplateInput
from primitives import now
from test_contract import check
from test_runtime import TASK, client, send, tick

BASE = "/api/v1/deployments"
TEMPLATES = "/api/v1/templates"


def setup_run(c, kind="comfyui", params=None):
    template = send(
        c, TEMPLATES, {"name": "app", "kind": kind, "parameters": params or {}}
    )
    send(c, TASK, {"account_id": "mock", "template_id": template["id"]})
    tick(c)
    item = c.get(BASE + "/last").json()
    check({"$ref": "#/components/schemas/Deployment"}, item)
    return item


@pytest.mark.parametrize(
    ("kind", "params", "port"),
    [
        ("comfyui", {"precision": "bf16", "low_vram": True}, 8188),
        ("llama_cpp", {"model_file": "demo.gguf", "gpu_layers": 8}, 8080),
        ("jupyter", {"interface": "notebook"}, 8888),
    ],
)
def test_resume(tmp_path, kind, params, port):
    with client(tmp_path) as c:
        item = setup_run(c, kind, params)
        assert item["status"] == "running"
        target = service(TemplateInput.model_validate(item["configuration"]))
        assert target.port == port and "127.0.0.1" in " ".join(target.argv)
        if kind == "comfyui":
            assert "--bf16-unet" in target.argv and "--lowvram" in target.argv
        if kind == "llama_cpp":
            assert "/content/models/demo.gguf" in target.argv
        if kind == "jupyter":
            assert "--ServerApp.terminals_enabled=False" in target.argv
        path = TEMPLATES + "/" + item["template_id"]
        plan = c.get(path + "/plan").json()
        check({"$ref": "#/components/schemas/DeploymentPlan"}, plan)
        assert plan["simulation_only"] and plan["services"] == [f"127.0.0.1:{port}"]
        send(c, "/api/v1/sessions/" + item["session_id"] + "/claim")
        send(c, BASE + "/" + item["id"] + "/redeploy", status=409)
        tick(c)
        running = c.get(BASE + "/last").json()
        assert running["stages"][1]["status"] == "running"
        send(c, path, method="DELETE")
    with client(tmp_path) as c:
        for _ in range(5):
            tick(c)
        completed = c.get(BASE + "/last").json()
        assert completed["status"] == "succeeded"
        assert completed["stages"][0] == running["stages"][0]
        assert completed["stages"][3]["status"] == "skipped"
        assert completed["configuration"] == item["configuration"]
        assert c.get(BASE + "/" + item["id"] + "/logs").json()["total"] == 7
        replay = send(c, BASE + "/" + item["id"] + "/redeploy")
        assert replay["configuration"] == item["configuration"]


def test_cancel_and_stop(tmp_path):
    with client(tmp_path) as c:
        item = setup_run(c)
        url = BASE + "/" + item["id"]
        key = "cancel-deployment-01"
        first = send(c, url + "/cancel", key=key)
        assert send(c, url + "/cancel", key=key) == first
        assert first["status"] == "cancelled"
        tick(c)
        assert c.get(url).json() == first
        session = "/api/v1/sessions/" + item["session_id"]
        send(c, session + "/claim")
        send(c, url + "/redeploy")
        send(c, session + "/stop")
        assert c.get(BASE + "/last").json()["status"] == "cancelled"


@pytest.mark.parametrize("release", [False, True])
def test_failure_policy(tmp_path, release):
    with client(tmp_path) as c:
        send(
            c, "/api/v1/settings", {"release_on_deploy_failure": release}, method="PUT"
        )
        setup_run(c)
        tick(c)
        with c.app.state.db.transaction(True) as store:
            session = store.active(Session)
            session.metrics.vram_total_mib = None
            store.save(session, True)
        tick(c)
        result = c.get("/api/v1/dashboard").json()
        assert (result["session"] is None) == release
        failed = result["last_deployment"]
        assert failed["status"] == "failed" and failed["error"] == "hardware_mismatch"
        assert failed["stages"][1]["status"] == "failed"
        assert failed["stages"][-1]["status"] == "cancelled"


def test_deadline_preempts_deployment(tmp_path):
    with client(tmp_path) as c:
        setup_run(c)
        with c.app.state.db.transaction(True) as store:
            session = store.active(Session)
            session.claim_by = now() - timedelta(seconds=1)
            store.save(session, True)
        tick(c)
        assert c.get(BASE + "/last").json()["status"] == "cancelled"
        assert c.get("/api/v1/dashboard").json()["session"] is None


def test_worker_untrusted(tmp_path):
    with client(tmp_path) as c:
        t = send(c, TEMPLATES, {"name": "H3", "kind": "minimax_h3"})
        plan = c.get(TEMPLATES + "/" + t["id"] + "/plan").json()
        assert not plan["deployable"] and plan["blockers"] == ["plugin_untrusted"]
        send(c, TASK, {"account_id": "mock", "template_id": t["id"]}, status=501)
        assert c.get(TASK).json()["total"] == 0


def test_inspector_never_runs_worker(tmp_path):
    from plugin_inspect import inspect_plugin

    manifest = tmp_path / "plugin.toml"
    worker = tmp_path / "worker.py"
    marker = tmp_path / "unexpected"
    manifest.write_text(
        'api=1\nid="test"\nversion="1.0"\nneeds=["hf_token"]\n[run]\nscript="worker.py"\n[[inputs]]\nid="port"\ntype="number"\ndefault=8188\n[[endpoints]]\nid="ui"\nport_input="port"'
    )
    worker.write_text(
        f"from pathlib import Path\nPath({str(marker)!r}).touch()\nHOST='0.0.0.0'"
    )
    report = inspect_plugin(tmp_path)
    assert report["ports"] == {"ui": 8188}
    assert report["contains_wildcard_address"]
    assert not report["trusted"] and not report["executable"]
    assert not marker.exists()
    manifest.write_text(manifest.read_text().replace("worker.py", "../worker.py"))
    with pytest.raises(ValueError):
        inspect_plugin(tmp_path)


def test_redeploy_onto_replacement_session_and_guards(tmp_path):
    with client(tmp_path) as c:
        first = setup_run(c, "comfyui", {"precision": "bf16", "low_vram": True})
        send(c, "/api/v1/sessions/" + first["session_id"] + "/claim")
        for _ in range(6):
            tick(c)
        assert c.get(BASE + "/" + first["id"]).json()["status"] == "succeeded"

        # Stop original session -> empty-body redeploy must fail with 409.
        send(c, "/api/v1/sessions/" + first["session_id"] + "/stop")
        send(c, BASE + "/" + first["id"] + "/redeploy", status=409)
        send(
            c,
            BASE + "/" + first["id"] + "/redeploy",
            {"session_id": first["session_id"]},
            status=409,
        )

        # Allocate a replacement session (starts unclaimed) -> redeploy onto unclaimed fails with 409.
        send(c, TASK, {"account_id": "mock"})
        tick(c)
        replacement = c.get("/api/v1/dashboard").json()["session"]
        assert replacement["id"] != first["session_id"]
        assert replacement["status"] == "unclaimed"
        send(
            c,
            BASE + "/" + first["id"] + "/redeploy",
            {"session_id": replacement["id"]},
            status=409,
        )

        # Claim replacement session -> redeploy onto replacement succeeds and preserves historical record.
        send(c, "/api/v1/sessions/" + replacement["id"] + "/claim")
        replay = send(
            c,
            BASE + "/" + first["id"] + "/redeploy",
            {"session_id": replacement["id"]},
        )
        check({"$ref": "#/components/schemas/Deployment"}, replay)
        assert replay["id"] != first["id"]
        assert replay["session_id"] == replacement["id"]
        assert replay["configuration"] == first["configuration"]
        assert (
            c.get(BASE + "/" + first["id"]).json()["session_id"] == first["session_id"]
        )


def test_colab_redeploy_onto_replacement_session(tmp_path, monkeypatch):
    from colab_transport import OwnedEndpoint
    from models import Deployment, Metrics, Rate
    from test_colab_live import fake_live_google, live_alloc_client

    fake_live_google(monkeypatch)
    with live_alloc_client(tmp_path, monkeypatch) as c:
        at = now()
        rate = Rate(source="estimated", cu_per_hour=1.96, observed_at=at)
        metrics = Metrics(
            source="unavailable",
            sampled_at=None,
            gpu_name=None,
            vram_total_mib=None,
            vram_used_mib=None,
            gpu_percent=None,
            cpu_percent=None,
            memory_percent=None,
            disk_percent=None,
        )
        tpl = send(
            c,
            TEMPLATES,
            {
                "name": "ComfyUI Live",
                "kind": "comfyui",
                "parameters": {"precision": "bf16", "low_vram": True},
            },
        )
        with c.app.state.db.transaction(True) as store:
            old_sess = Session(
                id="m-s-old-released",
                account_id="live-sub",
                task_id=None,
                ownership="pilot",
                status="released",
                gpu="T4",
                region="us-central1",
                metrics=metrics,
                rate=rate,
                estimated_cu=0.5,
                started_at=at - timedelta(hours=1),
                uptime_seconds=3600,
                claim_by=None,
                stop_at=at,
                ended_at=at,
                watchdog="unavailable",
                access="unavailable",
            )
            new_sess = Session(
                id="m-s-new-active",
                account_id="live-sub",
                task_id=None,
                ownership="pilot",
                status="active",
                gpu="L4",
                region="us-central1",
                metrics=metrics,
                rate=rate,
                estimated_cu=0.1,
                started_at=at,
                uptime_seconds=30,
                claim_by=None,
                stop_at=at + timedelta(hours=2),
                ended_at=None,
                watchdog="armed",
                access="private_tunnel",
            )
            unclaimed_sess = Session(
                id="m-s-unclaimed",
                account_id="live-sub",
                task_id=None,
                ownership="pilot",
                status="unclaimed",
                gpu="L4",
                region="us-central1",
                metrics=metrics,
                rate=rate,
                estimated_cu=0.0,
                started_at=at,
                uptime_seconds=5,
                claim_by=at + timedelta(minutes=15),
                stop_at=at + timedelta(hours=2),
                ended_at=None,
                watchdog="armed",
                access="private_tunnel",
            )
            ext_sess = Session(
                id="m-s-external",
                account_id="live-sub",
                task_id=None,
                ownership="external",
                status="active",
                gpu="T4",
                region="us-central1",
                metrics=metrics,
                rate=rate,
                estimated_cu=None,
                started_at=at,
                uptime_seconds=60,
                claim_by=None,
                stop_at=None,
                ended_at=None,
                watchdog="unavailable",
                access="unavailable",
            )
            for s in (old_sess, new_sess, unclaimed_sess, ext_sess):
                store.save(s)
            for sid in ("m-s-old-released", "m-s-new-active", "m-s-unclaimed"):
                store.save(
                    OwnedEndpoint(
                        id=sid,
                        account_id="live-sub",
                        endpoint=sid,
                        task_id="task-1",
                    )
                )
            old_dep = Deployment(
                id="dep-colab-old",
                session_id="m-s-old-released",
                template_id=tpl["id"],
                configuration=TemplateInput(
                    name="ComfyUI Live",
                    kind="comfyui",
                    parameters={"precision": "bf16", "low_vram": True},
                ),
                status="succeeded",
                created_at=at - timedelta(minutes=30),
                finished_at=at - timedelta(minutes=25),
                error=None,
            )
            store.save(old_dep)

        # Empty-body fallback targets released old session -> 409.
        send(c, BASE + "/dep-colab-old/redeploy", status=409)
        # External/unowned session -> 403 ownership_unknown.
        err = send(
            c,
            BASE + "/dep-colab-old/redeploy",
            {"session_id": "m-s-external"},
            status=403,
        )
        assert err["code"] == "ownership_unknown"
        # Unclaimed session -> 409 conflict.
        send(
            c,
            BASE + "/dep-colab-old/redeploy",
            {"session_id": "m-s-unclaimed"},
            status=409,
        )
        # Active pilot-owned replacement session -> 200.
        replay = send(
            c,
            BASE + "/dep-colab-old/redeploy",
            {"session_id": "m-s-new-active"},
        )
        check({"$ref": "#/components/schemas/Deployment"}, replay)
        assert replay["id"] != "dep-colab-old"
        assert replay["session_id"] == "m-s-new-active"
        assert replay["configuration"]["kind"] == "comfyui"
        assert replay["configuration"]["parameters"] == {
            "precision": "bf16",
            "low_vram": True,
        }
        assert c.get(BASE + "/dep-colab-old").json()["session_id"] == "m-s-old-released"


def test_plugin_schema_catalog_emits_localized_metadata_and_preserves_validation():
    from plugin_schemas import catalog, validate_form
    from primitives import Problem

    schemas = {item.kind.value: item for item in catalog("mock")}

    comfy_props = schemas["comfyui"].parameters_schema["properties"]
    assert comfy_props["precision"]["title"] == "计算精度"
    assert comfy_props["precision"]["x-enum-labels"]["auto"] == "自动选择 (auto)"
    assert comfy_props["low_vram"]["title"] == "低显存模式"

    minimax_props = schemas["minimax_h3"].parameters_schema["properties"]
    assert minimax_props["preset"]["title"] == "生成预设"
    assert "minimax-h3-studio" in minimax_props["preset"]["x-enum-labels"]
    assert schemas["minimax_h3"].needs == ["hf_token"]

    llama_props = schemas["llama_cpp"].parameters_schema["properties"]
    assert llama_props["model_file"]["title"] == "GGUF 模型文件名"
    assert llama_props["model_file"]["x-pattern-hint"]
    assert llama_props["model_file"]["x-placeholder"]
    assert llama_props["context_size"]["x-unit"] == "tokens"
    assert llama_props["gpu_layers"]["x-unit"] == "层"

    jupyter_props = schemas["jupyter"].parameters_schema["properties"]
    assert jupyter_props["interface"]["title"] == "界面模式"
    assert "lab" in jupyter_props["interface"]["x-enum-labels"]
    assert jupyter_props["idle_minutes"]["x-unit"] == "分钟"

    valid = TemplateInput(
        name="Llama Prod",
        kind="llama_cpp",
        parameters={"model_file": "Qwen2.5-7B.gguf", "context_size": 8192},
    )
    validate_form(valid)
    assert valid.parameters == {
        "model_file": "Qwen2.5-7B.gguf",
        "context_size": 8192,
        "gpu_layers": 99,
    }

    invalid = TemplateInput(
        name="Bad Llama",
        kind="llama_cpp",
        parameters={"model_file": "../bad.bin"},
    )
    with pytest.raises(Problem):
        validate_form(invalid)
