import json
import logging
import os
import time
from datetime import timedelta
from types import SimpleNamespace

import pytest
import stripe
from django.core import mail
from django.core.cache import cache
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.utils import timezone
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from apps.audit.models import AuditEntry
from apps.bookings.models import Booking
from apps.categories.models import Category
from apps.common.constants import Roles
from apps.common.redis import get_redis_client
from apps.demo.constants import UPLOAD_MIN_AGE
from apps.demo.sample_data import load_sample_data, sell_tickets
from apps.demo.services import (
    DemoResetRefusedError,
    create_demo_account,
    delete_unused_uploads,
    reset_demo,
)
from apps.events.factories import EventFactory
from apps.events.models import Event
from apps.payments.models import Payment
from apps.payouts.services import awaiting_payout
from apps.tickets.models import Ticket
from apps.users.factories import UserFactory
from apps.users.models import User
from tests.helpers import auth_client, race, sell_ticket

from .conftest import sample_data


@pytest.fixture
def paid_at_stripe(monkeypatch):
    intents = {}

    def create(*, amount, currency, metadata, **kwargs):
        intent = SimpleNamespace(
            id=f"pi_{metadata['booking_id']}",
            client_secret="secret",
            amount_received=amount,
            currency=currency,
        )
        intents[intent.id] = intent
        return intent

    monkeypatch.setattr("stripe.PaymentIntent.create", create)
    monkeypatch.setattr(
        "stripe.PaymentIntent.confirm", lambda pk, payment_method: intents[pk]
    )
    return intents


@pytest.fixture
def stripe_down(monkeypatch):
    def fail(*args, **kwargs):
        raise stripe.APIConnectionError("down")

    monkeypatch.setattr("stripe.PaymentIntent.create", fail)


@pytest.fixture
def filled(db, sample_file, paid_at_stripe, django_capture_on_commit_callbacks):
    Category.all_objects.all().delete()
    with django_capture_on_commit_callbacks(execute=True):
        load_sample_data(sample_data())


@pytest.fixture
def new_demo(filled, django_capture_on_commit_callbacks):
    def make(role):
        with django_capture_on_commit_callbacks(execute=True):
            return create_demo_account(role)

    return make


# ==================================================
# Sample data
# ==================================================


def test_nobody_can_sign_in_to_a_sample_account(filled):
    assert User.objects.count() == 3
    assert not any(user.has_usable_password() for user in User.objects.all())
    assert not User.objects.filter(is_demo=True).exists()


def test_paid_sample_tickets_have_a_real_payment(filled):
    booking = Booking.objects.get(user__username="hannah.price")
    assert booking.status == Booking.Status.CONFIRMED
    assert booking.payment.status == Payment.Status.SUCCEEDED
    assert booking.tickets.filter(status=Ticket.Status.VALID).count() == 2


def test_sample_people_are_never_emailed(filled):
    assert mail.outbox == []


# ==================================================
# Starter data
# ==================================================


def test_an_attendee_starts_with_tickets_one_for_a_postponed_event(new_demo):
    user = new_demo(Roles.ATTENDEE)
    tickets = Ticket.objects.filter(booking__user=user, status=Ticket.Status.VALID)
    events = {ticket.event_seat.event for ticket in tickets}
    assert {event.title for event in events} == {"Open Day", "Moved Day"}
    assert any(event.postponed_from for event in events)
    assert mail.outbox == []


def test_an_event_with_the_same_title_changes_nothing(new_demo):
    EventFactory(title="Open Day", status=Event.Status.PENDING_APPROVAL)
    assert Ticket.objects.filter(booking__user=new_demo(Roles.ATTENDEE)).count() == 2


def test_an_organizer_starts_with_an_event_in_every_state(new_demo):
    user = new_demo(Roles.ORGANIZER)
    events = Event.objects.filter(organizer=user)
    assert sorted(events.values_list("status", flat=True)) == sorted(
        Event.Status.values
    )
    done = events.get(status=Event.Status.COMPLETED)
    assert done.end_datetime < timezone.now()
    booking = Booking.objects.confirmed_for(done).distinct().get()
    assert booking.created_at < done.start_datetime
    assert awaiting_payout(events).get() == done
    assert done.completed_at < timezone.now() - timedelta(hours=24)


def test_a_second_run_of_the_sales_task_moves_nothing(new_demo):
    done = Event.objects.get(
        organizer=new_demo(Roles.ORGANIZER), status=Event.Status.COMPLETED
    )
    sell_tickets(done.id, [], 8)
    assert Event.objects.get(pk=done.pk).start_datetime == done.start_datetime


def test_an_admin_always_has_events_to_check(new_demo):
    waiting = Event.objects.filter(status=Event.Status.PENDING_APPROVAL)
    new_demo(Roles.ADMIN)
    assert waiting.count() == 2
    new_demo(Roles.ADMIN)
    assert waiting.count() == 2
    waiting.first().delete()
    new_demo(Roles.ADMIN)
    assert waiting.count() == 2


@pytest.mark.parametrize("role", Roles.values)
def test_missing_sample_data_does_not_stop_the_sign_in(db, settings, role):
    settings.DEMO_DATA_FILE = "nowhere.json"
    assert create_demo_account(role).is_demo


def test_a_past_event_gets_its_date_when_stripe_is_down(
    db, sample_file, stripe_down, django_capture_on_commit_callbacks, caplog
):
    Category.all_objects.all().delete()
    with django_capture_on_commit_callbacks(execute=True):
        load_sample_data(sample_data())
    with django_capture_on_commit_callbacks(execute=True):
        user = create_demo_account(Roles.ORGANIZER)
    assert Event.objects.filter(organizer=user, status="completed").exists()
    assert [r.levelno for r in caplog.records].count(logging.ERROR) == 1


@pytest.mark.django_db(transaction=True)
def test_visitors_at_the_same_moment_get_their_own_account_and_seat(sample_file):
    Category.all_objects.all().delete()
    data = sample_data()
    data["events"] = data["events"][:2]
    load_sample_data(data)
    users = race(*[lambda: create_demo_account(Roles.ATTENDEE)] * 5)
    assert len({user.pk for user in users}) == 5
    seats = Ticket.objects.values_list("event_seat_id", flat=True)
    assert len(seats) == len(set(seats)) == 10


# ==================================================
# Emails about events a demo account touched
# ==================================================


def _cancel(event, actor):
    return auth_client(actor).post(f"/events/{event.pk}/cancel/")


@pytest.mark.parametrize(("is_demo", "emails"), [(True, 0), (False, 1)])
def test_a_demo_admin_cannot_make_eventra_email_a_buyer(
    db, django_capture_on_commit_callbacks, is_demo, emails
):
    event = EventFactory(status=Event.Status.APPROVED)
    buyer = UserFactory(email="buyer@example.com")
    sell_ticket(event, price="0.00", user=buyer)
    admin = UserFactory(role=Roles.ADMIN, is_demo=is_demo)
    with django_capture_on_commit_callbacks(execute=True):
        assert _cancel(event, admin).status_code == 200
    assert len(mail.outbox) == emails


# ==================================================
# Nightly reset
# ==================================================


@pytest.fixture
def reset_on(settings, sample_file, paid_at_stripe):
    settings.DEMO_NIGHTLY_RESET = True


@pytest.mark.django_db(transaction=True)
class TestReset:
    def test_refuses_while_its_setting_is_off(self, settings, sample_file):
        settings.DEMO_NIGHTLY_RESET = False
        user = UserFactory()
        with pytest.raises(DemoResetRefusedError):
            reset_demo()
        assert User.objects.filter(pk=user.pk).exists()

    def test_only_the_owner_and_the_sample_data_are_left(self, reset_on):
        owner = User.objects.create_superuser(
            email="owner@example.com",
            username="the.owner",
            password="k3tchup-Moon",
            first_name="The",
            last_name="Owner",
        )
        signed_out = RefreshToken.for_user(owner)
        signed_out.blacklist()
        visitor = UserFactory()
        old = EventFactory(status=Event.Status.APPROVED, organizer=visitor)
        sell_ticket(old, price="0.00")
        _cancel(old, owner)
        assert AuditEntry.objects.filter(target_id=old.pk).exists()

        reset_demo()

        kept = User.objects.get(pk=owner.pk)
        assert kept.is_superuser and kept.check_password("k3tchup-Moon")
        with pytest.raises(TokenError, match="blacklisted"):
            RefreshToken(str(signed_out))
        assert not User.objects.filter(pk=visitor.pk).exists()
        assert not Event.all_objects.filter(pk=old.pk).exists()
        assert not AuditEntry.objects.filter(target_id=old.pk).exists()
        assert User.objects.count() == 4
        assert Event.objects.count() == 4
        assert Booking.objects.get().status == Booking.Status.CONFIRMED
        reset_demo()
        assert Event.objects.count() == 4

    def test_a_broken_data_file_keeps_yesterdays_data(self, reset_on, sample_file):
        event = EventFactory()
        data = sample_data()
        data["events"][-1]["venue"] = "Nowhere"
        sample_file.write_text(json.dumps(data))
        with pytest.raises(Exception, match="matching query does not exist"):
            reset_demo()
        assert Event.objects.get().pk == event.pk

    def test_other_redis_keys_survive(self, reset_on):
        client = get_redis_client()
        client.set("somebody-elses-key", 1, ex=60)
        client.set("seat-list-version:gone", 1, ex=60)
        cache.set("ticket-pdf:gone", b"x")
        reset_demo()
        assert client.get("somebody-elses-key") == b"1"
        assert client.get("seat-list-version:gone") is None
        assert cache.get("ticket-pdf:gone") is None

    def test_storage_that_fails_does_not_undo_the_reset(self, reset_on, monkeypatch):
        def fail(folder):
            raise ConnectionError("R2 is down")

        monkeypatch.setattr(default_storage, "listdir", fail)
        reset_demo()
        assert Event.objects.count() == 4


# ==================================================
# Uploaded pictures
# ==================================================


@pytest.fixture
def media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path / "media"


def _stored(path, *, old=True):
    name = default_storage.save(path, ContentFile(b"picture"))
    if old:
        long_ago = time.time() - 2 * UPLOAD_MIN_AGE.total_seconds()
        os.utime(default_storage.path(name), (long_ago, long_ago))
    return name


def test_only_old_pictures_nothing_uses_are_deleted(db, media):
    used = _stored("event_photos/used.webp")
    Event.objects.filter(pk=EventFactory().pk).update(photo=used)
    kept = [
        used,
        _stored("event_photos/new.webp", old=False),
        _stored("ticket_pictures/fallback.jpg"),
        _stored("event_photos/sample/kept.webp"),
    ]
    unused = [
        _stored("event_photos/unused.webp"),
        _stored("event_photos/small/unused.webp"),
        _stored("venue_photos/unused.webp"),
        _stored("team_league_logos/unused.webp"),
    ]
    assert delete_unused_uploads() == len(unused)
    assert all(default_storage.exists(name) for name in kept)
    assert not any(default_storage.exists(name) for name in unused)
