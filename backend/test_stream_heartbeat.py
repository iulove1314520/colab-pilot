import asyncio
import threading
import time
from contextlib import contextmanager

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import event as sa_event

import main
import stream
from database import Database


class _EmptyStore:
    def event_bounds(self):
        return 0, 0

    def events_after(self, cursor, limit=100):
        return []


class _EmptyDB:
    def __init__(self):
        self.unsubscribed = False

    @contextmanager
    def transaction(self, write=False):
        yield _EmptyStore()

    def subscribe_events(self, loop=None):
        def unsubscribe():
            self.unsubscribed = True

        return asyncio.Event(), unsubscribe


class _BrokenWriteWebSocket:
    def __init__(self, error: Exception):
        self._error = error
        self.receive_cancelled = False
        self.closed_codes: list[int] = []

    async def receive(self):
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            self.receive_cancelled = True
            raise

    async def send_json(self, payload):
        raise self._error

    async def send_text(self, payload):
        raise self._error

    async def close(self, code: int = 1000):
        self.closed_codes.append(code)


def test_stream_emits_periodic_heartbeat_while_idle(tmp_path, monkeypatch):
    token = "b1c2d3e4" * 4
    monkeypatch.setenv("PILOT_ORIGIN", "https://testserver")
    monkeypatch.setattr(stream, "HEARTBEAT_INTERVAL_SECONDS", 0.05)

    app = main.create_app(token, mode="mock", data_dir=tmp_path, run_worker=False)
    with TestClient(app) as client:
        with client.websocket_connect(
            "/api/v1/ws", headers={"origin": "https://testserver"}
        ) as ws:
            ws.send_json({"type": "authenticate", "token": token})
            ready = ws.receive_json()
            assert ready["type"] == "ready"
            assert isinstance(ready["latest"], int)

            hb1 = ws.receive_json()
            hb2 = ws.receive_json()
            assert hb1 == {"type": "heartbeat"}
            assert hb2 == {"type": "heartbeat"}


@pytest.mark.parametrize(
    "error",
    [
        RuntimeError("Cannot call 'send' once a close message has been sent"),
        ConnectionResetError("peer reset connection"),
    ],
)
def test_pump_events_closes_cleanly_on_heartbeat_write_error(monkeypatch, error):
    monkeypatch.setattr(stream, "HEARTBEAT_INTERVAL_SECONDS", 0.02)
    ws = _BrokenWriteWebSocket(error)
    db = _EmptyDB()

    asyncio.run(stream._pump_events(ws, db, 0))
    assert ws.receive_cancelled is True
    assert db.unsubscribed is True


def test_idle_stream_executes_zero_sqlite_event_queries_between_heartbeats(
    tmp_path, monkeypatch
):
    token = "c" * 32
    origin = "https://testserver"
    monkeypatch.setattr(stream, "HEARTBEAT_INTERVAL_SECONDS", 0.05)

    db = Database(tmp_path / "idle_stream.sqlite")
    app = FastAPI()
    stream.mount(app, db, token, origin)

    event_queries: list[str] = []

    def before_cursor_execute(_conn, _cursor, statement, _params, _context, _many):
        if "events" in statement.lower():
            event_queries.append(statement)

    sa_event.listen(db.engine, "before_cursor_execute", before_cursor_execute)
    try:
        with TestClient(app) as client:
            with client.websocket_connect(
                "/api/v1/ws", headers={"origin": origin}
            ) as ws:
                ws.send_json({"type": "authenticate", "token": token})
                ready = ws.receive_json()
                assert ready == {"type": "ready", "latest": 0}

                # Wait for initial heartbeat so initial catch-up has finished.
                assert ws.receive_json() == {"type": "heartbeat"}
                event_queries.clear()

                # Across multiple idle heartbeat intervals, zero SQLite events queries run.
                assert ws.receive_json() == {"type": "heartbeat"}
                assert ws.receive_json() == {"type": "heartbeat"}
                assert event_queries == []
    finally:
        sa_event.remove(db.engine, "before_cursor_execute", before_cursor_execute)


def test_stream_wakes_immediately_on_committed_event_without_polling_delay(
    tmp_path, monkeypatch
):
    token = "d" * 32
    origin = "https://testserver"
    monkeypatch.setattr(stream, "HEARTBEAT_INTERVAL_SECONDS", 25.0)

    db = Database(tmp_path / "wakeup_stream.sqlite")
    app = FastAPI()
    stream.mount(app, db, token, origin)

    with TestClient(app) as client:
        with client.websocket_connect("/api/v1/ws", headers={"origin": origin}) as ws:
            ws.send_json({"type": "authenticate", "token": token})
            assert ws.receive_json() == {"type": "ready", "latest": 0}

            # Allow _pump_events to complete initial catch-up and enter idle wait.
            time.sleep(0.03)

            emitted_at: list[float] = []

            def emit_from_worker():
                emitted_at.append(time.perf_counter())
                with db.transaction(True) as store:
                    store.emit("task.updated", "task-fast")

            worker = threading.Thread(target=emit_from_worker, daemon=True)
            worker.start()
            msg = ws.receive_json()
            received_at = time.perf_counter()
            worker.join(timeout=2.0)

            assert msg["type"] == "task.updated"
            assert msg["resource_id"] == "task-fast"
            assert msg["sequence"] == 1
            assert (received_at - emitted_at[0]) < 0.05
