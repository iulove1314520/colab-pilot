"""Staged application deployment builders and runners for Colab runtimes."""

import launch_plan
from colab_exec import RuntimeExecutor
from colab_exec_probes import _hardware_code
from models import Kind, StageName


def _install_code(kind: Kind) -> str | None:
    if kind == Kind.CLEAN:
        return None
    if kind == Kind.JUPYTER:
        return """
import shutil, subprocess, sys
if not shutil.which("jupyter"):
    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "jupyterlab"], timeout=300)
print("JUPYTER_READY")
"""
    if kind == Kind.COMFYUI:
        return """
import os, subprocess, sys
from pathlib import Path
root = Path("/content/ComfyUI")
if not root.exists():
    subprocess.check_call(["git", "clone", "--depth", "1", "https://github.com/Comfy-Org/ComfyUI.git", str(root)], timeout=180)
req = root / "requirements.txt"
if req.exists():
    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "-r", str(req)], timeout=600)
print("COMFYUI_READY")
"""
    if kind == Kind.LLAMA_CPP:
        return """
import shutil
if not shutil.which("llama-server") and not shutil.which("/content/llama.cpp/build/bin/llama-server"):
    raise RuntimeError("llama-server binary not found in runtime")
print("LLAMA_CPP_READY")
"""
    raise ValueError(f"Unsupported kind: {kind}")


def _model_check_code(kind: Kind, required_files: list[str]) -> str | None:
    if kind in (Kind.CLEAN, Kind.JUPYTER) or not required_files:
        return None
    return f"""
from pathlib import Path
missing = [p for p in {required_files!r} if not Path(p).exists()]
if missing:
    raise RuntimeError("Missing required model/files: " + ", ".join(missing))
print("MODELS_READY")
"""


def _start_service_code(kind: Kind, argv: list[str], port: int) -> str:
    cwd = "/content/ComfyUI" if kind == Kind.COMFYUI else "/content"
    cmd = list(argv)
    if kind == Kind.COMFYUI:
        cmd = ["python3", "main.py", *argv[2:]]
    elif kind == Kind.JUPYTER:
        cmd = [*argv, "--allow-root"]
    return f"""
import socket, subprocess, time
with socket.socket() as probe:
    probe.bind(("127.0.0.1",{port}))
log = open("/tmp/pilot-app.log", "ab")
proc = subprocess.Popen(
    {cmd!r},
    cwd={cwd!r},
    stdin=subprocess.DEVNULL,
    stdout=log,
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(2.0)
if proc.poll() is not None:
    raise RuntimeError(f"service exited ({{proc.returncode}})")
print(f"SERVICE_STARTED pid={{proc.pid}} port={port}")
"""


def _health_check_code(port: int) -> str:
    return f"""
import socket, time
deadline = time.time() + 45
ready = False
while time.time() < deadline:
    try:
        with socket.create_connection(("127.0.0.1", {port}), timeout=2):
            print("HEALTH_OK")
            ready = True
            break
    except OSError:
        time.sleep(1.5)
if not ready:
    raise RuntimeError("Loopback service port {port} did not become ready in time")
"""


def _run_stage(
    executor: RuntimeExecutor,
    on_stage,
    stage_name: StageName,
    code: str | None,
    *,
    timeout: float,
    marker: str | None = None,
) -> bool:
    if code is None:
        on_stage(stage_name, "skipped")
        return True
    if not on_stage(stage_name, "running"):
        return False
    ok, out = executor.run_python(code, timeout=timeout)
    if not ok or (marker is not None and marker not in out):
        on_stage(stage_name, "failed")
        return False
    on_stage(stage_name, "succeeded")
    return True


def _run_service_stages(executor: RuntimeExecutor, config, on_stage) -> bool:
    svc = launch_plan.service(config)
    if config.kind == Kind.CLEAN or not svc:
        on_stage(StageName.START_SERVICE, "skipped")
        on_stage(StageName.HEALTH_CHECK, "skipped")
        return True
    start_code = _start_service_code(config.kind, list(svc.argv), svc.port)
    if not _run_stage(
        executor, on_stage, StageName.START_SERVICE, start_code, timeout=60.0
    ):
        return False
    return _run_stage(
        executor,
        on_stage,
        StageName.HEALTH_CHECK,
        _health_check_code(svc.port),
        timeout=60.0,
    )


def run_deployment_stages(executor: RuntimeExecutor, config, on_stage):
    """Execute the 7 deployment stages on a Pilot-owned Colab runtime.

    on_stage(stage_name: StageName, status: str) -> bool
    Returning False from on_stage indicates cancellation.
    """
    plan = launch_plan.preview(config)
    if not plan.deployable:
        raise RuntimeError("Template is not deployable: " + ",".join(plan.blockers))
    with executor:
        if not _run_stage(
            executor,
            on_stage,
            StageName.ACQUIRE_RUNTIME,
            "print('RUNTIME_OK')",
            timeout=30.0,
            marker="RUNTIME_OK",
        ):
            return False
        if not _run_stage(
            executor,
            on_stage,
            StageName.CHECK_HARDWARE,
            _hardware_code(),
            timeout=20.0,
        ):
            return False
        if not _run_stage(
            executor,
            on_stage,
            StageName.INSTALL_DEPENDENCIES,
            _install_code(config.kind),
            timeout=600.0,
        ):
            return False
        if not _run_stage(
            executor,
            on_stage,
            StageName.DOWNLOAD_MODEL,
            _model_check_code(config.kind, plan.required_files),
            timeout=60.0,
        ):
            return False
        if not _run_service_stages(executor, config, on_stage):
            return False
    on_stage(StageName.COMPLETE, "succeeded")
    return True
