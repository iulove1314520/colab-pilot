"""Official Colab runtime proxy execution, token redaction, and region parsing."""

import logging
import re
import threading
from contextlib import suppress
from urllib.parse import urlsplit

from colab_cli.runtime import ColabRuntime as CliRuntime

_TOKEN_RE = re.compile(
    r"(colab-runtime-proxy-token=|[?&]token=|X-Colab-Runtime-Proxy-Token\s*:\s*)[^&\s\"'\r\n]+",
    re.I,
)


class _RedactProxyTokenFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            msg = record.getMessage()
        except Exception:  # noqa: BLE001
            return True
        if _TOKEN_RE.search(msg):
            record.msg = _TOKEN_RE.sub(r"\1[REDACTED]", msg)
            record.args = ()
        return True


for _sdk_logger_name in ("jupyter_kernel_client", "websocket", "colab_cli"):
    _sdk_logger = logging.getLogger(_sdk_logger_name)
    _sdk_logger.addFilter(_RedactProxyTokenFilter())
    if _sdk_logger_name == "jupyter_kernel_client":
        _sdk_logger.setLevel(logging.CRITICAL)

REGION_RE = re.compile(
    r"\b((?:us|europe|asia|australia|northamerica|southamerica|me|africa)-[a-z]+[0-9]+)\b"
)


def parse_region(proxy_url: str | None) -> str | None:
    if not proxy_url:
        return None
    host = urlsplit(proxy_url).hostname or ""
    match = REGION_RE.search(host.lower())
    return match.group(1) if match else None


class RuntimeExecutor:
    """Thin wrapper around colab_cli.runtime.ColabRuntime for code execution."""

    def __init__(self, proxy_url: str, proxy_token: str):
        self.proxy_url = proxy_url
        self.proxy_token = proxy_token
        self._lock = threading.Lock()
        self._runtime: CliRuntime | None = None
        self._scope_depth = 0

    def __enter__(self) -> "RuntimeExecutor":
        with self._lock:
            self._scope_depth += 1
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        rt = None
        with self._lock:
            if self._scope_depth > 0:
                self._scope_depth -= 1
            if self._scope_depth == 0:
                rt = self._runtime
                self._runtime = None
        if rt is not None:
            self._stop_runtime(rt)

    def close(self) -> None:
        with self._lock:
            self._scope_depth = 0
            rt = self._runtime
            self._runtime = None
        if rt is not None:
            self._stop_runtime(rt)

    @staticmethod
    def _stop_runtime(rt: CliRuntime) -> None:
        # Transport may already be closed.
        with suppress(Exception):
            rt.stop(shutdown_kernel=True)

    @staticmethod
    def _format_outputs(outputs) -> tuple[bool, str]:
        lines = []
        ok = True
        for item in outputs or []:
            otype = item.get("output_type")
            if otype == "stream":
                lines.append(item.get("text", ""))
            elif otype == "error":
                ok = False
                ename = item.get("ename", "Error")
                evalue = item.get("evalue", "")
                lines.append(f"{ename}: {evalue}")
            elif otype == "execute_result":
                text = item.get("data", {}).get("text/plain")
                if text:
                    lines.append(text)
        return ok, "".join(lines).strip()

    def _run_one_shot(self, code: str, timeout: float):
        rt = CliRuntime(url=self.proxy_url, token=self.proxy_token)
        try:
            return rt.execute_code(code, allow_stdin=False, timeout=timeout)
        finally:
            self._stop_runtime(rt)

    def run_python(self, code: str, *, timeout: float = 120.0) -> tuple[bool, str]:
        with self._lock:
            scoped = self._scope_depth > 0
            if scoped:
                if self._runtime is None:
                    self._runtime = CliRuntime(
                        url=self.proxy_url, token=self.proxy_token
                    )
                rt = self._runtime
                try:
                    outputs = rt.execute_code(code, allow_stdin=False, timeout=timeout)
                except BaseException:
                    self._runtime = None
                    self._stop_runtime(rt)
                    raise
        if not scoped:
            outputs = self._run_one_shot(code, timeout)
        return self._format_outputs(outputs)
