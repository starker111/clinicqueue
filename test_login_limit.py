from datetime import datetime, timedelta, timezone
from main import is_locked_out, recent_failures

NOW = datetime(2026, 12, 20, 10, 0, tzinfo=timezone.utc)

def minutes_ago(minutes):
    return NOW - timedelta(minutes=minutes)

def test_four_recent_failures_are_allowed():
    assert is_locked_out([minutes_ago(1)] * 4, NOW) is False

def test_five_recent_failures_lock_out():
    assert is_locked_out([minutes_ago(2)] * 5, NOW) is True

def test_old_failures_do_not_count():
    assert is_locked_out([minutes_ago(20)] * 5, NOW) is False

def test_exactly_fifteen_minutes_has_expired():
    assert is_locked_out([minutes_ago(15)] * 5, NOW) is False

def test_only_recent_failures_are_kept():
    assert recent_failures([minutes_ago(20), minutes_ago(3)], NOW) == [minutes_ago(3)]