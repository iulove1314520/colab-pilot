"""Telegram inbound auth/freshness guard and domain command routing."""

import html
import re
from datetime import timedelta
from math import ceil
from types import SimpleNamespace
from typing import NamedTuple
from uuid import uuid4

from aiogram.types import ForceReply
from pydantic import ValidationError

import auto_schedule
import deployments
import runtime as rt
import storage
from models import AutoScheduleInput, Extend, Log, Schedule, Session, Task, Template
from storage import Problem
from telegram_format import (
    A100_VRAM_TIERS,
    COLAB_LIVE_COMMANDS,
    COLAB_READONLY_COMMANDS,
    COMMANDS,
    DAILY_USAGE,
    GPU_COMMANDS,
    QUEUE_STATES,
    QUICK_KEYBOARD_ACTIONS,
    SCHEDULE_COMMANDS,
    buttons,
    configured_timezone,
    configured_timezone_name,
    deadline_text,
    format_candidate,
    format_daily_card,
    format_daily_summary,
    format_live_status_card,
    select_gpu,
    split_schedule_arg,
    wait_hint,
    wait_value,
    zh_error,
    zh_state,
)


class WaitUpdated(NamedTuple):
    text: str
    markup: None = None


def tg_request(path):
    return SimpleNamespace(
        method="POST",
        url=SimpleNamespace(path=path),
        headers={"idempotency-key": uuid4().hex},
        state=SimpleNamespace(request_id=uuid4().hex),
    )


def parse(update, user):
    if not user:
        return None
    cb = update.callback_query
    msg = cb.message if cb else update.message
    sender = cb.from_user if cb else getattr(msg, "from_user", None)
    if (
        not msg
        or not sender
        or sender.id != user
        or sender.is_bot
        or msg.chat.type != "private"
        or msg.chat.id != user
    ):
        return None
    # Telegram retains the original date when a long-lived progress card is edited.
    queue_button = cb and (cb.data or "").partition(":")[0] in {
        "wait1",
        "wait3",
        "wait_custom",
        "cancel_task",
    }
    if not queue_button and abs((storage.now() - msg.date).total_seconds()) > (
        900 if cb else 120
    ):
        return None
    if cb:
        action, sep, target = (cb.data or "").partition(":")
        if (
            not sep
            or not target
            or action
            not in (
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
        ):
            return None
        if action == "daily_toggle" and target not in ("on", "off"):
            return None
        return action, "", target
    text = (msg.text or "").strip()
    if text in QUICK_KEYBOARD_ACTIONS:
        action, arg = QUICK_KEYBOARD_ACTIONS[text]
        return action, arg, None
    if not text.startswith("/"):
        parent = msg.reply_to_message
        if (
            parent
            and parent.from_user
            and parent.from_user.is_bot
            and abs((storage.now() - parent.date).total_seconds()) <= 300
        ):
            ref = re.search(r"任务 #([0-9a-f]{12})$", parent.text or "")
            if ref:
                return "wait", text, ref[1]
        return None
    action, _, arg = text[1:].partition(" ")
    return action.split("@")[0].lower(), arg.strip(), None


def _valid_template_id(store, template_id):
    if template_id is None:
        return None
    tpl = store.get(Template, template_id, False)
    if not tpl:
        return None
    try:
        deployments.validate(tpl)
    except Problem:
        return None
    return template_id


def handle_daily(store, action, arg, target, *, allow_enable=True):
    at = storage.now()
    current = auto_schedule.load(store)
    if action == "daily" and not arg:
        return format_daily_card(
            auto_schedule.view(current, at), allow_enable=allow_enable
        )
    template_id = _valid_template_id(store, current.template_id)
    tz_name = (
        current.timezone
        if current.updated_at is not None
        else configured_timezone_name()
    )
    if action == "daily_toggle":
        if target not in ("on", "off"):
            return f"⚠️ {html.escape(zh_error('invalid_request'))}", None
        data = AutoScheduleInput(
            enabled=target == "on",
            timezone=tz_name,
            start_time=current.start_time,
            end_time=current.end_time,
            weekdays=current.weekdays,
            policy=current.policy.model_copy(deep=True) if current.policy else None,
            template_id=template_id,
        )
    else:
        raw_parts = arg.strip().split(None, 1)
        low = arg.strip().lower()
        if len(raw_parts) == 2 and raw_parts[0].lower() == "tz":
            tz_arg = raw_parts[1].strip()
            if not (1 <= len(tz_arg) <= 64):
                return f"⚠️ {html.escape(DAILY_USAGE)}", None
            data = AutoScheduleInput(
                enabled=current.enabled,
                timezone=tz_arg,
                start_time=current.start_time,
                end_time=current.end_time,
                weekdays=current.weekdays,
                policy=current.policy.model_copy(deep=True) if current.policy else None,
                template_id=template_id,
            )
        elif low in ("on", "off"):
            data = AutoScheduleInput(
                enabled=low == "on",
                timezone=tz_name,
                start_time=current.start_time,
                end_time=current.end_time,
                weekdays=current.weekdays,
                policy=current.policy.model_copy(deep=True) if current.policy else None,
                template_id=template_id,
            )
        else:
            match = re.fullmatch(
                r"([0-9]{1,2}):([0-9]{2})\s*[-~～–—]\s*([0-9]{1,2}):([0-9]{2})(?:\s+([a-z0-9]+)(?:\s+([a-z0-9]+))?)?",
                low,
            )
            if not match:
                return f"⚠️ {html.escape(DAILY_USAGE)}", None
            sh, sm, eh, em = map(int, match.group(1, 2, 3, 4))
            mode_arg = match.group(5)
            vram_arg = match.group(6)
            if not (
                0 <= sh <= 23 and 0 <= sm <= 59 and 0 <= eh <= 23 and 0 <= em <= 59
            ) or (sh, sm) == (eh, em):
                return f"⚠️ {html.escape(DAILY_USAGE)}", None
            if vram_arg is not None and (
                mode_arg != "a100" or vram_arg not in A100_VRAM_TIERS
            ):
                return f"⚠️ {html.escape(DAILY_USAGE)}", None
            if mode_arg is None:
                policy = (
                    current.policy.model_copy(deep=True) if current.policy else None
                )
            elif mode_arg == "auto":
                policy = None
            elif mode_arg in GPU_COMMANDS:
                policy = store.settings().policy.model_copy(deep=True)
                select_gpu(
                    policy,
                    mode_arg,
                    min_vram_mib=A100_VRAM_TIERS.get(vram_arg),
                )
            else:
                return f"⚠️ {html.escape(DAILY_USAGE)}", None
            data = AutoScheduleInput(
                enabled=True,
                timezone=tz_name,
                start_time=f"{sh:02d}:{sm:02d}",
                end_time=f"{eh:02d}:{em:02d}",
                weekdays=current.weekdays,
                policy=policy,
                template_id=template_id,
            )
    try:
        updated = auto_schedule.save_input(
            store, data, allow_enable=allow_enable, at=at
        )
    except Problem as exc:
        return f"⚠️ {html.escape(zh_error(exc.code))}", None
    return format_daily_card(updated, allow_enable=allow_enable)


def adjust_wait(store, action, arg, target):
    task = store.active(Task)
    at = storage.now()
    if (
        not task
        or (target and target != (task.id[:12] if action == "wait" else task.id))
        or task.deadline <= at
    ):
        return "当前没有可调整的排队任务，或这张卡片已失效。", None
    if task.status not in QUEUE_STATES:
        return "任务正在申请或核对中，请稍后再试。", None
    _, tz_label = configured_timezone()
    if action == "wait_custom" or (action == "wait" and not arg):
        return (
            f"请回复本条消息，输入 08:00 设置截止时刻，或 3h、30m 延长排队（{tz_label}）。\n任务 #{task.id[:12]}",
            ForceReply(force_reply=True, input_field_placeholder="08:00 / 3h / 30m"),
        )
    try:
        seconds, end = wait_value({"wait1": "1h", "wait3": "3h"}.get(action, arg), at)
        deadline = end or task.deadline + timedelta(seconds=seconds)
    except (ValueError, OverflowError):
        return wait_hint(), None
    task.deadline = deadline
    task.policy.max_wait_seconds = ceil((deadline - task.created_at).total_seconds())
    store.transition(task, "task.updated", True)
    return WaitUpdated(f"✅ 排队截止时间已改为 {deadline_text(task)}（{tz_label}）")


def mock_command(store, action, arg, target):
    if action in ("daily", "daily_toggle"):
        return handle_daily(store, action, arg, target, allow_enable=True)
    task = store.active(Task)
    if action == "cancel_task":
        if not task or task.id != target:
            raise Problem()
        return rt.control(store, task.id, "cancel").status, None
    session = store.active(Session)
    if target and (not session or session.id != target):
        raise Problem()
    if action in ("start", "help"):
        _, tz_label = configured_timezone()
        return COMMANDS.format(tz=tz_label), buttons(session)
    if action == "status":
        daily_view = auto_schedule.view(auto_schedule.load(store), storage.now())
        return (
            f"Task: {task.status if task else '-'} | Session: {session.status if session else '-'} | Daily: {html.escape(format_daily_summary(daily_view))}",
            buttons(session),
        )
    if action == "balance":
        return f"{rt.account(store).balance_cu:.3f} CU", None
    if action in SCHEDULE_COMMANDS:
        policy = store.settings().policy.model_copy(deep=True)
        vram_floor, wait_arg = split_schedule_arg(action, arg)
        if action != "auto":
            select_gpu(policy, action, min_vram_mib=vram_floor)
        end = None
        if wait_arg:
            seconds, end = wait_value(wait_arg, storage.now())
            if seconds:
                policy.max_wait_seconds = seconds
        task = rt.schedule(
            store, Schedule(account_id="mock", policy=policy), deadline=end
        )
        return task.status, None
    if action == "cancel" and task:
        return rt.control(store, task.id, "cancel").status, None
    if action == "logs":
        return "\n".join(
            f"{log.at.isoformat()} {log.message}" for log in store.all(Log)[:8]
        ) or "-", None
    if session and action in ("claim", "extend", "stop"):
        body = Extend(minutes=arg or 10) if action == "extend" else None
        result = rt.manage(store, session.id, action, body)
        return result.status, buttons(result) if action != "stop" else None
    if session and action == "deploy":
        item = next((t for t in store.all(Template) if t.is_default), None)
        if not item:
            raise Problem("not_found", 404)
        return deployments.deploy(store, session.id, item.id).status, None
    raise Problem("invalid_request", 422)


def process_readonly_colab(db, access, action, arg, target):
    if action in ("daily", "daily_toggle"):
        if action == "daily" and not arg:
            with db.transaction() as store:
                return format_daily_card(
                    auto_schedule.view(auto_schedule.load(store), storage.now()),
                    allow_enable=False,
                )
        if (action == "daily_toggle" and target == "off") or (
            action == "daily" and arg.strip().lower() == "off"
        ):
            with db.transaction(True) as store:
                return handle_daily(store, action, arg, target, allow_enable=False)
        return "[Colab] 当前为只读模式，禁止开启或修改每日自动开抢", None
    if action in ("help", "start"):
        return "[Colab] " + COLAB_READONLY_COMMANDS, None
    if action not in ("balance", "status"):
        return "[Colab] 当前为只读模式，禁止执行申请或释放操作", None
    try:
        account, _ = access.read()
        if not account:
            return "[Colab] 尚未绑定 Google 账号", None
        with db.transaction() as store:
            daily_view = auto_schedule.view(auto_schedule.load(store), storage.now())
        return (
            f"[Colab] 余额：{account.balance_cu} CU | 消耗速率：{account.rate.cu_per_hour} CU/h | 运行中实例：{account.assignment_count} | 每日开抢：{html.escape(format_daily_summary(daily_view))}",
            None,
        )
    except Problem as e:
        return "[Colab] " + zh_error(e.code), None


def process_live_colab(db, access, action, arg, target):
    if action in ("daily", "daily_toggle"):
        with db.transaction(True) as store:
            return handle_daily(store, action, arg, target, allow_enable=True)
    with db.transaction() as store:
        task = store.active(Task)
        session = store.active(Session)
        daily_view = auto_schedule.view(auto_schedule.load(store), storage.now())
    if action == "cancel_task":
        if not task or (target and task.id != target):
            return "[Colab] " + zh_error("conflict"), None
        done = access.runtime.control(
            tg_request(f"/api/v1/scheduler/tasks/{task.id}/cancel"),
            task.id,
            "cancel",
        )
        return "[Colab] 任务状态：" + zh_state(done.status), None
    if target and (not session or session.id != target):
        return "[Colab] " + zh_error("conflict"), None
    if action in ("help", "start"):
        return (
            COLAB_LIVE_COMMANDS.format(tz=configured_timezone()[1]),
            buttons(session, allow_deploy=False),
        )
    try:
        if action in ("balance", "status"):
            account, _ = access.read()
            if not account:
                return (
                    "🔑 <b>尚未绑定 Google 账号</b>\n请先在 Web 后台完成 OAuth 登录。",
                    None,
                )
            card = format_live_status_card(account, task, session, daily_view)
            return card, buttons(session, allow_deploy=False)
        if action in SCHEDULE_COMMANDS:
            vram_floor, wait_arg = split_schedule_arg(action, arg)
            seconds, end = (
                wait_value(wait_arg, storage.now()) if wait_arg else (None, None)
            )
            account, _ = access.read()
            if not account:
                return "🔑 <b>尚未绑定 Google 账号</b>", None
            with db.transaction() as store:
                policy = store.settings().policy.model_copy(deep=True)
            if action != "auto":
                select_gpu(policy, action, min_vram_mib=vram_floor)
            if seconds:
                policy.max_wait_seconds = seconds
            created = access.runtime.schedule(
                tg_request("/api/v1/scheduler/tasks"),
                Schedule(account_id=account.id, policy=policy),
                deadline=end,
            )
            targets = " → ".join(format_candidate(c) for c in created.policy.priority)
            return (
                f"🚀 <b>已提交抢卡任务</b>\n"
                f"🎯 目标：<code>{html.escape(targets)}</code> · 状态：{zh_state(created.status)}\n🏁 截止：{deadline_text(created)}（{configured_timezone()[1]}）",
                None,
            )
        if action == "cancel" and task:
            done = access.runtime.control(
                tg_request(f"/api/v1/scheduler/tasks/{task.id}/cancel"),
                task.id,
                "cancel",
            )
            return f"🛑 <b>任务状态</b>：{zh_state(done.status)}", None
        if session and action in ("claim", "extend", "stop"):
            body = Extend(minutes=arg or 10) if action == "extend" else None
            res = access.runtime.manage(
                tg_request(f"/api/v1/sessions/{session.id}/{action}"),
                session.id,
                action,
                body,
            )
            extra = ""
            if res.stop_at and action != "stop":
                stop_t = res.stop_at.astimezone(configured_timezone()[0]).strftime(
                    "%H:%M"
                )
                extra = f"\n⏰ 自动停止时间：<code>{stop_t}</code>"
                if res.watchdog == "failed":
                    extra += "\n⚠️ 实例内看门狗未确认更新，可能仍按原时间释放。"
            icon = "🛑" if action == "stop" else "✅"
            return (
                f"{icon} <b>实例状态</b>：{zh_state(res.status)}{extra}",
                buttons(res, allow_deploy=False) if action != "stop" else None,
            )
        return f"⚠️ {html.escape(zh_error('invalid_request'))}", None
    except (Problem, ValidationError) as e:
        return (
            f"⚠️ {html.escape(zh_error(getattr(e, 'code', 'invalid_request')))}",
            None,
        )
