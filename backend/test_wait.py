from datetime import UTC, datetime, timedelta

import pytest
from aiogram.types import ForceReply

from models import Gpu, Task
from telegram_copy import BOT_MENU
from telegram_parser import wait_value
from telegram_views import format_task_progress
from test_colab_live import fake_live_google, live_alloc_client
from test_integrations import authorize, message
from test_runtime import client, send


def enable(c):
    send(c, "/api/v1/telegram", {"enabled": True}, method="PUT")
    return c.app.state.bot


def active(c):
    with c.app.state.db.transaction() as store:
        return store.active(Task)


@pytest.fixture
def config(monkeypatch):
    monkeypatch.delenv("PILOT_BOT_TOKEN_FILE", raising=False)
    monkeypatch.setenv("PILOT_BOT_TOKEN", "123:fake")
    monkeypatch.setenv("PILOT_TELEGRAM_USER_ID", "123")


def test_rollover(monkeypatch):
    import runtime_common

    monkeypatch.setattr(
        runtime_common, "_default_timezone", runtime_common.DEFAULT_WAIT_TIMEZONE
    )
    at = datetime(2026, 12, 31, 15, 59, tzinfo=UTC)
    assert wait_value("08:00", at)[1] == datetime(2027, 1, 1, tzinfo=UTC)
    assert wait_value("23:59", at)[1] == at + timedelta(days=1)
    assert wait_value("30m", at)[0] == 1800

    runtime_common.configure_timezone("America/New_York")
    # 2026-12-31 15:59 UTC is 10:59 EST; next 12:00 EST is 17:00 UTC same day
    assert wait_value("12:00", at)[1] == datetime(2026, 12, 31, 17, 0, tzinfo=UTC)
    runtime_common.configure_timezone(None)
    assert wait_value("08:00", at)[1] == datetime(2027, 1, 1, tzinfo=UTC)


@pytest.mark.parametrize(
    "bad_tz",
    ["invalid/zone", "/etc/passwd", "../Asia/Taipei", "   "],
)
def test_invalid_pilot_timezone_rejected_at_startup(monkeypatch, bad_tz):
    import runtime_common
    import telegram_copy
    from config import PilotConfig

    with pytest.raises(ValueError, match="PILOT_TIMEZONE"):
        PilotConfig.from_env({"PILOT_TOKEN": "a1b2c3d4" * 4, "PILOT_TIMEZONE": bad_tz})

    monkeypatch.setattr(
        runtime_common, "_default_timezone", runtime_common.DEFAULT_WAIT_TIMEZONE
    )
    tz_rc = runtime_common.resolve_wait_timezone()
    tz_tv, label_tv = telegram_copy.configured_timezone()
    assert tz_rc.key == runtime_common.DEFAULT_WAIT_TIMEZONE == "Asia/Taipei"
    assert telegram_copy.DEFAULT_TIMEZONE == runtime_common.DEFAULT_WAIT_TIMEZONE
    assert telegram_copy.configured_timezone_name() == tz_rc.key
    assert tz_tv == tz_rc
    assert label_tv == "台北时间"


@pytest.mark.parametrize("bad_tz", ["Bad/Zone", "/etc/passwd", "../Asia/Taipei", "   "])
def test_explicit_invalid_timezone_raises_problem(bad_tz):
    import runtime_common
    from primitives import Problem

    with pytest.raises(Problem) as exc_info:
        runtime_common.resolve_wait_timezone(bad_tz)
    assert exc_info.value.code == "invalid_request"
    assert exc_info.value.status == 422


def test_buttons_and_resume(tmp_path, config):
    with client(tmp_path) as c:
        bot = enable(c)
        bot.process(message(1, "/g4 12h"))
        t = active(c)
        assert t.deadline - t.created_at == timedelta(hours=12)
        text, kb = format_task_progress(t, "[模拟]")
        assert "台北" in text
        row = kb.inline_keyboard[0]
        for i in [0, 1]:
            update = message(2 + i, "", age=7200, callback=row[i].callback_data)
            bot.process(update)
            assert bot.process(update) is None
        assert active(c).deadline == t.deadline + timedelta(hours=4)
        bot.process(message(4, "/wait 3h"))
        assert active(c).deadline == t.deadline + timedelta(hours=7)
        prompt, markup = bot.process(message(5, "", callback=row[2].callback_data))
        assert isinstance(markup, ForceReply)
        reply = message(6, "08:00")
        parent = message(5, prompt).message
        parent = parent.model_copy(
            update={"from_user": parent.from_user.model_copy(update={"is_bot": True})}
        )
        reply = reply.model_copy(
            update={
                "message": reply.message.model_copy(update={"reply_to_message": parent})
            }
        )
        bot.process(reply)
        final = active(c)
        assert (
            final.deadline.hour == final.deadline.minute == final.deadline.second == 0
        )
        assert final.next_attempt_at == t.next_attempt_at
        bot.process(message(7, "", callback="wait1:other"))
        assert active(c).deadline == final.deadline
    with client(tmp_path) as c:
        assert active(c).deadline == final.deadline


@pytest.mark.parametrize("gpu", list(Gpu))
def test_gpu_command(tmp_path, monkeypatch, config, gpu):
    fake = fake_live_google(monkeypatch)
    with live_alloc_client(tmp_path, monkeypatch) as c:
        authorize(c)
        bot = enable(c)
        assert gpu.value.lower() in {item.command for item in BOT_MENU}
        bot.process(message(1, f"/{gpu.value} 0m"))
        assert not active(c)
        bot.process(message(2, f"/{gpu.value} 30m"))
        task = active(c)
        assert [choice.gpu for choice in task.policy.priority] == [gpu]
        assert task.policy.max_wait_seconds == 1800
        assert fake["assigned"] == []


def test_live_path(tmp_path, monkeypatch, config):
    fake = fake_live_google(monkeypatch)
    with live_alloc_client(tmp_path, monkeypatch) as c:
        authorize(c)
        bot = enable(c)
        for i, arg in enumerate(["25:00", "0h", "3", "-3m", "1h typo"], 1):
            bot.process(message(i, "/auto " + arg))
            assert not active(c)
        bot.process(message(6, "/a100 6h"))
        task = active(c)
        assert task.deadline - task.created_at == timedelta(hours=6)
        bot.process(message(7, "/wait 3h"))
        assert active(c).deadline == task.deadline + timedelta(hours=3)
        bot.process(message(8, "/cancel"))
        bot.process(message(9, "/auto 08:00"))
        assert (
            active(c).deadline.hour
            == active(c).deadline.minute
            == active(c).deadline.second
            == 0
        )
        assert fake["assigned"] == []


def test_clear_wait_messages(tmp_path, config, monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    async def exercise(service):
        api = SimpleNamespace(
            send_message=AsyncMock(return_value=SimpleNamespace(message_id=42)),
            answer_callback_query=AsyncMock(),
            delete_messages=AsyncMock(),
        )
        pending = set()
        update = message(2, "/wait 12:00")
        await service.respond(api, update, service.process(update), pending)
        await asyncio.gather(*pending)
        api.delete_messages.assert_awaited_once_with(chat_id=123, message_ids=[2, 42])
        task = active(c)
        click = message(3, "", callback=f"wait1:{task.id}")
        await service.respond(api, click, service.process(click), pending)
        api.answer_callback_query.assert_awaited_once()
        api.send_message.assert_awaited_once()
        bad = message(4, "/wait 26:00")
        await service.respond(api, bad, service.process(bad), pending)
        assert not pending
        assert api.send_message.await_count == 2

    with client(tmp_path) as c:
        service = enable(c)
        service.process(message(1, "/g4"))
        monkeypatch.setattr("telegram_notifications.asyncio.sleep", AsyncMock())
        asyncio.run(exercise(service))


def test_web_adjust_wait_mock_and_idempotency(tmp_path):
    with client(tmp_path) as c:
        created = send(c, "/api/v1/scheduler/tasks", {"account_id": "mock"})
        task_id = created["id"]
        initial_deadline = datetime.fromisoformat(created["deadline"])
        initial_max_wait = created["policy"]["max_wait_seconds"]

        # Requires Idempotency-Key
        missing = c.post(
            f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
            json={"value": "1h"},
        )
        assert missing.status_code == 400
        assert missing.json()["code"] == "invalid_request"

        # Relative duration addition + idempotent replay
        idem = "adjust-wait-idem-key-0001"
        body1 = send(
            c,
            f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
            {"value": "1h"},
            key=idem,
        )
        assert datetime.fromisoformat(
            body1["deadline"]
        ) == initial_deadline + timedelta(hours=1)
        assert body1["policy"]["max_wait_seconds"] == initial_max_wait + 3600

        body2 = send(
            c,
            f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
            {"value": "1h"},
            key=idem,
        )
        assert body2["deadline"] == body1["deadline"]

        # Verify task.updated event emitted
        with c.app.state.db.transaction() as store:
            events = store.events_after(0)
        assert any(
            e.type == "task.updated" and e.resource_id == task_id for e in events
        )

        # Explicit target clock time with explicit timezone
        r_clock = send(
            c,
            f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
            {"value": "08:00", "timezone": "UTC"},
        )
        clock_deadline = datetime.fromisoformat(r_clock["deadline"])
        assert clock_deadline.hour == 8 and clock_deadline.minute == 0

        # Works while paused
        send(c, f"/api/v1/scheduler/tasks/{task_id}/pause")
        r_paused = send(
            c,
            f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
            {"value": "30m"},
        )
        assert datetime.fromisoformat(
            r_paused["deadline"]
        ) == clock_deadline + timedelta(minutes=30)

        # Rejects invalid values and invalid timezone
        for bad in [
            {"value": "0h"},
            {"value": "-3m"},
            {"value": "25:00"},
            {"value": "abc"},
            {"value": "08:00", "timezone": "Bad/Zone"},
        ]:
            err = send(
                c,
                f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
                bad,
                status=422,
            )
            assert err["code"] == "invalid_request"


def test_web_adjust_wait_rejects_inflight_expired_and_terminal_tasks(tmp_path):
    with client(tmp_path) as c:
        created = send(c, "/api/v1/scheduler/tasks", {"account_id": "mock"})
        task_id = created["id"]

        for blocked_status in ("requesting", "reconciling"):
            with c.app.state.db.transaction(True) as store:
                task = store.get(Task, task_id)
                task.status = blocked_status
                store.save(task, True)
            err = send(
                c,
                f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
                {"value": "1h"},
                status=409,
            )
            assert err["code"] == "conflict"

        # Expired task rejected with timeout
        with c.app.state.db.transaction(True) as store:
            task = store.get(Task, task_id)
            task.status = "waiting"
            task.deadline = task.created_at - timedelta(minutes=1)
            store.save(task, True)
        expired = send(
            c,
            f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
            {"value": "1h"},
            status=409,
        )
        assert expired["code"] == "timeout"

        # Restore deadline, cancel, then verify terminal task is rejected
        with c.app.state.db.transaction(True) as store:
            task = store.get(Task, task_id)
            task.deadline = datetime.now(UTC) + timedelta(hours=1)
            store.save(task, True)
        send(c, f"/api/v1/scheduler/tasks/{task_id}/cancel")
        terminal = send(
            c,
            f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
            {"value": "1h"},
            status=409,
        )
        assert terminal["code"] == "conflict"


def test_web_adjust_wait_live_and_readonly_guard(tmp_path, monkeypatch):
    fake_live_google(monkeypatch)
    with live_alloc_client(tmp_path, monkeypatch) as c:
        account_id = authorize(c)
        created = send(c, "/api/v1/scheduler/tasks", {"account_id": account_id})
        task_id = created["id"]
        initial_deadline = datetime.fromisoformat(created["deadline"])
        res = send(
            c,
            f"/api/v1/scheduler/tasks/{task_id}/adjust-wait",
            {"value": "3h"},
        )
        assert datetime.fromisoformat(res["deadline"]) == initial_deadline + timedelta(
            hours=3
        )

    # Read-only mode (allow_allocate = False) must return 501 unsupported
    from cryptography.fernet import Fernet
    from fastapi.testclient import TestClient

    from main import create_app

    key = tmp_path / "ro.key"
    key.write_bytes(Fernet.generate_key())
    monkeypatch.setenv("PILOT_KEY_FILE", str(key))
    monkeypatch.delenv("PILOT_COLAB_ALLOW_ALLOCATE", raising=False)
    ro_token = "a1b2c3d4" * 4
    app = create_app(ro_token, mode="colab", data_dir=tmp_path / "ro", run_worker=False)
    with TestClient(app, headers={"Authorization": "Bearer " + ro_token}) as ro:
        err = send(
            ro,
            "/api/v1/scheduler/tasks/demo/adjust-wait",
            {"value": "1h"},
            status=501,
        )
        assert err["code"] == "unsupported"
