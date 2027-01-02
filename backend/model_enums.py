"""Static StrEnum definitions shared by backend models."""

from enum import StrEnum


class Gpu(StrEnum):
    T4 = "T4"
    L4 = "L4"
    G4 = "G4"
    A100 = "A100"
    H100 = "H100"


class TaskState(StrEnum):
    QUEUED = "queued"
    REQUESTING = "requesting"
    WAITING = "waiting"
    PAUSED = "paused"
    RECONCILING = "reconciling"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    TIMED_OUT = "timed_out"
    CANCELLED = "cancelled"


class SessionState(StrEnum):
    VERIFYING = "verifying"
    UNCLAIMED = "unclaimed"
    ACTIVE = "active"
    RELEASING = "releasing"
    RELEASED = "released"
    DISCONNECTED = "disconnected"
    UNKNOWN = "unknown"


class DeploymentState(StrEnum):
    PENDING = "pending"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


class Kind(StrEnum):
    CLEAN = "clean"
    COMFYUI = "comfyui"
    MINIMAX_H3 = "minimax_h3"
    LLAMA_CPP = "llama_cpp"
    JUPYTER = "jupyter"
    PLUGIN = "plugin"


class ErrorCode(StrEnum):
    UNAUTHORIZED = "unauthorized"
    FORBIDDEN = "forbidden"
    INVALID_REQUEST = "invalid_request"
    NOT_FOUND = "not_found"
    CONFLICT = "conflict"
    IDEMPOTENCY_CONFLICT = "idempotency_conflict"
    CAPACITY_EXHAUSTED = "capacity_exhausted"
    QUOTA_EXCEEDED = "quota_exceeded"
    PERMISSION_DENIED = "permission_denied"
    NETWORK_ERROR = "network_error"
    AUTH_EXPIRED = "auth_expired"
    RATE_LIMITED = "rate_limited"
    LOW_BALANCE = "low_balance"
    RATE_UNKNOWN = "rate_unknown"
    RATE_EXCEEDED = "rate_exceeded"
    HARDWARE_MISMATCH = "hardware_mismatch"
    OWNERSHIP_UNKNOWN = "ownership_unknown"
    ALLOCATION_UNCERTAIN = "allocation_uncertain"
    PLUGIN_UNTRUSTED = "plugin_untrusted"
    DEPLOYMENT_FAILED = "deployment_failed"
    UNSUPPORTED = "unsupported"
    TIMEOUT = "timeout"
    PROVIDER_UNAVAILABLE = "provider_unavailable"
    INTERNAL_ERROR = "internal_error"


class EventType(StrEnum):
    TASK_STARTED = "task.started"
    TASK_UPDATED = "task.updated"
    TASK_SUCCEEDED = "task.succeeded"
    TASK_TIMED_OUT = "task.timed_out"
    TASK_FAILED = "task.failed"
    DEPLOYMENT_STARTED = "deployment.started"
    DEPLOYMENT_UPDATED = "deployment.updated"
    DEPLOYMENT_CANCELLED = "deployment.cancelled"
    DEPLOYMENT_SUCCEEDED = "deployment.succeeded"
    DEPLOYMENT_FAILED = "deployment.failed"
    ACCOUNT_LOW_BALANCE = "account.low_balance"
    ACCOUNT_AUTH_EXPIRED = "account.auth_expired"
    SESSION_UPDATED = "session.updated"
    SESSION_STOPPING = "session.stopping"
    SESSION_DISCONNECTED = "session.disconnected"
    SESSION_RELEASED = "session.released"
    LOG_CREATED = "log.created"
    SETTINGS_UPDATED = "settings.updated"
    AUTO_SCHEDULE_UPDATED = "auto_schedule.updated"
    TEMPLATE_UPDATED = "template.updated"
    RESYNC_REQUIRED = "resync_required"


class AutoScheduleOutcome(StrEnum):
    TRIGGERED = "triggered"
    SKIPPED_BUSY = "skipped_busy"
    SKIPPED_READONLY = "skipped_readonly"
    SKIPPED_NO_ACCOUNT = "skipped_no_account"
    SKIPPED_BLOCKED = "skipped_blocked"
    SKIPPED_ERROR = "skipped_error"


class StageName(StrEnum):
    ACQUIRE_RUNTIME = "acquire_runtime"
    CHECK_HARDWARE = "check_hardware"
    INSTALL_DEPENDENCIES = "install_dependencies"
    DOWNLOAD_MODEL = "download_model"
    START_SERVICE = "start_service"
    HEALTH_CHECK = "health_check"
    COMPLETE = "complete"


class Notification(StrEnum):
    TASK_STARTED = "task.started"
    TASK_SUCCEEDED = "task.succeeded"
    TASK_TIMED_OUT = "task.timed_out"
    TASK_FAILED = "task.failed"
    DEPLOYMENT_STARTED = "deployment.started"
    DEPLOYMENT_SUCCEEDED = "deployment.succeeded"
    DEPLOYMENT_FAILED = "deployment.failed"
    ACCOUNT_LOW_BALANCE = "account.low_balance"
    ACCOUNT_AUTH_EXPIRED = "account.auth_expired"
    SESSION_STOPPING = "session.stopping"
    SESSION_DISCONNECTED = "session.disconnected"
    SESSION_RELEASED = "session.released"
