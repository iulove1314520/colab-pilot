"""Static Telegram copy, label dictionaries, menu definitions, keyboard rows, and lookup helpers."""

from aiogram.types import BotCommand

import runtime_common
from models import Gpu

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

DEFAULT_TIMEZONE = runtime_common.DEFAULT_WAIT_TIMEZONE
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


def zh_state(value):
    return STATE_LABELS.get(value, value or "无")


def zh_error(code):
    return ERROR_LABELS.get(code, code)


def configured_timezone_name() -> str:
    return runtime_common.resolve_wait_timezone().key


def configured_timezone():
    tz = runtime_common.resolve_wait_timezone()
    label = "台北时间" if tz.key == "Asia/Taipei" else tz.key
    return tz, label


def format_candidate(candidate):
    if candidate.gpu == Gpu.A100:
        if candidate.min_vram_mib >= 80000:
            return "A100 80G"
        if candidate.min_vram_mib > 0:
            return "A100 40G+"
    return candidate.gpu.value


def wait_hint():
    _, label = configured_timezone()
    return f"请输入时长或时刻，例如 3h、30m、08:00（{label}）。时刻已过则按次日计算。"


def deadline_text(task):
    tz, _ = configured_timezone()
    return task.deadline.astimezone(tz).strftime("%m-%d %H:%M:%S")
