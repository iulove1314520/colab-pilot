"""Telegram command and callback execution flows (wait, mock, readonly, and live Colab)."""

import html
from typing import NamedTuple

from aiogram.types import ForceReply
from pydantic import ValidationError

import auto_schedule
import deployments
import primitives
import runtime as rt
from models import Extend, Schedule, Session, Task, Template
from primitives import CommandContext, Problem
from runtime_common import adjust_task_wait
from telegram_copy import (
    COLAB_LIVE_COMMANDS,
    COLAB_READONLY_COMMANDS,
    COMMANDS,
    QUEUE_STATES,
    SCHEDULE_COMMANDS,
    configured_timezone,
    deadline_text,
    wait_hint,
    zh_error,
    zh_state,
)
from telegram_daily import format_daily_summary, handle_daily, handle_readonly_daily
from telegram_parser import select_gpu, split_schedule_arg, wait_value
from telegram_views import (
    buttons,
    format_live_status_card,
    format_readonly_status,
    format_session_action,
    format_task_submitted,
)


class WaitUpdated(NamedTuple):
    text: str
    markup: None = None


def adjust_wait(store, action, arg, target, *, at=None):
    task = store.active(Task)
    current_time = at if at is not None else primitives.now()
    if (
        not task
        or (target and target != (task.id[:12] if action == "wait" else task.id))
        or task.deadline <= current_time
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
    raw_value = {"wait1": "1h", "wait3": "3h"}.get(action, arg)
    try:
        updated = adjust_task_wait(store, task, raw_value, at=current_time)
    except Problem as exc:
        if exc.code == "invalid_request":
            return wait_hint(), None
        if exc.code == "timeout":
            return "当前没有可调整的排队任务，或这张卡片已失效。", None
        return "任务正在申请或核对中，请稍后再试。", None
    return WaitUpdated(f"✅ 排队截止时间已改为 {deadline_text(updated)}（{tz_label}）")


def _mock_query_command(store, action, task, session, current_time):
    if action in ("start", "help"):
        _, tz_label = configured_timezone()
        return COMMANDS.format(tz=tz_label), buttons(session)
    if action == "status":
        daily_view = auto_schedule.view(auto_schedule.load(store), current_time)
        task_status = task.status if task else "-"
        session_status = session.status if session else "-"
        summary = html.escape(format_daily_summary(daily_view))
        return (
            f"Task: {task_status} | Session: {session_status} | Daily: {summary}",
            buttons(session),
        )
    if action == "balance":
        return f"{rt.account(store).balance_cu:.3f} CU", None
    if action == "logs":
        text = "\n".join(
            f"{log.at.isoformat()} {log.message}" for log in store.recent_logs(8)
        )
        return text or "-", None
    return None


def _schedule_mock(store, action, arg, current_time):
    policy = store.settings().policy.model_copy(deep=True)
    vram_floor, wait_arg = split_schedule_arg(action, arg)
    if action != "auto":
        select_gpu(policy, action, min_vram_mib=vram_floor)
    end = None
    if wait_arg:
        seconds, end = wait_value(wait_arg, current_time)
        if seconds:
            policy.max_wait_seconds = seconds
    task = rt.schedule(store, Schedule(account_id="mock", policy=policy), deadline=end)
    return task.status, None


def _mock_session_action(store, session, action, arg):
    if action in ("claim", "extend", "stop"):
        body = Extend(minutes=arg or 10) if action == "extend" else None
        result = rt.manage(store, session.id, action, body)
        return result.status, buttons(result) if action != "stop" else None
    if action == "deploy":
        item = next((t for t in store.all(Template) if t.is_default), None)
        if not item:
            raise Problem("not_found", 404)
        return deployments.deploy(store, session.id, item.id).status, None
    return None


def mock_command(store, action, arg, target, *, at=None):
    current_time = at if at is not None else primitives.now()
    if action in ("daily", "daily_toggle"):
        return handle_daily(
            store, action, arg, target, allow_enable=True, at=current_time
        )
    task = store.active(Task)
    if action == "cancel_task":
        if not task or task.id != target:
            raise Problem()
        return rt.control(store, task.id, "cancel").status, None
    session = store.active(Session)
    if target and (not session or session.id != target):
        raise Problem()
    if reply := _mock_query_command(store, action, task, session, current_time):
        return reply
    if action in SCHEDULE_COMMANDS:
        return _schedule_mock(store, action, arg, current_time)
    if action == "cancel" and task:
        return rt.control(store, task.id, "cancel").status, None
    if session and (reply := _mock_session_action(store, session, action, arg)):
        return reply
    raise Problem("invalid_request", 422)


def process_readonly_colab(db, access, action, arg, target, *, at=None):
    current_time = at if at is not None else primitives.now()
    if action in ("daily", "daily_toggle"):
        return handle_readonly_daily(db, action, arg, target, at=current_time)
    if action in ("help", "start"):
        return "[Colab] " + COLAB_READONLY_COMMANDS, None
    if action not in ("balance", "status"):
        return "[Colab] 当前为只读模式，禁止执行申请或释放操作", None
    try:
        account, _ = access.read()
        if not account:
            return "[Colab] 尚未绑定 Google 账号", None
        with db.transaction() as store:
            daily_view = auto_schedule.view(auto_schedule.load(store), current_time)
        return format_readonly_status(account, format_daily_summary(daily_view)), None
    except Problem as e:
        return "[Colab] " + zh_error(e.code), None


def _live_status_reply(access, task, session, daily_view):
    account, _ = access.read()
    if not account:
        return "🔑 <b>尚未绑定 Google 账号</b>\n请先在 Web 后台完成 OAuth 登录。", None
    card = format_live_status_card(
        account, task, session, format_daily_summary(daily_view)
    )
    return card, buttons(session, allow_deploy=False)


def _live_schedule_reply(db, access, action, arg, current_time):
    vram_floor, wait_arg = split_schedule_arg(action, arg)
    seconds, end = wait_value(wait_arg, current_time) if wait_arg else (None, None)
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
        CommandContext.for_internal("/api/v1/scheduler/tasks"),
        Schedule(account_id=account.id, policy=policy),
        deadline=end,
    )
    return format_task_submitted(created), None


def _live_session_reply(access, session, action, arg):
    body = Extend(minutes=arg or 10) if action == "extend" else None
    res = access.runtime.manage(
        CommandContext.for_internal(f"/api/v1/sessions/{session.id}/{action}"),
        session.id,
        action,
        body,
    )
    return (
        format_session_action(res, action),
        buttons(res, allow_deploy=False) if action != "stop" else None,
    )


def _dispatch_live_action(db, access, action, arg, task, session, daily_view, at):
    try:
        if action in ("balance", "status"):
            return _live_status_reply(access, task, session, daily_view)
        if action in SCHEDULE_COMMANDS:
            return _live_schedule_reply(db, access, action, arg, at)
        if action == "cancel" and task:
            done = access.runtime.control(
                CommandContext.for_internal(
                    f"/api/v1/scheduler/tasks/{task.id}/cancel"
                ),
                task.id,
                "cancel",
            )
            return f"🛑 <b>任务状态</b>：{zh_state(done.status)}", None
        if session and action in ("claim", "extend", "stop"):
            return _live_session_reply(access, session, action, arg)
        return f"⚠️ {html.escape(zh_error('invalid_request'))}", None
    except (Problem, ValidationError) as e:
        return (
            f"⚠️ {html.escape(zh_error(getattr(e, 'code', 'invalid_request')))}",
            None,
        )


def process_live_colab(db, access, action, arg, target, *, at=None):
    current_time = at if at is not None else primitives.now()
    if action in ("daily", "daily_toggle"):
        with db.transaction(True) as store:
            return handle_daily(
                store, action, arg, target, allow_enable=True, at=current_time
            )
    with db.transaction() as store:
        task = store.active(Task)
        session = store.active(Session)
        daily_view = auto_schedule.view(auto_schedule.load(store), current_time)
    if action == "cancel_task":
        if not task or (target and task.id != target):
            return "[Colab] " + zh_error("conflict"), None
        try:
            done = access.runtime.control(
                CommandContext.for_internal(
                    f"/api/v1/scheduler/tasks/{task.id}/cancel"
                ),
                task.id,
                "cancel",
            )
        except Problem as e:
            return "[Colab] " + zh_error(e.code), None
        return "[Colab] 任务状态：" + zh_state(done.status), None
    if target and (not session or session.id != target):
        return "[Colab] " + zh_error("conflict"), None
    if action in ("help", "start"):
        return (
            COLAB_LIVE_COMMANDS.format(tz=configured_timezone()[1]),
            buttons(session, allow_deploy=False),
        )
    return _dispatch_live_action(
        db, access, action, arg, task, session, daily_view, current_time
    )
