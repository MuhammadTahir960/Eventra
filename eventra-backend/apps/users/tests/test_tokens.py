import uuid
from unittest.mock import patch

import pytest
from django.contrib.auth.tokens import default_token_generator

from apps.users import tokens as tokens_module
from apps.users.factories import UserFactory
from apps.users.tokens import (
    generate_password_reset_token,
    generate_verification_token,
    read_password_reset_token,
    verify_token,
)

USER_ID = uuid.UUID("11111111-1111-1111-1111-111111111111")


def test_round_trip():
    token = generate_verification_token(USER_ID)
    assert verify_token(token) == str(USER_ID)


def test_tampered_token_rejected():
    token = generate_verification_token(USER_ID)
    tampered = token[:-1] + ("a" if token[-1] != "a" else "b")
    assert verify_token(tampered) is None


def test_garbage_token_rejected():
    assert verify_token("not-a-real-token") is None
    assert verify_token("") is None


def test_expired_token_rejected():
    token = generate_verification_token(USER_ID)

    future = __import__("time").time() + (60 * 60 * 48) + 60
    with patch("django.core.signing.time.time", return_value=future):
        assert verify_token(token) is None


def test_token_still_valid_just_under_the_expiry_boundary():
    token = generate_verification_token(USER_ID)

    almost_expired = __import__("time").time() + (60 * 60 * 48) - 60
    with patch("django.core.signing.time.time", return_value=almost_expired):
        assert verify_token(token) == str(USER_ID)


def test_valid_signature_with_non_uuid_payload_returns_none():
    with patch.object(tokens_module._signer, "unsign", return_value="not-a-uuid"):
        assert verify_token("irrelevant-since-unsign-is-mocked") is None


@pytest.mark.django_db
def test_password_reset_token_reads_back_its_user():
    user = UserFactory()
    token = generate_password_reset_token(user)
    user_id, check = read_password_reset_token(token)
    assert user_id == str(user.pk)
    assert default_token_generator.check_token(user, check)


@pytest.mark.django_db
def test_password_reset_token_never_contains_the_password_hash():
    user = UserFactory()
    token = generate_password_reset_token(user)
    assert user.password not in token
    assert "pbkdf2" not in token


@pytest.mark.parametrize(
    "token", ["", "not-a-real-token", "not-a-uuid:somehash", f"{USER_ID}:"]
)
def test_password_reset_token_of_the_wrong_shape_is_rejected(token):
    assert read_password_reset_token(token) is None
