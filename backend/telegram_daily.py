"""Telegram /daily and daily_toggle UI formatting, parsing, and persistence flow."""

import html
import re

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

import auto_schedule
import deployments
import primitives
from analytics import resolve_timezone
from models import AutoScheduleInput, Template
from primitives import Problem
from telegram_copy import (
    A100_VRAM_TIERS,
    DEFAULT_TIMEZONE,
    GPU_COMMANDS,
    configured_timezone_name,
    format_candidate,
    zh_error,
)
from telegram_parser import select_gpu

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


_UNSET = object()


def _daily_input(
    current,
    *,
    timezone,
    template_id,
    enabled=None,
    start_time=None,
    end_time=None,
    policy=_UNSET,
):
    resolved_policy = (
        current.policy.model_copy(deep=True)
        if policy is _UNSET and current.policy
        else None
        if policy is _UNSET
        else policy
    )
    return AutoScheduleInput(
        enabled=current.enabled if enabled is None else enabled,
        timezone=timezone,
        start_time=current.start_time if start_time is None else start_time,
        end_time=current.end_time if end_time is None else end_time,
        weekdays=current.weekdays,
        policy=resolved_policy,
        template_id=template_id,
    )


def _parse_daily_schedule(store, current, low, tz_name, template_id):
    usage_error = f"⚠️ {html.escape(DAILY_USAGE)}"
    match = re.fullmatch(
        r"([0-9]{1,2}):([0-9]{2})\s*[-~～–—]\s*([0-9]{1,2}):([0-9]{2})(?:\s+([a-z0-9]+)(?:\s+([a-z0-9]+))?)?",
        low,
    )
    if not match:
        return None, usage_error
    sh, sm, eh, em = map(int, match.group(1, 2, 3, 4))
    mode_arg, vram_arg = match.group(5), match.group(6)
    if not (0 <= sh <= 23 and 0 <= sm <= 59 and 0 <= eh <= 23 and 0 <= em <= 59) or (
        sh,
        sm,
    ) == (eh, em):
        return None, usage_error
    if vram_arg is not None and (mode_arg != "a100" or vram_arg not in A100_VRAM_TIERS):
        return None, usage_error
    if mode_arg is None:
        policy = _UNSET
    elif mode_arg == "auto":
        policy = None
    elif mode_arg in GPU_COMMANDS:
        policy = store.settings().policy.model_copy(deep=True)
        select_gpu(policy, mode_arg, min_vram_mib=A100_VRAM_TIERS.get(vram_arg))
    else:
        return None, usage_error
    data = _daily_input(
        current,
        timezone=tz_name,
        template_id=template_id,
        enabled=True,
        start_time=f"{sh:02d}:{sm:02d}",
        end_time=f"{eh:02d}:{em:02d}",
        policy=policy,
    )
    return data, None


def _parse_daily_input(store, current, action, arg, target, tz_name, template_id):
    if action == "daily_toggle":
        if target not in ("on", "off"):
            return None, f"⚠️ {html.escape(zh_error('invalid_request'))}"
        return (
            _daily_input(
                current,
                timezone=tz_name,
                template_id=template_id,
                enabled=target == "on",
            ),
            None,
        )
    raw_parts = arg.strip().split(None, 1)
    low = arg.strip().lower()
    if len(raw_parts) == 2 and raw_parts[0].lower() == "tz":
        tz_arg = raw_parts[1].strip()
        if not (1 <= len(tz_arg) <= 64):
            return None, f"⚠️ {html.escape(DAILY_USAGE)}"
        return _daily_input(current, timezone=tz_arg, template_id=template_id), None
    if low in ("on", "off"):
        return (
            _daily_input(
                current,
                timezone=tz_name,
                template_id=template_id,
                enabled=low == "on",
            ),
            None,
        )
    return _parse_daily_schedule(store, current, low, tz_name, template_id)


def handle_daily(store, action, arg, target, *, allow_enable=True, at=None):
    current_time = at if at is not None else primitives.now()
    current = auto_schedule.load(store)
    if action == "daily" and not arg:
        return format_daily_card(
            auto_schedule.view(current, current_time), allow_enable=allow_enable
        )
    template_id = _valid_template_id(store, current.template_id)
    tz_name = (
        current.timezone
        if current.updated_at is not None
        else configured_timezone_name()
    )
    data, error = _parse_daily_input(
        store, current, action, arg, target, tz_name, template_id
    )
    if error:
        return error, None
    try:
        updated = auto_schedule.save_input(
            store, data, allow_enable=allow_enable, at=current_time
        )
    except Problem as exc:
        return f"⚠️ {html.escape(zh_error(exc.code))}", None
    return format_daily_card(updated, allow_enable=allow_enable)


def handle_readonly_daily(db, action, arg, target, *, at=None):
    current_time = at if at is not None else primitives.now()
    if action == "daily" and not arg:
        with db.transaction() as store:
            return format_daily_card(
                auto_schedule.view(auto_schedule.load(store), current_time),
                allow_enable=False,
            )
    if (action == "daily_toggle" and target == "off") or (
        action == "daily" and arg.strip().lower() == "off"
    ):
        with db.transaction(True) as store:
            return handle_daily(
                store, action, arg, target, allow_enable=False, at=current_time
            )
    return "[Colab] 当前为只读模式，禁止开启或修改每日自动开抢", None
