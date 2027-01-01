"""Stdlib-only validation helpers shared by deployment bootstrap and preflight scripts."""

from ipaddress import ip_network
from urllib.parse import urlsplit


def valid_origin(value: str) -> bool:
    if not isinstance(value, str) or "\r" in value or "\n" in value:
        return False
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError:
        return False
    if (
        not url.hostname
        or url.username
        or url.password
        or url.path
        or url.query
        or url.fragment
        or port == 0
    ):
        return False
    return url.scheme == "https" or (
        url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1"}
    )


def valid_trusted_proxies(value: str) -> bool:
    if not isinstance(value, str) or "\r" in value or "\n" in value:
        return False
    if not value.strip():
        return value == ""
    for part in value.split(","):
        entry = part.strip()
        if not entry:
            return False
        try:
            ip_network(entry, strict=False)
        except ValueError:
            return False
    return True
