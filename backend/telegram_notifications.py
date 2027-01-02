"""Telegram event-stream notification dispatch, progress-card editing, and reply delivery."""

import asyncio
from contextlib import suppress

from aiogram.exceptions import TelegramAPIError
from aiogram.types import InlineKeyboardMarkup

from models import Session, Task
from stream import batch
from telegram_commands import WaitUpdated
from telegram_copy import EVENT_LABELS
from telegram_parser import parse_text_action
from telegram_views import buttons, format_task_progress, quick_keyboard

_PROGRESS_TRACKED_EVENTS = frozenset(
    {"task.updated", "task.succeeded", "task.failed", "task.timed_out"}
)
_TERMINAL_TASK_STATES = frozenset({"succeeded", "failed", "timed_out", "cancelled"})


def _event_keyboard(db, access, event):
    if event.type != "task.succeeded":
        return None
    with db.transaction() as store:
        session = store.active(Session)
        if session and session.task_id == event.resource_id:
            return buttons(session, allow_deploy=not access)
    return None


async def _send_event(db, access, user, bot, event):
    keyboard = await asyncio.to_thread(_event_keyboard, db, access, event)
    await bot.send_message(
        user,
        EVENT_LABELS.get(event.type, event.type),
        reply_markup=keyboard,
        parse_mode="HTML",
    )


async def _update_progress_message(db, user, bot, prefix, progress):
    prog_tid, prog_mid, prog_text = progress
    task = await db.run_transaction(lambda store: store.get(Task, prog_tid, False))
    if not task:
        return progress
    text, kb = format_task_progress(task, prefix)
    if text != prog_text:
        with suppress(TelegramAPIError):
            await bot.edit_message_text(
                text,
                chat_id=user,
                message_id=prog_mid,
                reply_markup=kb,
                parse_mode="HTML",
            )
            prog_text = text
    if task.status in _TERMINAL_TASK_STATES:
        return None, None, None
    return prog_tid, prog_mid, prog_text


async def _send_task_started(db, user, bot, event, prefix, progress):
    task = await db.run_transaction(
        lambda store: store.get(Task, event.resource_id, False)
    )
    if task:
        text, kb = format_task_progress(task, prefix)
        sent = await bot.send_message(user, text, reply_markup=kb, parse_mode="HTML")
        return task.id, getattr(sent, "message_id", None), text
    await bot.send_message(user, EVENT_LABELS["task.started"], parse_mode="HTML")
    return progress


def _is_tracked_progress_event(event, progress) -> bool:
    return bool(
        progress[0]
        and progress[1]
        and event.resource_id == progress[0]
        and event.type in _PROGRESS_TRACKED_EVENTS
    )


async def _dispatch_notification(db, access, user, bot, event, cfg, prefix, progress):
    if event.type == "task.started" and cfg.events.get("task.started", False):
        return await _send_task_started(db, user, bot, event, prefix, progress)
    if _is_tracked_progress_event(event, progress):
        progress = await _update_progress_message(db, user, bot, prefix, progress)
        if event.type != "task.updated" and cfg.events.get(event.type, False):
            await _send_event(db, access, user, bot, event)
        return progress
    if cfg.events.get(event.type, False):
        await _send_event(db, access, user, bot, event)
    return progress


def _save_notify_cursor(store, load_state, expected_cursor, cursor, progress):
    fresh = load_state(store)
    if fresh.enabled and fresh.cursor == expected_cursor:
        fresh.cursor = cursor
        fresh.progress_task_id, fresh.progress_msg_id, fresh.progress_text = progress
        store.save(fresh)


async def notify(db, access, user, bot, get_current, load_state):
    cfg = await asyncio.to_thread(get_current)
    if not cfg.enabled:
        return
    latest, events = await asyncio.to_thread(batch, db, cfg.cursor)
    if events == []:
        return
    cursor = latest
    prefix = "[Colab]" if access else "[模拟]"
    progress = (cfg.progress_task_id, cfg.progress_msg_id, cfg.progress_text)
    for event in events or []:
        progress = await _dispatch_notification(
            db, access, user, bot, event, cfg, prefix, progress
        )
        cursor = event.sequence
    await db.run_transaction(
        lambda store: _save_notify_cursor(
            store, load_state, cfg.cursor, cursor, progress
        ),
        write=True,
    )


async def clear_wait(bot, user, ids):
    await asyncio.sleep(5)
    with suppress(TelegramAPIError, TimeoutError):
        await bot.delete_messages(chat_id=user, message_ids=ids)


def reply_keyboard(access):
    return quick_keyboard(allow_allocate=not access or bool(access.allow_allocate))


async def _answer_callback(bot, update, result, temporary: bool) -> bool:
    if not update.callback_query:
        return False
    if temporary:
        await bot.answer_callback_query(update.callback_query.id, text=result.text)
        return True
    await bot.answer_callback_query(update.callback_query.id)
    return False


def _should_send_keyboard_hint(update, result, temporary: bool) -> bool:
    if temporary or update.callback_query or not update.message:
        return False
    if not isinstance(result[1], InlineKeyboardMarkup):
        return False
    parsed_action = parse_text_action(update.message.text or "")
    return bool(parsed_action and parsed_action[0] in ("start", "help"))


def _wait_cleanup_ids(bot, msg, sent) -> list[int]:
    ids = [msg.message_id, sent.message_id]
    parent = msg.reply_to_message
    if (
        not msg.text.strip().startswith("/")
        and parent
        and parent.from_user
        and parent.from_user.id == bot.id
    ):
        ids.append(parent.message_id)
    return ids


def _schedule_wait_cleanup(bot, user, msg, sent, pending) -> None:
    ids = _wait_cleanup_ids(bot, msg, sent)
    job = asyncio.create_task(clear_wait(bot, user, ids))
    pending.add(job)
    job.add_done_callback(pending.discard)


async def respond(bot, user, access, update, result, pending):
    temporary = isinstance(result, WaitUpdated)
    if await _answer_callback(bot, update, result, temporary):
        return
    keyboard = reply_keyboard(access)
    markup = result[1] if result[1] is not None or temporary else keyboard
    sent = await bot.send_message(
        user, result[0], reply_markup=markup, parse_mode="HTML"
    )
    if _should_send_keyboard_hint(update, result, temporary):
        await bot.send_message(
            user,
            "⌨️ 底部快捷键盘已就绪",
            reply_markup=keyboard,
            parse_mode="HTML",
        )
    if temporary:
        _schedule_wait_cleanup(bot, user, update.message, sent, pending)
