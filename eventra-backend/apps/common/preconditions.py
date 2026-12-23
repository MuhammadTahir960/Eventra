from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.exceptions import APIException


class VersionRequiredError(APIException):
    status_code = status.HTTP_428_PRECONDITION_REQUIRED
    default_detail = "Send the updated_at you opened in If-Match."


class VersionChangedError(APIException):
    status_code = status.HTTP_412_PRECONDITION_FAILED


def ensure_unchanged(request, instance, message: str) -> None:
    if_match = request.headers.get("If-Match")
    if not if_match:
        raise VersionRequiredError
    try:
        opened = parse_datetime(if_match.removeprefix("W/").strip('"'))
    except ValueError:
        opened = None
    if if_match != "*" and opened != instance.updated_at:
        raise VersionChangedError(message)
