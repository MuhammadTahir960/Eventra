import pytest
from rest_framework import status

from apps.common.constants import Roles
from apps.demo.constants import MAX_DEMO_ACCOUNTS_PER_DAY
from apps.users.factories import UserFactory
from apps.users.models import User
from tests.helpers import auth_client, png_upload, venue_payload

pytestmark = pytest.mark.django_db

URL = "/auth/demo-sessions/"


@pytest.fixture(autouse=True)
def demo_on(settings, sample_file):
    settings.DEMO_ENABLED = True


@pytest.mark.parametrize("role", Roles.values)
def test_a_demo_button_signs_in_a_new_account(api_client, role):
    response = api_client.post(URL, {"role": role}, format="json")
    assert response.status_code == status.HTTP_201_CREATED
    assert set(response.data) == {"access", "refresh", "role"}

    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.data['access']}")
    me = api_client.get("/auth/me/").data
    assert me["role"] == role
    assert me["is_demo"] is True
    assert me["email"].endswith("@demo.invalid")
    user = User.objects.get(pk=me["id"])
    assert not user.is_staff
    assert not user.has_usable_password()


def test_it_does_not_exist_while_the_demo_is_off(api_client, settings):
    settings.DEMO_ENABLED = False
    response = api_client.post(URL, {"role": "attendee"}, format="json")
    assert response.status_code == status.HTTP_404_NOT_FOUND
    assert not User.objects.exists()


@pytest.mark.parametrize("body", [{}, {"role": "owner"}, {"role": "admin", "x": 1}])
def test_bad_requests_make_no_account(api_client, body):
    response = api_client.post(URL, body, format="json")
    assert response.status_code == status.HTTP_400_BAD_REQUEST
    assert not User.objects.exists()


def test_a_failed_human_check_makes_no_account(api_client, monkeypatch):
    monkeypatch.setattr("apps.users.services.verify_turnstile", lambda token: False)
    response = api_client.post(URL, {"role": "admin"}, format="json")
    assert response.status_code == status.HTTP_400_BAD_REQUEST
    assert set(response.data) == {"captcha_token"}
    assert not User.objects.exists()


def test_the_site_makes_only_so_many_demo_accounts_a_day(api_client, monkeypatch):
    monkeypatch.setattr("apps.demo.views.MAX_DEMO_ACCOUNTS_PER_DAY", 1)
    UserFactory(is_demo=False)
    first = api_client.post(URL, {"role": "attendee"}, format="json")
    second = api_client.post(URL, {"role": "attendee"}, format="json")
    assert first.status_code == status.HTTP_201_CREATED
    assert second.status_code == status.HTTP_429_TOO_MANY_REQUESTS
    assert MAX_DEMO_ACCOUNTS_PER_DAY == 100


def test_one_address_is_limited_even_when_signed_in(api_client):
    for _ in range(10):
        api_client.post(URL, {}, format="json")
    demo = auth_client(UserFactory(is_demo=True))
    response = demo.post(URL, {"role": "attendee"}, format="json")
    assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS


# ==================================================
# What a demo account can't do
# ==================================================


@pytest.fixture
def demo_admin():
    user = User.objects.create_user(
        email="dana.reed482@demo.invalid",
        username="dana.reed482",
        first_name="Dana",
        last_name="Reed",
        role=Roles.ADMIN,
        is_active=True,
        is_demo=True,
    )
    return auth_client(user)


def test_the_username_is_fixed_but_the_name_is_not(demo_admin):
    refused = demo_admin.patch("/auth/me/", {"username": "someone"}, format="json")
    assert refused.status_code == status.HTTP_400_BAD_REQUEST
    assert set(refused.data) == {"username"}
    body = {"username": "dana.reed482", "first_name": "Dina"}
    changed = demo_admin.patch("/auth/me/", body, format="json")
    assert changed.data["first_name"] == "Dina"


@pytest.mark.parametrize(
    ("url", "body"),
    [
        ("password", {"current_password": "", "new_password": "k3tchup-Moon"}),
        ("password", {"current_password": "guess", "new_password": "k3tchup-Moon"}),
        ("deletion", {"password": "guess"}),
    ],
)
def test_the_password_and_the_account_stay(demo_admin, url, body):
    response = demo_admin.post(f"/auth/me/{url}/", body, format="json")
    assert response.status_code == status.HTTP_400_BAD_REQUEST
    assert User.objects.filter(username="dana.reed482", is_active=True).exists()


def test_uploads_are_refused(demo_admin):
    body = venue_payload()
    with_photo = demo_admin.post("/venues/", {**body, "photo": png_upload()})
    assert with_photo.status_code == status.HTTP_400_BAD_REQUEST
    assert with_photo.data == {"photo": ["Demo accounts can't upload files."]}
    without = demo_admin.post("/venues/", body)
    assert without.status_code == status.HTTP_201_CREATED


def test_other_admins_are_not_told_who_is_a_demo(admin_client):
    demo = UserFactory(is_demo=True)
    listed = admin_client.get("/admin/users/").data["results"]
    row = next(row for row in listed if row["id"] == str(demo.id))
    assert "is_demo" not in row


def test_sign_up_refuses_the_demo_address(api_client):
    response = api_client.post(
        "/auth/register/", {"email": "Me@Demo.Invalid"}, format="json"
    )
    assert response.data["email"] == ["Enter a valid email address."]
