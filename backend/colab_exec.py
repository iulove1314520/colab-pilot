"""Official Colab runtime proxy execution, token redaction, and region parsing."""

import logging
import re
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

    def run_python(self, code: str, *, timeout: float = 120.0) -> tuple[bool, str]:
        rt = CliRuntime(url=self.proxy_url, token=self.proxy_token)
        try:
            outputs = rt.execute_code(code, allow_stdin=False, timeout=timeout)
        finally:
            # Transport may already be closed.
            with suppress(Exception):
                rt.stop(shutdown_kernel=True)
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
