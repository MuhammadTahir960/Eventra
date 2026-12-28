import logging
import re
from contextvars import ContextVar

from celery import current_task

request_id = ContextVar("request_id", default="")

_EMAIL = re.compile(r"[\w.%+-]{1,64}@[\w-]+(?:\.[\w-]+)+")


def current_id() -> str:
    return request_id.get() or (current_task and current_task.request.id) or "-"


def hide_emails(value):
    if isinstance(value, str):
        return _EMAIL.sub("[email]", value)
    if isinstance(value, dict):
        return {key: hide_emails(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [hide_emails(item) for item in value]
    return value


class RequestIdFilter(logging.Filter):
    def filter(self, record):
        record.request_id = current_id()
        record.__dict__.pop("data", None)
        return True


class PrivateFormatter(logging.Formatter):
    def format(self, record):
        return hide_emails(super().format(record))


def prepare_error_report(event, hint):
    event.setdefault("tags", {})["request_id"] = current_id()
    return hide_emails(event)
