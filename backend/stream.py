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


async def _verify_credentials(
    ws: WebSocket, auth: dict, secret: str, auth_svc
) -> tuple[bool, str | None]:
    token_ok = isinstance(auth.get("token"), str) and compare_digest(
        auth["token"].encode(), secret.encode()
    )
    if token_ok:
        return True, None
    raw_cookie = (
        ws.cookies.get("pilot_session") if auth.get("use_cookie") is True else None
    )
    if raw_cookie is None or auth_svc is None:
        return False, None
    if await asyncio.to_thread(auth_svc.verify_cookie, raw_cookie):
        return True, raw_cookie
    return False, None


def _valid_cursor(cursor) -> bool:
    return cursor is None or (type(cursor) is int and 0 <= cursor < 2**63)


async def _authenticate(
    ws: WebSocket, secret: str, auth_svc
) -> tuple[bool, int | None, str | None]:
    try:
        auth = await asyncio.wait_for(ws.receive_json(), 5)
        if not isinstance(auth, dict) or auth.get("type") != "authenticate":
            await ws.close(4401)
            return False, None, None
        ok, raw_cookie = await _verify_credentials(ws, auth, secret, auth_svc)
        if not ok:
            await ws.close(4401)
            return False, None, None
        cursor = auth.get("after")
        if not _valid_cursor(cursor):
            await ws.close(4400)
            return False, None, None
    except (TimeoutError, ValueError, KeyError):
        await ws.close(4400)
        return False, None, None
    except WebSocketDisconnect:
        return False, None, None
    return True, cursor, raw_cookie


def _resync_event(latest: int) -> Event:
    return Event(
        sequence=latest,
        type="resync_required",
        resource_id=None,
        request_id=None,
        at=now(),
    )


async def _cookie_invalid(auth_svc, raw_cookie: str | None) -> bool:
    if raw_cookie is None or auth_svc is None:
        return False
    return not await asyncio.to_thread(auth_svc.verify_cookie, raw_cookie)


async def _send_events(ws: WebSocket, events: list[Event], cursor: int) -> int:
    for event in events:
        await ws.send_text(event.model_dump_json())
        cursor = event.sequence
    return cursor


HEARTBEAT_INTERVAL_SECONDS = 25.0
POLL_INTERVAL_SECONDS = 0.5


async def _wait_for_activity(
    incoming: asyncio.Task,
    revoked: asyncio.Task | None,
    timeout: float = POLL_INTERVAL_SECONDS,
    notified: asyncio.Task | None = None,
) -> bool:
    waiters = [incoming]
    if revoked is not None and not revoked.done():
        waiters.append(revoked)
    if notified is not None and not notified.done():
        waiters.append(notified)
    await asyncio.wait(
        waiters, timeout=max(0.0, timeout), return_when=asyncio.FIRST_COMPLETED
    )
    return notified is not None and notified.done()


async def _cancel_tasks(*tasks: asyncio.Task | None) -> None:
    for task in tasks:
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


async def _maybe_send_heartbeat(ws: WebSocket, last_activity: float) -> float:
    loop = asyncio.get_running_loop()
    if loop.time() - last_activity < HEARTBEAT_INTERVAL_SECONDS:
        return last_activity
    await ws.send_json({"type": "heartbeat"})
    return loop.time()


async def _close_if_cookie_invalid(
    ws: WebSocket, auth_svc, raw_cookie: str | None
) -> bool:
    if not await _cookie_invalid(auth_svc, raw_cookie):
        return False
    await ws.close(4401)
    return True


async def _poll_and_send(
    ws: WebSocket, db, cursor: int, *, auth_svc, raw_cookie: str | None
) -> tuple[bool, int, int]:
    if await _close_if_cookie_invalid(ws, auth_svc, raw_cookie):
        return False, cursor, 0
    latest, events = await asyncio.to_thread(batch, db, cursor)
    if events is None:
        if not latest:
            await ws.close(4400)
            return False, cursor, 0
        events = [_resync_event(latest)]
    if events and await _close_if_cookie_invalid(ws, auth_svc, raw_cookie):
        return False, cursor, 0
    if events:
        cursor = await _send_events(ws, events, cursor)
    return True, cursor, len(events)


async def _wait_for_event_or_heartbeat(
    ws: WebSocket,
    incoming: asyncio.Task,
    revoked: asyncio.Task | None,
    notify_event: asyncio.Event | None,
    last_activity: float,
    auth_svc,
    raw_cookie: str | None,
) -> tuple[bool, float]:
    loop = asyncio.get_running_loop()
    if notify_event is None:
        remaining = HEARTBEAT_INTERVAL_SECONDS - (loop.time() - last_activity)
        await _wait_for_activity(
            incoming, revoked, timeout=min(POLL_INTERVAL_SECONDS, remaining)
        )
        if not incoming.done() and (revoked is None or not revoked.done()):
            last_activity = await _maybe_send_heartbeat(ws, last_activity)
        return True, last_activity

    notified = asyncio.create_task(notify_event.wait())
    try:
        while not incoming.done():
            remaining = HEARTBEAT_INTERVAL_SECONDS - (loop.time() - last_activity)
            woken = await _wait_for_activity(
                incoming, revoked, timeout=remaining, notified=notified
            )
            if incoming.done():
                return False, last_activity
            revoked_done = revoked is not None and revoked.done()
            if (revoked_done or not woken) and await _close_if_cookie_invalid(
                ws, auth_svc, raw_cookie
            ):
                return False, last_activity
            if revoked_done:
                revoked = None
            if woken:
                return True, last_activity
            last_activity = await _maybe_send_heartbeat(ws, last_activity)
        return False, last_activity
    finally:
        await _cancel_tasks(notified)


async def _pump_events(
    ws: WebSocket,
    db,
    cursor: int,
    *,
    auth_svc=None,
    raw_cookie: str | None = None,
    revoke_event: asyncio.Event | None = None,
) -> None:
    incoming = asyncio.create_task(ws.receive())
    revoked = asyncio.create_task(revoke_event.wait()) if revoke_event else None
    loop = asyncio.get_running_loop()
    notify_event, unsubscribe = (
        db.subscribe_events(loop) if hasattr(db, "subscribe_events") else (None, None)
    )
    last_activity = loop.time()
    try:
        while not incoming.done():
            if notify_event is not None:
                notify_event.clear()
            ok, cursor, sent_count = await _poll_and_send(
                ws, db, cursor, auth_svc=auth_svc, raw_cookie=raw_cookie
            )
            if not ok:
                return
            if sent_count:
                last_activity = loop.time()
            if sent_count < 100:
                should_poll, last_activity = await _wait_for_event_or_heartbeat(
                    ws,
                    incoming,
                    revoked,
                    notify_event,
                    last_activity,
                    auth_svc,
                    raw_cookie,
                )
                if not should_poll:
                    break
        if incoming.done() and incoming.result()["type"] != "websocket.disconnect":
            await ws.close(4400)
    except (WebSocketDisconnect, RuntimeError, OSError):
        return
    finally:
        if unsubscribe is not None:
            unsubscribe()
        await _cancel_tasks(incoming, revoked)


async def _handle_stream(ws: WebSocket, db, secret: str, origin, auth_svc) -> None:
    await ws.accept()
    if not origin or ws.headers.get("origin") != origin:
        await ws.close(code=4403)
        return
    ok, cursor, raw_cookie = await _authenticate(ws, secret, auth_svc)
    if not ok:
        return
    loop = asyncio.get_running_loop()
    revoke_event = asyncio.Event() if raw_cookie is not None else None
    sid = (
        auth_svc.register_session_watcher(raw_cookie, loop, revoke_event)
        if raw_cookie is not None and auth_svc is not None
        else None
    )
    try:
        if await _cookie_invalid(auth_svc, raw_cookie):
            await ws.close(4401)
            return
        latest, _ = await asyncio.to_thread(batch, db, None)
        await ws.send_json({"type": "ready", "latest": latest})
        await _pump_events(
            ws,
            db,
            latest if cursor is None else cursor,
            auth_svc=auth_svc,
            raw_cookie=raw_cookie,
            revoke_event=revoke_event,
        )
    except (WebSocketDisconnect, RuntimeError, OSError):
        return
    finally:
        if sid is not None and auth_svc is not None:
            auth_svc.unregister_session_watcher(sid, loop, revoke_event)


def mount(app, db, secret, origin, auth_svc=None):
    @app.websocket("/api/v1/ws")
    async def stream(ws: WebSocket):
        await _handle_stream(ws, db, secret, origin, auth_svc)
