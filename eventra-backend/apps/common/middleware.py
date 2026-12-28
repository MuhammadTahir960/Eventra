import logging
import time
import uuid

from django.conf import settings
from django.utils.encoding import escape_uri_path

from .logs import request_id

logger = logging.getLogger(__name__)

SLOW_REQUEST_SECONDS = 1


class RequestLogMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request_id_value = request.headers.get("X-Request-ID") or uuid.uuid4().hex
        request_id.set(request_id_value)
        started = time.monotonic()
        response = self.get_response(request)
        seconds = time.monotonic() - started
        if seconds > SLOW_REQUEST_SECONDS:
            logger.warning(
                "Slow request: %s %s took %.1f s",
                request.method,
                escape_uri_path(request.path),
                seconds,
            )
        response["X-Request-ID"] = request_id_value
        return response


class InternalHostMiddleware:
    INTERNAL_HOSTS = {"localhost", "127.0.0.1", "web"}
    INTERNAL_PATH_PREFIXES = ("/healthz/",)

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        host = request.META.get("HTTP_HOST", "").rsplit(":", 1)[0]
        if host in self.INTERNAL_HOSTS and request.path.startswith(
            self.INTERNAL_PATH_PREFIXES
        ):
            request.META["HTTP_HOST"] = settings.INTERNAL_CANONICAL_HOST
        return self.get_response(request)
