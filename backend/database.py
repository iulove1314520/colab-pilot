"""SQLite/Alembic database lifecycle, transactions, and idempotency receipts."""

import asyncio
import hashlib
import json
import time
from contextlib import contextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import URL, create_engine, event

from primitives import CommandContext, Problem
from storage import Store
from storage_events import EventNotifier


def _idempotency_digest(ctx: CommandContext, data) -> str:
    payload = json.dumps(
        [ctx.method, ctx.path, data.model_dump(mode="json") if data else None],
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode()).hexdigest()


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
