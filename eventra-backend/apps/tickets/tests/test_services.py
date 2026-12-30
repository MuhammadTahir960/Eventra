from datetime import timedelta
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from apps.bookings.factories import BookingFactory
from apps.categories.factories import CategoryFactory
from apps.events.factories import EventFactory
from apps.events.services import cancel_event
from apps.seating.factories import EventSeatFactory
from apps.tickets.factories import TicketFactory
from apps.venues.factories import VenueFactory
from tests.helpers import door_open_event, png_upload, race, sell_ticket

from .. import services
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
            (-3, "approved", "has ended"),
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
    @pytest.fixture
    def html(self, monkeypatch):
        made = {}

        class _FakeHTML:
            def __init__(self, string, base_url):
                made["html"] = string

            def write_pdf(self):
                return b"%PDF-fake-bytes"

        def render(**event):
            monkeypatch.setattr("apps.tickets.services.weasyprint.HTML", _FakeHTML)
            assert render_ticket_pdf(self._ticket(**event)) == b"%PDF-fake-bytes"
            return made["html"]

        return render

    def _ticket(self, **event):
        seat = EventSeatFactory(event=door_open_event(**event))
        return TicketFactory(booking=BookingFactory(), event_seat=seat)

    def test_makes_a_pdf(self):
        category = CategoryFactory(ticket_picture=png_upload())
        pdf = render_ticket_pdf(self._ticket(category=category))
        assert pdf.startswith(b"%PDF")

    def test_shows_the_code_and_the_place_but_no_status(self, html):
        venue = VenueFactory(name="Harbour Hall", address="12 Quay Street")
        page = html(venue=venue)
        ticket = Ticket.objects.get()
        assert ticket.ticket_code in page
        assert "Harbour Hall" in page
        assert "Demo ticket" in page
        assert f"12 Quay Street, {venue.city}" in page
        assert ticket.get_status_display() not in page

    def test_text_from_people_is_escaped(self, html):
        assert "<b>Loud</b>" not in html(title="<b>Loud</b>")

    def test_shows_the_picture_of_the_category(self, html):
        category = CategoryFactory(ticket_picture=png_upload())
        assert services._load_picture(category.ticket_picture.name) in html(
            category=category
        )

    @pytest.mark.parametrize("has_category", [True, False])
    def test_without_a_category_picture_shows_the_fallback_not_the_event_photo(
        self, html, monkeypatch, has_category
    ):
        monkeypatch.setattr(services, "_load_picture", lambda name: name)
        category = CategoryFactory() if has_category else None
        page = html(category=category, photo=png_upload())
        assert f'class="picture" src="{services.FALLBACK_PICTURE}"' in page

    def test_a_picture_that_cannot_be_read_still_gives_a_ticket(self, html):
        page = html(
            category=CategoryFactory(ticket_picture="ticket_pictures/gone.webp")
        )
        assert 'class="picture"' not in page
        assert Ticket.objects.get().ticket_code in page

    @pytest.mark.parametrize(
        ("title", "size"),
        [
            ("Finals Weekend", "short"),
            ("An Evening of Qawwali", "medium"),
            ("Philharmonic Nights", "medium"),
            ("x " * 30, "long"),
            ("x " * 50, ""),
            ("Donaudampfschifffahrt", ""),
        ],
    )
    def test_long_titles_and_words_are_set_smaller(self, title, size):
        assert services._title_size(title) == size


def test_the_door_refuses_a_cancelled_event_before_its_refunds_are_made():
    event = door_open_event()
    ticket = sell_ticket(event).tickets.get()
    cancel_event(event, actor=event.organizer)

    with pytest.raises(TicketNotValidError, match="event was cancelled"):
        validate_ticket(ticket=ticket)
    ticket.refresh_from_db()
    assert ticket.status == Ticket.Status.VALID
