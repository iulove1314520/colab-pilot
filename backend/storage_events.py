"""Thread-safe in-process notification hub for committed storage events."""

import asyncio
import threading
from collections.abc import Callable
from contextlib import suppress


class EventNotifier:
    """Broadcasts committed event writes to subscribed asyncio event loops."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: set[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = set()

    def subscribe(
        self, loop: asyncio.AbstractEventLoop | None = None
    ) -> tuple[asyncio.Event, Callable[[], None]]:
        target_loop = loop if loop is not None else asyncio.get_running_loop()
        event = asyncio.Event()
        entry = (target_loop, event)
        with self._lock:
            self._subscribers.add(entry)

        def unsubscribe() -> None:
            with self._lock:
                self._subscribers.discard(entry)

        return event, unsubscribe

    def notify(self) -> None:
        with self._lock:
            subscribers = list(self._subscribers)
        for loop, event in subscribers:
            with suppress(RuntimeError):
                loop.call_soon_threadsafe(event.set)
