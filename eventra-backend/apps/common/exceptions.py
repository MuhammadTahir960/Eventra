from math import ceil

from django.template.defaultfilters import pluralize
from rest_framework import status
from rest_framework.exceptions import Throttled
from rest_framework.response import Response
from rest_framework.views import exception_handler, set_rollback


class DomainError(Exception):
    def extra(self) -> dict:
        return {}


class ConflictError(DomainError):
    """The request clashes with the current state: answered with 409."""


class InvalidRequestError(DomainError):
    """The request itself can't be met as asked: answered with 400."""


def _retry_message(wait: float | None) -> str:
    if wait is None:
        return "Too many requests. Please try again later."
    if wait <= 60:
        return "Too many requests. Please try again in a minute."
    if wait <= 3600:
        return f"Too many requests. Please try again in {ceil(wait / 60)} minutes."
    hours = ceil(wait / 3600)
    return f"Too many requests. Please try again in {hours} hour{pluralize(hours)}."


def api_exception_handler(exc, context):
    if isinstance(exc, DomainError):
        set_rollback()
        return Response(
            {"detail": str(exc), **exc.extra()},
            status=(
                status.HTTP_409_CONFLICT
                if isinstance(exc, ConflictError)
                else status.HTTP_400_BAD_REQUEST
            ),
        )
    if isinstance(exc, Throttled):
        exc.detail = _retry_message(exc.wait)
    return exception_handler(exc, context)
