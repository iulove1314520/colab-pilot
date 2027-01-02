import asyncio
import socket
import threading
import time
from datetime import timedelta

import pytest

import colab_exec
import colab_exec_deploy
import colab_runtime as cr
from models import Kind, StageName, TemplateInput
from test_colab_live import (
    TASK,
    authorize,
    fake_live_google,
    live_alloc_client,
    reserve_default_a100,
    send,
)


class FakeCliRuntime:
    """Instrumented fake for colab_cli.runtime.ColabRuntime."""

    def __init__(self, url: str, token: str, *, handler=None, stop_error=None):
        self.url = url
        self.token = token
        self.handler = handler
        self.stop_error = stop_error
        self.executed: list[tuple[str, float | None]] = []
        self.stop_calls: list[bool] = []

    def execute_code(
        self, code: str, allow_stdin: bool = False, timeout: float = 120.0
    ):
        assert allow_stdin is False
        self.executed.append((code, timeout))
        if self.handler is not None:
            return self.handler(self, code, timeout)
        return [{"output_type": "stream", "text": "OK\n"}]

    def stop(self, shutdown_kernel: bool = False):
        self.stop_calls.append(shutdown_kernel)
        if self.stop_error is not None:
            raise self.stop_error


def _install_fake_runtime(monkeypatch, *, handler=None, stop_error=None):
    instances: list[FakeCliRuntime] = []

    def factory(url: str, token: str):
        rt = FakeCliRuntime(url, token, handler=handler, stop_error=stop_error)
        instances.append(rt)
        return rt

    monkeypatch.setattr(colab_exec, "CliRuntime", factory)
    return instances


def test_one_shot_run_python_outside_context_creates_and_shuts_down_per_call(
    monkeypatch,
):
    def handler(_rt, code, _timeout):
        if "err" in code:
            return [{"output_type": "error", "ename": "ValueError", "evalue": "bad"}]
        if "expr" in code:
            return [{"output_type": "execute_result", "data": {"text/plain": "42"}}]
        return [{"output_type": "stream", "text": "hello\n"}]

    instances = _install_fake_runtime(monkeypatch, handler=handler)
    executor = colab_exec.RuntimeExecutor("https://proxy.invalid", "tok-1")

    assert executor.run_python("print('hello')") == (True, "hello")
    assert executor.run_python("expr") == (True, "42")
    assert executor.run_python("err") == (False, "ValueError: bad")

    assert len(instances) == 3
    assert all(rt.stop_calls == [True] for rt in instances)


def test_context_manager_reuses_single_kernel_and_closes_once_on_normal_exit(
    monkeypatch,
):
    instances = _install_fake_runtime(monkeypatch)
    executor = colab_exec.RuntimeExecutor("https://proxy.invalid", "tok-1")

    with executor as scoped:
        assert scoped is executor
        assert len(instances) == 0  # Lazy creation on first run_python.
        assert executor.run_python("print(1)") == (True, "OK")
        assert executor.run_python("print(2)") == (True, "OK")
        assert executor.run_python("print(3)") == (True, "OK")
        assert len(instances) == 1
        assert instances[0].stop_calls == []

    assert len(instances) == 1
    assert len(instances[0].executed) == 3
    assert instances[0].stop_calls == [True]
    # Repeated close() is an idempotent no-op.
    executor.close()
    assert instances[0].stop_calls == [True]


def test_context_manager_closes_kernel_once_on_exception_and_suppresses_stop_errors(
    monkeypatch,
):
    instances = _install_fake_runtime(
        monkeypatch, stop_error=OSError("socket already closed")
    )
    executor = colab_exec.RuntimeExecutor("https://proxy.invalid", "tok-1")

    with pytest.raises(ValueError, match="caller failure"):
        with executor:
            executor.run_python("print(1)")
            raise ValueError("caller failure")

    assert len(instances) == 1
    assert instances[0].stop_calls == [True]


def test_nested_context_managers_reuse_kernel_until_outermost_exit(monkeypatch):
    instances = _install_fake_runtime(monkeypatch)
    executor = colab_exec.RuntimeExecutor("https://proxy.invalid", "tok-1")

    with executor:
        executor.run_python("print('outer-1')")
        with executor:
            executor.run_python("print('inner')")
        assert instances[0].stop_calls == []
        executor.run_python("print('outer-2')")

    assert len(instances) == 1
    assert len(instances[0].executed) == 3
    assert instances[0].stop_calls == [True]


@pytest.mark.parametrize(
    "exc_factory",
    [
        lambda: TimeoutError("Timeout waiting for output"),
        lambda: RuntimeError("Connection was lost."),
        lambda: OSError("Broken pipe"),
    ],
)
def test_mid_scope_error_tears_down_and_recovers_with_fresh_kernel(
    monkeypatch, exc_factory
):
    call_count = 0

    def handler(_rt, _code, _timeout):
        nonlocal call_count
        call_count += 1
        if call_count == 2:
            raise exc_factory()
        return [{"output_type": "stream", "text": f"call-{call_count}\n"}]

    instances = _install_fake_runtime(monkeypatch, handler=handler)
    executor = colab_exec.RuntimeExecutor("https://proxy.invalid", "tok-1")

    with executor:
        assert executor.run_python("step1") == (True, "call-1")
        with pytest.raises(type(exc_factory())):
            executor.run_python("step2")
        # Broken runtime must already be stopped and cleared.
        assert len(instances) == 1
        assert instances[0].stop_calls == [True]
        assert executor._runtime is None
        # Subsequent call inside the same scope lazily starts a fresh kernel.
        assert executor.run_python("step3") == (True, "call-3")
        assert len(instances) == 2
        assert instances[1].stop_calls == []

    assert instances[0].stop_calls == [True]
    assert instances[1].stop_calls == [True]


def test_scoped_executor_serializes_concurrent_calls_with_lock(monkeypatch):
    active = 0
    max_active = 0
    guard = threading.Lock()

    def handler(_rt, code, _timeout):
        nonlocal active, max_active
        with guard:
            active += 1
            max_active = max(max_active, active)
        time.sleep(0.03)
        with guard:
            active -= 1
        return [{"output_type": "stream", "text": code}]

    instances = _install_fake_runtime(monkeypatch, handler=handler)
    executor = colab_exec.RuntimeExecutor("https://proxy.invalid", "tok-1")
    results: list[tuple[bool, str]] = []

    with executor:
        threads = [
            threading.Thread(
                target=lambda idx=i: results.append(executor.run_python(f"job-{idx}"))
            )
            for i in range(4)
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

    assert len(results) == 4
    assert max_active == 1
    assert len(instances) == 1
    assert instances[0].stop_calls == [True]


def test_health_check_code_exits_cleanly_without_system_exit():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as srv:
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        port = srv.getsockname()[1]

        def accept_once():
            conn, _ = srv.accept()
            conn.close()

        acceptor = threading.Thread(target=accept_once, daemon=True)
        acceptor.start()
        code = colab_exec_deploy._health_check_code(port)
        assert "SystemExit" not in code
        ns: dict[str, object] = {}
        exec(compile(code, "<health-check>", "exec"), ns)
        assert ns.get("ready") is True
        acceptor.join(timeout=2)


@pytest.mark.parametrize(
    ("config", "expected_exec_calls"),
    [
        (
            TemplateInput(
                name="ComfyUI",
                kind=Kind.COMFYUI,
                parameters={"precision": "auto", "low_vram": False},
            ),
            6,
        ),
        (
            TemplateInput(
                name="llama.cpp",
                kind=Kind.LLAMA_CPP,
                parameters={
                    "model_file": "model.gguf",
                    "context_size": 4096,
                    "gpu_layers": 99,
                },
            ),
            6,
        ),
        (
            TemplateInput(
                name="Jupyter",
                kind=Kind.JUPYTER,
                parameters={"interface": "lab", "idle_minutes": 30},
            ),
            5,
        ),
        (TemplateInput(name="Clean", kind=Kind.CLEAN, parameters={}), 2),
    ],
)
def test_run_deployment_stages_reuses_single_kernel_per_deployment(
    monkeypatch, config, expected_exec_calls
):
    def handler(_rt, code, _timeout):
        if "RUNTIME_OK" in code:
            return [{"output_type": "stream", "text": "RUNTIME_OK\n"}]
        if "nvidia-smi" in code:
            return [{"output_type": "stream", "text": "Tesla T4, 15360 MiB\n"}]
        if "HEALTH_OK" in code:
            assert "SystemExit" not in code
            return [{"output_type": "stream", "text": "HEALTH_OK\n"}]
        return [{"output_type": "stream", "text": "OK\n"}]

    instances = _install_fake_runtime(monkeypatch, handler=handler)
    executor = colab_exec.RuntimeExecutor("https://proxy.invalid", "tok-deploy")
    stages: list[tuple[StageName, str]] = []

    ok = colab_exec_deploy.run_deployment_stages(
        executor, config, lambda name, status: stages.append((name, status)) or True
    )

    assert ok is True
    assert len(instances) == 1
    assert len(instances[0].executed) == expected_exec_calls
    assert instances[0].stop_calls == [True]
    assert (StageName.COMPLETE, "succeeded") in stages


def test_deployment_runner_reuses_single_kernel_end_to_end(tmp_path, monkeypatch):
    def handler(_rt, code, _timeout):
        if "WATCHDOG_ARMED" in code:
            return [{"output_type": "stream", "text": "WATCHDOG_ARMED\n"}]
        if "WATCHDOG_RENEWED" in code:
            return [{"output_type": "stream", "text": "WATCHDOG_RENEWED\n"}]
        if "RUNTIME_OK" in code:
            return [{"output_type": "stream", "text": "RUNTIME_OK\n"}]
        if "nvidia-smi" in code:
            return [{"output_type": "stream", "text": "Tesla T4, 15360 MiB\n"}]
        if "HEALTH_OK" in code:
            return [{"output_type": "stream", "text": "HEALTH_OK\n"}]
        return [{"output_type": "stream", "text": "OK\n"}]

    instances = _install_fake_runtime(monkeypatch, handler=handler)
    fake_live_google(monkeypatch)

    with live_alloc_client(tmp_path, monkeypatch) as c:
        account_id = authorize(c)
        policy = {"priority": [{"gpu": "T4", "min_vram_mib": 0}], "min_vram_mib": 0}
        send(c, TASK, {"account_id": account_id, "policy": policy})
        access = c.app.state.bot.access
        asyncio.run(access.runtime.tick())
        session = c.get("/api/v1/dashboard").json()["session"]
        send(c, f"/api/v1/sessions/{session['id']}/claim")

        tpl = send(
            c,
            "/api/v1/templates",
            {"name": "ComfyUI", "kind": "comfyui", "parameters": {}},
        )
        dep = send(
            c,
            "/api/v1/deployments",
            {"template_id": tpl["id"], "session_id": session["id"]},
        )
        instances.clear()
        access.runtime._deployments.execute_deployment_sync(dep["id"])
        final = c.get(f"/api/v1/deployments/{dep['id']}").json()
        assert final["status"] == "succeeded"

    assert len(instances) == 1
    assert len(instances[0].executed) == 6
    assert instances[0].stop_calls == [True]


def test_verify_hardware_reuses_single_kernel_across_arm_probe_renew(
    tmp_path, monkeypatch
):
    def handler(_rt, code, _timeout):
        if "WATCHDOG_ARMED" in code:
            return [{"output_type": "stream", "text": "WATCHDOG_ARMED\n"}]
        if "nvidia-smi" in code:
            return [
                {"output_type": "stream", "text": "NVIDIA A100-SXM4-80GB, 81920 MiB\n"}
            ]
        if "WATCHDOG_RENEWED" in code:
            return [{"output_type": "stream", "text": "WATCHDOG_RENEWED\n"}]
        raise AssertionError(f"Unexpected snippet: {code}")

    instances = _install_fake_runtime(monkeypatch, handler=handler)
    fake_live_google(monkeypatch)

    with live_alloc_client(tmp_path, monkeypatch) as c:
        runtime = reserve_default_a100(c, monkeypatch)
        instances.clear()
        asyncio.run(runtime.tick())
        with runtime.db.transaction() as store:
            assert store.active(cr.Session).gpu == "A100"
            assert store.all(cr.AttemptRecord)[0].vram_mib == 81920
            assert not store.all(cr.PendingHardware)

    assert len(instances) == 1
    assert len(instances[0].executed) == 3
    assert instances[0].stop_calls == [True]


def test_verify_hardware_cleans_up_kernel_on_deferred_and_error_paths(
    tmp_path, monkeypatch
):
    calls = 0

    def handler(_rt, code, _timeout):
        nonlocal calls
        calls += 1
        if "WATCHDOG_ARMED" in code:
            return [{"output_type": "stream", "text": "WATCHDOG_ARMED\n"}]
        if "nvidia-smi" in code:
            raise RuntimeError("Connection was lost.")
        raise AssertionError(f"Unexpected snippet: {code}")

    instances = _install_fake_runtime(monkeypatch, handler=handler)
    fake_live_google(monkeypatch)

    with live_alloc_client(tmp_path, monkeypatch) as c:
        runtime = reserve_default_a100(c, monkeypatch)
        instances.clear()
        asyncio.run(runtime.tick())
        with runtime.db.transaction(True) as store:
            pending = store.all(cr.PendingHardware)[0]
            assert pending.protected is True
            assert pending.vram_mib is None
            pending.retry_at = None
            pending.allocated_at -= timedelta(seconds=100)
            store.save(pending)
        assert len(instances) == 1
        assert instances[0].stop_calls == [True]
