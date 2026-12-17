from datetime import datetime
from main import is_late

def test_on_time():
    assert is_late("2026-12-20", "10:00", datetime(2026, 12, 20, 10, 5)) is False

def test_exactly_ten_minutes_is_not_late():
    assert is_late("2026-12-20", "10:00", datetime(2026, 12, 20, 10, 10)) is False

def test_ten_minutes_and_fifty_nine_seconds_is_not_late():
    assert is_late("2026-12-20", "10:00", datetime(2026, 12, 20, 10, 10, 59)) is False

def test_eleven_minutes_is_late():
    assert is_late("2026-12-20", "10:00", datetime(2026, 12, 20, 10, 11, 0)) is True
