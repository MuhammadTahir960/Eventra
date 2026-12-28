import logging
import time

from apps.common.logs import (
    PrivateFormatter,
    RequestIdFilter,
    hide_emails,
    prepare_error_report,
    request_id,
)


def _record(message, *args, **extra):
    record = logging.makeLogRecord({"msg": message, "args": args, **extra})
    RequestIdFilter().filter(record)
    return record


def test_a_log_line_carries_the_request_id_and_no_email():
    request_id.set("abc123")
    record = _record("Mail to %s failed", "bob.o+x@mail.example.com")

    line = PrivateFormatter("[%(request_id)s] %(message)s").format(record)

    assert line == "[abc123] Mail to [email] failed"


def test_a_traceback_hides_emails_too():
    try:
        raise ValueError("Key (email)=(bob@example.com) already exists")
    except ValueError as exc:
        record = _record("Failed", exc_info=(type(exc), exc, exc.__traceback__))

    text = PrivateFormatter().format(record)

    assert "Key (email)=([email]) already exists" in text
    assert "bob@example.com" not in text


def test_a_very_long_word_is_searched_quickly():
    started = time.perf_counter()

    assert hide_emails("a" * 100_000 + " bob@example.com").endswith(" [email]")

    assert time.perf_counter() - started < 1


def test_a_failed_tasks_arguments_are_left_out():
    record = _record("Task failed", data={"args": "('bob@example.com',)"})

    assert not hasattr(record, "data")


def test_an_error_report_hides_emails_and_carries_the_id():
    request_id.set("abc123")
    event = {"exception": {"values": [{"value": "no bob@example.com"}]}, "level": 1}

    report = prepare_error_report(event, {})

    assert report["exception"]["values"] == [{"value": "no [email]"}]
    assert report["level"] == 1
    assert report["tags"] == {"request_id": "abc123"}
