from datetime import datetime, timezone
from main import to_clinic_time, clinic_now

def test_utc_morning_becomes_indian_time():
    utc_moment = datetime(2026, 12, 20, 4, 30, tzinfo=timezone.utc)
    assert to_clinic_time(utc_moment) == datetime(2026, 12, 20, 10, 0)

def test_date_rolls_over_after_evening_utc():
    utc_moment = datetime(2026, 12, 20, 20, 0, tzinfo=timezone.utc)
    assert to_clinic_time(utc_moment) == datetime(2026, 12, 21, 1, 30)

def test_clinic_now_has_no_time_zone_attached():
    assert clinic_now().tzinfo is None