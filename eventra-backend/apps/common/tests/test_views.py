from unittest.mock import MagicMock

import pytest
from django.db import OperationalError
from redis.exceptions import ConnectionError as RedisConnectionError
from rest_framework.test import APIClient

from apps.common.logs import RequestIdFilter
from apps.events.factories import EventFactory
from apps.events.models import Event

pytestmark = pytest.mark.django_db


def test_healthz_returns_200():
    client = APIClient()
    response = client.get("/healthz/")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.parametrize(
    "target, error",
    [
        ("connection.cursor", OperationalError("db secret-host is down")),
        ("get_redis_client", RedisConnectionError("redis secret-host is down")),
    ],
)
def test_healthz_is_a_503_without_details_when_a_service_is_down(
    monkeypatch, caplog, target, error
):
    monkeypatch.setattr(f"apps.common.views.{target}", MagicMock(side_effect=error))

    caplog.handler.addFilter(RequestIdFilter())
    response = APIClient().get("/healthz/", HTTP_X_REQUEST_ID="outage-1")

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
    assert caplog.records[-1].name == "django.request"
    assert {record.request_id for record in caplog.records} == {"outage-1"}


def test_healthz_post_not_allowed():
    client = APIClient()
    response = client.post("/healthz/")
    assert response.status_code == 405


def test_a_page_past_the_end_gets_the_last_page(admin_client):
    event = EventFactory(status=Event.Status.APPROVED)

    response = admin_client.get("/events/", {"page": 5})

    assert response.status_code == 200
    assert [row["id"] for row in response.data["results"]] == [str(event.id)]
    assert response.data["previous"] is None


def test_a_page_that_is_not_a_number_is_still_refused(admin_client):
    assert admin_client.get("/events/", {"page": "abc"}).status_code == 404


@pytest.mark.parametrize(
    "body",
    ["[" * 100_000, '{"\\ud800": 1}', '{"email": "\\ud800"}', "[]", "null"],
    ids=["nested", "surrogate-key", "surrogate-value", "list", "null"],
)
@pytest.mark.parametrize("url", ["/auth/register/", "/auth/login/", "/venues/"])
def test_malformed_json_is_a_400(admin_user, url, body):
    client = APIClient()
    client.force_authenticate(admin_user)
    response = client.post(url, body, content_type="application/json")
    assert response.status_code == 400
