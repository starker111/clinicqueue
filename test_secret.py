import jwt
import pytest
from main import load_secret_key

def test_uses_the_key_it_is_given():
    assert load_secret_key("my-private-key") == "my-private-key"

def test_makes_a_random_key_when_missing():
    first = load_secret_key(None)
    second = load_secret_key(None)
    assert first != second
    assert len(first) >= 32

def test_empty_value_counts_as_missing():
    assert len(load_secret_key("")) >= 32

def test_token_signed_with_another_key_is_rejected():
    token = jwt.encode({"sub": "1"}, "key-one-key-one-key-one-key-one", algorithm="HS256")
    with pytest.raises(jwt.PyJWTError):
        jwt.decode(token, "key-two-key-two-key-two-key-two", algorithms=["HS256"])