from main import people_ahead

def test_first_in_queue_has_nobody_ahead():
    assert people_ahead([5, 2, 9], 5) == 0

def test_last_in_queue():
    assert people_ahead([5, 2, 9], 9) == 2

def test_not_in_queue_returns_none():
    assert people_ahead([5, 2, 9], 7) is None