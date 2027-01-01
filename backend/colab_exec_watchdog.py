"""In-runtime Colab watchdog script injection, arming, and lease renewal."""

import json
import textwrap
from pathlib import Path

from colab_exec import RuntimeExecutor

WATCHDOG_SRC = (Path(__file__).resolve().parent / "watchdog.py").read_text(
    encoding="utf8"
)
WATCHDOG_SCRIPT = "/tmp/pilot-watchdog.py"
WATCHDOG_LEASE = "/tmp/pilot-lease.json"


def _lease_payload(
    session_id: str, expires_epoch: float, *, extend: bool = False
) -> str:
    payload = {"owner": session_id, "expires": float(expires_epoch)}
    if extend:
        payload["extend_to"] = float(expires_epoch)
    return json.dumps(payload)


def _lease_update_code(
    session_id: str, lease_json: str, *, with_lock: bool = False
) -> str:
    check = f"""previous = json.loads(lease.read_text(encoding="utf8"))
if previous["owner"] != {session_id!r} or previous["expires"] <= time.time():
    raise RuntimeError("Lease expired or owner changed")"""
    write = f"""tmp = lease.with_suffix(".tmp")
tmp.write_text({lease_json!r}, encoding="utf8")
os.chmod(tmp, 0o600)
tmp.replace(lease)"""
    if not with_lock:
        return f"lease = Path({WATCHDOG_LEASE!r})\n{check}\n{write}"
    return f"""lease = Path({WATCHDOG_LEASE!r})
with lease.with_suffix(".lock").open("a") as lock:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        running = False
    except BlockingIOError:
        running = True
{textwrap.indent(check, "        ")}
{textwrap.indent(write, "    ")}"""


def arm_watchdog(
    executor: RuntimeExecutor,
    session_id: str,
    expires_epoch: float,
    hard_stop_epoch: float,
) -> tuple[bool, str]:
    lease = _lease_payload(
        session_id, expires_epoch, extend=expires_epoch == hard_stop_epoch
    )
    code = f"""import fcntl, json, os, subprocess, sys, time
from pathlib import Path

script = Path({WATCHDOG_SCRIPT!r})
script.write_text({WATCHDOG_SRC!r}, encoding="utf8")
os.chmod(script, 0o600)

{_lease_update_code(session_id, lease, with_lock=True)}

if not running:
    proc = subprocess.Popen(
        [sys.executable, str(script), str(lease), {session_id!r}, str({float(hard_stop_epoch)!r})],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    time.sleep(0.5)
    if proc.poll() is not None:
        raise RuntimeError(f"watchdog exited early: {{proc.returncode}}")
print("WATCHDOG_ARMED")
"""
    ok, out = executor.run_python(code, timeout=30.0)
    return ok and "WATCHDOG_ARMED" in out, out


def renew_watchdog(
    executor: RuntimeExecutor,
    session_id: str,
    expires_epoch: float,
    *,
    extend: bool = False,
) -> tuple[bool, str]:
    code = f"""import json, os, time
from pathlib import Path

{_lease_update_code(session_id, _lease_payload(session_id, expires_epoch, extend=extend))}
print("WATCHDOG_RENEWED")
"""
    ok, out = executor.run_python(code, timeout=20.0)
    return ok and "WATCHDOG_RENEWED" in out, out
