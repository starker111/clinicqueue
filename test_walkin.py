from datetime import datetime
from main import next_free_slot

def test_before_opening_gives_first_slot():
    assert next_free_slot([], datetime(2026, 12, 20, 9, 0)) == "10:00"

def test_skips_slots_that_have_passed():
    assert next_free_slot([], datetime(2026, 12, 20, 10, 7)) == "10:15"

def test_skips_booked_slots():
    assert next_free_slot(["10:00", "10:15"], datetime(2026, 12, 20, 10, 0)) == "10:30"

def test_after_closing_gives_none():
    assert next_free_slot([], datetime(2026, 12, 20, 18, 0)) is None