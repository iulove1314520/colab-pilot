"""Persistence models and storage operations for web sessions and passkeys."""

import threading
from typing import Literal

from pydantic import AwareDatetime, BaseModel

from storage import Problem, now


class WebSession(BaseModel):
    id: str
    expires_at: AwareDatetime
    method: Literal["token", "passkey"] = "token"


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
        if self.db:
            with self.db.transaction(True) as store:
                store.sql(
                    "DELETE FROM records WHERE kind='WebSession' AND julianday(json_extract(payload,'$.expires_at'))<=julianday('now')"
                )
                return store.save(session)
        at = current_time or now()
        with self._lock:
            self._mem_sessions = {
                k: v for k, v in self._mem_sessions.items() if v.expires_at > at
            }
            self._mem_sessions[session.id] = session
        return session

    def delete_session(self, sid: str) -> None:
        if self.db:
            with self.db.transaction(True) as store:
                store.sql(
                    "DELETE FROM records WHERE kind='WebSession' AND id=:id",
                    id=sid,
                )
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
            store.sql(
                "DELETE FROM records WHERE kind='PasskeyRecord' AND id=:id",
                id=cred_id,
            )
