from types import SimpleNamespace

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.users.factories import UserFactory


@pytest.fixture(autouse=True)
def pass_turnstile(monkeypatch):
    monkeypatch.setattr("apps.users.services.verify_turnstile", lambda token: True)


@pytest.fixture(autouse=True)
def clear_throttle_cache():
    # Each test gets its own throttle budget, so tests don't hit each other's 429s
    cache.clear()
    yield
    cache.clear()


@pytest.fixture(autouse=True)
def no_refunds_at_stripe(monkeypatch):
    empty = SimpleNamespace(auto_paging_iter=lambda: iter(()))
    monkeypatch.setattr("stripe.Refund.list", lambda **kwargs: empty)


@pytest.fixture
def api_client():
    return APIClient()


@pytest.fixture
def admin_user():
    return UserFactory(role="admin", is_staff=True)


@pytest.fixture
def organizer_user():
    return UserFactory(role="organizer")


@pytest.fixture
def attendee_user():
    return UserFactory(role="attendee")


@pytest.fixture
def admin_client(api_client, admin_user):
    api_client.force_authenticate(user=admin_user)
    return api_client


@pytest.fixture
def superuser_client(client):
    client.force_login(UserFactory(role="admin", is_staff=True, is_superuser=True))
    return client
