import base64
import io
import os
import subprocess
import sys
import threading
from datetime import timedelta
from decimal import Decimal
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from django.contrib.auth.models import AnonymousUser
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from apps.bookings.factories import BookingFactory
from apps.bookings.models import Booking
from apps.categories.factories import CategoryFactory
from apps.events.factories import EventFactory, TicketTierFactory
from apps.events.models import Event
from apps.payments.factories import PaymentFactory
from apps.payments.models import Payment, Refund
from apps.payments.services import _to_cents, confirm_payment_from_webhook
from apps.seating.factories import EventSeatFactory
from apps.seating.models import EventSeat
from apps.seating.services import create_event_seats
from apps.tickets.factories import TicketFactory
from apps.tickets.models import Ticket
from apps.users.factories import UserFactory
from apps.venues.factories import VenueLayoutFactory
from apps.venues.layouts import sections
from apps.venues.models import Venue


def wall_clock(moment, time_zone="America/Guayaquil"):
    return moment.astimezone(ZoneInfo(time_zone)).strftime("%Y-%m-%dT%H:%M:%S")


def results(response):
    return (
        response.data.get("results", response.data)
        if isinstance(response.data, dict)
        else response.data
    )


def paid_booking(event, *seats_and_prices, user=None):
    booking = BookingFactory(
        user=user or UserFactory(), status=Booking.Status.CONFIRMED
    )
    for tier, price in seats_and_prices:
        seat = EventSeatFactory(
            event=event, ticket_tier=tier, status=EventSeat.Status.BOOKED
        )
        TicketFactory(booking=booking, event_seat=seat, price=Decimal(price))
    PaymentFactory(
        booking=booking,
        stripe_payment_intent_id=f"pi_{booking.id}",
        status=Payment.Status.SUCCEEDED,
    )
    return booking


def sold(event, price="10.00"):
    paid_booking(event, (TicketTierFactory(event=event), price))
    return event


def sell_ticket(event, status=Booking.Status.CONFIRMED, user=None):
    booking = BookingFactory(status=status, user=user or UserFactory())
    seat = EventSeatFactory(
        event=event,
        ticket_tier=TicketTierFactory(event=event),
        status=EventSeat.Status.BOOKED,
    )
    TicketFactory(booking=booking, event_seat=seat)
    return booking


def confirmed_booking_with_ticket(event, total_amount):
    booking = BookingFactory(status=Booking.Status.CONFIRMED)
    seat = EventSeatFactory(
        event=event,
        status=EventSeat.Status.BOOKED,
        ticket_tier=TicketTierFactory(event=event, price=total_amount),
    )
    TicketFactory(booking=booking, event_seat=seat, status=Ticket.Status.VALID)
    return booking


def unpaid_booking(price="49.99", *, event=None, **booking_fields):
    booking = BookingFactory(status=Booking.Status.PENDING, **booking_fields)
    seat_fields = {"event": event} if event is not None else {}
    seat = EventSeatFactory(status=EventSeat.Status.HELD, **seat_fields)
    TicketFactory(
        booking=booking,
        event_seat=seat,
        price=Decimal(price),
        status=Ticket.Status.PENDING,
    )
    return booking


def auth_client(user):
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}"
    )
    return client


def fake_request(user=None, method="GET"):
    return SimpleNamespace(user=user or AnonymousUser(), method=method)


def user_with_role(role):
    return UserFactory(role=role) if role else AnonymousUser()


def failed_refund(booking, reason=Refund.Reason.CANCELLED_EVENT):
    refund = Refund.objects.create(
        booking=booking,
        reason=reason,
        status=Refund.Status.FAILED,
        key=f"failed-{booking.id}",
    )
    for ticket in booking.tickets.all():
        refund.items.create(ticket=ticket, amount=ticket.price)
    return refund


def confirm_paid_in_full(payment_intent_id):
    payment = (
        Payment.objects.filter(stripe_payment_intent_id=payment_intent_id)
        .select_related("booking")
        .first()
    )
    cents = _to_cents(payment.booking.total_amount) if payment else 0
    return confirm_payment_from_webhook(
        payment_intent_id,
        amount_received=cents,
        currency=payment.booking.event.currency if payment else "",
    )


def race(*calls, timeout=15):
    barrier = threading.Barrier(len(calls))
    outcomes = [None] * len(calls)

    def run(index, call):
        barrier.wait()
        try:
            outcomes[index] = call()
        except Exception as exc:  # noqa: BLE001
            outcomes[index] = exc
        finally:
            connection.close()

    threads = [threading.Thread(target=run, args=pair) for pair in enumerate(calls)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout)
    assert not any(thread.is_alive() for thread in threads), "a racing call hung"
    return outcomes


PROD_ENV = {
    "SECRET_KEY": "test-only-" + "k3y-" * 12,
    "JWT_SIGNING_KEY": "test-only-" + "jwt-" * 12,
    "ALLOWED_HOSTS": "example.com",
    "CSRF_TRUSTED_ORIGINS": "https://example.com",
    "CORS_ALLOWED_ORIGINS": "https://example.com",
    "EMAIL_HOST": "smtp.example.com",
    "DEFAULT_FROM_EMAIL": "Eventra <hello@example.com>",
    "EMAIL_REPLY_TO": "help@example.com",
    "PAYOUT_ACCOUNT_KEY": base64.urlsafe_b64encode(bytes(range(64))).decode(),
    "FRONTEND_URL": "https://example.com",
    "TURNSTILE_SECRET_KEY": "0x4AAAAAAAreal-looking-secret",
    "R2_ACCOUNT_ID": "demo-account-id",
    "R2_ACCESS_KEY_ID": "demo-access-key",
    "R2_SECRET_ACCESS_KEY": "demo-secret-key",
    "R2_BUCKET_NAME": "demo-bucket",
    "R2_PUBLIC_DOMAIN": "media.example.com",
}


def run_with_settings(settings_module, env=None, code="import django; django.setup()"):
    return subprocess.run(
        [sys.executable, "-c", code],
        env={**os.environ, "DJANGO_SETTINGS_MODULE": settings_module, **(env or {})},
        capture_output=True,
        text=True,
        timeout=60,
    )


def category_payload(**overrides):
    return {"name": "New Category", "icon": "music", "sort_order": 0, **overrides}


def venue_payload(**overrides):
    return {
        "name": "New Arena",
        "address": "123 Main St",
        "city": "Nairobi",
        "country": "KE",
        "capacity": 500,
        **overrides,
    }


def with_a_seat(event):
    EventSeatFactory(event=event, ticket_tier=TicketTierFactory(event=event))
    return event


def section_tiers(event, closed_sections=()):
    tier = event.ticket_tiers.first() or TicketTierFactory(event=event)
    names = [s["name"] for s in sections(event.layout_snapshot)]
    return {name: tier.id for name in names if name not in closed_sections}


def seat_up(event, closed_sections=()):
    return create_event_seats(
        event, section_tiers(event, closed_sections), frozenset(closed_sections)
    )


def standing_event(capacity=3):
    event = EventFactory(
        status=Event.Status.APPROVED,
        layout_snapshot={
            "name": "Club",
            "elements": [
                {
                    "id": "p",
                    "kind": "standing",
                    "name": "Pit",
                    "capacity": capacity,
                    "points": [[0, 0], [9, 0], [9, 9]],
                }
            ],
        },
    )
    TicketTierFactory(event=event)
    seat_up(event)
    return event


def add_sections(event, *names):
    elements = event.layout_snapshot["elements"]
    for name in names:
        elements.append(
            {
                **elements[0],
                "id": f"x{len(elements)}",
                "name": name,
                "rows": [["A", 10]],
            }
        )
    event.save(update_fields=["layout_snapshot"])


def event_payload(**overrides):
    start = timezone.now() + timedelta(days=10)
    venue = overrides.get("venue")
    layout = (
        VenueLayoutFactory(venue=Venue.objects.get(pk=venue))
        if venue and not isinstance(venue, dict)
        else VenueLayoutFactory()
    )
    return {
        "venue": str(layout.venue_id),
        "layout": str(layout.id),
        "category": str(CategoryFactory().id),
        "title": "New Event",
        "description": "Details here.",
        "event_type": Event.EventType.GENERAL,
        "start_datetime": wall_clock(start),
        "end_datetime": wall_clock(start + timedelta(hours=3)),
        **overrides,
    }


def door_open_event(**fields):
    start = timezone.now() + timedelta(hours=1)
    return EventFactory(
        status=Event.Status.APPROVED,
        start_datetime=start,
        end_datetime=start + timedelta(hours=3),
        **fields,
    )


def png_upload(name="photo.png"):
    buffer = io.BytesIO()
    Image.new("RGB", (10, 10), color="blue").save(buffer, format="PNG")
    return SimpleUploadedFile(name, buffer.getvalue(), content_type="image/png")
