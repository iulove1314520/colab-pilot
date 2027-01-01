"""Persistence models and storage operations for web sessions and passkeys."""

import threading
from contextlib import suppress
from typing import Any

from pydantic import AwareDatetime, BaseModel

from primitives import Problem, now


class SessionRevocationRegistry:
    """Thread-safe registry of active cookie-authenticated WebSocket waiters."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._watchers: dict[str, set[tuple[Any, Any]]] = {}

    def register(self, sid: str, loop: Any, event: Any) -> None:
        with self._lock:
            self._watchers.setdefault(sid, set()).add((loop, event))

    def unregister(self, sid: str, loop: Any, event: Any) -> None:
        with self._lock:
            watchers = self._watchers.get(sid)
            if not watchers:
                return
            watchers.discard((loop, event))
            if not watchers:
                self._watchers.pop(sid, None)

    def notify(self, sid: str) -> None:
        with self._lock:
            watchers = list(self._watchers.pop(sid, ()))
        for loop, event in watchers:
            with suppress(RuntimeError):
                loop.call_soon_threadsafe(event.set)


class WebSession(BaseModel):
    id: str
    expires_at: AwareDatetime


class PasskeyRecord(BaseModel):
    id: str
    public_key_b64: str
    sign_count: int = 0
    label: str = "Passkey"
    created_at: AwareDatetime
    last_used_at: AwareDatetime | None = None


class AuthStore:
    def __init__(self, db):
        self.db = db
        self._lock = threading.RLock()
        self._mem_sessions: dict[str, WebSession] = {}

    def get_session(self, sid: str) -> WebSession | None:
        if self.db:
            with self.db.transaction() as store:
                return store.get(WebSession, sid, False)
        with self._lock:
            return self._mem_sessions.get(sid)

    def save_session(self, session: WebSession, *, current_time=None) -> WebSession:
        at = current_time or now()
        if self.db:
            with self.db.transaction(True) as store:
                for existing in store.all(WebSession):
                    if existing.expires_at <= at:
                        store.delete(WebSession, existing.id)
                return store.save(session)
        with self._lock:
            self._mem_sessions = {
                k: v for k, v in self._mem_sessions.items() if v.expires_at > at
            }
            self._mem_sessions[session.id] = session
        return session

    def delete_session(self, sid: str) -> None:
        if self.db:
            with self.db.transaction(True) as store:
                store.delete(WebSession, sid)
            return
        with self._lock:
            self._mem_sessions.pop(sid, None)

    def list_passkeys(self) -> list[PasskeyRecord]:
        if not self.db:
            return []
        with self.db.transaction() as store:
            return store.all(PasskeyRecord)

    def get_passkey(self, cred_id: str) -> PasskeyRecord | None:
        if not self.db:
            return None
        with self.db.transaction() as store:
            return store.get(PasskeyRecord, cred_id, False)

    def save_passkey(self, record: PasskeyRecord) -> PasskeyRecord:
        with self.db.transaction(True) as store:
            return store.save(record)

    def update_passkey_usage(
        self,
        cred_id: str,
        *,
        expected_public_key_b64: str,
        new_sign_count: int,
        used_at,
    ) -> PasskeyRecord:
        with self.db.transaction(True) as store:
            current = store.get(PasskeyRecord, cred_id, False)
            if (
                not current
                or current.public_key_b64 != expected_public_key_b64
                or (current.sign_count and current.sign_count >= new_sign_count)
            ):
                raise Problem("unauthorized", 401)
            current.sign_count = new_sign_count
            current.last_used_at = used_at
            return store.save(current)

    def delete_passkey(self, cred_id: str) -> None:
        with self.db.transaction(True) as store:
            store.get(PasskeyRecord, cred_id)
            store.delete(PasskeyRecord, cred_id)
