import threading
import time
import uuid
from datetime import timedelta
from functools import partial
from unittest.mock import MagicMock, patch

import pytest
import requests
from django.contrib.auth.tokens import default_token_generator
from django.core import mail
from django.core.cache import cache
from django.db import OperationalError, connection
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.token_blacklist.models import (
    BlacklistedToken,
    OutstandingToken,
)
from rest_framework_simplejwt.tokens import RefreshToken

from apps.bookings.factories import BookingFactory
from apps.bookings.models import Booking
from apps.bookings.services import create_booking_from_hold
from apps.common.constants import Roles
from apps.events.factories import EventFactory
from apps.events.models import Event
from apps.payments.models import Refund
from apps.payouts.factories import OrganizerPayoutFactory
from apps.payouts.models import OrganizerPayout, PayoutAccount
from apps.seating.factories import EventSeatFactory, SeatHoldFactory
from apps.seating.models import EventSeat
from apps.tickets.factories import TicketFactory
from apps.tickets.models import Ticket
from apps.tickets.services import _ticket_pdf_cache_key
from apps.users.tokens import (
    verify_token,
)
from tests.helpers import failed_refund, race

from ..factories import UserFactory
from ..models import User
from ..serializers import RegisterSerializer
from ..services import (
    AccountDeletionBlockedError,
    IncorrectPasswordError,
    UsernameTakenError,
    account_for_mailbox,
    change_password,
    delete_account,
    flush_expired_tokens,
    issue_ws_ticket,
    register_user,
    request_password_reset,
    reset_password,
    send_password_reset_email,
    send_verification_email,
    validate_and_consume_ws_ticket,
    verify_turnstile,
    verify_user_email,
)
from ..tokens import generate_password_reset_token, generate_verification_token

# ==================================================
# send_verification_email
# ==================================================


@pytest.mark.django_db
def test_send_verification_email_contains_working_token():
    user = UserFactory(is_active=False, first_name="Zebedee")
    send_verification_email(user)

    assert len(mail.outbox) == 1
    sent = mail.outbox[0]
    assert sent.to == [user.email]
    assert "/verify-email?token=" in sent.body

    token = sent.body.split("token=")[1].split()[0]

    assert verify_token(token) == str(user.id)
    assert user.first_name not in sent.body


@pytest.mark.django_db
def test_verification_email_link_points_at_the_frontend_page(settings):
    settings.FRONTEND_URL = "http://app.example.test"

    user = UserFactory(is_active=False)
    send_verification_email(user)

    sent = mail.outbox[0]
    assert "http://app.example.test/verify-email?token=" in sent.body


# ==================================================
# register_user
# ==================================================


@pytest.mark.django_db(transaction=True)
def test_register_user_creates_user_and_sends_email_after_commit():
    serializer = RegisterSerializer(
        data={
            "email": "newuser@example.com",
            "password": "a-genuinely-strong-pass-1",
            "username": "new.user",
            "first_name": "New",
            "last_name": "User",
            "gender": "other",
            "role": "attendee",
        }
    )
    assert serializer.is_valid(), serializer.errors

    user = register_user(serializer)

    assert user.pk is not None
    assert user.is_active is False
    assert len(mail.outbox) == 1
    assert mail.outbox[0].to == [user.email]


def _sign_up(email, username="new.user"):
    serializer = RegisterSerializer(
        data={
            "email": email,
            "password": "a-genuinely-strong-pass-1",
            "username": username,
            "first_name": "New",
            "last_name": "User",
            "gender": "other",
            "role": "attendee",
        }
    )
    assert serializer.is_valid(), serializer.errors
    return register_user(serializer)


@pytest.mark.django_db
@pytest.mark.parametrize(
    "existing, new, same_mailbox",
    [
        ("ana@gmail.com", "ana+tickets@gmail.com", True),
        ("ana@gmail.com", "a.n.a@gmail.com", True),
        ("ana@gmail.com", "A.NA+2@GoogleMail.com", True),
        ("ana+old@example.com", "ana@example.com", True),
        ("Taken@Example.com", "taken@example.com", True),
        ("a.na@example.com", "ana@example.com", False),
        ("ana@gmail.com", "ana@example.com", False),
        ("anna@gmail.com", "ana@gmail.com", False),
    ],
)
def test_one_mailbox_gets_one_account_and_its_owner_hears_about_the_attempt(
    django_capture_on_commit_callbacks, existing, new, same_mailbox
):
    owner = UserFactory(email=existing, is_email_verified=True)

    with django_capture_on_commit_callbacks(execute=True):
        created = _sign_up(new)

    if same_mailbox:
        assert created is None
        assert User.objects.count() == 1
        assert [m.to for m in mail.outbox] == [[owner.email]]
        assert mail.outbox[0].subject == "You already have an Eventra account"
    else:
        assert created is not None and User.objects.count() == 2
        assert mail.outbox[0].subject == "Verify your email to finish signing up"


@pytest.mark.django_db
def test_a_new_sign_up_replaces_an_account_nobody_activated(
    django_capture_on_commit_callbacks,
):
    squatter = UserFactory(
        email="late@example.com",
        role=Roles.ORGANIZER,
        password="attackers-pass-1",
        is_active=False,
    )
    old_link = generate_verification_token(squatter.id)

    with django_capture_on_commit_callbacks(execute=True):
        owner = _sign_up("late@example.com")

    assert User.objects.get() == owner
    assert owner.role == Roles.ATTENDEE
    assert owner.check_password("a-genuinely-strong-pass-1")
    assert not PayoutAccount.objects.exists()
    assert verify_user_email(old_link) is None
    assert [m.to for m in mail.outbox] == [[owner.email]]
    assert mail.outbox[0].subject == "Verify your email to finish signing up"


@pytest.mark.django_db
@pytest.mark.parametrize("email", ["owner@example.com", "someone.else@example.com"])
def test_a_taken_username_says_nothing_about_the_email(email):
    UserFactory(email="owner@example.com", username="ana.ruiz")

    with pytest.raises(UsernameTakenError):
        _sign_up(email, username="ana.ruiz")


@pytest.mark.django_db
def test_signing_up_again_before_activating_can_keep_the_username():
    UserFactory(email="late@example.com", username="ana.ruiz", is_active=False)

    assert _sign_up("late@example.com", username="ana.ruiz") is not None

    assert User.objects.get().username == "ana.ruiz"


@pytest.mark.django_db
@pytest.mark.parametrize("has_account", [True, False])
def test_a_second_sign_up_does_not_tell_if_the_first_email_was_new(has_account):
    if has_account:
        UserFactory(email="target@example.com")
    _sign_up("target@example.com", username="probe")

    assert _sign_up("prober@example.com", username="probe").username == "probe"


@pytest.mark.django_db(transaction=True)
def test_two_sign_ups_racing_for_one_username():
    outcomes = race(
        lambda: _sign_up("one@example.com"), lambda: _sign_up("two@example.com")
    )

    assert [type(o).__name__ for o in outcomes] == ["User", "User"]
    assert User.objects.filter(username="new.user").count() == 1


@pytest.mark.django_db
def test_a_never_verified_account_with_events_is_not_replaced():
    organizer = EventFactory(organizer__is_active=False).organizer

    assert _sign_up(organizer.email) is None

    assert User.objects.get() == organizer
    assert PayoutAccount.objects.filter(organizer=organizer).exists()


@pytest.mark.django_db(transaction=True)
def test_activating_while_signing_up_again_never_mixes_the_two():
    first = UserFactory(email="late@example.com", is_active=False)
    link = generate_verification_token(first.id)

    activated, replaced = race(
        lambda: verify_user_email(link), lambda: _sign_up("late@example.com")
    )

    assert (activated is None) == (replaced is not None)
    user = User.objects.get()
    assert user == (replaced or first)
    assert user.is_active == (replaced is None)


@pytest.mark.django_db
def test_a_taken_mailbox_still_costs_a_password_hash(monkeypatch):
    UserFactory(email="taken@example.com")
    hashed = []
    monkeypatch.setattr(
        "apps.users.services.make_password", lambda raw: hashed.append(raw)
    )

    _sign_up("taken@example.com")

    assert hashed == ["a-genuinely-strong-pass-1"]


@pytest.mark.django_db
def test_a_sign_up_that_loses_the_race_is_answered_like_a_taken_mailbox(
    monkeypatch, django_capture_on_commit_callbacks
):
    owner = UserFactory(email="race@example.com", is_email_verified=True)
    lookups = iter([None, owner])
    monkeypatch.setattr(
        "apps.users.services.account_for_mailbox", lambda email: next(lookups)
    )

    with django_capture_on_commit_callbacks(execute=True):
        assert _sign_up("race@example.com") is None

    assert User.objects.count() == 1
    assert mail.outbox[0].subject == "You already have an Eventra account"


@pytest.mark.django_db
def test_a_demo_account_gets_no_password_reset_email():
    user = UserFactory(email="dana.reed482@demo.invalid", is_demo=True)
    send_password_reset_email(user)
    assert mail.outbox == []


@pytest.mark.django_db
def test_account_for_mailbox_matches_aliases():
    owner = UserFactory(email="ana@gmail.com")
    assert account_for_mailbox("A.na+x@googlemail.com") == owner
    assert account_for_mailbox("bob@gmail.com") is None


@pytest.mark.django_db(transaction=True)
def test_register_user_survives_email_send_failure(caplog):

    serializer = RegisterSerializer(
        data={
            "email": "resilient@example.com",
            "password": "a-genuinely-strong-pass-1",
            "username": "new.user",
            "first_name": "New",
            "last_name": "User",
            "gender": "other",
            "role": "attendee",
        }
    )
    assert serializer.is_valid(), serializer.errors

    with patch(
        "apps.users.tasks.send_verification_email",
        side_effect=RuntimeError("SMTP is down"),
    ), caplog.at_level("ERROR"):
        user = register_user(serializer)

    assert user.pk is not None
    assert User.objects.filter(email="resilient@example.com").exists()
    assert len(mail.outbox) == 0
    assert "on_commit" in caplog.text


# ==================================================
# verify_user_email
# ==================================================


@pytest.mark.django_db
def test_verify_user_email_activates_unverified_user():
    user = UserFactory(is_active=False, is_email_verified=False)
    token = generate_verification_token(user.id)

    result = verify_user_email(token)

    assert result is not None
    verified_user, was_newly_verified = result
    assert was_newly_verified is True
    verified_user.refresh_from_db()
    assert verified_user.is_active is True
    assert verified_user.is_email_verified is True


@pytest.mark.django_db
def test_verify_user_email_replay_is_idempotent_not_an_error():
    user = UserFactory(is_active=False, is_email_verified=False)
    token = generate_verification_token(user.id)

    verify_user_email(token)
    result = verify_user_email(token)

    assert result is not None
    _, was_newly_verified = result
    assert was_newly_verified is False


@pytest.mark.django_db
def test_verify_user_email_invalid_token_returns_none():
    assert verify_user_email("garbage-token") is None


@pytest.mark.django_db
def test_verify_user_email_token_for_deleted_user_returns_none():
    nonexistent_user_id = uuid.uuid4()
    token = generate_verification_token(nonexistent_user_id)
    assert verify_user_email(token) is None


@pytest.mark.django_db
def test_verify_user_email_bumps_last_updated():
    user = UserFactory(is_active=False, is_email_verified=False)
    original_last_updated = user.last_updated
    token = generate_verification_token(user.id)

    verify_user_email(token)

    user.refresh_from_db()
    assert user.last_updated > original_last_updated


# ==================================================
# send_password_reset_email
# ==================================================


@pytest.mark.django_db
def test_send_password_reset_email_contains_working_token():
    user = UserFactory()
    send_password_reset_email(user)

    assert len(mail.outbox) == 1
    sent = mail.outbox[0]
    assert sent.to == [user.email]
    assert "reset-password?token=" in sent.body

    token = sent.body.split("token=")[1].split()[0].strip()
    assert reset_password(token, "a-new-strong-pass-2") is True


@pytest.mark.django_db
def test_password_reset_email_points_at_the_frontend_page(settings):
    settings.FRONTEND_URL = "http://app.example.test"

    user = UserFactory()
    send_password_reset_email(user)

    sent = mail.outbox[0]
    assert "http://app.example.test/reset-password?token=" in sent.body


@pytest.mark.django_db
def test_account_emails_give_their_own_reason_and_skip_the_review_line():
    user = UserFactory()

    send_password_reset_email(user)

    body = mail.outbox[0].body
    assert "because a password reset was requested for this address" in body
    assert "checked by a person" not in body


# ==================================================
# request_password_reset
# ==================================================


@pytest.mark.django_db
def test_request_password_reset_sends_email_for_existing_active_user(
    django_capture_on_commit_callbacks,
):
    user = UserFactory()
    with django_capture_on_commit_callbacks(execute=True):
        request_password_reset(user.email)
    assert len(mail.outbox) == 1
    assert mail.outbox[0].to == [user.email]


@pytest.mark.django_db
def test_request_password_reset_is_case_insensitive(
    django_capture_on_commit_callbacks,
):
    user = UserFactory(email="someone@example.com")
    with django_capture_on_commit_callbacks(execute=True):
        request_password_reset("SOMEONE@EXAMPLE.COM")
    assert len(mail.outbox) == 1
    assert mail.outbox[0].to == [user.email]


@pytest.mark.django_db
def test_request_password_reset_silently_no_ops_for_unknown_email():
    request_password_reset("nobody@example.com")
    assert len(mail.outbox) == 0


@pytest.mark.django_db
def test_request_password_reset_does_not_email_inactive_unverified_user():
    UserFactory(email="unverified@example.com", is_active=False)
    request_password_reset("unverified@example.com")
    assert len(mail.outbox) == 0


@pytest.mark.django_db
def test_request_password_reset_survives_email_send_failure(
    django_capture_on_commit_callbacks,
):
    user = UserFactory()
    with patch(
        "apps.users.tasks.send_password_reset_email",
        side_effect=RuntimeError("SMTP is down"),
    ), django_capture_on_commit_callbacks(execute=True):
        request_password_reset(user.email)

    assert len(mail.outbox) == 0


# ==================================================
# reset_password
# ==================================================


@pytest.mark.django_db
def test_reset_password_changes_password_with_a_valid_token():
    user = UserFactory()
    user.set_password("original-strong-pass-1")
    user.save()
    token = generate_password_reset_token(user)

    result = reset_password(token, "a-new-strong-pass-2")

    assert result is True
    user.refresh_from_db()
    assert user.check_password("a-new-strong-pass-2")
    assert not user.check_password("original-strong-pass-1")


@pytest.mark.django_db
def test_reset_password_bumps_last_updated():
    user = UserFactory()
    original_last_updated = user.last_updated
    token = generate_password_reset_token(user)

    reset_password(token, "a-new-strong-pass-2")

    user.refresh_from_db()
    assert user.last_updated > original_last_updated


@pytest.mark.django_db
def test_reset_password_token_is_single_use():
    user = UserFactory()
    token = generate_password_reset_token(user)

    first = reset_password(token, "first-new-strong-pass-1")
    assert first is True

    second = reset_password(token, "second-new-strong-pass-2")
    assert second is False

    user.refresh_from_db()
    assert user.check_password("first-new-strong-pass-1")


@pytest.mark.django_db
def test_reset_password_tampered_token_returns_false():
    user = UserFactory()
    token = generate_password_reset_token(user)
    tampered = token[:-1] + ("a" if token[-1] != "a" else "b")
    assert reset_password(tampered, "a-new-strong-pass-2") is False


@pytest.mark.django_db
def test_reset_password_token_expires_after_an_hour(monkeypatch):
    user = UserFactory()
    token = generate_password_reset_token(user)
    later = default_token_generator._now() + timedelta(hours=1, minutes=1)
    monkeypatch.setattr(default_token_generator, "_now", lambda: later)
    assert reset_password(token, "a-new-strong-pass-2") is False


@pytest.mark.django_db
def test_reset_password_token_dies_when_last_login_changes():
    user = UserFactory()
    token = generate_password_reset_token(user)
    User.objects.filter(pk=user.pk).update(last_login=timezone.now())
    assert reset_password(token, "a-new-strong-pass-2") is False


@pytest.mark.django_db
def test_reset_password_invalid_token_returns_false():
    assert reset_password("garbage-token", "a-new-strong-pass-2") is False


@pytest.mark.django_db
def test_reset_password_token_for_deleted_user_returns_false():
    user = UserFactory()
    token = generate_password_reset_token(user)
    user_id = user.id
    user.delete()

    assert reset_password(token, "a-new-strong-pass-2") is False
    assert not User.objects.filter(id=user_id).exists()


# ==================================================
# WebSocket ticket issuance & consumption
# ==================================================


@pytest.mark.django_db
def test_issue_ws_ticket_returns_opaque_ticket_and_expiry():
    user = UserFactory()
    ticket, expires_at = issue_ws_ticket(user)

    assert isinstance(ticket, str)
    assert len(ticket) > 20
    assert expires_at > timezone.now()


@pytest.mark.django_db
def test_ws_ticket_round_trip_returns_owning_user_id():
    user = UserFactory()
    ticket, _ = issue_ws_ticket(user)

    resolved_user_id = validate_and_consume_ws_ticket(ticket)

    assert resolved_user_id == user.id


@pytest.mark.django_db
def test_ws_ticket_is_single_use():
    user = UserFactory()
    ticket, _ = issue_ws_ticket(user)

    first = validate_and_consume_ws_ticket(ticket)
    second = validate_and_consume_ws_ticket(ticket)

    assert first == user.id
    assert second is None


@pytest.mark.django_db
def test_ws_ticket_expires_after_ttl(monkeypatch):
    import apps.users.services as services_module

    monkeypatch.setattr(services_module, "WS_TICKET_TTL_SECONDS", 1)

    user = UserFactory()
    ticket, _ = issue_ws_ticket(user)

    time.sleep(1.5)

    assert validate_and_consume_ws_ticket(ticket) is None


@pytest.mark.django_db
def test_ws_ticket_garbage_or_unknown_value_returns_none():
    assert validate_and_consume_ws_ticket("this-was-never-issued") is None


@pytest.mark.django_db
def test_ws_ticket_empty_or_missing_value_returns_none():
    assert validate_and_consume_ws_ticket("") is None
    assert validate_and_consume_ws_ticket(None) is None


@pytest.mark.django_db
def test_ws_ticket_two_concurrent_consumers_only_one_wins():
    user = UserFactory()
    ticket, _ = issue_ws_ticket(user)

    results = race(
        lambda: validate_and_consume_ws_ticket(ticket),
        lambda: validate_and_consume_ws_ticket(ticket),
    )

    winners = [r for r in results if r is not None]
    assert winners == [user.id]
    assert results.count(None) == 1


@pytest.mark.django_db
class TestPasswordResetHardening:
    def test_reset_kills_previously_issued_refresh_tokens(self):
        user = UserFactory()
        refresh = RefreshToken.for_user(user)
        token = generate_password_reset_token(user)

        assert reset_password(token, "a-brand-new-Passw0rd!") is True

        assert BlacklistedToken.objects.filter(token__jti=refresh["jti"]).exists()
        response = APIClient().post(
            "/auth/refresh/", {"refresh": str(refresh)}, format="json"
        )
        assert response.status_code == 401

    def test_reset_link_is_single_use(self):
        user = UserFactory()
        token = generate_password_reset_token(user)
        assert reset_password(token, "a-brand-new-Passw0rd!") is True
        assert reset_password(token, "another-Passw0rd-2!") is False

    def test_reset_email_is_sent_via_the_task_queue(
        self, django_capture_on_commit_callbacks
    ):
        user = UserFactory()
        with django_capture_on_commit_callbacks(execute=True):
            request_password_reset(user.email)
        assert len(mail.outbox) == 1
        assert "reset-password?token=" in mail.outbox[0].body
        assert user.password not in mail.outbox[0].body


# ==================================================
# Account deletion and its blockers
# ==================================================

PASSWORD = "testpass123"


def _ticket(user, event, status=Booking.Status.CONFIRMED):
    booking = BookingFactory(user=user, status=status)
    seat = EventSeatFactory(event=event, status=EventSeat.Status.BOOKED)
    TicketFactory(booking=booking, event_seat=seat, status=Ticket.Status.VALID)
    return booking


def _reasons(user):
    with pytest.raises(AccountDeletionBlockedError) as exc:
        delete_account(user, PASSWORD)
    return " ".join(exc.value.reasons)


@pytest.mark.django_db
def test_wipes_personal_data_and_signs_out_everywhere(
    monkeypatch, django_capture_on_commit_callbacks
):
    task = MagicMock()
    monkeypatch.setattr("apps.users.tasks.send_account_deleted_email_task", task)
    user = UserFactory()
    email, username = user.email, user.username
    refresh = RefreshToken.for_user(user)
    hold = SeatHoldFactory(user=user)

    with django_capture_on_commit_callbacks(execute=True):
        delete_account(user, PASSWORD)

    user.refresh_from_db()
    assert user.email == f"deleted-{user.id}@deleted.eventra.invalid"
    assert (user.first_name, user.last_name, user.gender) == ("Deleted", "user", "")
    assert not user.is_active and not user.has_usable_password()
    assert user.deleted_at is not None
    assert BlacklistedToken.objects.filter(token__jti=refresh["jti"]).exists()
    hold.refresh_from_db()
    assert hold.expires_at < timezone.now()
    task.delay.assert_called_once()
    assert task.delay.call_args[0][0] == email
    assert not User.objects.filter(email=email).exists()
    assert user.username.startswith("deleted.")
    UserFactory(username=username)


@pytest.mark.django_db
def test_change_password_needs_the_current_one():
    user = UserFactory()
    refresh = RefreshToken.for_user(user)
    with pytest.raises(IncorrectPasswordError):
        change_password(user, "not-it", "a-new-strong-pass-2")
    user.refresh_from_db()
    assert user.check_password(PASSWORD)
    assert not BlacklistedToken.objects.filter(token__jti=refresh["jti"]).exists()


@pytest.mark.django_db
def test_wrong_password_changes_nothing():
    user = UserFactory()
    with pytest.raises(IncorrectPasswordError):
        delete_account(user, "not-it")
    user.refresh_from_db()
    assert user.is_active and user.deleted_at is None


@pytest.mark.django_db
def test_attendee_with_tickets_for_an_upcoming_event_is_blocked_until_it_passes():
    user = UserFactory()
    event = EventFactory(status=Event.Status.APPROVED)
    _ticket(user, event)
    assert "haven't happened yet" in _reasons(user)

    Event.all_objects.filter(pk=event.pk).update(
        status=Event.Status.COMPLETED, completed_at=timezone.now()
    )
    delete_account(user, PASSWORD)


@pytest.mark.django_db
def test_checkout_in_progress_and_unfinished_refund_block_deletion():
    user = UserFactory()
    BookingFactory(user=user, status=Booking.Status.PENDING)
    failed_refund(BookingFactory(user=user, status=Booking.Status.REFUNDED))
    reasons = _reasons(user)
    assert "checkout in progress" in reasons
    assert "refund to you" in reasons


@pytest.mark.django_db
def test_organizer_with_unfinished_or_unpaid_events_is_blocked():
    user = UserFactory(role=Roles.ORGANIZER)
    EventFactory(organizer=user, status=Event.Status.PENDING_APPROVAL)
    unpaid = EventFactory(organizer=user, status=Event.Status.COMPLETED)
    _ticket(UserFactory(), unpaid)
    reasons = _reasons(user)
    assert "on sale, in review" in reasons
    assert "haven't been paid out" in reasons


@pytest.mark.django_db
def test_a_sent_back_event_with_buyers_blocks_its_organizer_and_buyers():
    organizer = UserFactory(role=Roles.ORGANIZER)
    buyer = UserFactory()
    sent_back = EventFactory(organizer=organizer, status=Event.Status.REJECTED)
    _ticket(buyer, sent_back)

    assert "sent back with buyers" in _reasons(organizer)
    assert "tickets for events that haven't happened" in _reasons(buyer)


@pytest.mark.django_db
def test_a_finished_free_event_has_no_payout_to_wait_for():
    user = UserFactory(role=Roles.ORGANIZER)
    event = EventFactory(organizer=user, status=Event.Status.COMPLETED)
    TicketFactory(
        booking=BookingFactory(status=Booking.Status.CONFIRMED),
        event_seat=EventSeatFactory(event=event, status=EventSeat.Status.BOOKED),
        status=Ticket.Status.VALID,
        price="0.00",
    )
    delete_account(user, PASSWORD)
    user.refresh_from_db()
    assert not user.is_active


@pytest.mark.django_db
def test_a_payout_that_has_not_settled_blocks_its_organizer():
    user = UserFactory(role=Roles.ORGANIZER)
    event = EventFactory(organizer=user, status=Event.Status.COMPLETED)
    _ticket(UserFactory(), event)
    OrganizerPayoutFactory(event=event, status=OrganizerPayout.Status.FAILED)
    assert "haven't been paid out" in _reasons(user)


@pytest.mark.django_db
def test_organizer_whose_events_are_all_settled_can_leave():
    user = UserFactory(role=Roles.ORGANIZER)
    paid = EventFactory(organizer=user, status=Event.Status.COMPLETED)
    _ticket(UserFactory(), paid)
    OrganizerPayoutFactory(event=paid, status=OrganizerPayout.Status.SETTLED)
    EventFactory(organizer=user, status=Event.Status.REJECTED)
    delete_account(user, PASSWORD)
    user.refresh_from_db()
    assert user.is_active is False and user.deleted_at is not None


@pytest.mark.django_db
def test_organizer_with_refunds_still_running_is_blocked():
    user = UserFactory(role=Roles.ORGANIZER)
    cancelled = EventFactory(organizer=user, status=Event.Status.CANCELLED)
    failed_refund(_ticket(UserFactory(), cancelled, status=Booking.Status.REFUNDED))
    assert "still in progress" in _reasons(user)


@pytest.mark.django_db
def test_the_last_admin_cannot_leave_but_one_of_two_can():
    admin = UserFactory(role=Roles.ADMIN)
    assert "only admin" in _reasons(admin)
    UserFactory(role=Roles.ADMIN)
    delete_account(admin, PASSWORD)


@pytest.mark.django_db
def test_a_refund_still_pending_on_a_cancelled_event_blocks_deletion():
    user = UserFactory()
    _ticket(user, EventFactory(status=Event.Status.CANCELLED))
    assert "refund to you" in _reasons(user)


def _race(*calls):
    barrier, errors = threading.Barrier(len(calls)), []

    def run(call):
        barrier.wait()
        try:
            call()
        except OperationalError as exc:
            errors.append(exc)
        except Exception:
            pass
        finally:
            connection.close()

    threads = [threading.Thread(target=run, args=(call,)) for call in calls]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == []


@pytest.mark.django_db(transaction=True)
def test_deleting_while_booking_neither_deadlocks_nor_strands_a_booking(monkeypatch):
    monkeypatch.setattr("apps.users.tasks.send_account_deleted_email_task", MagicMock())
    for _ in range(5):
        user = UserFactory()
        hold = SeatHoldFactory(user=user)
        _race(
            partial(delete_account, user, PASSWORD),
            partial(create_booking_from_hold, hold.group_id, user),
        )
        user.refresh_from_db()
        pending = Booking.objects.filter(user=user, status=Booking.Status.PENDING)
        assert not (user.deleted_at and pending.exists())


@pytest.mark.django_db(transaction=True)
def test_the_last_two_admins_leaving_together_leaves_one(monkeypatch):
    monkeypatch.setattr("apps.users.tasks.send_account_deleted_email_task", MagicMock())
    User.objects.filter(role=Roles.ADMIN).update(is_active=False)
    first, second = UserFactory(role=Roles.ADMIN), UserFactory(role=Roles.ADMIN)
    _race(
        partial(delete_account, first, PASSWORD),
        partial(delete_account, second, PASSWORD),
    )
    assert User.objects.filter(role=Roles.ADMIN, is_active=True).count() == 1


@pytest.mark.django_db
def test_a_blocked_deletion_leaves_the_users_holds_untouched():
    user = UserFactory()
    hold = SeatHoldFactory(user=user)
    expires_at = hold.expires_at
    BookingFactory(user=user, status=Booking.Status.PENDING)
    with pytest.raises(AccountDeletionBlockedError):
        delete_account(user, PASSWORD)
    hold.refresh_from_db()
    assert hold.expires_at == expires_at


@pytest.mark.django_db
def test_a_partial_refund_still_on_its_way_blocks_deletion():
    user = UserFactory()
    Refund.objects.create(
        booking=BookingFactory(user=user, status=Booking.Status.CONFIRMED),
        reason=Refund.Reason.PRICE_DROP,
        key="price_drop-test",
    )
    assert "refund to you" in _reasons(user)


@pytest.mark.django_db
def test_tickets_show_the_buyers_name_until_the_account_is_deleted(
    django_capture_on_commit_callbacks,
):
    user = UserFactory(first_name="Alex", last_name="Rivera")
    event = EventFactory(status=Event.Status.COMPLETED, completed_at=timezone.now())
    ticket = _ticket(user, event).tickets.get()
    assert ticket.attendee_name == "Alex Rivera"
    cache.set(_ticket_pdf_cache_key(ticket.id), b"%PDF cached with the name")

    with django_capture_on_commit_callbacks(execute=True):
        delete_account(user, PASSWORD)

    ticket = Ticket.objects.select_related("booking__user").get(pk=ticket.pk)
    assert ticket.attendee_name == ""
    assert cache.get(_ticket_pdf_cache_key(ticket.id)) is None


@pytest.mark.django_db
def test_flush_expired_tokens_keeps_live_ones():
    user = UserFactory()
    live = RefreshToken.for_user(user)
    expired = RefreshToken.for_user(user)
    expired.blacklist()
    OutstandingToken.objects.filter(jti=expired["jti"]).update(
        expires_at=timezone.now() - timedelta(seconds=1)
    )

    assert flush_expired_tokens() == 2

    assert list(OutstandingToken.objects.values_list("jti", flat=True)) == [live["jti"]]
    assert not BlacklistedToken.objects.exists()


@pytest.mark.django_db
@pytest.mark.parametrize(
    "stored, typed",
    [
        ("anaruiz@gmail.com", "Ana.Ruiz+events@Gmail.com"),
        ("anaruiz@gmail.com", "ana.ruiz@googlemail.com"),
        ("ana.ruiz@example.com", "ana.ruiz+x+y@example.com"),
        ("ana@example.com", "  ANA@Example.COM "),
    ],
)
def test_account_for_mailbox_finds_the_same_mailbox(stored, typed):
    user = UserFactory(email=stored)
    assert account_for_mailbox(typed) == user


@pytest.mark.django_db
def test_account_for_mailbox_tells_other_mailboxes_apart():
    UserFactory(email="ana.ruiz@example.com")
    assert account_for_mailbox("anaruiz@example.com") is None


class TestVerifyTurnstile:
    @pytest.fixture
    def cloudflare(self, monkeypatch):
        post = MagicMock()
        monkeypatch.setattr("apps.users.services.requests.post", post)
        return post

    def test_a_passed_check_is_accepted(self, cloudflare, settings):
        settings.TURNSTILE_SECRET_KEY = "secret-x"
        cloudflare.return_value = MagicMock(ok=True, json=lambda: {"success": True})
        assert verify_turnstile("token-1") is True
        assert cloudflare.call_args.kwargs["data"] == {
            "secret": "secret-x",
            "response": "token-1",
        }

    @pytest.mark.parametrize(
        "reply",
        [
            {"success": False, "error-codes": ["invalid-input-response"]},
            {},
            {"success": "true"},
            ["success"],
        ],
    )
    def test_anything_but_success_is_refused(self, cloudflare, reply):
        cloudflare.return_value = MagicMock(ok=True, json=lambda: reply)
        assert verify_turnstile("token-1") is False

    @pytest.mark.parametrize("token", [None, "", 123, ["x"], "x" * 2049])
    def test_missing_or_odd_tokens_never_reach_cloudflare(self, cloudflare, token):
        assert verify_turnstile(token) is False
        cloudflare.assert_not_called()

    @pytest.mark.parametrize(
        "hostname, accepted",
        [("app.example.com", True), ("evil.example.net", False), (None, False)],
    )
    def test_the_challenge_must_be_solved_on_our_own_site(
        self, cloudflare, settings, hostname, accepted
    ):
        settings.TURNSTILE_HOSTNAME = "app.example.com"
        reply = {"success": True, "hostname": hostname}
        cloudflare.return_value = MagicMock(ok=True, json=lambda: reply)
        assert verify_turnstile("token-1") is accepted

    def test_cloudflare_being_down_fails_closed(self, cloudflare):

        cloudflare.side_effect = requests.ConnectionError("down")
        assert verify_turnstile("token-1") is False
