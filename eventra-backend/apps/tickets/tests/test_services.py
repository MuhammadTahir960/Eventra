from datetime import timedelta
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from apps.bookings.factories import BookingFactory
from apps.events.factories import EventFactory
from apps.seating.factories import EventSeatFactory
from apps.tickets.factories import TicketFactory
from apps.venues.factories import VenueFactory
from tests.helpers import door_open_event, race

from ..models import Ticket
from ..services import (
    CheckInClosedError,
    TicketAlreadyUsedError,
    TicketNotValidError,
    render_ticket_pdf,
    validate_ticket,
)

pytestmark = pytest.mark.django_db


class TestValidateTicket:
    def test_happy_path_flips_status_to_used(self):
        event = door_open_event()
        seat = EventSeatFactory(event=event)
        ticket = TicketFactory(
            booking=BookingFactory(), event_seat=seat, status=Ticket.Status.VALID
        )

        result = validate_ticket(ticket=ticket)

        result.refresh_from_db()
        assert result.status == Ticket.Status.USED

    def test_already_used_raises(self):
        event = door_open_event()
        seat = EventSeatFactory(event=event)
        ticket = TicketFactory(
            booking=BookingFactory(), event_seat=seat, status=Ticket.Status.USED
        )

        with pytest.raises(TicketAlreadyUsedError):
            validate_ticket(ticket=ticket)

    def test_used_says_when_at_the_venue(self):
        event = door_open_event(
            venue=VenueFactory(country="GB", time_zone="Europe/London")
        )
        ticket = TicketFactory(
            booking=BookingFactory(),
            event_seat=EventSeatFactory(event=event),
            status=Ticket.Status.VALID,
        )
        validate_ticket(ticket=ticket)
        used = Ticket.objects.get(pk=ticket.pk).used_at
        local = timezone.localtime(used, ZoneInfo("Europe/London"))

        with pytest.raises(TicketAlreadyUsedError, match=f"{local:%H:%M}"):
            validate_ticket(ticket=ticket)

    @pytest.mark.parametrize(
        ("hours_to_start", "status", "message"),
        [
            (5, "approved", "opens on"),
            (-1, "completed", "has ended"),
        ],
    )
    def test_the_door_is_closed_too_early_and_after_the_event(
        self, hours_to_start, status, message
    ):
        start = timezone.now() + timedelta(hours=hours_to_start)
        event = EventFactory(
            status=status, start_datetime=start, end_datetime=start + timedelta(hours=2)
        )
        ticket = TicketFactory(
            booking=BookingFactory(),
            event_seat=EventSeatFactory(event=event),
            status=Ticket.Status.VALID,
        )

        with pytest.raises(CheckInClosedError, match=message):
            validate_ticket(ticket=ticket)
        ticket.refresh_from_db()
        assert (ticket.status, ticket.used_at) == (Ticket.Status.VALID, None)

    def test_the_door_opens_four_hours_before_the_start(self):
        start = timezone.now() + timedelta(hours=3, minutes=59)
        event = EventFactory(
            status="approved",
            start_datetime=start,
            end_datetime=start + timedelta(hours=2),
        )
        ticket = TicketFactory(
            booking=BookingFactory(),
            event_seat=EventSeatFactory(event=event),
            status=Ticket.Status.VALID,
        )

        assert validate_ticket(ticket=ticket).status == Ticket.Status.USED

    @pytest.mark.parametrize("status", [Ticket.Status.CANCELLED, Ticket.Status.PENDING])
    def test_cancelled_or_unpaid_raises(self, status):
        event = door_open_event()
        seat = EventSeatFactory(event=event)
        ticket = TicketFactory(booking=BookingFactory(), event_seat=seat, status=status)

        with pytest.raises(TicketNotValidError):
            validate_ticket(ticket=ticket)
        ticket.refresh_from_db()
        assert ticket.status == status

    @pytest.mark.django_db(transaction=True)
    def test_concurrent_scans_of_the_same_ticket_yield_exactly_one_success(self):
        event = door_open_event()
        seat = EventSeatFactory(event=event)
        ticket = TicketFactory(
            booking=BookingFactory(), event_seat=seat, status=Ticket.Status.VALID
        )

        def scan():
            return validate_ticket(ticket=Ticket.objects.get(pk=ticket.pk))

        outcomes = race(scan, scan)

        assert sorted(type(outcome).__name__ for outcome in outcomes) == [
            "Ticket",
            "TicketAlreadyUsedError",
        ]
        ticket.refresh_from_db()
        assert ticket.status == Ticket.Status.USED


class TestRenderTicketPdf:
    def test_returns_bytes_and_embeds_ticket_code(self, monkeypatch):
        event = door_open_event()
        seat = EventSeatFactory(event=event)
        ticket = TicketFactory(booking=BookingFactory(), event_seat=seat)

        captured_html = {}

        class _FakeHTML:
            def __init__(self, string):
                captured_html["value"] = string

            def write_pdf(self):
                return b"%PDF-fake-bytes"

        monkeypatch.setattr("apps.tickets.services.weasyprint.HTML", _FakeHTML)

        result = render_ticket_pdf(ticket)

        assert result == b"%PDF-fake-bytes"
        assert ticket.ticket_code in captured_html["value"]
