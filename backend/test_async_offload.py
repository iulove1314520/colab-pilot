"""Regression, unit, and AST tests for async I/O thread-offloading and auth short-circuiting."""

import ast
import asyncio
import threading
import time
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

from fastapi import FastAPI
from fastapi.testclient import TestClient

import app_routes
import http_security
import primitives
import stream
import telemetry
from auth_schemas import COOKIE_NAME, PUBLIC_AUTH_PATHS
from colab_allocation import ColabAllocator
from colab_auto_schedule import ColabAutoScheduler
from colab_hardware import ColabHardwareVerifier
from colab_lease import ColabLeaseManager
from colab_transport import OwnedEndpoint
from database import Database
from models import Account, Gpu, Metrics, Rate, Session, Settings, Task
from primitives import Problem
from telegram_bot import State, TelegramService
from web_auth import WebAuth

BACKEND_DIR = Path(__file__).resolve().parent
AFFECTED_MODULES = (
    "colab_lease.py",
    "colab_allocation.py",
    "colab_hardware.py",
    "colab_reconcile.py",
    "colab_auto_schedule.py",
    "telegram_bot.py",
    "telegram_notifications.py",
    "http_security.py",
    "stream.py",
    "app_routes.py",
)

FORBIDDEN_DIRECT_CALLS = {
    "transaction",
    "verify_cookie",
    "enrich",
    "_handle_missing_session",
    "_reconcile_live_session",
    "_handle_dispatch_read_error",
    "_prepare_dispatch",
    "complete_attempt",
    "_reconcile_error",
    "_defer_hardware",
    "handle_colab_error",
    "_record_read_error",
    "alert",
    "_event_keyboard",
}


def _call_name(node: ast.Call) -> str | None:
    if isinstance(node.func, ast.Attribute):
        return node.func.attr
    if isinstance(node.func, ast.Name):
        return node.func.id
    return None


def _is_enrich_dashboard_call(node: ast.Call) -> bool:
    if _call_name(node) != "assemble_dashboard":
        return False
    return any(
        kw.arg == "enrich_telemetry"
        and isinstance(kw.value, ast.Constant)
        and kw.value.value is True
        for kw in node.keywords
    )


def _find_blocking_calls_in_async(source: str, filename: str) -> list[str]:
    tree = ast.parse(source, filename=filename)
    violations: list[str] = []

    def _scan_body(nodes: list[ast.AST], fn_name: str) -> None:
        stack = list(nodes)
        while stack:
            node = stack.pop()
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                continue
            if isinstance(node, ast.Call):
                name = _call_name(node)
                if name in FORBIDDEN_DIRECT_CALLS:
                    violations.append(
                        f"{filename}:{node.lineno} ({fn_name}) calls {name}()"
                    )
                elif _is_enrich_dashboard_call(node):
                    violations.append(
                        f"{filename}:{node.lineno} ({fn_name}) calls assemble_dashboard(enrich_telemetry=True)"
                    )
            stack.extend(ast.iter_child_nodes(node))

    for node in ast.walk(tree):
        if isinstance(node, ast.AsyncFunctionDef):
            _scan_body(node.body, node.name)
    return violations


def test_no_unoffloaded_blocking_calls_in_affected_async_modules():
    violations: list[str] = []
    for filename in AFFECTED_MODULES:
        path = BACKEND_DIR / filename
        source = path.read_text(encoding="utf-8")
        violations.extend(_find_blocking_calls_in_async(source, filename))
    assert not violations, (
        "Direct blocking DB/auth/telemetry calls found inside async coroutines:\n  - "
        + "\n  - ".join(violations)
    )


def test_ast_guardrail_catches_synthetic_blocking_async_calls():
    bad_source = (
        "async def bad(self, req):\n"
        "    with self.db.transaction(True) as store:\n"
        "        store.save(req)\n"
        "    self.auth.verify_cookie(req)\n"
        "    telemetry.enrich(req)\n"
        "    assemble_dashboard(health=req, enrich_telemetry=True)\n"
    )
    violations = _find_blocking_calls_in_async(bad_source, "synthetic.py")
    assert len(violations) == 4

    good_source = (
        "async def good(self, req):\n"
        "    await self.db.run_transaction(lambda store: store.save(req), write=True)\n"
        "    await asyncio.to_thread(self.auth.verify_cookie, req)\n"
        "    await asyncio.to_thread(self._prepare_dispatch, req)\n"
    )
    assert _find_blocking_calls_in_async(good_source, "synthetic.py") == []


def test_http_security_short_circuits_and_offloads_verify_cookie():
    loop_thread_id: int | None = None
    verify_threads: list[int] = []

    class RecordingAuth:
        origin = "https://pilot.example"

        def verify_cookie(self, raw):
            verify_threads.append(threading.get_ident())
            return raw == "valid-cookie"

    app = FastAPI()
    auth = RecordingAuth()
    http_security.register(app, secret="top-secret-token", auth_svc=auth)

    @app.get("/api/v1/protected")
    async def protected():
        nonlocal loop_thread_id
        loop_thread_id = threading.get_ident()
        return {"ok": True}

    @app.get("/api/v1/auth/session")
    async def auth_session():
        return {"public": True}

    @app.post("/api/v1/mutate")
    async def mutate():
        return {"mutated": True}

    assert "/api/v1/auth/session" in PUBLIC_AUTH_PATHS

    cookie_hdr = {"Cookie": f"{COOKIE_NAME}=valid-cookie"}
    with TestClient(app) as client:
        # 1. Valid Bearer token must skip verify_cookie even if a cookie is present.
        resp = client.get(
            "/api/v1/protected",
            headers={"Authorization": "Bearer top-secret-token", **cookie_hdr},
        )
        assert resp.status_code == 200
        assert verify_threads == []

        # 2. Public auth route must skip verify_cookie.
        resp = client.get("/api/v1/auth/session", headers=cookie_hdr)
        assert resp.status_code == 200
        assert verify_threads == []

        # 3. Missing cookie without Bearer skips verify_cookie and returns 401.
        resp = client.get("/api/v1/protected")
        assert resp.status_code == 401
        assert verify_threads == []

        # 4. Cross-site mutation returns 403 without calling verify_cookie.
        resp = client.post(
            "/api/v1/mutate",
            headers={
                "Origin": "https://evil.example",
                "Idempotency-Key": "k" * 20,
                **cookie_hdr,
            },
        )
        assert resp.status_code == 403
        assert verify_threads == []

        # 5. Cookie-only request calls verify_cookie on a worker thread (not the event loop thread).
        resp = client.get("/api/v1/protected", headers=cookie_hdr)
        assert resp.status_code == 200
        assert len(verify_threads) == 1
        assert loop_thread_id is not None
        assert verify_threads[0] != loop_thread_id


def _sample_account() -> Account:
    at = primitives.now()
    return Account(
        id="acct_1",
        email="user@example.com",
        status="connected",
        balance_cu=100.0,
        assignment_count=1,
        rate=Rate(source="estimated", cu_per_hour=2.0, observed_at=at),
        sampled_at=at,
    )


def _sample_session(account_id: str = "acct_1") -> Session:
    at = primitives.now()
    return Session(
        id="sess_1",
        task_id="task_1",
        account_id=account_id,
        ownership="pilot",
        status="active",
        gpu=Gpu.T4,
        region="us-central1",
        metrics=Metrics(
            source="mock",
            sampled_at=at,
            gpu_name="Tesla T4",
            vram_total_mib=15360,
            vram_used_mib=512,
            gpu_percent=5.0,
            cpu_percent=5.0,
            memory_percent=10.0,
            disk_percent=20.0,
        ),
        rate=Rate(source="estimated", cu_per_hour=2.0, observed_at=at),
        started_at=at,
        claim_by=None,
        stop_at=at + timedelta(hours=1),
        ended_at=None,
        uptime_seconds=0,
        estimated_cu=0.0,
        watchdog="armed",
        access="unavailable",
    )


def _sample_task(account_id: str = "acct_1", status: str = "queued") -> Task:
    at = primitives.now()
    return Task(
        id="task_1",
        account_id=account_id,
        policy=Settings().policy,
        template_id=None,
        status=status,
        created_at=at,
        deadline=at + timedelta(hours=1),
        next_attempt_at=None,
        attempts=1,
        current_gpu=Gpu.T4,
        session_id=None,
        error=None,
        finished_at=None,
    )


def test_event_loop_does_not_freeze_under_sqlite_write_lock(tmp_path):
    """Holding a SQLite BEGIN IMMEDIATE lock in another thread must not stall the event loop."""
    db = Database(tmp_path / "pilot.db")
    auth = WebAuth(db, secret="secret-token", origin="https://pilot.example")
    cookie = auth.issue_cookie()

    session = _sample_session()
    owned = OwnedEndpoint(
        id=session.id,
        account_id=session.account_id,
        endpoint="ep-1",
        task_id=session.task_id,
        start_balance_cu=100.0,
    )
    with db.transaction(True) as store:
        store.save(session, True)
        store.save(owned)
        store.save(State(enabled=True, cursor=0))
        store.emit("session.updated", session.id)

    account = _sample_account()
    access = SimpleNamespace(
        db=db,
        allow_allocate=True,
        read=lambda: (account, [session]),
        invalidate_cache=lambda: None,
        alert=lambda *args, **kwargs: None,
    )

    lease = ColabLeaseManager(
        access,
        transport=MagicMock(),
        watchdog=MagicMock(has_task=lambda _sid: False),
        deployments_runner=MagicMock(has_task=lambda _did: False),
    )
    auto_sched = ColabAutoScheduler(access)
    window = SimpleNamespace(
        key="2026-12-31",
        start=primitives.now() - timedelta(minutes=5),
        end=primitives.now() + timedelta(minutes=30),
    )
    allocator = ColabAllocator(
        SimpleNamespace(
            db=db,
            allow_allocate=True,
            read=lambda: (_ for _ in ()).throw(Problem("auth_expired", 401)),
            invalidate_cache=lambda: None,
        ),
        transport=MagicMock(),
        deployments_creator=MagicMock(),
        auto_scheduler=auto_sched,
        hardware=MagicMock(),
    )
    verifier = ColabHardwareVerifier(
        SimpleNamespace(
            db=db,
            allow_allocate=True,
            read=lambda: (_ for _ in ()).throw(Problem("auth_expired", 401)),
            invalidate_cache=lambda: None,
            alert=lambda *args, **kwargs: None,
        ),
        transport=MagicMock(),
    )
    tg = TelegramService(db, access=None)
    fake_bot = SimpleNamespace(
        send_message=MagicMock(side_effect=lambda *a, **kw: asyncio.sleep(0)),
        edit_message_text=MagicMock(side_effect=lambda *a, **kw: asyncio.sleep(0)),
    )

    lock_acquired = threading.Event()
    lock_hold_seconds = 0.22

    def hold_write_lock():
        with db.transaction(True) as store:
            store.emit("settings.updated")
            lock_acquired.set()
            time.sleep(lock_hold_seconds)

    async def scenario():
        gaps: list[float] = []
        stop_heartbeat = False

        async def heartbeat():
            last = time.perf_counter()
            while not stop_heartbeat:
                await asyncio.sleep(0.01)
                now_t = time.perf_counter()
                gaps.append((now_t - last) * 1000.0)
                last = now_t

        hb_task = asyncio.create_task(heartbeat())
        locker = threading.Thread(target=hold_write_lock, daemon=True)
        locker.start()
        assert await asyncio.to_thread(lock_acquired.wait, 2.0)

        fake_req = SimpleNamespace(
            url=SimpleNamespace(path="/api/v1/sessions"),
            headers={},
            cookies={COOKIE_NAME: cookie.value},
            method="GET",
            state=SimpleNamespace(request_id="req-1"),
        )
        fake_ws = SimpleNamespace(cookies={COOKIE_NAME: cookie.value})

        await asyncio.gather(
            db.run_transaction(lambda s: s.emit("settings.updated"), write=True),
            http_security._reject_request(
                fake_req, secret="secret-token", auth_svc=auth
            ),
            stream._verify_credentials(
                fake_ws, {"use_cookie": True}, "secret-token", auth
            ),
            lease.poll_session(session, owned),
            auto_sched.trigger_auto_schedule(window, account.id),
            tg.notify(fake_bot),
            allocator.dispatch_task(_sample_task()),
            verifier.reconcile(_sample_task(status="reconciling")),
        )

        stop_heartbeat = True
        await hb_task
        locker.join(timeout=2.0)
        return max(gaps)

    max_gap_ms = asyncio.run(scenario())
    assert max_gap_ms < lock_hold_seconds * 1000.0 * 0.6, (
        f"Event loop stalled for {max_gap_ms:.1f} ms under a {lock_hold_seconds * 1000:.0f} ms SQLite write lock"
    )


def test_app_routes_offloads_telemetry_enrich_to_worker_thread(monkeypatch, tmp_path):
    db = Database(tmp_path / "pilot.db")
    session = _sample_session()
    with db.transaction(True) as store:
        store.save(session, True)

    enrich_threads: list[int] = []

    def fake_enrich(snap):
        enrich_threads.append(threading.get_ident())
        return snap

    monkeypatch.setattr(telemetry, "enrich", fake_enrich)
    account = _sample_account()
    access = SimpleNamespace(read=lambda: (account, [session]))
    request = SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(job=None, polling=None))
    )

    async def run():
        loop_tid = threading.get_ident()
        dashboard = await app_routes._read_dashboard("colab", db, access, request)
        return loop_tid, dashboard

    loop_tid, dashboard = asyncio.run(run())
    assert dashboard.session is not None
    assert len(enrich_threads) == 1
    assert enrich_threads[0] != loop_tid
