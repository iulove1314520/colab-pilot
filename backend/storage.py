import asyncio
import hashlib
import json
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from math import ceil
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
from pydantic import BaseModel
from sqlalchemy import URL, bindparam, create_engine, event, text

import storage_queries
from models import AttemptRecord, Event, Log, Settings, Task
from storage_events import EventNotifier


def now():
    return datetime.now(UTC)


def _kind_name(kind_or_model) -> str:
    return kind_or_model if isinstance(kind_or_model, str) else kind_or_model.__name__


def _idempotency_digest(ctx: "CommandContext", data) -> str:
    payload = json.dumps(
        [ctx.method, ctx.path, data.model_dump(mode="json") if data else None],
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode()).hexdigest()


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
    def __init__(self, code="conflict", status=409):
        self.code = code
        self.status = status


class Database:
    def __init__(self, path):
        self._events = EventNotifier()
        path = Path(path).resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        self.engine = create_engine(
            URL.create("sqlite", database=str(path)),
            connect_args={"check_same_thread": False},
        )

        @event.listens_for(self.engine, "connect")
        def configure(db, _):
            db.execute("PRAGMA busy_timeout=5000")
            db.execute("PRAGMA foreign_keys=ON")

        with self.engine.begin() as conn:
            conn.exec_driver_sql("PRAGMA journal_mode=WAL")
            cfg = Config()
            cfg.set_main_option(
                "script_location", str(Path(__file__).parent / "migrations")
            )
            cfg.attributes["connection"] = conn
            command.upgrade(cfg, "head")

    def subscribe_events(self, loop=None):
        return self._events.subscribe(loop)

    @contextmanager
    def transaction(self, write=False, request_id=None):
        emitted = False
        with self.engine.begin() as conn:
            conn.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")
            store = Store(conn, request_id)
            yield store
            emitted = store._emitted
        if emitted:
            self._events.notify()

    async def run_transaction(self, fn, *, write=False, request_id=None):
        def _run():
            with self.transaction(write, request_id) as store:
                return fn(store)

        return await asyncio.to_thread(_run)

    def reserve(self, ctx: CommandContext, data):
        # Bind the key before OAuth consumes a code. Never store the authorization URL.
        return self.mutate(ctx, data, None)

    def replay(self, ctx: CommandContext, data):
        key = ctx.idempotency_key
        digest = _idempotency_digest(ctx, data)
        with self.transaction() as store:
            row = store._sql(
                "SELECT digest,response,expires FROM receipts WHERE key=:key", key=key
            ).first()
            if not row or row.expires <= int(time.time()):
                return None
            if row.digest != digest or row.response == "null":
                raise Problem("idempotency_conflict")
            return json.loads(row.response)

    def mutate(self, ctx: CommandContext, data, operation, *, finalize=False):
        key = ctx.idempotency_key
        digest = _idempotency_digest(ctx, data)
        with self.transaction(True, ctx.request_id) as store:
            timestamp = int(time.time())
            store._sql("DELETE FROM receipts WHERE expires<=:t", t=timestamp)
            row = store._sql(
                "SELECT digest,response FROM receipts WHERE key=:key", key=key
            ).first()
            if row:
                if row.digest != digest:
                    raise Problem("idempotency_conflict")
                if row.response != "null":
                    return json.loads(row.response)
                if not finalize:
                    raise Problem("idempotency_conflict")
                store._sql("DELETE FROM receipts WHERE key=:key", key=key)
            elif finalize:
                raise Problem("idempotency_conflict")
            response = operation(store) if operation else None
            store._sql(
                "INSERT INTO receipts VALUES(:key,:digest,:expires,:response)",
                key=key,
                digest=digest,
                expires=timestamp + 86400,
                response=response.model_dump_json() if response else "null",
            )
            return response


class Cooldown(BaseModel):
    id: str
    until: datetime


class Warning(BaseModel):
    id: str
    deadline: datetime


class Store:
    def __init__(self, conn, request_id):
        self.conn = conn
        self.request_id = request_id
        self._emitted = False

    def _sql(self, query, **kwargs):
        return self.conn.execute(text(query), kwargs)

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
        rows = self.conn.execute(stmt, {"kind": model.__name__, "ids": unique_ids})
        return {row_id: model.model_validate_json(raw) for row_id, raw in rows}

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

    def delete_expired_web_sessions(self) -> None:
        self._sql(
            "DELETE FROM records WHERE kind='WebSession' AND julianday(json_extract(payload,'$.expires_at'))<=julianday('now')"
        )

    def defer(self, id, seconds):
        try:
            until = now() + timedelta(seconds=max(1, seconds))
        except OverflowError:
            until = datetime.max.replace(tzinfo=UTC)
        old = self.get(Cooldown, id, False)
        if not old or until > old.until:
            self.save(Cooldown(id=id, until=until))

    def retry_at(self, id):
        item = self.get(Cooldown, id, False)
        if item and item.until > now():
            return item.until
        return None

    def check_throttle(self, id):
        until = self.retry_at(id)
        if until:
            problem = Problem("rate_limited", 429)
            problem.retry_after = str(max(1, ceil((until - now()).total_seconds())))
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

    def record_warning(self, resource_id: str, deadline: datetime) -> bool:
        """Record a stopping warning for ``resource_id``; returns True if new or updated."""
        limit = deadline.isoformat()
        raw = self._sql(
            "SELECT payload FROM records WHERE kind='Warning' AND id=:id",
            id=resource_id,
        ).scalar()
        if raw is not None:
            try:
                existing = Warning.model_validate_json(raw)
                if (
                    existing.deadline == deadline
                    or existing.deadline.isoformat() == limit
                ):
                    return False
            except ValueError:
                if raw == limit:
                    return False
        self.save(Warning(id=resource_id, deadline=deadline))
        return True

    def attempts_for_task(
        self, task_id: str, *, limit: int, offset: int
    ) -> tuple[int, list[AttemptRecord]]:
        clause = "FROM records WHERE kind='AttemptRecord' AND json_extract(payload,'$.task_id')=:id"
        total = self._sql("SELECT count(*) " + clause, id=task_id).scalar()
        rows = self._sql(
            f"SELECT payload {clause} ORDER BY rowid DESC LIMIT :limit OFFSET :offset",
            id=task_id,
            limit=limit,
            offset=offset,
        )
        return total, [AttemptRecord.model_validate_json(raw) for raw in rows.scalars()]

    def logs_for_resource(
        self,
        resource_id: str,
        *,
        limit: int,
        offset: int,
        start: datetime | None = None,
        end: datetime | None = None,
    ) -> tuple[int, list[Log]]:
        where = " FROM records WHERE kind='Log' AND json_extract(payload,'$.resource_id')=:id"
        params = {"id": resource_id}
        for op, key, value in [(">=", "start", start), ("<", "end", end)]:
            if value:
                where += f" AND julianday(json_extract(payload,'$.at')) {op} julianday(:{key})"
                params[key] = value.isoformat()
        total = self._sql("SELECT count(*)" + where, **params).scalar()
        rows = self._sql(
            "SELECT payload"
            + where
            + " ORDER BY rowid DESC LIMIT :limit OFFSET :offset",
            **params,
            limit=limit,
            offset=offset,
        ).scalars()
        return total, [Log.model_validate_json(row) for row in rows]

    def tasks_page(
        self,
        *,
        limit: int,
        offset: int,
        status: str | None = None,
        gpu: str | None = None,
        start: datetime | None = None,
        end: datetime | None = None,
    ) -> tuple[int, list[Task]]:
        query, params = storage_queries.build_tasks_page_query(
            limit=limit,
            offset=offset,
            status=status,
            gpu=gpu,
            start=start,
            end=end,
        )
        rows = self._sql(query, **params).fetchall()
        total = int(rows[0][0]) if rows else 0
        items = [Task.model_validate_json(raw) for _, raw in rows if raw is not None]
        return total, items

    def recent_logs(self, limit: int = 8) -> list[Log]:
        rows = self._sql(
            "SELECT payload FROM records WHERE kind='Log' ORDER BY rowid DESC LIMIT :limit",
            limit=limit,
        ).scalars()
        return [Log.model_validate_json(raw) for raw in rows]

    def _analytics_request_rows(
        self,
        *,
        kind: str,
        time_path: str,
        gpu_path: str,
        predicate: str,
        start: datetime | None,
        end: datetime | None,
        gpu: str | None,
    ) -> list[storage_queries.AnalyticsRequest]:
        query, params = storage_queries.build_analytics_request_query(
            kind=kind,
            time_path=time_path,
            gpu_path=gpu_path,
            predicate=predicate,
            start=start,
            end=end,
            gpu=gpu,
        )
        return storage_queries.parse_analytics_request_rows(self._sql(query, **params))

    def analytics_tasks(
        self,
        *,
        start: datetime | None = None,
        end: datetime | None = None,
        gpu: str | None = None,
    ) -> list[storage_queries.AnalyticsRequest]:
        return self._analytics_request_rows(
            kind="Task",
            time_path="$.created_at",
            gpu_path="$.policy.priority[0].gpu",
            predicate="json_extract(payload,'$.status') IN ('succeeded','failed','timed_out')",
            start=start,
            end=end,
            gpu=gpu,
        )

    def analytics_attempts(
        self,
        *,
        start: datetime | None = None,
        end: datetime | None = None,
        gpu: str | None = None,
    ) -> list[storage_queries.AnalyticsRequest]:
        predicate = (
            "(json_extract(payload,'$.status')='succeeded'"
            " OR json_extract(payload,'$.error')='capacity_exhausted'"
            " OR (json_extract(payload,'$.status')='waiting'"
            " AND json_extract(payload,'$.error')='provider_unavailable'"
            " AND json_extract(payload,'$.allocated_gpu') IS NULL))"
        )
        return self._analytics_request_rows(
            kind="AttemptRecord",
            time_path="$.started_at",
            gpu_path="$.gpu",
            predicate=predicate,
            start=start,
            end=end,
            gpu=gpu,
        )

    def analytics_sessions(
        self,
        *,
        start: datetime | None = None,
        end: datetime | None = None,
        gpu: str | None = None,
        require_gpu: bool = False,
    ) -> list[storage_queries.AnalyticsSession]:
        query, params = storage_queries.build_analytics_sessions_query(
            start=start, end=end, gpu=gpu, require_gpu=require_gpu
        )
        return storage_queries.parse_analytics_session_rows(self._sql(query, **params))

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

    def update_receipt_response(self, key: str, response: BaseModel) -> None:
        self._sql(
            "UPDATE receipts SET response=:result WHERE key=:key",
            result=response.model_dump_json(),
            key=key,
        )

    def emit(self, name, id=None, log=None):
        data = {
            "type": name,
            "at": now(),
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
            at=now(),
            level="warning" if error else "info",
            message=message or obj.status,
            gpu=getattr(obj, "current_gpu", None) or getattr(obj, "gpu", None),
            code=error,
        )
        self.save(log)
        self.emit("log.created", obj.id, log)
        return obj
