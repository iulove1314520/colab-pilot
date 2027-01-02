"""Transactional record store, event log, cooldowns, and warning tracking."""

import json
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from math import ceil
from uuid import uuid4

from pydantic import BaseModel
from sqlalchemy import bindparam, text

import primitives
from models import Event, Log, Settings
from primitives import Problem
from storage_queries import StoreQueriesMixin


def _kind_name(kind_or_model) -> str:
    return kind_or_model if isinstance(kind_or_model, str) else kind_or_model.__name__


class Cooldown(BaseModel):
    id: str
    until: datetime


class Warning(BaseModel):
    id: str
    deadline: datetime


class Store(StoreQueriesMixin):
    def __init__(self, conn, request_id):
        self._conn = conn
        self.request_id = request_id
        self._emitted = False

    @property
    def emitted(self) -> bool:
        return self._emitted

    def _sql(self, query, **kwargs):
        return self._conn.execute(text(query), kwargs)

    @contextmanager
    def savepoint(self):
        with self._conn.begin_nested():
            yield

    def get(self, model, id, required=True):
        raw = self._sql(
            "SELECT payload FROM records WHERE kind=:kind AND id=:id",
            kind=model.__name__,
            id=id,
        ).scalar()
        if raw:
            return model.model_validate_json(raw)
        if required:
            raise Problem("not_found", 404)
        return None

    def get_many(self, model, ids):
        unique_ids = list(dict.fromkeys(ids))
        if not unique_ids:
            return {}
        stmt = text(
            "SELECT id, payload FROM records WHERE kind=:kind AND id IN :ids"
        ).bindparams(bindparam("ids", expanding=True))
        rows = self._conn.execute(stmt, {"kind": model.__name__, "ids": unique_ids})
        return {row_id: model.model_validate_json(raw) for row_id, raw in rows}

    def statuses_by_id(self, model, ids) -> dict[str, str]:
        unique_ids = list(dict.fromkeys(ids))
        if not unique_ids:
            return {}
        stmt = text(
            "SELECT id, json_extract(payload,'$.status') FROM records"
            " WHERE kind=:kind AND id IN :ids"
        ).bindparams(bindparam("ids", expanding=True))
        rows = self._conn.execute(stmt, {"kind": model.__name__, "ids": unique_ids})
        return {row_id: status for row_id, status in rows}

    def _paged_records(self, model, where, params, *, expanding=()):
        query = (
            f"WITH matched AS (SELECT rowid, payload FROM records {where}),"
            " page AS (SELECT rowid, payload FROM matched ORDER BY rowid DESC LIMIT :limit OFFSET :offset)"
            " SELECT (SELECT count(*) FROM matched) AS total, page.payload"
            " FROM (SELECT 1) AS _one"
            " LEFT JOIN page ON 1=1"
        )
        stmt = text(query)
        if expanding:
            stmt = stmt.bindparams(
                *(bindparam(name, expanding=True) for name in expanding)
            )
        rows = self._conn.execute(stmt, params).fetchall()
        total = int(rows[0][0]) if rows else 0
        return total, [
            model.model_validate_json(raw) for _, raw in rows if raw is not None
        ]

    def delete(self, kind_or_model, id: str) -> None:
        self._sql(
            "DELETE FROM records WHERE kind=:kind AND id=:id",
            kind=_kind_name(kind_or_model),
            id=id,
        )

    def delete_by_kind(self, kind_or_model) -> None:
        self._sql(
            "DELETE FROM records WHERE kind=:kind", kind=_kind_name(kind_or_model)
        )

    def defer(self, id, seconds):
        try:
            until = primitives.now() + timedelta(seconds=max(1, seconds))
        except OverflowError:
            until = datetime.max.replace(tzinfo=UTC)
        old = self.get(Cooldown, id, False)
        if not old or until > old.until:
            self.save(Cooldown(id=id, until=until))

    def retry_at(self, id):
        item = self.get(Cooldown, id, False)
        if item and item.until > primitives.now():
            return item.until
        return None

    def check_throttle(self, id):
        until = self.retry_at(id)
        if until:
            problem = Problem("rate_limited", 429)
            problem.retry_after = str(
                max(1, ceil((until - primitives.now()).total_seconds()))
            )
            raise problem

    def settings(self):
        return self.get(Settings, "settings", False) or Settings()

    def active(self, model):
        raw = self._sql(
            "SELECT payload FROM records WHERE kind=:kind AND slot=1",
            kind=model.__name__,
        ).scalar()
        return model.model_validate_json(raw) if raw else None

    def latest(self, model):
        raw = self._sql(
            "SELECT payload FROM records WHERE kind=:kind ORDER BY rowid DESC LIMIT 1",
            kind=model.__name__,
        ).scalar()
        return model.model_validate_json(raw) if raw else None

    def latest_id(self, kind):
        return self._sql(
            "SELECT id FROM records WHERE kind=:kind ORDER BY rowid DESC LIMIT 1",
            kind=_kind_name(kind),
        ).scalar()

    def all(self, model):
        return [
            model.model_validate_json(raw)
            for raw in self._sql(
                "SELECT payload FROM records WHERE kind=:kind ORDER BY rowid DESC",
                kind=model.__name__,
            ).scalars()
        ]

    def save(self, obj, active=False):
        self._sql(
            """INSERT INTO records(kind,id,slot,payload) VALUES(:kind,:id,:slot,:payload)
            ON CONFLICT(kind,id) DO UPDATE SET slot=excluded.slot,payload=excluded.payload""",
            kind=type(obj).__name__,
            id=getattr(obj, "id", "settings"),
            slot=1 if active else None,
            payload=obj.model_dump_json(),
        )
        return obj

    def needs_warning(self, resource_id: str, deadline: datetime) -> bool:
        """Return True if a stopping warning for ``resource_id`` at ``deadline`` has not been recorded."""
        limit = deadline.isoformat()
        raw = self._sql(
            "SELECT payload FROM records WHERE kind='Warning' AND id=:id",
            id=resource_id,
        ).scalar()
        if raw is None:
            return True
        try:
            existing = Warning.model_validate_json(raw)
            return not (
                existing.deadline == deadline or existing.deadline.isoformat() == limit
            )
        except ValueError:
            return raw != limit

    def record_warning(self, resource_id: str, deadline: datetime) -> bool:
        """Record a stopping warning for ``resource_id``; returns True if new or updated."""
        if not self.needs_warning(resource_id, deadline):
            return False
        self.save(Warning(id=resource_id, deadline=deadline))
        return True

    def event_bounds(self) -> tuple[int | None, int]:
        low, high = self._sql("SELECT min(sequence),max(sequence) FROM events").one()
        return low, high or 0

    def latest_event_sequence(self) -> int:
        return self._sql("SELECT max(sequence) FROM events").scalar() or 0

    def events_after(self, cursor: int, *, limit: int = 100) -> list[Event]:
        rows = self._sql(
            "SELECT sequence,payload FROM events WHERE sequence>:n ORDER BY sequence LIMIT :limit",
            n=cursor,
            limit=limit,
        )
        return [Event(sequence=n, **json.loads(raw)) for n, raw in rows]

    def get_receipt(self, key: str):
        return self._sql(
            "SELECT digest,response,expires FROM receipts WHERE key=:key",
            key=key,
        ).first()

    def purge_expired_receipts(self, timestamp: int) -> None:
        self._sql("DELETE FROM receipts WHERE expires<=:t", t=timestamp)

    def delete_receipt(self, key: str) -> None:
        self._sql("DELETE FROM receipts WHERE key=:key", key=key)

    def save_receipt(self, key: str, digest: str, expires: int, response: str) -> None:
        self._sql(
            "INSERT INTO receipts VALUES(:key,:digest,:expires,:response)",
            key=key,
            digest=digest,
            expires=expires,
            response=response,
        )

    def update_receipt_response(self, key: str, response: BaseModel) -> None:
        self._sql(
            "UPDATE receipts SET response=:result WHERE key=:key",
            result=response.model_dump_json(),
            key=key,
        )

    def emit(self, name, id=None, log=None):
        data = {
            "type": name,
            "at": primitives.now(),
            "resource_id": id,
            "request_id": self.request_id,
            "log": log,
        }
        item = Event(sequence=1, **data)
        seq = self._sql(
            "INSERT INTO events(payload) VALUES(:payload)",
            payload=item.model_dump_json(exclude={"sequence"}),
        ).lastrowid
        self._emitted = True
        if seq % 100 == 0:
            self._sql(
                "DELETE FROM records WHERE kind='Log' AND rowid < (SELECT rowid FROM records WHERE kind='Log' ORDER BY rowid DESC LIMIT 1 OFFSET 9999)"
            )
            self._sql("DELETE FROM events WHERE sequence<=:cut", cut=seq - 2000)

    def transition(self, obj, name, active, message=None):
        self.save(obj, active)
        self.emit(name, obj.id)
        error = getattr(obj, "error", None)
        log = Log(
            id=uuid4().hex,
            resource_id=obj.id,
            at=primitives.now(),
            level="warning" if error else "info",
            message=message or obj.status,
            gpu=getattr(obj, "current_gpu", None) or getattr(obj, "gpu", None),
            code=error,
        )
        self.save(log)
        self.emit("log.created", obj.id, log)
        return obj
