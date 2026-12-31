import asyncio
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient

import main
import stream


class _EmptyStore:
    def event_bounds(self):
        return 0, 0

    def events_after(self, cursor, limit=100):
        return []


class _EmptyDB:
    @contextmanager
    def transaction(self, write=False):
        yield _EmptyStore()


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
    token = "b" * 32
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

    asyncio.run(stream._pump_events(ws, _EmptyDB(), 0))
    assert ws.receive_cancelled is True
