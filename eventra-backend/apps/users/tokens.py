import uuid

from django.contrib.auth.tokens import default_token_generator
from django.core.signing import BadSignature, SignatureExpired, TimestampSigner

_signer = TimestampSigner(salt="users.email-verification")

TOKEN_MAX_AGE_SECONDS = 60 * 60 * 48


def generate_verification_token(user_id: uuid.UUID | str) -> str:
    return _signer.sign(str(user_id))


def verify_token(token: str) -> str | None:
    try:
        raw_value = _signer.unsign(token, max_age=TOKEN_MAX_AGE_SECONDS)
        return str(uuid.UUID(raw_value))
    except (BadSignature, SignatureExpired, ValueError):
        return None


def generate_password_reset_token(user) -> str:
    return f"{user.pk}:{default_token_generator.make_token(user)}"


def read_password_reset_token(token: str) -> tuple[str, str] | None:
    user_id, _, check = token.partition(":")
    try:
        uuid.UUID(user_id)
    except ValueError:
        return None
    return (user_id, check) if check else None
