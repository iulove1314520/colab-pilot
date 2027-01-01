import ast
import fcntl
import io
import json
import stat
import time
from contextlib import redirect_stdout

import pytest

import colab_exec_watchdog
from watchdog import monitor


def test_renewal_cannot_exceed_budget(tmp_path):
    path = tmp_path / "lease"
    path.write_text(json.dumps(dict(owner="owned", expires=104)))
    elapsed = 0
    calls = []

    def sleep(seconds):
        nonlocal elapsed
        elapsed += seconds
        path.write_text(json.dumps(dict(owner="owned", expires=120)))

    def stop():
        calls.append(elapsed)
        if len(calls) == 1:
            raise OSError()

    monitor(
        path, "owned", 108, stop, wall=lambda: 100, clock=lambda: elapsed, sleep=sleep
    )
    assert calls == [8, 9]
    with pytest.raises(ValueError):
        monitor(path, "other", 100, stop)
    assert calls == [8, 9]


def test_lost_lease(tmp_path):
    path = tmp_path / "lease"
    path.write_text(json.dumps(dict(owner="owned", expires=104)))
    elapsed = 0
    calls = []

    def sleep(seconds):
        nonlocal elapsed
        elapsed += seconds
        path.unlink(missing_ok=True)

    monitor(
        path,
        "owned",
        200,
        lambda: calls.append(elapsed),
        wall=lambda: 100,
        clock=lambda: elapsed,
        sleep=sleep,
    )
    assert calls == [4]


def test_explicit_extension_moves_cap_but_bad_lease_does_not(tmp_path):
    path = tmp_path / "lease"
    path.write_text(json.dumps(dict(owner="owned", expires=104)))
    elapsed = 0
    calls = []

    def sleep(seconds):
        nonlocal elapsed
        elapsed += seconds
        path.write_text(
            json.dumps(
                dict(owner="owned", expires=112 if elapsed == 2 else 200, extend_to=112)
            )
        )

    monitor(
        path,
        "owned",
        106,
        lambda: calls.append(elapsed),
        wall=lambda: 100,
        clock=lambda: elapsed,
        sleep=sleep,
    )
    assert calls == [12]


class _StubExecutor:
    def __init__(self, *, ok: bool = True, output: str = ""):
        self.ok = ok
        self.output = output
        self.calls: list[tuple[str, float]] = []

    def run_python(self, code: str, *, timeout: float = 120.0) -> tuple[bool, str]:
        self.calls.append((code, timeout))
        return self.ok, self.output


def _exec_remote(code: str) -> str:
    buf = io.StringIO()
    with redirect_stdout(buf):
        exec(compile(code, "<remote-watchdog>", "exec"), {})
    return buf.getvalue()


def test_lease_payload_serialization():
    base = json.loads(colab_exec_watchdog._lease_payload("sess-1", 1234))
    assert base == {"owner": "sess-1", "expires": 1234.0}
    assert isinstance(base["expires"], float)

    extended = json.loads(
        colab_exec_watchdog._lease_payload("sess-1", 1234.5, extend=True)
    )
    assert extended == {"owner": "sess-1", "expires": 1234.5, "extend_to": 1234.5}


def test_renew_watchdog_generated_script_and_runtime_behavior(tmp_path, monkeypatch):
    lease_path = tmp_path / "pilot-lease.json"
    monkeypatch.setattr(colab_exec_watchdog, "WATCHDOG_LEASE", str(lease_path))

    future = time.time() + 120.0
    lease_path.write_text(
        json.dumps({"owner": "sess-1", "expires": future}), encoding="utf8"
    )

    stub = _StubExecutor(ok=True, output="WATCHDOG_RENEWED")
    new_expires = future + 60.0
    ok, out = colab_exec_watchdog.renew_watchdog(stub, "sess-1", new_expires)
    assert ok is True
    assert out == "WATCHDOG_RENEWED"
    assert len(stub.calls) == 1
    code, timeout = stub.calls[0]
    assert timeout == 20.0
    assert "fcntl.flock" not in code
    ast.parse(code)

    stdout = _exec_remote(code)
    assert "WATCHDOG_RENEWED" in stdout
    assert json.loads(lease_path.read_text(encoding="utf8")) == {
        "owner": "sess-1",
        "expires": new_expires,
    }
    assert stat.S_IMODE(lease_path.stat().st_mode) == 0o600
    assert not lease_path.with_suffix(".tmp").exists()

    # Explicit extension includes extend_to.
    ext_stub = _StubExecutor(ok=True, output="WATCHDOG_RENEWED")
    ext_expires = new_expires + 120.0
    ok, _ = colab_exec_watchdog.renew_watchdog(
        ext_stub, "sess-1", ext_expires, extend=True
    )
    assert ok is True
    _exec_remote(ext_stub.calls[0][0])
    assert json.loads(lease_path.read_text(encoding="utf8")) == {
        "owner": "sess-1",
        "expires": ext_expires,
        "extend_to": ext_expires,
    }

    # Wrong owner raises exact RuntimeError and preserves existing lease.
    wrong_owner_stub = _StubExecutor(ok=True, output="WATCHDOG_RENEWED")
    colab_exec_watchdog.renew_watchdog(
        wrong_owner_stub, "sess-other", ext_expires + 60.0
    )
    with pytest.raises(RuntimeError, match="^Lease expired or owner changed$"):
        _exec_remote(wrong_owner_stub.calls[0][0])
    assert json.loads(lease_path.read_text(encoding="utf8"))["owner"] == "sess-1"

    # Expired lease raises exact RuntimeError and preserves existing lease.
    expired_time = time.time() - 5.0
    lease_path.write_text(
        json.dumps({"owner": "sess-1", "expires": expired_time}), encoding="utf8"
    )
    expired_stub = _StubExecutor(ok=True, output="WATCHDOG_RENEWED")
    colab_exec_watchdog.renew_watchdog(expired_stub, "sess-1", time.time() + 60.0)
    with pytest.raises(RuntimeError, match="^Lease expired or owner changed$"):
        _exec_remote(expired_stub.calls[0][0])
    assert json.loads(lease_path.read_text(encoding="utf8"))["expires"] == expired_time


def test_arm_watchdog_generated_script_and_lock_behavior(tmp_path, monkeypatch):
    script_path = tmp_path / "pilot-watchdog.py"
    lease_path = tmp_path / "pilot-lease.json"
    monkeypatch.setattr(colab_exec_watchdog, "WATCHDOG_SCRIPT", str(script_path))
    monkeypatch.setattr(colab_exec_watchdog, "WATCHDOG_LEASE", str(lease_path))
    monkeypatch.setattr(
        colab_exec_watchdog, "WATCHDOG_SRC", "import time\ntime.sleep(5)\n"
    )

    future = time.time() + 120.0
    hard_stop = future + 60.0
    stub = _StubExecutor(ok=True, output="WATCHDOG_ARMED")
    ok, out = colab_exec_watchdog.arm_watchdog(stub, "sess-1", future, hard_stop)
    assert ok is True
    assert out == "WATCHDOG_ARMED"
    code, timeout = stub.calls[0]
    assert timeout == 30.0
    assert "fcntl.flock" in code
    ast.parse(code)

    # Unlocked path: writes script and lease with 0o600 and starts watchdog subprocess.
    started_cmds: list[list[str]] = []

    class _FakeProc:
        returncode = None

        def poll(self):
            return None

    import subprocess

    def _fake_popen(cmd, **kwargs):
        started_cmds.append(cmd)
        return _FakeProc()

    monkeypatch.setattr(subprocess, "Popen", _fake_popen)
    monkeypatch.setattr(time, "sleep", lambda _s: None)

    stdout = _exec_remote(code)
    assert "WATCHDOG_ARMED" in stdout
    assert len(started_cmds) == 1
    assert started_cmds[0][1:] == [
        str(script_path),
        str(lease_path),
        "sess-1",
        str(hard_stop),
    ]
    assert stat.S_IMODE(script_path.stat().st_mode) == 0o600
    assert stat.S_IMODE(lease_path.stat().st_mode) == 0o600
    assert json.loads(lease_path.read_text(encoding="utf8")) == {
        "owner": "sess-1",
        "expires": future,
    }

    # When expires_epoch == hard_stop_epoch, extend_to is included; when lock is held,
    # arm_watchdog verifies ownership and updates atomically without spawning a second process.
    with lease_path.with_suffix(".lock").open("a") as held_lock:
        fcntl.flock(held_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            ext_stub = _StubExecutor(ok=True, output="WATCHDOG_ARMED")
            colab_exec_watchdog.arm_watchdog(ext_stub, "sess-1", hard_stop, hard_stop)
            stdout = _exec_remote(ext_stub.calls[0][0])
            assert "WATCHDOG_ARMED" in stdout
            assert len(started_cmds) == 1  # no duplicate spawn while lock held
            assert json.loads(lease_path.read_text(encoding="utf8")) == {
                "owner": "sess-1",
                "expires": hard_stop,
                "extend_to": hard_stop,
            }
            assert stat.S_IMODE(lease_path.stat().st_mode) == 0o600

            # Wrong owner under held lock raises exact RuntimeError.
            other_stub = _StubExecutor(ok=True, output="WATCHDOG_ARMED")
            colab_exec_watchdog.arm_watchdog(
                other_stub, "sess-other", hard_stop, hard_stop
            )
            with pytest.raises(RuntimeError, match="^Lease expired or owner changed$"):
                _exec_remote(other_stub.calls[0][0])
        finally:
            fcntl.flock(held_lock, fcntl.LOCK_UN)
