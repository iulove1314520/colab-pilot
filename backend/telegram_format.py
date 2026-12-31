"""Telegram bot labels, command templates, keyboards, timezone, and card formatting."""

import html
import os
import re
from datetime import timedelta

from aiogram.types import (
    BotCommand,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    KeyboardButton,
    ReplyKeyboardMarkup,
)

from analytics import resolve_timezone
from models import Candidate, Gpu, Task

COMMANDS = (
    "可用指令：\n"
    "/status - 查看当前状态\n"
    "/balance - 查询 CU 余额与费率\n"
    "/t4 /l4 /g4 /h100 /a100 - 申请指定 GPU\n"
    "/auto - 按默认优先级自动申请\n"
    "/daily - 查看或设置每日自动开抢时段（如 /daily 02:00-08:00）\n"
    "/a100 6h · /auto 08:00 · /wait 3h · /wait 21:30（{tz}）\n"
    "/cancel - 取消排队中的申请\n"
    "/extend 10 - 延长运行时间（分钟）\n"
    "/stop - 释放当前实例\n"
    "/deploy - 部署默认模板\n"
    "/logs - 查看最近日志"
)

COLAB_LIVE_COMMANDS = (
    "🚀 <b>Colab Pilot · 指令手册</b>\n\n"
    "<b>📊 状态查询</b>\n"
    "• /status — 实时概览（余额、任务、实例）\n"
    "• /balance — 查询 CU 余额与费率\n\n"
    "<b>⚡ GPU 抢卡</b>\n"
    "• /auto — 按默认顺位自动抢卡\n"
    "• /t4 · /l4 · /g4 · /h100 · /a100 — 指定单卡抢占\n"
    "• /a100 40g · /a100 80g — 指定 A100 40G+ 或 80G 档位\n"
    "• /daily — 每日定时开抢（如 <code>/daily 02:00-08:00</code>）\n"
    "• /a100 6h · /g4 12h · /auto 08:00 — 指定排队时长或截止时刻\n"
    "• /wait 3h — 从原截止时间延长 3 小时\n"
    "• /wait 21:30 — 改到下一次 21:30（{tz}）\n"
    "• /cancel — 取消当前排队\n\n"
    "<b>🖥 实例控制</b>\n"
    "• /extend <code>10</code> — 延长运行时间（分钟）\n"
    "• /stop — 立即释放并停止计费"
)

COLAB_READONLY_COMMANDS = (
    "👀 <b>Colab Pilot · 只读模式</b>\n\n"
    "• /status — 查看账号与运行实例状态\n"
    "• /balance — 查询 CU 余额与实时费率"
)

GPU_COMMANDS = {gpu.value.lower(): gpu.value for gpu in Gpu}
SCHEDULE_COMMANDS = set(GPU_COMMANDS) | {"auto"}
A100_VRAM_TIERS = {"40g": 40000, "40gb": 40000, "80g": 80000, "80gb": 80000}

BOT_MENU = [
    BotCommand(command="status", description="查看当前任务与实例状态"),
    BotCommand(command="balance", description="查询 CU 余额与实时消耗速率"),
    *(
        BotCommand(command=command, description=f"申请 {gpu} GPU")
        for command, gpu in GPU_COMMANDS.items()
    ),
    BotCommand(command="auto", description="按默认优先级自动申请 GPU"),
    BotCommand(
        command="daily",
        description="查看或设置每日自动开抢时段，例如 /daily 02:00-08:00",
    ),
    BotCommand(
        command="wait", description="修改排队截止时间，例如 /wait 3h 或 /wait 08:00"
    ),
    BotCommand(command="cancel", description="取消排队中的 GPU 申请"),
    BotCommand(command="extend", description="延长运行时间（默认 10 分钟）"),
    BotCommand(command="stop", description="立即释放当前实例"),
    BotCommand(command="deploy", description="部署默认应用模板"),
    BotCommand(command="logs", description="查看最近日志"),
    BotCommand(command="help", description="查看指令帮助"),
]

BUTTON_LABELS = {
    "claim": "✅ 接管实例",
    "extend": "⏱ 延长 10 分钟",
    "deploy": "🚀 部署默认模板",
    "stop": "🛑 释放实例",
}

STATE_LABELS = {
    "queued": "排队中",
    "requesting": "申请中",
    "waiting": "退避等待中",
    "paused": "已暂停",
    "reconciling": "状态核对中",
    "succeeded": "已成功",
    "failed": "已失败",
    "timed_out": "已超时",
    "cancelled": "已取消",
    "unclaimed": "待接管",
    "active": "运行中",
    "releasing": "释放中",
    "released": "已释放",
    "unknown": "未知",
}

EVENT_LABELS = {
    "task.started": "⏳ <b>开始申请 GPU</b>",
    "task.succeeded": "🎉 <b>GPU 申请成功！</b>\n请及时点击下方按钮接管，超时将自动释放防扣费",
    "task.timed_out": "⌛ <b>GPU 申请超时</b>\n已达到最大等待时间，自动停止排队",
    "task.failed": "❌ <b>GPU 申请失败</b>\n请检查后台日志或账号状态",
    "deployment.started": "🚀 <b>开始部署应用</b>",
    "deployment.succeeded": "✅ <b>应用部署成功</b>\n服务已就绪，可通过私有端口转发访问",
    "deployment.failed": "❌ <b>应用部署失败</b>",
    "account.low_balance": "⚠️ <b>算力余额不足</b>\n已触及最低余额保护线",
    "account.auth_expired": "🔑 <b>Google 授权已失效</b>\n请打开 Web 后台重新登录",
    "session.stopping": "⚠️ <b>实例即将自动停止</b>\n如需继续使用请点击延长运行时间",
    "session.disconnected": "🔌 <b>实例意外断开</b>\n远端运行时已不可达",
    "session.released": "🛑 <b>实例已释放</b>\n已停止计费",
}

ERROR_LABELS = {
    "conflict": "当前存在冲突状态，请先刷新状态",
    "invalid_request": "无效指令或当前状态不支持该操作",
    "capacity_exhausted": "当前 GPU 资源不足",
    "allocation_uncertain": "申请结果待核对",
    "timeout": "等待超时",
    "low_balance": "CU 余额不足，已触发保护",
    "rate_limited": "请求触发限流，请稍后再试",
    "rate_unknown": "未获取单卡费率，已拦截最大费率限制",
    "rate_exceeded": "超出单次消费或费率上限",
    "auth_expired": "Google 授权已失效，请重新登录",
    "permission_denied": "账号权限不足",
    "ownership_unknown": "非本平台创建的实例，禁止释放或修改",
    "unsupported": "当前模式暂不支持该操作",
    "not_found": "未找到目标资源",
    "provider_unavailable": "远端服务暂不可用，请稍后重试",
    "network_error": "网络超时或请求异常，稍后自动重试",
    "quota_exceeded": "账号配额已用尽",
    "hardware_mismatch": "分配到的显卡不满足显存要求",
}

DEFAULT_TIMEZONE = "Asia/Taipei"
WEEKDAY_NAMES = ("周一", "周二", "周三", "周四", "周五", "周六", "周日")
OUTCOME_LABELS = {
    "triggered": "已触发自动抢卡",
    "skipped_busy": "已有任务或实例，本时段跳过",
    "skipped_readonly": "只读模式跳过",
    "skipped_no_account": "未绑定 Google 账号",
    "skipped_blocked": "安全检查未通过",
    "skipped_error": "临时错误，稍后重试",
}
DAILY_USAGE = (
    "用法：/daily · /daily 02:00-08:00 [auto|t4|l4|g4|h100|a100] · "
    "/daily tz Asia/Taipei · /daily on · /daily off"
)

WAIT_ACTIONS = {"wait", "wait1", "wait3", "wait_custom"}
QUEUE_STATES = {"queued", "waiting", "paused"}

QUICK_KEYBOARD_ACTIONS = {
    "📊 状态": ("status", ""),
    "💰 余额": ("balance", ""),
    "🗓 每日开抢": ("daily", ""),
    "⚡ 自动抢卡": ("auto", ""),
    "🎯 抢 G4": ("g4", ""),
    "🔥 抢 H100": ("h100", ""),
    "💎 A100 40G+": ("a100", "40g"),
    "💎 A100 80G": ("a100", "80g"),
    "💎 抢 A100": ("a100", ""),
    "🛑 取消排队": ("cancel", ""),
    "⏹ 释放实例": ("stop", ""),
    "⏱ 延长10分": ("extend", "10"),
    "📖 帮助": ("help", ""),
}

LIVE_KEYBOARD_ROWS = (
    ("📊 状态", "💰 余额", "🗓 每日开抢"),
    ("⚡ 自动抢卡", "🎯 抢 G4", "🔥 抢 H100"),
    ("💎 A100 40G+", "💎 A100 80G", "🛑 取消排队"),
    ("⏱ 延长10分", "⏹ 释放实例", "📖 帮助"),
)

READONLY_KEYBOARD_ROWS = (("📊 状态", "💰 余额", "📖 帮助"),)


def split_schedule_arg(action, arg):
    text = (arg or "").strip()
    if action == "a100" and text:
        first, _, rest = text.partition(" ")
        tier = A100_VRAM_TIERS.get(first.lower())
        if tier is not None:
            return tier, rest.strip()
    return None, text


def format_candidate(candidate):
    if candidate.gpu == Gpu.A100:
        if candidate.min_vram_mib >= 80000:
            return "A100 80G"
        if candidate.min_vram_mib > 0:
            return "A100 40G+"
    return candidate.gpu.value


def select_gpu(policy, action, *, min_vram_mib=None):
    gpu = GPU_COMMANDS[action]
    candidate = next(
        (item for item in policy.priority if item.gpu == gpu), Candidate(gpu=gpu)
    )
    if min_vram_mib is not None:
        candidate = candidate.model_copy(update={"min_vram_mib": min_vram_mib})
    policy.priority = [candidate]


def zh_state(value):
    return STATE_LABELS.get(value, value or "无")


def zh_error(code):
    return ERROR_LABELS.get(code, code)


def configured_timezone_name() -> str:
    name = (os.getenv("PILOT_TIMEZONE") or DEFAULT_TIMEZONE).strip() or DEFAULT_TIMEZONE
    try:
        resolve_timezone(name)
    except ValueError:
        return DEFAULT_TIMEZONE
    return name


def configured_timezone():
    name = configured_timezone_name()
    tz = resolve_timezone(name)
    label = "台北时间" if name == "Asia/Taipei" else name
    return tz, label


def _daily_tz(name):
    try:
        tz = resolve_timezone(name)
    except ValueError:
        name = DEFAULT_TIMEZONE
        tz = resolve_timezone(DEFAULT_TIMEZONE)
    label = "台北时间" if name == "Asia/Taipei" else name
    return tz, label


def format_weekdays(weekdays):
    days = sorted(set(weekdays))
    if days == [1, 2, 3, 4, 5, 6, 7]:
        return "每天"
    if days == [1, 2, 3, 4, 5]:
        return "工作日"
    if days == [6, 7]:
        return "周末"
    return "、".join(WEEKDAY_NAMES[d - 1] for d in days)


def daily_buttons(enabled, *, allow_enable=True):
    if enabled:
        return InlineKeyboardMarkup(
            inline_keyboard=[
                [
                    InlineKeyboardButton(
                        text="⏸ 关闭每日自动开抢", callback_data="daily_toggle:off"
                    )
                ]
            ]
        )
    if not allow_enable:
        return None
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="▶️ 开启每日自动开抢", callback_data="daily_toggle:on"
                )
            ]
        ]
    )


def _daily_targets(view):
    if view.policy and view.policy.priority:
        return " → ".join(format_candidate(c) for c in view.policy.priority)
    return "默认顺位"


def format_daily_card(view, *, allow_enable=True):
    tz, tz_label = _daily_tz(view.timezone)
    status = "✅ 已开启" if view.enabled else "⏸ 已关闭"
    if view.enabled and view.active_now:
        status += "（当前在时段内）"
    lines = [
        "🗓 <b>Colab Pilot · 每日自动开抢</b>",
        "",
        f"🔘 <b>开关状态</b>：{status}",
        f"🕒 <b>时段规则</b>：<code>{html.escape(view.start_time)}–{html.escape(view.end_time)}</code>（{html.escape(tz_label)} · {html.escape(format_weekdays(view.weekdays))}）",
        f"🎯 <b>目标策略</b>：<code>{html.escape(_daily_targets(view))}</code>",
    ]
    if view.enabled and view.current_window_start and view.current_window_end:
        cur_s = view.current_window_start.astimezone(tz).strftime("%m-%d %H:%M")
        cur_e = view.current_window_end.astimezone(tz).strftime("%m-%d %H:%M")
        lines.append(f"⏳ <b>当前时段</b>：<code>{cur_s} – {cur_e}</code>")
    elif view.enabled and view.next_window_start and view.next_window_end:
        nxt_s = view.next_window_start.astimezone(tz).strftime("%m-%d %H:%M")
        nxt_e = view.next_window_end.astimezone(tz).strftime("%m-%d %H:%M")
        lines.append(f"⏭ <b>下次时段</b>：<code>{nxt_s} – {nxt_e}</code>")
    if view.last_outcome:
        outcome = OUTCOME_LABELS.get(view.last_outcome, view.last_outcome)
        extra = f"（{zh_error(view.last_error)}）" if view.last_error else ""
        lines.append(f"📝 <b>上次结果</b>：{html.escape(outcome + extra)}")
    if allow_enable:
        lines.extend(
            [
                "",
                "用法：<code>/daily 02:00-08:00</code> · <code>/daily 23:00-07:00 g4</code> · <code>/daily tz Asia/Taipei</code> · <code>/daily off</code> · <code>/daily on</code>",
            ]
        )
    else:
        lines.extend(["", "当前为只读模式，仅支持查看或关闭。"])
    return "\n".join(lines), daily_buttons(view.enabled, allow_enable=allow_enable)


def format_daily_summary(view):
    if not view.enabled:
        return "未开启"
    tz, tz_label = _daily_tz(view.timezone)
    base = f"{view.start_time}–{view.end_time}（{tz_label}）"
    if view.active_now:
        return base + " · 时段内"
    if view.next_window_start:
        nxt = view.next_window_start.astimezone(tz).strftime("%m-%d %H:%M")
        return f"{base} · 下次 {nxt}"
    return base


def wait_hint():
    _, label = configured_timezone()
    return f"请输入时长或时刻，例如 3h、30m、08:00（{label}）。时刻已过则按次日计算。"


def deadline_text(task):
    tz, _ = configured_timezone()
    return task.deadline.astimezone(tz).strftime("%m-%d %H:%M:%S")


def wait_value(value, at):
    value = value.strip().lower()
    if re.fullmatch(r"(?:[01]?[0-9]|2[0-3]):[0-5][0-9]", value):
        hour, minute = map(int, value.split(":"))
        tz, _ = configured_timezone()
        local = at.astimezone(tz)
        end = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if end <= local:
            end += timedelta(days=1)
        return None, end.astimezone(at.tzinfo)
    match = re.fullmatch(r"([0-9]{1,8})(h|m)", value)
    if not match or not int(match[1]):
        raise ValueError()
    seconds = int(match[1]) * (3600 if match[2] == "h" else 60)
    return seconds, None


def format_task_progress(
    task: Task, prefix: str
) -> tuple[str, InlineKeyboardMarkup | None]:
    targets = " → ".join(format_candidate(c) for c in task.policy.priority)
    header_map = {
        "succeeded": "✅ <b>Colab Pilot · 抢卡成功</b>",
        "failed": "❌ <b>Colab Pilot · 抢卡失败</b>",
        "timed_out": "⌛ <b>Colab Pilot · 排队超时</b>",
        "cancelled": "🛑 <b>Colab Pilot · 已取消排队</b>",
    }
    header = header_map.get(task.status, "⚡ <b>Colab Pilot · 自动抢卡中</b>")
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
    kb = InlineKeyboardMarkup(inline_keyboard=rows) if rows else None
    return "\n".join(lines), kb


def format_live_status_card(account, task, session, daily_view):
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
        f"🗓 <b>每日开抢</b>：{html.escape(format_daily_summary(daily_view))}"
    )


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
