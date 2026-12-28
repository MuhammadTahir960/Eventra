import pytest
from django.http import HttpResponse
from django.test import RequestFactory

from apps.common.logs import current_id
from apps.common.middleware import RequestLogMiddleware


def _call(path="/events/", **headers):
    seen = []

    def view(request):
        seen.append(current_id())
        return HttpResponse()

    response = RequestLogMiddleware(view)(RequestFactory().get(path, **headers))
    return response, seen[0]


def test_the_id_from_nginx_is_used_and_sent_back():
    response, seen = _call(HTTP_X_REQUEST_ID="from-nginx")

    assert seen == response["X-Request-ID"] == "from-nginx"


def test_a_request_without_an_id_gets_its_own():
    first, seen = _call()
    second, _ = _call()

    assert seen == first["X-Request-ID"]
    assert first["X-Request-ID"] != second["X-Request-ID"]


@pytest.mark.parametrize("limit, warned", [(-1, True), (60, False)])
def test_only_a_slow_request_is_logged(monkeypatch, caplog, limit, warned):
    monkeypatch.setattr("apps.common.middleware.SLOW_REQUEST_SECONDS", limit)

    _call("/events/%0Afake line?email=bob@example.com")

    messages = [record.getMessage() for record in caplog.records]
    assert bool(messages) is warned
    if warned:
        assert messages[0].startswith("Slow request: GET /events/%0Afake%20line took")
