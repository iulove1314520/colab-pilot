"""TelegramService lifecycle, configuration, command orchestration, and long polling."""

import asyncio
import os
from contextlib import suppress
from pathlib import Path
from uuid import uuid4

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError, TelegramRetryAfter
from aiogram.utils.token import validate_token
from pydantic import BaseModel, Field, ValidationError

import telegram_notifications
from models import Ack, Notification, Telegram, Toggle, notifications
from primitives import CommandContext, Problem, now
from telegram_commands import (
    adjust_wait,
    mock_command,
    process_live_colab,
    process_readonly_colab,
)
from telegram_copy import BOT_MENU, SCHEDULE_COMMANDS, WAIT_ACTIONS, wait_hint
from telegram_parser import parse, split_schedule_arg, wait_value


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
        def reserve(_store):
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
                    with store.savepoint():
                        result, keyboard = mock_command(store, *parsed, at=at)
                    return "[MOCK] " + result, keyboard
                except (Problem, ValidationError) as e:
                    return "[MOCK] " + getattr(e, "code", "invalid_request"), None
        if not self.access.allow_allocate:
            return process_readonly_colab(self.db, self.access, *parsed, at=at)
        return process_live_colab(self.db, self.access, *parsed, at=at)

    async def notify(self, bot):
        await telegram_notifications.notify(
            self.db, self.access, self.user, bot, self.current, state
        )

    async def clear_wait(self, bot, ids):
        await telegram_notifications.clear_wait(bot, self.user, ids)

    def reply_keyboard(self):
        return telegram_notifications.reply_keyboard(self.access)

    async def respond(self, bot, update, result, pending):
        await telegram_notifications.respond(
            bot, self.user, self.access, update, result, pending
        )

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
