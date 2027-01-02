"""Foundation primitives shared across backend layers."""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import uuid4


def now() -> datetime:
    return datetime.now(UTC)


@dataclass(frozen=True)
class CommandContext:
    idempotency_key: str
    method: str
    path: str
    request_id: str | None = None

    @classmethod
    def for_internal(
        cls,
        path: str,
        *,
        method: str = "POST",
        idempotency_key: str | None = None,
        request_id: str | None = None,
    ) -> "CommandContext":
        return cls(
            idempotency_key=idempotency_key or uuid4().hex,
            method=method,
            path=path,
            request_id=request_id or uuid4().hex,
        )


class Problem(Exception):
    def __init__(
        self,
        code: str = "conflict",
        status: int = 409,
        retry_after: str | None = None,
    ):
        self.code = code
        self.status = status
        self.retry_after = retry_after
