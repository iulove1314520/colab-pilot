"""Hardware VRAM and telemetry metrics probing over the Colab runtime proxy."""

import json
import re
from datetime import UTC
from pathlib import Path

from pydantic import ValidationError

from colab_exec import RuntimeExecutor
from models import Metrics

PROBE_SRC = (Path(__file__).resolve().parent / "runtime_probe.py").read_text(
    encoding="utf8"
)


def _hardware_code() -> str:
    return """
import subprocess
out = subprocess.check_output(
    ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
    text=True,
    timeout=15,
).strip()
print(out)
"""


def probe_vram(executor: RuntimeExecutor, gpu: str) -> int | None:
    ok, output = executor.run_python(_hardware_code(), timeout=20.0)
    if not ok:
        return None
    match = re.fullmatch(r"([^,\n]+),\s*(\d+)\s*MiB", output.strip())
    pattern = (
        r"\b(?:G4|RTX PRO 6000 Blackwell)\b"
        if gpu == "G4"
        else rf"\b{re.escape(gpu)}\b"
    )
    if not match or not re.search(pattern, match[1], re.I):
        return None
    return int(match[2]) or None


def _metrics_code() -> str:
    return (
        PROBE_SRC
        + "\nif __name__ != '__main__':\n"
        + "    print(json.dumps(collect(), allow_nan=False))\n"
    )


def parse_metrics_output(output: str) -> Metrics | None:
    lines = [line.strip() for line in (output or "").splitlines() if line.strip()]
    if not lines:
        return None
    try:
        raw = json.loads(lines[-1])
    except (ValueError, RecursionError):
        return None
    if not isinstance(raw, dict):
        return None
    try:
        metrics = Metrics.model_validate({**raw, "source": "operator_ssh"})
    except ValidationError:
        return None
    if (
        metrics.vram_total_mib is not None
        and metrics.vram_used_mib is not None
        and metrics.vram_used_mib > metrics.vram_total_mib
    ):
        return None
    if metrics.sampled_at is not None:
        try:
            metrics.sampled_at = metrics.sampled_at.astimezone(UTC)
        except (OverflowError, ValueError):
            return None
    return metrics


def probe_metrics(executor: RuntimeExecutor) -> tuple[bool, Metrics | None]:
    """Run a lightweight runtime probe over the official Jupyter proxy.

    Executing a one-shot probe refreshes Colab's headless inactivity timer
    without using /colab/ssh and collects live GPU/CPU/RAM/disk metrics.
    """
    ok, output = executor.run_python(_metrics_code(), timeout=20.0)
    if not ok:
        return False, None
    parsed = parse_metrics_output(output)
    return (parsed is not None), parsed
