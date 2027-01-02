"""Pure Telegram HTML card formatters and keyboard builders."""

import html

from aiogram.types import (
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    KeyboardButton,
    ReplyKeyboardMarkup,
)

from models import Task
from telegram_copy import (
    BUTTON_LABELS,
    LIVE_KEYBOARD_ROWS,
    QUEUE_STATES,
    READONLY_KEYBOARD_ROWS,
    configured_timezone,
    deadline_text,
    format_candidate,
    zh_error,
    zh_state,
)

_PROGRESS_HEADERS = {
    "succeeded": "✅ <b>Colab Pilot · 抢卡成功</b>",
    "failed": "❌ <b>Colab Pilot · 抢卡失败</b>",
    "timed_out": "⌛ <b>Colab Pilot · 排队超时</b>",
    "cancelled": "🛑 <b>Colab Pilot · 已取消排队</b>",
}


def buttons(session, *, allow_deploy=True):
    if not session:
        return None
    actions = (
        ["claim", "stop"]
        if session.status == "unclaimed"
        else (["extend", "deploy", "stop"] if allow_deploy else ["extend", "stop"])
    )
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text=BUTTON_LABELS[name], callback_data=f"{name}:{session.id}"
                )
                for name in actions
            ]
        ]
    )


def quick_keyboard(*, allow_allocate=True):
    rows = LIVE_KEYBOARD_ROWS if allow_allocate else READONLY_KEYBOARD_ROWS
    return ReplyKeyboardMarkup(
        keyboard=[[KeyboardButton(text=label) for label in row] for row in rows],
        resize_keyboard=True,
        is_persistent=True,
        input_field_placeholder="点击快捷按钮或输入指令（如 /auto 23:00）",
    )


def _task_progress_body(task: Task, prefix: str) -> str:
    targets = " → ".join(format_candidate(c) for c in task.policy.priority)
    header = _PROGRESS_HEADERS.get(task.status, "⚡ <b>Colab Pilot · 自动抢卡中</b>")
    if prefix == "[模拟]":
        header = "[模拟] " + header
    gpu_tag = (
        f" · <code>{html.escape(task.current_gpu.value)}</code>"
        if task.current_gpu
        else ""
    )
    lines = [
        header,
        "",
        f"🎯 <b>目标顺位</b>：<code>{html.escape(targets)}</code>",
        f"🔄 <b>当前状态</b>：{zh_state(task.status)}（第 <code>{task.attempts}</code> 次{gpu_tag}）",
    ]
    if task.error:
        lines.append(f"💬 <b>最近反馈</b>：{html.escape(zh_error(task.error))}")
    tz, tz_label = configured_timezone()
    if (
        task.next_attempt_at
        and task.next_attempt_at < task.deadline
        and task.status in ("waiting", "queued")
    ):
        next_t = task.next_attempt_at.astimezone(tz).strftime("%H:%M:%S")
        lines.append(f"⏱ <b>下次重试</b>：<code>{next_t}</code>")
    lines.append(
        f"🏁 <b>截止时间</b>：<code>{deadline_text(task)}</code>（{tz_label}）"
    )
    return "\n".join(lines)


def _task_progress_keyboard(task: Task) -> InlineKeyboardMarkup | None:
    rows = []
    if task.status in QUEUE_STATES:
        rows.append(
            [
                InlineKeyboardButton(text=label, callback_data=f"{action}:{task.id}")
                for action, label in (
                    ("wait1", "+1 小时"),
                    ("wait3", "+3 小时"),
                    ("wait_custom", "自定义截止时间"),
                )
            ]
        )
    if task.status in QUEUE_STATES or task.status in ("requesting", "reconciling"):
        rows.append(
            [
                InlineKeyboardButton(
                    text="🛑 取消排队", callback_data=f"cancel_task:{task.id}"
                )
            ]
        )
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


def format_task_progress(
    task: Task, prefix: str
) -> tuple[str, InlineKeyboardMarkup | None]:
    return _task_progress_body(task, prefix), _task_progress_keyboard(task)


def format_readonly_status(account, daily_summary: str) -> str:
    return (
        f"[Colab] 余额：{account.balance_cu} CU | "
        f"消耗速率：{account.rate.cu_per_hour} CU/h | "
        f"运行中实例：{account.assignment_count} | "
        f"每日开抢：{html.escape(daily_summary)}"
    )


def format_live_status_card(account, task, session, daily_summary: str) -> str:
    rate_val = (
        f"{account.rate.cu_per_hour:.2f} CU/h"
        if account.rate.cu_per_hour is not None
        else "未知"
    )
    task_line = (
        f"{zh_state(task.status)}（<code>{task.current_gpu.value}</code> · 第 {task.attempts} 次）"
        if task and task.current_gpu
        else (zh_state(task.status) if task else "无")
    )
    if session:
        reg = f" · {html.escape(session.region)}" if session.region else ""
        gpu_s = session.gpu.value if session.gpu else "GPU"
        sess_line = f"{zh_state(session.status)}（<code>{gpu_s}</code>{reg}）"
    else:
        sess_line = "无"
    if task:
        task_line += f" · 截止 {deadline_text(task)}（{configured_timezone()[1]}）"
    return (
        "📊 <b>Colab Pilot · 实时概览</b>\n\n"
        f"💰 <b>剩余额度</b>：<code>{account.balance_cu:.2f} CU</code>\n"
        f"🔥 <b>消耗速率</b>：<code>{rate_val}</code>\n"
        f"📋 <b>调度任务</b>：{task_line}\n"
        f"🖥 <b>运行实例</b>：{sess_line}\n"
        f"🗓 <b>每日开抢</b>：{html.escape(daily_summary)}"
    )


def format_task_submitted(task: Task) -> str:
    targets = " → ".join(format_candidate(c) for c in task.policy.priority)
    return (
        f"🚀 <b>已提交抢卡任务</b>\n"
        f"🎯 目标：<code>{html.escape(targets)}</code> · 状态：{zh_state(task.status)}\n"
        f"🏁 截止：{deadline_text(task)}（{configured_timezone()[1]}）"
    )


def format_session_action(session, action: str) -> str:
    extra = ""
    if session.stop_at and action != "stop":
        stop_t = session.stop_at.astimezone(configured_timezone()[0]).strftime("%H:%M")
        extra = f"\n⏰ 自动停止时间：<code>{stop_t}</code>"
        if session.watchdog == "failed":
            extra += "\n⚠️ 实例内看门狗未确认更新，可能仍按原时间释放。"
    icon = "🛑" if action == "stop" else "✅"
    return f"{icon} <b>实例状态</b>：{zh_state(session.status)}{extra}"
