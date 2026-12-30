import re

from django.core.exceptions import ValidationError

from .constants import (
    DELETED_USERNAME_PREFIX,
    RESERVED_USERNAMES,
    USERNAME_PATTERN,
    USERNAME_RULE,
    USERNAME_TAKEN,
)


def validate_username(value: str) -> None:
    if not re.match(USERNAME_PATTERN, value):
        raise ValidationError(USERNAME_RULE)
    if value in RESERVED_USERNAMES or value.startswith(DELETED_USERNAME_PREFIX):
        raise ValidationError(USERNAME_TAKEN)
