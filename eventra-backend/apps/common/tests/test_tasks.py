import logging
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
import requests

from apps.common.tasks import heartbeat

URL = "https://example.com/heartbeat/secret-token"


@pytest.fixture
def ping(monkeypatch):
    get = MagicMock()
    monkeypatch.setattr("apps.common.tasks.requests.get", get)
    return get


@pytest.fixture(autouse=True)
def disk(monkeypatch):
    usage = SimpleNamespace(used=10, total=100)
    monkeypatch.setattr("apps.common.tasks.shutil.disk_usage", lambda path: usage)
    return usage


def test_it_pings_the_heartbeat_url(settings, ping, caplog):
    settings.HEARTBEAT_URL = URL

    heartbeat()

    ping.assert_called_once_with(URL, timeout=5)
    assert caplog.records == []


def test_without_a_url_it_pings_nothing(settings, ping):
    settings.HEARTBEAT_URL = ""

    heartbeat()

    ping.assert_not_called()


def test_a_failed_ping_is_logged_without_the_url(settings, ping, caplog):
    settings.HEARTBEAT_URL = URL
    ping.side_effect = requests.ConnectionError(f"no route to {URL}")

    heartbeat()

    assert "ConnectionError" in caplog.text
    assert "secret-token" not in caplog.text


def test_a_nearly_full_disk_is_reported_once_a_day(settings, disk, caplog):
    settings.HEARTBEAT_URL = ""
    disk.used = 90

    heartbeat()
    heartbeat()

    assert [(r.levelno, r.getMessage()) for r in caplog.records] == [
        (logging.ERROR, "The server's disk is 90% full")
    ]
