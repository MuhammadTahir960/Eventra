import pytest
from rest_framework.test import APIClient

from apps.events.factories import EventFactory
from apps.events.models import Event

pytestmark = pytest.mark.django_db


def test_healthz_returns_200():
    client = APIClient()
    response = client.get("/healthz/")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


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
