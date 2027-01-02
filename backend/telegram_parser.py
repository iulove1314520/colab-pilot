"""Telegram update validation, command/callback parsing, and schedule argument helpers."""

import re

import primitives
import runtime_common
from models import Candidate
from telegram_copy import A100_VRAM_TIERS, GPU_COMMANDS, QUICK_KEYBOARD_ACTIONS

_CALLBACK_ACTIONS = (
    "claim",
    "stop",
    "extend",
    "deploy",
    "cancel_task",
    "wait1",
    "wait3",
    "wait_custom",
    "daily_toggle",
)
_QUEUE_CALLBACK_ACTIONS = {"wait1", "wait3", "wait_custom", "cancel_task"}


def split_schedule_arg(action, arg):
    text = (arg or "").strip()
    if action == "a100" and text:
        first, _, rest = text.partition(" ")
        tier = A100_VRAM_TIERS.get(first.lower())
        if tier is not None:
            return tier, rest.strip()
    return None, text


def select_gpu(policy, action, *, min_vram_mib=None):
    gpu = GPU_COMMANDS[action]
    candidate = next(
        (item for item in policy.priority if item.gpu == gpu), Candidate(gpu=gpu)
    )
    if min_vram_mib is not None:
        candidate = candidate.model_copy(update={"min_vram_mib": min_vram_mib})
    policy.priority = [candidate]


def wait_value(value, at):
    return runtime_common.parse_wait_value(value, at)


def parse_text_action(text: str) -> tuple[str, str] | None:
    cleaned = (text or "").strip()
    if cleaned in QUICK_KEYBOARD_ACTIONS:
        return QUICK_KEYBOARD_ACTIONS[cleaned]
    if not cleaned.startswith("/"):
        return None
    action, _, arg = cleaned[1:].partition(" ")
    return action.split("@")[0].lower(), arg.strip()


def _is_authorized_sender(msg, sender, user) -> bool:
    if not msg or not sender:
        return False
    if sender.id != user or sender.is_bot:
        return False
    return msg.chat.type == "private" and msg.chat.id == user


def _is_fresh_update(cb, msg, current_time) -> bool:
    # Telegram retains the original date when a long-lived progress card is edited.
    if cb and (cb.data or "").partition(":")[0] in _QUEUE_CALLBACK_ACTIONS:
        return True
    max_age = 900 if cb else 120
    return abs((current_time - msg.date).total_seconds()) <= max_age


def _parse_callback(cb):
    action, sep, target = (cb.data or "").partition(":")
    if not sep or not target or action not in _CALLBACK_ACTIONS:
        return None
    if action == "daily_toggle" and target not in ("on", "off"):
        return None
    return action, "", target


def _parse_reply_wait(msg, text, current_time):
    parent = msg.reply_to_message
    if not parent or not parent.from_user or not parent.from_user.is_bot:
        return None
    if abs((current_time - parent.date).total_seconds()) > 300:
        return None
    ref = re.search(r"任务 #([0-9a-f]{12})$", parent.text or "")
    return ("wait", text, ref[1]) if ref else None


def parse(update, user, *, at=None):
    if not user:
        return None
    cb = update.callback_query
    msg, sender = (
        (cb.message, cb.from_user)
        if cb
        else (update.message, getattr(update.message, "from_user", None))
    )
    if not _is_authorized_sender(msg, sender, user):
        return None
    current_time = at if at is not None else primitives.now()
    if not _is_fresh_update(cb, msg, current_time):
        return None
    if cb:
        return _parse_callback(cb)
    text = (msg.text or "").strip()
    parsed_action = parse_text_action(text)
    if parsed_action is not None:
        return parsed_action[0], parsed_action[1], None
    return _parse_reply_wait(msg, text, current_time)
