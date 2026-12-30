from datetime import timedelta

import pytest
from django.core import mail
from django.core.cache import cache
from django.urls import get_resolver, resolve
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient
from rest_framework_simplejwt.token_blacklist.models import (
    OutstandingToken,
)
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from apps.bookings.factories import BookingFactory
from apps.bookings.models import Booking
from apps.common.constants import Roles
from apps.events.factories import EventFactory
from apps.events.models import Event
from apps.payouts import account_numbers
from apps.payouts.models import PayoutAccount
from tests.helpers import auth_client, failed_refund, race, results, sell_ticket

from ..constants import USERNAME_TAKEN
from ..factories import UserFactory
from ..models import User
from ..serializers import TOKEN_MAX_LENGTH
from ..services import delete_account
from ..tokens import generate_password_reset_token, generate_verification_token
from ..views import AdminUserListView

pytestmark = pytest.mark.django_db

# ==================================================
# POST /auth/register/
# ==================================================


def _new_payout_account(**overrides):
    return {
        "method": "wallet",
        "provider": "JazzCash",
        "holder_name": "New User",
        "number_token": account_numbers.issue()["token"],
        **overrides,
    }


class TestRegister:
    url = "/auth/register/"

    @pytest.mark.django_db(transaction=True)
    def test_valid_registration_creates_inactive_user_and_sends_email(self, api_client):
        payload = {
            "email": "newuser@example.com",
            "password": "a-genuinely-strong-pass-1",
            "username": "new.user",
            "first_name": "New",
            "last_name": "User",
            "gender": "female",
            "role": "attendee",
        }
        response = api_client.post(self.url, payload)

        assert response.status_code == status.HTTP_202_ACCEPTED
        assert response.data == {"email": "newuser@example.com"}

        user = User.objects.get(email="newuser@example.com")
        assert user.is_active is False
        assert user.gender == "female"
        assert len(mail.outbox) == 1
        assert mail.outbox[0].to == [user.email]

    def test_a_taken_email_gets_the_same_answer_as_a_free_one(self, api_client):
        UserFactory(email="taken@example.com")
        taken = api_client.post(self.url, self._payload(email="Taken@Example.com"))
        free = api_client.post(self.url, self._payload(email="Free@Example.com"))
        assert taken.status_code == free.status_code == status.HTTP_202_ACCEPTED
        assert taken.data == {"email": "taken@example.com"}
        assert free.data == {"email": "free@example.com"}
        assert User.objects.filter(email="taken@example.com").count() == 1

    def test_a_taken_username_is_a_field_error(self, api_client):
        UserFactory(username="new.user")

        response = api_client.post(self.url, self._payload(username="New.User"))

        assert response.status_code == status.HTTP_409_CONFLICT
        assert response.data == {"username": [USERNAME_TAKEN]}
        assert not User.objects.filter(email="newuser@example.com").exists()

    @pytest.mark.parametrize("username", ["", "ab", "ana ruiz", "admin", None])
    def test_a_bad_username_is_refused(self, api_client, username):
        response = api_client.post(
            self.url, self._payload(username=username), format="json"
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert set(response.data) == {"username"}

    def test_weak_password_rejected(self, api_client):
        payload = {
            "email": "newuser@example.com",
            "password": "12345",
            "username": "new.user",
            "first_name": "New",
            "last_name": "User",
            "gender": "other",
            "role": "attendee",
        }
        response = api_client.post(self.url, payload)
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert User.objects.filter(email="newuser@example.com").exists() is False

    def test_missing_fields_rejected(self, api_client):
        response = api_client.post(self.url, {"email": "incomplete@example.com"})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_missing_gender_rejected(self, api_client):
        payload = {
            "email": "nogender@example.com",
            "password": "a-genuinely-strong-pass-1",
            "username": "new.user",
            "first_name": "No",
            "last_name": "Gender",
            "role": "attendee",
        }
        response = api_client.post(self.url, payload)
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "gender" in response.data
        assert User.objects.filter(email="nogender@example.com").exists() is False

    def test_invalid_gender_value_rejected(self, api_client):
        payload = {
            "email": "badgender@example.com",
            "password": "a-genuinely-strong-pass-1",
            "username": "new.user",
            "first_name": "Bad",
            "last_name": "Gender",
            "gender": "not-a-real-choice",
            "role": "attendee",
        }
        response = api_client.post(self.url, payload)
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_a_failed_human_check_creates_no_account(self, api_client, monkeypatch):
        seen = []
        monkeypatch.setattr(
            "apps.users.services.verify_turnstile",
            lambda token: seen.append(token) or False,
        )
        response = api_client.post(
            self.url, {**self._payload(), "captcha_token": "bad"}, format="json"
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "captcha_token" in response.data
        assert seen == ["bad"]
        assert not User.objects.filter(email="newuser@example.com").exists()

    def test_the_human_check_token_is_accepted_alongside_the_form(self, api_client):
        response = api_client.post(
            self.url, {**self._payload(), "captcha_token": "ok"}, format="json"
        )
        assert response.status_code == status.HTTP_202_ACCEPTED

    def _payload(self, **overrides):
        payload = {
            "email": "newuser@example.com",
            "password": "a-genuinely-strong-pass-1",
            "username": "new.user",
            "first_name": "New",
            "last_name": "User",
            "gender": "male",
            "role": "attendee",
        }
        payload.update(overrides)
        return payload

    @pytest.mark.django_db(transaction=True)
    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
    def test_can_register_as_attendee_or_organizer(self, api_client, role):
        payload = self._payload(role=role)
        if role == Roles.ORGANIZER:
            payload["payout_account"] = _new_payout_account()
        response = api_client.post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_202_ACCEPTED
        user = User.objects.get(email="newuser@example.com")
        assert user.role == role
        assert user.is_staff is False
        assert user.is_superuser is False

    @pytest.mark.parametrize("role", [Roles.ADMIN, "superuser", "", None])
    def test_cannot_register_as_admin_or_unknown_role(self, api_client, role):
        response = api_client.post(self.url, self._payload(role=role), format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "role" in response.data
        assert User.objects.filter(email="newuser@example.com").exists() is False

    def test_role_is_required(self, api_client):
        payload = self._payload()
        del payload["role"]
        response = api_client.post(self.url, payload)
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "role" in response.data

    @pytest.mark.parametrize("gender", ["", " ", None])
    def test_blank_gender_rejected(self, api_client, gender):
        response = api_client.post(
            self.url, self._payload(gender=gender), format="json"
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "gender" in response.data
        assert User.objects.filter(email="newuser@example.com").exists() is False

    @pytest.mark.django_db(transaction=True)
    def test_other_privileged_fields_are_refused(self, api_client):
        response = api_client.post(
            self.url,
            self._payload(
                email="attacker@example.com",
                is_staff=True,
                is_superuser=True,
                is_active=True,
            ),
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert not User.objects.filter(email="attacker@example.com").exists()

    def test_get_not_allowed(self, api_client):
        response = api_client.get(self.url)
        assert response.status_code == status.HTTP_405_METHOD_NOT_ALLOWED

    def test_throttled_after_rate_exceeded(self, api_client):
        for i in range(20):
            api_client.post(
                self.url,
                {
                    "email": f"ratelimit{i}@example.com",
                    "password": "a-genuinely-strong-pass-1",
                    "username": "rate.limit",
                    "first_name": "Rate",
                    "last_name": "Limit",
                    "gender": "other",
                    "role": "attendee",
                },
            )
        response = api_client.post(
            self.url,
            {
                "email": "ratelimit-overflow@example.com",
                "password": "a-genuinely-strong-pass-1",
                "username": "rate.limit",
                "first_name": "Rate",
                "last_name": "Limit",
                "gender": "other",
                "role": "attendee",
            },
        )
        assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS


# ==================================================
# POST /auth/email-verifications/
# ==================================================


class TestVerifyEmail:
    url = "/auth/email-verifications/"

    def test_valid_token_activates_account(self, api_client):
        user = UserFactory(is_active=False, is_email_verified=False)
        token = generate_verification_token(user.id)

        response = api_client.post(self.url, {"token": token})

        assert response.status_code == status.HTTP_200_OK
        user.refresh_from_db()
        assert user.is_active is True
        assert user.is_email_verified is True

    @pytest.mark.parametrize("params", [{}, {"token": ""}, {"token": "garbage"}])
    def test_missing_or_invalid_token_returns_400(self, api_client, params):
        response = api_client.post(self.url, params)
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_already_verified_replay_still_returns_200(self, api_client):
        user = UserFactory(is_active=True, is_email_verified=True)
        token = generate_verification_token(user.id)

        response = api_client.post(self.url, {"token": token})

        assert response.status_code == status.HTTP_200_OK
        assert response.data["detail"] == "Email already verified."

    def test_clicking_the_same_verification_link_twice_is_safe(self, api_client):
        user = UserFactory(is_active=False, is_email_verified=False)
        token = generate_verification_token(user.id)

        first = api_client.post(self.url, {"token": token})
        second = api_client.post(self.url, {"token": token})

        assert first.status_code == status.HTTP_200_OK
        assert second.status_code == status.HTTP_200_OK
        user.refresh_from_db()
        assert user.is_active is True

    def test_throttled_after_rate_exceeded(self, api_client):
        for _ in range(20):
            api_client.post(self.url, {"token": "garbage"})
        response = api_client.post(self.url, {"token": "garbage"})
        assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS


# ==================================================
# POST /auth/login/
# ==================================================


class TestLogin:
    url = "/auth/login/"

    def test_active_user_correct_credentials_returns_tokens(self, api_client):
        UserFactory(email="active@example.com", is_active=True)
        response = api_client.post(
            self.url, {"email": "active@example.com", "password": "testpass123"}
        )
        assert response.status_code == status.HTTP_200_OK
        assert "access" in response.data
        assert "refresh" in response.data

    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER, Roles.ADMIN])
    def test_same_login_endpoint_identifies_every_role(self, api_client, role):
        from rest_framework_simplejwt.tokens import AccessToken

        UserFactory(email="who@example.com", is_active=True, role=role)
        response = api_client.post(
            self.url, {"email": "who@example.com", "password": "testpass123"}
        )
        assert response.status_code == status.HTTP_200_OK
        assert response.data["role"] == role
        assert AccessToken(response.data["access"])["role"] == role

    @pytest.mark.parametrize(
        "is_active, password",
        [(False, "testpass123"), (True, "wrong-password"), (None, "whatever123")],
        ids=["inactive", "wrong-password", "no-such-user"],
    )
    def test_bad_login_is_a_401(self, api_client, is_active, password):
        if is_active is not None:
            UserFactory(email="someone@example.com", is_active=is_active)
        response = api_client.post(
            self.url, {"email": "someone@example.com", "password": password}
        )
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_missing_credentials_rejected(self, api_client):
        response = api_client.post(self.url, {})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_login_email_case_insensitive(self, api_client):
        UserFactory(email="CaseSensitive@Example.com", is_active=True)
        response = api_client.post(
            self.url,
            {"email": "casesensitive@example.com", "password": "testpass123"},
        )
        assert response.status_code == status.HTTP_200_OK

    def test_throttled_after_rate_exceeded(self, api_client):
        for _ in range(10):
            api_client.post(
                self.url,
                {"email": "nobody@example.com", "password": "whatever123"},
            )
        response = api_client.post(
            self.url,
            {"email": "nobody@example.com", "password": "whatever123"},
        )
        assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS


# ==================================================
# POST /auth/refresh/
# ==================================================


class TestRefresh:
    url = "/auth/refresh/"

    def test_valid_refresh_returns_new_access_token(self, api_client):
        user = UserFactory(is_active=True)
        refresh = RefreshToken.for_user(user)

        response = api_client.post(self.url, {"refresh": str(refresh)})

        assert response.status_code == status.HTTP_200_OK
        assert "access" in response.data

    def test_invalid_refresh_rejected(self, api_client):
        response = api_client.post(self.url, {"refresh": "not-a-real-token"})
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_original_refresh_token_cannot_be_reused_after_rotation(self, api_client):
        user = UserFactory(is_active=True)
        original_refresh = RefreshToken.for_user(user)

        first = api_client.post(self.url, {"refresh": str(original_refresh)})
        assert first.status_code == status.HTTP_200_OK
        assert "refresh" in first.data

        second = api_client.post(self.url, {"refresh": str(original_refresh)})
        assert second.status_code == status.HTTP_401_UNAUTHORIZED

    def test_get_not_allowed(self, api_client):
        response = api_client.get(self.url)
        assert response.status_code == status.HTTP_405_METHOD_NOT_ALLOWED


# ==================================================
# POST /auth/logout/
# ==================================================


class TestLogout:
    url = "/auth/logout/"

    def test_logout_blacklists_refresh_token(self):
        user = UserFactory(is_active=True)
        refresh = RefreshToken.for_user(user)
        client = auth_client(user)

        response = client.post(self.url, {"refresh": str(refresh)})
        assert response.status_code == status.HTTP_205_RESET_CONTENT

        refresh_client = APIClient()
        replay = refresh_client.post("/auth/refresh/", {"refresh": str(refresh)})
        assert replay.status_code == status.HTTP_401_UNAUTHORIZED

    def test_logout_requires_authentication(self, api_client):
        user = UserFactory(is_active=True)
        refresh = RefreshToken.for_user(user)
        response = api_client.post(self.url, {"refresh": str(refresh)})
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_logout_rejects_garbage_refresh_token(self):
        user = UserFactory(is_active=True)
        client = auth_client(user)
        response = client.post(self.url, {"refresh": "not-a-real-token"})
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "refresh" in response.data

    def test_logout_rejects_garbage_access_token(self, api_client):
        api_client.credentials(HTTP_AUTHORIZATION="Bearer not-a-real-access-token")
        response = api_client.post(self.url, {"refresh": "irrelevant"})
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_logout_rejects_another_users_refresh_token(self):
        victim = UserFactory(is_active=True)
        attacker = UserFactory(is_active=True)
        victims_refresh = RefreshToken.for_user(victim)
        client = auth_client(attacker)

        response = client.post(self.url, {"refresh": str(victims_refresh)})

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "refresh" in response.data
        replay = APIClient().post("/auth/refresh/", {"refresh": str(victims_refresh)})
        assert replay.status_code == status.HTTP_200_OK

    def test_logout_rejects_already_blacklisted_token(self):
        user = UserFactory(is_active=True)
        refresh = RefreshToken.for_user(user)
        client = auth_client(user)

        first = client.post(self.url, {"refresh": str(refresh)})
        assert first.status_code == status.HTTP_205_RESET_CONTENT

        second = client.post(self.url, {"refresh": str(refresh)})
        assert second.status_code == status.HTTP_400_BAD_REQUEST
        assert "refresh" in second.data


# ==================================================
# GET/PATCH /auth/me/
# ==================================================


class TestMe:
    url = "/auth/me/"

    def test_requires_authentication(self, api_client):
        response = api_client.get(self.url)
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_garbage_access_token_rejected(self, api_client):
        api_client.credentials(HTTP_AUTHORIZATION="Bearer not-a-real-access-token")
        response = api_client.get(self.url)
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_expired_access_token_rejected(self, api_client):
        user = UserFactory(is_active=True)
        access = AccessToken.for_user(user)
        access.set_exp(lifetime=timedelta(seconds=-1))

        api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        response = api_client.get(self.url)
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_delete_not_allowed(self):
        user = UserFactory()
        client = auth_client(user)
        response = client.delete(self.url)
        assert response.status_code == status.HTTP_405_METHOD_NOT_ALLOWED

    def test_get_returns_own_profile(self):
        user = UserFactory(first_name="Ada", last_name="Lovelace")
        client = auth_client(user)
        response = client.get(self.url)
        assert response.status_code == status.HTTP_200_OK
        assert response.data["email"] == user.email
        assert response.data["first_name"] == "Ada"

    def test_patch_updates_own_name(self):
        user = UserFactory(first_name="Old")
        client = auth_client(user)
        response = client.patch(self.url, {"first_name": "New"})
        assert response.status_code == status.HTTP_200_OK
        user.refresh_from_db()
        assert user.first_name == "New"

    def test_patch_cannot_change_email_or_role(self):
        user = UserFactory(email="original@example.com", role=Roles.ATTENDEE)
        client = auth_client(user)
        response = client.patch(
            self.url, {"email": "hacked@example.com", "role": Roles.ADMIN}
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        user.refresh_from_db()
        assert user.email == "original@example.com"
        assert user.role == Roles.ATTENDEE

    def test_cannot_see_or_edit_another_users_profile(self):
        UserFactory(email="victim@example.com", first_name="Victim")
        attacker = UserFactory(email="attacker@example.com", first_name="Attacker")
        client = auth_client(attacker)

        response = client.get(self.url)

        assert response.data["email"] == "attacker@example.com"
        assert response.data["email"] != "victim@example.com"


# ==================================================
# POST /auth/password-reset/, POST /auth/password-reset/confirm/
# ==================================================


class TestPasswordResetRequest:
    url = "/auth/password-reset/"

    def test_request_for_existing_user_sends_email_and_returns_200(
        self, api_client, django_capture_on_commit_callbacks
    ):
        user = UserFactory()
        with django_capture_on_commit_callbacks(execute=True):
            response = api_client.post(self.url, {"email": user.email})
        assert response.status_code == status.HTTP_200_OK
        assert len(mail.outbox) == 1
        assert mail.outbox[0].to == [user.email]

    def test_request_for_unknown_email_returns_same_200_and_sends_nothing(
        self, api_client
    ):
        response = api_client.post(self.url, {"email": "nobody@example.com"})
        assert response.status_code == status.HTTP_200_OK
        assert len(mail.outbox) == 0

    def test_response_body_identical_for_existing_and_unknown_email(self, api_client):
        user = UserFactory()
        known = api_client.post(self.url, {"email": user.email})
        unknown = api_client.post(self.url, {"email": "nobody@example.com"})
        assert known.data == unknown.data

    @pytest.mark.parametrize("data", [{"email": "not-an-email"}, {}])
    def test_missing_or_malformed_email_returns_400(self, api_client, data):
        response = api_client.post(self.url, data)
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_throttled_after_rate_exceeded(self, api_client):
        for _ in range(5):
            api_client.post(self.url, {"email": "nobody@example.com"})
        response = api_client.post(self.url, {"email": "nobody@example.com"})
        assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS


class TestPasswordResetConfirm:
    url = "/auth/password-reset/confirm/"

    def test_valid_token_resets_password(self, api_client):
        user = UserFactory()
        user.set_password("original-strong-pass-1")
        user.save()
        token = generate_password_reset_token(user)

        response = api_client.post(
            self.url, {"token": token, "new_password": "a-new-strong-pass-2"}
        )

        assert response.status_code == status.HTTP_200_OK
        user.refresh_from_db()
        assert user.check_password("a-new-strong-pass-2")

    def test_reset_password_can_log_in_with_new_password(self, api_client):
        user = UserFactory(email="reset-me@example.com")
        token = generate_password_reset_token(user)
        api_client.post(
            self.url, {"token": token, "new_password": "a-new-strong-pass-2"}
        )

        login = APIClient().post(
            "/auth/login/",
            {"email": "reset-me@example.com", "password": "a-new-strong-pass-2"},
        )
        assert login.status_code == status.HTTP_200_OK

    def test_invalid_token_returns_400(self, api_client):
        response = api_client.post(
            self.url, {"token": "garbage", "new_password": "a-new-strong-pass-2"}
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_missing_fields_returns_400(self, api_client):
        response = api_client.post(self.url, {})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_weak_password_rejected(self, api_client):
        user = UserFactory()
        token = generate_password_reset_token(user)
        response = api_client.post(self.url, {"token": token, "new_password": "123"})
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        user.refresh_from_db()
        assert not user.check_password("123")

    def test_token_cannot_be_reused(self, api_client):
        user = UserFactory()
        token = generate_password_reset_token(user)

        first = api_client.post(
            self.url, {"token": token, "new_password": "first-strong-pass-1"}
        )
        assert first.status_code == status.HTTP_200_OK

        second = api_client.post(
            self.url, {"token": token, "new_password": "second-strong-pass-2"}
        )
        assert second.status_code == status.HTTP_400_BAD_REQUEST

    def test_throttled_after_rate_exceeded(self, api_client):
        for _ in range(5):
            api_client.post(
                self.url, {"token": "garbage", "new_password": "a-strong-pass-1"}
            )
        response = api_client.post(
            self.url, {"token": "garbage", "new_password": "a-strong-pass-1"}
        )
        assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS


# ==================================================
# POST /auth/ws-tickets/
# ==================================================


class TestWsTicket:
    url = "/auth/ws-tickets/"

    def test_requires_authentication(self, api_client):
        response = api_client.post(self.url)
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_authenticated_user_receives_ticket_and_expiry(self):
        user = UserFactory()
        client = auth_client(user)

        response = client.post(self.url)

        assert response.status_code == status.HTTP_200_OK
        assert isinstance(response.data["ticket"], str)
        assert len(response.data["ticket"]) > 20
        assert "expires_at" in response.data

    def test_ticket_is_actually_redeemable_for_the_requesting_user(self):
        from apps.users.services import validate_and_consume_ws_ticket

        user = UserFactory()
        client = auth_client(user)

        response = client.post(self.url)
        ticket = response.data["ticket"]

        assert validate_and_consume_ws_ticket(ticket) == user.id

    def test_each_call_issues_a_distinct_ticket(self):
        user = UserFactory()
        client = auth_client(user)

        first = client.post(self.url).data["ticket"]
        second = client.post(self.url).data["ticket"]

        assert first != second

    def test_throttled_after_rate_exceeded(self):
        user = UserFactory()
        client = auth_client(user)

        for _ in range(20):
            client.post(self.url)
        response = client.post(self.url)

        assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS


class TestRefreshForDeletedUser:
    def test_refresh_token_of_a_deleted_user_is_a_401_not_a_500(self):
        user = UserFactory()
        refresh = str(RefreshToken.for_user(user))
        OutstandingToken.objects.filter(user=user).delete()
        user.delete()

        response = APIClient(raise_request_exception=False).post(
            "/auth/refresh/", {"refresh": refresh}, format="json"
        )

        assert response.status_code == 401


class TestRefreshForDeactivatedUser:
    def test_refresh_token_of_a_deactivated_user_is_rejected(self):
        user = UserFactory()
        refresh = str(RefreshToken.for_user(user))
        User.objects.filter(pk=user.pk).update(is_active=False)

        response = APIClient(raise_request_exception=False).post(
            "/auth/refresh/", {"refresh": refresh}, format="json"
        )

        assert response.status_code == 401
        assert "access" not in response.data

    def test_reactivated_user_can_refresh_again(self):
        user = UserFactory()
        refresh = str(RefreshToken.for_user(user))
        User.objects.filter(pk=user.pk).update(is_active=False)
        User.objects.filter(pk=user.pk).update(is_active=True)

        response = APIClient().post("/auth/refresh/", {"refresh": refresh})

        assert response.status_code == 200
        assert "access" in response.data


class TestProfile:
    def test_gender_cannot_be_blanked_through_patch(self):
        user = UserFactory(gender="male")
        response = auth_client(user).patch("/auth/me/", {"gender": ""}, format="json")
        assert response.status_code == 400


class TestThrottleIdentity:
    def test_rotating_a_forged_x_forwarded_for_prefix_does_not_reset_the_login_limit(
        self,
    ):
        cache.clear()
        user = UserFactory()
        client = APIClient()
        codes = []
        for i in range(14):
            codes.append(
                client.post(
                    "/auth/login/",
                    {"email": user.email, "password": "wrong"},
                    format="json",
                    HTTP_X_FORWARDED_FOR=f"10.0.0.{i}, 203.0.113.7",
                ).status_code
            )
        assert codes[:10] == [401] * 10
        assert 429 in codes[10:]


# ==================================================
# GET /admin/users/
# ==================================================


class TestAdminUserList:
    url = "/admin/users/"

    def test_admin_can_list_users(self, admin_client):
        UserFactory.create_batch(3)
        response = admin_client.get(self.url)
        assert response.status_code == status.HTTP_200_OK

    def test_non_admin_rejected(self):
        client = auth_client(UserFactory(role=Roles.ORGANIZER))
        response = client.get(self.url)
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_rejected(self, api_client):
        response = api_client.get(self.url)
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    @pytest.mark.parametrize("search", ["JANE", "jane do", "doe"])
    def test_search_matches_part_of_the_name(self, admin_client, search):
        jane = UserFactory(first_name="Jane", last_name="Doe")
        UserFactory(first_name="Omar", last_name="Khan")

        response = admin_client.get(self.url, {"search": search})

        assert [row["id"] for row in results(response)] == [str(jane.pk)]

    @pytest.mark.parametrize("search", ["jd_99", "@jd_99", "JD_"])
    def test_search_matches_part_of_the_username(self, admin_client, search):
        jane = UserFactory(username="jd_99")
        UserFactory(username="omar")

        response = admin_client.get(self.url, {"search": search})

        found = [(row["id"], row["username"]) for row in results(response)]
        assert found == [(str(jane.pk), "jd_99")]

    def test_a_row_has_only_what_the_page_shows(self, admin_client, organizer_user):
        rows = results(admin_client.get(self.url))
        row = next(row for row in rows if row["id"] == str(organizer_user.pk))
        assert set(row) == {
            "id",
            "username",
            "role",
            "first_name",
            "last_name",
            "full_name",
            "avatar",
            "is_active",
            "created_at",
        }

    def test_a_sign_up_nobody_activated_is_not_listed(self, admin_client):
        UserFactory(username="probe.new", is_active=False)
        UserFactory(username="probe.off", is_active=False, is_email_verified=True)
        UserFactory(username="probe.gone", is_active=False, deleted_at=timezone.now())

        response = admin_client.get(self.url, {"search": "probe."})

        found = {row["username"] for row in results(response)}
        assert found == {"probe.off", "probe.gone"}

    def test_an_email_is_neither_shown_nor_searchable(self, admin_client):
        UserFactory(email="hidden.address@mail.test")

        assert "email" not in results(admin_client.get(self.url))[0]
        found = admin_client.get(self.url, {"search": "hidden.address"})
        assert results(found) == []

    def test_role_filter_returns_only_matching_role(self, admin_client):
        UserFactory(role=Roles.ORGANIZER)
        UserFactory(role=Roles.ATTENDEE)

        response = admin_client.get(self.url, {"role": Roles.ORGANIZER})

        roles = {row["role"] for row in results(response)}
        assert roles == {Roles.ORGANIZER}

    def test_invalid_role_filter_value_rejected(self, admin_client):
        response = admin_client.get(self.url, {"role": "not-a-real-role"})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_default_ordering_is_newest_first(self, admin_client):
        first = UserFactory()
        second = UserFactory()

        response = admin_client.get(self.url)

        ids = [row["id"] for row in results(response)]
        assert ids.index(str(second.pk)) < ids.index(str(first.pk))


def _list_urls(patterns=None, prefix=""):
    for pattern in patterns or get_resolver().url_patterns:
        route = prefix + str(pattern.pattern).removeprefix("^").removesuffix("$")
        if route.startswith("django-admin"):
            continue
        if hasattr(pattern, "url_patterns"):
            yield from _list_urls(pattern.url_patterns, route)
        elif not pattern.pattern.regex.groups:
            yield f"/{route}"


@pytest.mark.parametrize("role", [Roles.ADMIN, Roles.ORGANIZER])
def test_no_page_shows_another_persons_email(role):
    organizer = UserFactory(role=Roles.ORGANIZER, email="organizer@private.test")
    buyer = UserFactory(email="buyer@private.test")
    completed = EventFactory(organizer=organizer, status=Event.Status.COMPLETED)
    live = EventFactory(organizer=organizer, status=Event.Status.APPROVED)
    for event in (completed, live):
        sell_ticket(event, user=buyer)
    if role == Roles.ORGANIZER:
        viewer, others = organizer, ["buyer@private.test"]
    else:
        viewer = UserFactory(role=Roles.ADMIN)
        others = ["buyer@private.test", "organizer@private.test"]
    client = auth_client(viewer)

    urls = [*_list_urls(), f"/events/{live.pk}/"]
    urls += [
        f"/events/{event.pk}/{page}/"
        for event in (completed, live)
        for page in ("sales", "sales/tickets")
    ]
    answers = {url: client.get(url) for url in urls}

    read = [url for url, answer in answers.items() if answer.status_code == 200]
    assert len(read) > 8, {url: a.status_code for url, a in answers.items()}
    assert f"/events/{completed.pk}/sales/tickets/" in read
    leaks = [
        url for url in read for email in others if email in str(answers[url].content)
    ]
    assert leaks == []


# ==================================================
# Roles are not changeable through the API
# ==================================================


class TestRolesAreNotChangeableViaApi:
    @pytest.mark.parametrize("method", ["patch", "put", "post"])
    def test_role_endpoint_no_longer_exists(self, admin_client, method):
        target = UserFactory(role=Roles.ATTENDEE)
        response = getattr(admin_client, method)(
            f"/admin/users/{target.pk}/role/", {"role": Roles.ADMIN}
        )
        assert response.status_code == status.HTTP_404_NOT_FOUND
        target.refresh_from_db()
        assert target.role == Roles.ATTENDEE


def test_admin_routes_resolve_to_dedicated_views(admin_user):
    assert resolve("/admin/users/").func.cls == AdminUserListView


class TestChangeUsername:
    def _change(self, user, username):
        return auth_client(user).patch(
            "/auth/me/", {"username": username}, format="json"
        )

    def test_is_stored_in_small_letters(self):
        user = UserFactory()
        assert self._change(user, " Ana.Ruiz ").data["username"] == "ana.ruiz"
        user.refresh_from_db()
        assert user.username == "ana.ruiz"

    def test_your_own_username_can_be_sent_back(self):
        user = UserFactory(username="ana.ruiz")
        assert self._change(user, "ana.ruiz").status_code == status.HTTP_200_OK

    @pytest.mark.parametrize("username", ["omar", "OMAR", "support", "a..b"])
    def test_a_taken_or_bad_one_is_a_field_error(self, username):
        UserFactory(username="omar")
        response = self._change(UserFactory(), username)
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert set(response.data) == {"username"}

    def test_one_nobody_activated_can_be_taken(self):
        UserFactory(username="probe", is_active=False)
        assert self._change(UserFactory(), "probe").data["username"] == "probe"

    @pytest.mark.django_db(transaction=True)
    def test_two_people_racing_for_one_username(self):
        users = UserFactory.create_batch(2)
        responses = race(*(lambda u=u: self._change(u, "ana.ruiz") for u in users))
        assert sorted(r.status_code for r in responses) == [200, 400]


def test_profile_name_uses_the_allow_list():
    response = auth_client(UserFactory()).patch(
        "/auth/me/", {"first_name": "<b>x</b>"}, format="json"
    )
    assert response.status_code == 400 and "first_name" in response.data


class TestDeleteAccount:
    url = "/auth/me/deletion/"
    password = "testpass123"

    def test_deletes_with_204(self):
        user = UserFactory()
        response = auth_client(user).post(
            self.url, {"password": self.password}, format="json"
        )
        assert response.status_code == status.HTTP_204_NO_CONTENT

    def test_wrong_password_is_a_field_error(self):
        response = auth_client(UserFactory()).post(
            self.url, {"password": "nope"}, format="json"
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "password" in response.data

    def test_blocked_lists_every_reason(self):
        user = UserFactory()
        BookingFactory(user=user, status=Booking.Status.PENDING)
        failed_refund(BookingFactory(user=user, status=Booking.Status.REFUNDED))
        response = auth_client(user).post(
            self.url, {"password": self.password}, format="json"
        )
        assert response.status_code == status.HTTP_409_CONFLICT
        assert len(response.data["reasons"]) == 2

    def test_anonymous_is_rejected(self):
        response = APIClient().post(
            self.url, {"password": self.password}, format="json"
        )
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_only_the_logged_in_user_is_deleted(self):
        user, other = UserFactory(), UserFactory()
        response = auth_client(user).post(
            self.url,
            {"password": self.password, "id": str(other.id), "email": other.email},
            format="json",
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        user.refresh_from_db()
        assert user.is_active and user.deleted_at is None
        other.refresh_from_db()
        assert other.is_active and other.deleted_at is None

    def test_guessing_the_password_is_stopped_after_five_tries(self):
        user = UserFactory()
        client = auth_client(user)
        codes = [
            client.post(self.url, {"password": "guess"}, format="json").status_code
            for _ in range(6)
        ]
        assert codes == [400] * 5 + [429]
        # blocked even with the right password
        response = client.post(self.url, {"password": self.password}, format="json")
        assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS
        user.refresh_from_db()
        assert user.is_active

    def test_the_limit_is_per_user(self):
        for _ in range(5):
            auth_client(UserFactory()).post(
                self.url, {"password": "guess"}, format="json"
            )
        response = auth_client(UserFactory()).post(
            self.url, {"password": "guess"}, format="json"
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_email_can_register_again_after_deletion(self):
        user = UserFactory()
        email = user.email
        auth_client(user).post(self.url, {"password": self.password}, format="json")
        response = APIClient().post(
            "/auth/register/",
            {
                "email": email,
                "password": "a-genuinely-strong-pass-1",
                "username": "new.user",
                "first_name": "New",
                "last_name": "Person",
                "gender": "other",
                "role": "attendee",
            },
        )
        assert response.status_code == status.HTTP_202_ACCEPTED, response.data

    def test_deleted_user_access_token_stops_working(self):
        user = UserFactory()
        access = str(RefreshToken.for_user(user).access_token)
        auth_client(user).post(self.url, {"password": self.password}, format="json")
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        assert client.get("/auth/me/").status_code == status.HTTP_401_UNAUTHORIZED


class TestPassword:
    url = "/auth/me/password/"

    def _change(self, client, current="testpass123", new="a-new-strong-pass-2"):
        return client.post(
            self.url,
            {"current_password": current, "new_password": new},
            format="json",
        )

    def test_changes_it_and_keeps_only_this_device_signed_in(self):
        user = UserFactory()
        other_device = str(RefreshToken.for_user(user))
        response = self._change(auth_client(user))
        assert response.status_code == status.HTTP_200_OK

        user.refresh_from_db()
        assert user.check_password("a-new-strong-pass-2")
        client = APIClient()
        assert AccessToken(response.data["access"])["role"] == user.role
        old = client.post("/auth/refresh/", {"refresh": other_device})
        assert old.status_code == status.HTTP_401_UNAUTHORIZED
        new = client.post("/auth/refresh/", {"refresh": response.data["refresh"]})
        assert new.status_code == status.HTTP_200_OK

    def test_a_new_password_ends_older_access_tokens_at_once(self):
        user = UserFactory()
        stolen = auth_client(user)
        assert stolen.get("/auth/me/").status_code == 200

        changed = auth_client(user).post(
            "/auth/me/password/",
            {
                "current_password": "testpass123",
                "new_password": "a-genuinely-strong-pass-1",
            },
            format="json",
        )

        assert stolen.get("/auth/me/").status_code == 401
        mine = APIClient()
        mine.credentials(HTTP_AUTHORIZATION=f"Bearer {changed.data['access']}")
        assert mine.get("/auth/me/").status_code == 200

    def test_wrong_current_password_is_a_field_error(self):
        response = self._change(auth_client(UserFactory()), current="nope")
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert list(response.data) == ["current_password"]

    def test_new_password_follows_the_sign_up_rules(self):
        user = UserFactory(email="olivia.bennett@example.com")
        client = auth_client(user)
        for weak in ("short1", "1234567890", "password123", "olivia.bennett"):
            response = self._change(client, new=weak)
            assert response.status_code == status.HTTP_400_BAD_REQUEST
            assert list(response.data) == ["new_password"]
        user.refresh_from_db()
        assert user.check_password("testpass123")

    def test_anonymous_is_rejected(self):
        assert self._change(APIClient()).status_code == status.HTTP_401_UNAUTHORIZED

    def test_guessing_is_stopped_after_ten_tries(self):
        client = auth_client(UserFactory())
        codes = [self._change(client, current="nope").status_code for _ in range(11)]
        assert codes == [400] * 10 + [429]


def test_an_old_verification_link_does_not_revive_a_deleted_account():
    user = UserFactory()
    token = generate_verification_token(user.id)
    delete_account(user, "testpass123")

    response = APIClient().post("/auth/email-verifications/", {"token": token})

    assert response.status_code == status.HTTP_400_BAD_REQUEST
    user.refresh_from_db()
    assert not user.is_active and not user.is_email_verified


class TestOrganizerPayoutDetails:
    url = "/auth/register/"

    def _organizer(self, **overrides):
        return {
            "email": "organizer@example.com",
            "password": "a-genuinely-strong-pass-1",
            "username": "new.user",
            "first_name": "New",
            "last_name": "Organizer",
            "gender": "female",
            "role": "organizer",
            "payout_account": _new_payout_account(),
            **overrides,
        }

    def test_organizer_sign_up_saves_the_issued_number(self, api_client):
        issued = account_numbers.issue()
        payload = self._organizer(
            payout_account=_new_payout_account(number_token=issued["token"])
        )

        response = api_client.post(self.url, payload, format="json")

        assert response.status_code == status.HTTP_202_ACCEPTED
        account = PayoutAccount.objects.get(organizer__email="organizer@example.com")
        assert account_numbers.decrypt(account.account_number) == issued["number"]
        assert (account.method, account.provider) == ("wallet", "JazzCash")

    def test_organizers_must_give_payout_details(self, api_client):
        payload = self._organizer()
        del payload["payout_account"]

        response = api_client.post(self.url, payload, format="json")

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "payout_account" in response.data

    def test_attendees_cant_send_payout_details(self, api_client):
        response = api_client.post(
            self.url, self._organizer(role="attendee"), format="json"
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "payout_account" in response.data

    @pytest.mark.parametrize(
        "change",
        [
            {"number_token": "1234567812345678"},
            {"account_number": "1234567812345678"},
            {"method": "crypto"},
            {"holder_name": "<b>x</b>"},
        ],
    )
    def test_typed_numbers_and_bad_fields_are_refused(self, api_client, change):
        payload = self._organizer(payout_account=_new_payout_account(**change))

        response = api_client.post(self.url, payload, format="json")

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert not User.objects.filter(email="organizer@example.com").exists()

    def test_a_used_number_is_a_409_whether_or_not_the_email_exists(self, api_client):
        token = account_numbers.issue()["token"]
        first = self._organizer(payout_account=_new_payout_account(number_token=token))
        assert api_client.post(self.url, first, format="json").status_code == 202
        cache.clear()  # the register throttle

        for email in ("someone-new@example.com", "organizer@example.com"):
            again = self._organizer(
                email=email, payout_account=_new_payout_account(number_token=token)
            )
            response = api_client.post(self.url, again, format="json")
            assert response.status_code == status.HTTP_409_CONFLICT

    @pytest.mark.parametrize("has_account", [True, False])
    def test_a_reused_number_does_not_tell_if_the_first_email_was_new(
        self, api_client, has_account
    ):
        if has_account:
            UserFactory(email="target@example.com")
        account = _new_payout_account()
        first = self._organizer(email="target@example.com", payout_account=account)
        assert api_client.post(self.url, first, format="json").status_code == 202

        second = self._organizer(username="another", payout_account=account)
        response = api_client.post(self.url, second, format="json")

        assert response.status_code == status.HTTP_409_CONFLICT

    def test_me_shows_the_masked_number_and_edits_only_name_and_provider(self):
        organizer = UserFactory(role=Roles.ORGANIZER)
        number = account_numbers.decrypt(organizer.payout_account.account_number)
        client = auth_client(organizer)

        shown = client.get("/auth/me/").data["payout_account"]
        assert shown["account_number"] == f"•••• {number[-4:]}"

        response = client.patch(
            "/auth/me/",
            {"payout_account": {"provider": "Easypaisa", "holder_name": "N. O."}},
            format="json",
        )
        assert response.status_code == status.HTTP_200_OK
        assert response.data["payout_account"]["provider"] == "Easypaisa"

        for locked in ({"method": "bank"}, {"account_number": "1111222233334444"}):
            response = client.patch(
                "/auth/me/", {"payout_account": locked}, format="json"
            )
            assert response.status_code == status.HTTP_400_BAD_REQUEST
        organizer.payout_account.refresh_from_db()
        assert account_numbers.decrypt(organizer.payout_account.account_number) == (
            number
        )

    def test_attendees_have_no_payout_account_to_edit(self):
        client = auth_client(UserFactory())

        assert client.get("/auth/me/").data["payout_account"] is None
        response = client.patch(
            "/auth/me/", {"payout_account": {"provider": "Bank"}}, format="json"
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_deleting_the_account_wipes_the_holder_name(self):
        organizer = UserFactory(role=Roles.ORGANIZER)

        delete_account(organizer, "testpass123")

        organizer.payout_account.refresh_from_db()
        assert organizer.payout_account.holder_name == "Deleted user"


@pytest.mark.parametrize(
    ("url", "field", "extra"),
    [
        ("/auth/email-verifications/", "token", {}),
        ("/auth/password-reset/confirm/", "token", {"new_password": "Str0ng-pass!"}),
        ("/auth/logout/", "refresh", {}),
        ("/auth/refresh/", "refresh", {}),
    ],
)
def test_an_overlong_token_is_refused_before_it_is_checked(url, field, extra):
    client = auth_client(UserFactory()) if url == "/auth/logout/" else APIClient()
    response = client.post(url, {field: "x" * (TOKEN_MAX_LENGTH + 1), **extra})
    assert response.status_code == status.HTTP_400_BAD_REQUEST
    assert field in response.data
