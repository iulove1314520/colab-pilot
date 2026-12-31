"""TelegramService lifecycle, polling, event notification orchestration, and public facade."""

import asyncio
import os
from contextlib import suppress
from pathlib import Path
from uuid import uuid4

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError, TelegramRetryAfter
from aiogram.types import InlineKeyboardMarkup
from aiogram.utils.token import validate_token
from pydantic import BaseModel, Field, ValidationError

import auto_schedule
from models import Ack, Notification, Session, Task, Telegram, Toggle, notifications
from storage import CommandContext, Problem, now
from stream import batch
from telegram_commands import (
    WaitUpdated,
    adjust_wait,
    mock_command,
    process_live_colab,
    process_readonly_colab,
)
from telegram_daily import (
    DAILY_USAGE,
    OUTCOME_LABELS,
    WEEKDAY_NAMES,
    daily_buttons,
    format_daily_card,
    format_daily_summary,
    format_weekdays,
    handle_daily,
)
from telegram_views import (
    A100_VRAM_TIERS,
    BOT_MENU,
    BUTTON_LABELS,
    COLAB_LIVE_COMMANDS,
    COLAB_READONLY_COMMANDS,
    COMMANDS,
    DEFAULT_TIMEZONE,
    ERROR_LABELS,
    EVENT_LABELS,
    GPU_COMMANDS,
    LIVE_KEYBOARD_ROWS,
    QUEUE_STATES,
    QUICK_KEYBOARD_ACTIONS,
    READONLY_KEYBOARD_ROWS,
    SCHEDULE_COMMANDS,
    STATE_LABELS,
    WAIT_ACTIONS,
    buttons,
    configured_timezone,
    configured_timezone_name,
    deadline_text,
    format_candidate,
    format_task_progress,
    parse,
    parse_text_action,
    quick_keyboard,
    select_gpu,
    split_schedule_arg,
    wait_hint,
    wait_value,
    zh_error,
    zh_state,
)

__all__ = [
    "A100_VRAM_TIERS",
    "BOT_MENU",
    "BUTTON_LABELS",
    "COLAB_LIVE_COMMANDS",
    "COLAB_READONLY_COMMANDS",
    "COMMANDS",
    "DAILY_USAGE",
    "DEFAULT_TIMEZONE",
    "ERROR_LABELS",
    "EVENT_LABELS",
    "GPU_COMMANDS",
    "LIVE_KEYBOARD_ROWS",
    "OUTCOME_LABELS",
    "Pending",
    "QUEUE_STATES",
    "QUICK_KEYBOARD_ACTIONS",
    "READONLY_KEYBOARD_ROWS",
    "SCHEDULE_COMMANDS",
    "STATE_LABELS",
    "State",
    "Task",
    "TelegramService",
    "WAIT_ACTIONS",
    "WEEKDAY_NAMES",
    "WaitUpdated",
    "adjust_wait",
    "auto_schedule",
    "buttons",
    "configured_timezone",
    "configured_timezone_name",
    "daily_buttons",
    "deadline_text",
    "format_candidate",
    "format_daily_card",
    "format_daily_summary",
    "format_task_progress",
    "format_weekdays",
    "handle_daily",
    "mock_command",
    "now",
    "parse",
    "quick_keyboard",
    "select_gpu",
    "split_schedule_arg",
    "state",
    "wait_hint",
    "wait_value",
    "zh_error",
    "zh_state",
]


class Pending(BaseModel):
    id: str


class State(BaseModel):
    events: dict[Notification, bool] = Field(default_factory=notifications)
    enabled: bool = False
    offset: int = 0
    cursor: int = 0
    progress_task_id: str | None = None
    progress_msg_id: int | None = None
    progress_text: str | None = None


def state(store):
    return store.get(State, "settings", False) or State()


class TelegramService:
    def __init__(self, db, access):
        self.db = db
        self.access = access
        token_file = os.getenv("PILOT_BOT_TOKEN_FILE")
        self.token = (
            Path(token_file).read_text(encoding="utf8").strip()
            if token_file
            else os.getenv("PILOT_BOT_TOKEN")
        )
        self.user = int(os.getenv("PILOT_TELEGRAM_USER_ID") or 0)
        self.configured = bool(self.token and self.user > 0)
        if self.configured:
            validate_token(self.token)
        self.connected = False

    def current(self):
        with self.db.transaction() as store:
            return state(store)

    def status(self):
        cfg = self.current()
        enabled = self.configured and cfg.enabled
        return Telegram(
            configured=self.configured,
            enabled=enabled,
            events=cfg.events,
            connected=self.connected and enabled,
        )

    def toggle(self, ctx: CommandContext, data: Toggle):
        def change(store):
            if data.enabled and not self.configured:
                raise Problem("provider_unavailable", 503)
            cfg = state(store)
            if cfg.enabled != data.enabled:
                cfg.enabled = data.enabled
                cfg.cursor = store.latest_event_sequence()
            cfg.events.update(data.events)
            store.save(cfg)
            return Telegram(
                events=cfg.events,
                configured=self.configured,
                enabled=cfg.enabled,
                connected=cfg.enabled and self.connected,
            )

        return self.db.mutate(ctx, data, change)

    async def send_test(self):
        async with Bot(self.token) as bot:
            await bot.send_message(
                self.user,
                "🔔 <b>Colab Pilot · 测试推送成功</b>\n\nTelegram 通知通道连接正常 ✅",
                parse_mode="HTML",
            )

    async def test_push(self, ctx: CommandContext):
        if not self.configured:
            raise Problem("provider_unavailable", 503)
        delivery_id = uuid4().hex
        key = ctx.idempotency_key

        # Reserve before network I/O. Ambiguous deliveries must never be repeated.
        def reserve(store):
            if not state(store).enabled:
                raise Problem()
            return Pending(id=delivery_id)

        receipt = await asyncio.to_thread(self.db.mutate, ctx, None, reserve)
        if isinstance(receipt, dict):
            if receipt.get("ok"):
                return Ack.model_validate(receipt)
            raise Problem()
        try:
            await self.send_test()
        except TelegramRetryAfter as exc:
            problem = Problem("rate_limited", 429)
            problem.retry_after = str(exc.retry_after)
            raise problem from None
        except (TelegramAPIError, TimeoutError):
            raise Problem("provider_unavailable", 503) from None
        ack = Ack(id=delivery_id, ok=True)
        await self.db.run_transaction(
            lambda store: store.update_receipt_response(key, ack), write=True
        )
        return ack

    def _validate_schedule_wait(self, action, arg, at):
        if action in SCHEDULE_COMMANDS and arg:
            _, wait_arg = split_schedule_arg(action, arg)
            if wait_arg:
                try:
                    wait_value(wait_arg, at)
                except ValueError:
                    return wait_hint(), None
        return None

    def process(self, update):
        at = now()
        parsed = parse(update, self.user, at=at)
        with self.db.transaction(True) as store:
            cfg = state(store)
            if not cfg.enabled or update.update_id < cfg.offset:
                return None
            cfg.offset = update.update_id + 1
            store.save(cfg)
            if not parsed:
                return None
            if not self.access or self.access.allow_allocate:
                action, arg, target = parsed
                if action in WAIT_ACTIONS:
                    return adjust_wait(store, action, arg, target, at=at)
                if invalid := self._validate_schedule_wait(action, arg, at):
                    return invalid
            if not self.access:
                try:
                    with store.conn.begin_nested():
                        result, keyboard = mock_command(store, *parsed, at=at)
                    return "[MOCK] " + result, keyboard
                except (Problem, ValidationError) as e:
                    return "[MOCK] " + getattr(e, "code", "invalid_request"), None
        if not self.access.allow_allocate:
            return process_readonly_colab(self.db, self.access, *parsed, at=at)
        return process_live_colab(self.db, self.access, *parsed, at=at)

    def _event_keyboard(self, event):
        if event.type != "task.succeeded":
            return None
        with self.db.transaction() as store:
            session = store.active(Session)
            if session and session.task_id == event.resource_id:
                return buttons(session, allow_deploy=not self.access)
        return None

    async def _send_event(self, bot, event):
        keyboard = await asyncio.to_thread(self._event_keyboard, event)
        await bot.send_message(
            self.user,
            EVENT_LABELS.get(event.type, event.type),
            reply_markup=keyboard,
            parse_mode="HTML",
        )

    async def _update_progress_message(self, bot, prefix, progress):
        prog_tid, prog_mid, prog_text = progress
        task = await self.db.run_transaction(
            lambda store: store.get(Task, prog_tid, False)
        )
        if not task:
            return progress
        text, kb = format_task_progress(task, prefix)
        if text != prog_text:
            with suppress(TelegramAPIError):
                await bot.edit_message_text(
                    text,
                    chat_id=self.user,
                    message_id=prog_mid,
                    reply_markup=kb,
                    parse_mode="HTML",
                )
                prog_text = text
        if task.status in ("succeeded", "failed", "timed_out", "cancelled"):
            return None, None, None
        return prog_tid, prog_mid, prog_text

    async def _dispatch_notification(self, bot, event, cfg, prefix, progress):
        if event.type == "task.started" and cfg.events.get("task.started", False):
            task = await self.db.run_transaction(
                lambda store: store.get(Task, event.resource_id, False)
            )
            if task:
                text, kb = format_task_progress(task, prefix)
                sent = await bot.send_message(
                    self.user, text, reply_markup=kb, parse_mode="HTML"
                )
                return task.id, getattr(sent, "message_id", None), text
            await bot.send_message(
                self.user, EVENT_LABELS["task.started"], parse_mode="HTML"
            )
            return progress
        if (
            progress[0]
            and progress[1]
            and event.resource_id == progress[0]
            and event.type
            in ("task.updated", "task.succeeded", "task.failed", "task.timed_out")
        ):
            progress = await self._update_progress_message(bot, prefix, progress)
            if event.type != "task.updated" and cfg.events.get(event.type, False):
                await self._send_event(bot, event)
            return progress
        if cfg.events.get(event.type, False):
            await self._send_event(bot, event)
        return progress

    @staticmethod
    def _save_notify_cursor(store, expected_cursor, cursor, progress):
        fresh = state(store)
        if fresh.enabled and fresh.cursor == expected_cursor:
            fresh.cursor = cursor
            fresh.progress_task_id, fresh.progress_msg_id, fresh.progress_text = (
                progress
            )
            store.save(fresh)

    async def notify(self, bot):
        cfg = await asyncio.to_thread(self.current)
        if not cfg.enabled:
            return
        latest, events = await asyncio.to_thread(batch, self.db, cfg.cursor)
        if events == []:
            return
        cursor = latest
        prefix = "[Colab]" if self.access else "[模拟]"
        progress = (cfg.progress_task_id, cfg.progress_msg_id, cfg.progress_text)
        for event in events or []:
            progress = await self._dispatch_notification(
                bot, event, cfg, prefix, progress
            )
            cursor = event.sequence
        await self.db.run_transaction(
            lambda store: self._save_notify_cursor(store, cfg.cursor, cursor, progress),
            write=True,
        )

    async def clear_wait(self, bot, ids):
        await asyncio.sleep(5)
        with suppress(TelegramAPIError, TimeoutError):
            await bot.delete_messages(chat_id=self.user, message_ids=ids)

    def reply_keyboard(self):
        return quick_keyboard(
            allow_allocate=not self.access or bool(self.access.allow_allocate)
        )

    async def respond(self, bot, update, result, pending):
        temporary = isinstance(result, WaitUpdated)
        if update.callback_query:
            if temporary:
                await bot.answer_callback_query(
                    update.callback_query.id, text=result.text
                )
                return
            await bot.answer_callback_query(update.callback_query.id)
        markup = (
            result[1] if result[1] is not None or temporary else self.reply_keyboard()
        )
        sent = await bot.send_message(
            self.user, result[0], reply_markup=markup, parse_mode="HTML"
        )
        if (
            not temporary
            and not update.callback_query
            and update.message
            and isinstance(result[1], InlineKeyboardMarkup)
        ):
            parsed_action = parse_text_action(update.message.text or "")
            if parsed_action and parsed_action[0] in ("start", "help"):
                await bot.send_message(
                    self.user,
                    "⌨️ 底部快捷键盘已就绪",
                    reply_markup=self.reply_keyboard(),
                    parse_mode="HTML",
                )
        if temporary:
            msg = update.message
            ids = [msg.message_id, sent.message_id]
            parent = msg.reply_to_message
            if (
                not msg.text.strip().startswith("/")
                and parent
                and parent.from_user
                and parent.from_user.id == bot.id
            ):
                ids.append(parent.message_id)
            job = asyncio.create_task(self.clear_wait(bot, ids))
            pending.add(job)
            job.add_done_callback(pending.discard)

    async def run(self):
        if not self.configured:
            return
        async with Bot(self.token) as bot:
            pending = set()
            with suppress(TelegramAPIError):
                await bot.set_my_commands(BOT_MENU)
            while True:
                cfg = await asyncio.to_thread(self.current)
                if not cfg.enabled:
                    self.connected = False
                    await asyncio.sleep(1)
                    continue
                try:
                    updates = await bot.get_updates(
                        offset=cfg.offset,
                        timeout=3,
                        allowed_updates=["message", "callback_query"],
                    )
                    self.connected = True
                    for update in updates:
                        try:
                            result = await asyncio.to_thread(self.process, update)
                        except Exception:  # noqa: BLE001 - keep polling alive
                            result = ("[Colab] 操作失败，请稍后重试", None)
                        if result:
                            await self.respond(bot, update, result, pending)
                    await self.notify(bot)
                except (TelegramAPIError, TimeoutError) as exc:
                    self.connected = False
                    await asyncio.sleep(
                        exc.retry_after if isinstance(exc, TelegramRetryAfter) else 10
                    )
