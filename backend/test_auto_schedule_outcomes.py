"""Focused unit tests for Layer 2 auto-schedule outcome helpers."""

from datetime import UTC, datetime, timedelta

import pytest

import auto_schedule
import auto_schedule_outcomes
import storage


def _window(at: datetime) -> auto_schedule.WindowSlot:
    end = at + timedelta(hours=2)
    key = f"{at.strftime('%Y-%m-%dT%H:%MZ')}/{end.strftime('%Y-%m-%dT%H:%MZ')}"
    return auto_schedule.WindowSlot(key=key, start=at, end=end)


@pytest.mark.parametrize(
    "code",
    sorted(auto_schedule.TRANSIENT_ERRORS),
)
@pytest.mark.parametrize("map_conflict_to_busy", [True, False])
def test_classify_error_transient_errors(code, map_conflict_to_busy):
    assert auto_schedule_outcomes.classify_error(
        code, map_conflict_to_busy=map_conflict_to_busy
    ) == ("skipped_error", False)


def test_classify_error_conflict_toggle():
    assert auto_schedule_outcomes.classify_error("conflict") == ("skipped_busy", True)
    assert auto_schedule_outcomes.classify_error(
        "conflict", map_conflict_to_busy=True
    ) == ("skipped_busy", True)
    assert auto_schedule_outcomes.classify_error(
        "conflict", map_conflict_to_busy=False
    ) == ("skipped_blocked", True)


@pytest.mark.parametrize(
    "code",
    ["low_balance", "auth_expired", "invalid_request", "rate_exceeded", "not_found"],
)
def test_classify_error_non_transient_blockers(code):
    assert auto_schedule_outcomes.classify_error(code) == ("skipped_blocked", True)
    assert auto_schedule_outcomes.classify_error(code, map_conflict_to_busy=False) == (
        "skipped_blocked",
        True,
    )


def test_retry_floor_enforces_transient_backoff_minimum():
    at = datetime(2026, 12, 22, 2, 0, tzinfo=UTC)
    expected_floor = at + timedelta(seconds=auto_schedule.TRANSIENT_BACKOFF_SECONDS)

    assert auto_schedule_outcomes.retry_floor(at) == expected_floor
    assert auto_schedule_outcomes.retry_floor(at, None) == expected_floor
    assert (
        auto_schedule_outcomes.retry_floor(at, at + timedelta(seconds=10))
        == expected_floor
    )
    assert auto_schedule_outcomes.retry_floor(at, expected_floor) == expected_floor

    later = at + timedelta(seconds=auto_schedule.TRANSIENT_BACKOFF_SECONDS + 45)
    assert auto_schedule_outcomes.retry_floor(at, later) == later


def test_record_failure_rate_limited_applies_backoff_floor(tmp_path):
    db = storage.Database(str(tmp_path / "test.db"))
    at = datetime(2026, 12, 22, 2, 0, tzinfo=UTC)
    window = _window(at)
    expected_floor = at + timedelta(seconds=auto_schedule.TRANSIENT_BACKOFF_SECONDS)

    with db.transaction(True) as store:
        state = auto_schedule_outcomes.record_failure(
            store,
            window,
            "rate_limited",
            at=at,
            retry_until=at + timedelta(seconds=15),
        )
        assert state.last_outcome == "skipped_error"
        assert state.last_error == "rate_limited"
        assert state.last_window_key is None
        assert state.next_check_at == expected_floor

        later = at + timedelta(seconds=180)
        state = auto_schedule_outcomes.record_failure(
            store,
            window,
            "rate_limited",
            at=at,
            retry_until=later,
        )
        assert state.last_outcome == "skipped_error"
        assert state.next_check_at == later


def test_record_failure_conflict_toggle_and_non_transient_outcomes(tmp_path):
    db = storage.Database(str(tmp_path / "test.db"))
    at = datetime(2026, 12, 22, 2, 0, tzinfo=UTC)
    window = _window(at)

    with db.transaction(True) as store:
        # Read-error path: conflict is not mapped to skipped_busy.
        state = auto_schedule_outcomes.record_failure(
            store,
            window,
            "conflict",
            at=at,
            map_conflict_to_busy=False,
        )
        assert state.last_outcome == "skipped_blocked"
        assert state.last_error == "conflict"
        assert state.last_window_key == window.key
        assert state.consumed_window_key == ""
        assert state.next_check_at is None

        # Default path: conflict maps to skipped_busy and marks consumed_window_key.
        state = auto_schedule_outcomes.record_failure(
            store,
            window,
            "conflict",
            at=at,
        )
        assert state.last_outcome == "skipped_busy"
        assert state.last_error == "conflict"
        assert state.last_window_key == window.key
        assert state.consumed_window_key == window.key
        assert state.next_check_at is None

        # Transient non-rate-limit error leaves window unconsumed and sets default backoff.
        state = auto_schedule_outcomes.record_failure(
            store,
            window,
            "network_error",
            at=at,
            retry_until=at + timedelta(seconds=300),
        )
        assert state.last_outcome == "skipped_error"
        assert state.last_error == "network_error"
        assert state.next_check_at == at + timedelta(
            seconds=auto_schedule.TRANSIENT_BACKOFF_SECONDS
        )
