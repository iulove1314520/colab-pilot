import asyncio
from contextlib import suppress
from secrets import compare_digest

from fastapi import WebSocket, WebSocketDisconnect

from models import Event
from storage import now


def batch(db, cursor):
    with db.transaction() as store:
        low, high = store.event_bounds()
        if cursor is None:
            return high, []
        if cursor > high or (low and cursor < low - 1):
            return high, None
        return high, store.events_after(cursor, limit=100)


async def _authenticate(ws: WebSocket, secret: str, auth_svc) -> tuple[bool, int | None]:
    try:
        auth = await asyncio.wait_for(ws.receive_json(), 5)
        if not isinstance(auth, dict) or auth.get("type") != "authenticate":
            await ws.close(4401)
            return False, None
        token_ok = isinstance(auth.get("token"), str) and compare_digest(
            auth["token"].encode(), secret.encode()
        )
        cookie_ok = (
            auth.get("use_cookie") is True
            and auth_svc is not None
            and auth_svc.verify_cookie(ws.cookies.get("pilot_session"))
        )
        if not (token_ok or cookie_ok):
            await ws.close(4401)
            return False, None
        cursor = auth.get("after")
        if cursor is not None and (
            type(cursor) is not int or not 0 <= cursor < 2**63
        ):
            await ws.close(4400)
            return False, None
    except (TimeoutError, ValueError, KeyError):
        await ws.close(4400)
        return False, None
    except WebSocketDisconnect:
        return False, None
    return True, cursor


def _resync_event(latest: int) -> Event:
    return Event(
        sequence=latest,
        type="resync_required",
        resource_id=None,
        request_id=None,
        at=now(),
    )


async def _pump_events(ws: WebSocket, db, cursor: int) -> None:
    incoming = asyncio.create_task(ws.receive())
    try:
        while not incoming.done():
            latest, events = await asyncio.to_thread(batch, db, cursor)
            if events is None:
                if not latest:
                    await ws.close(4400)
                    return
                events = [_resync_event(latest)]
            for event in events:
                await ws.send_text(event.model_dump_json())
                cursor = event.sequence
            if len(events) < 100:
                await asyncio.wait([incoming], timeout=0.5)
        if incoming.result()["type"] != "websocket.disconnect":
            await ws.close(4400)
    except WebSocketDisconnect:
        return
    finally:
        incoming.cancel()
        with suppress(asyncio.CancelledError):
            await incoming


async def _handle_stream(ws: WebSocket, db, secret: str, origin, auth_svc) -> None:
    await ws.accept()
    if not origin or ws.headers.get("origin") != origin:
        await ws.close(code=4403)
        return
    ok, cursor = await _authenticate(ws, secret, auth_svc)
    if not ok:
        return
    latest, _ = await asyncio.to_thread(batch, db, None)
    await ws.send_json({"type": "ready", "latest": latest})
    await _pump_events(ws, db, latest if cursor is None else cursor)


def mount(app, db, secret, origin, auth_svc=None):
    @app.websocket("/api/v1/ws")
    async def stream(ws: WebSocket):
        await _handle_stream(ws, db, secret, origin, auth_svc)
