from datetime import timedelta

import pytest
from django.contrib.admin.sites import site
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.events.factories import EventFactory
from apps.events.models import Event
from apps.seating.factories import EventSeatFactory
from apps.users.factories import UserFactory

from ..factories import TicketFactory
from ..models import Ticket

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize(
    ("event_fields", "status", "shown"),
    [
        ({"status": Event.Status.COMPLETED}, Ticket.Status.VALID, "Expired"),
        (
            {"end_datetime": timezone.now() - timedelta(hours=1)},
            Ticket.Status.VALID,
            "Expired",
        ),
        ({}, Ticket.Status.VALID, "Valid"),
        ({"status": Event.Status.COMPLETED}, Ticket.Status.USED, "Used"),
    ],
)
def test_the_admin_shows_a_ticket_as_its_buyer_sees_it(event_fields, status, shown):
    start = timezone.now() + timedelta(days=3)
    event = EventFactory(
        **{
            "start_datetime": start - timedelta(days=10),
            "end_datetime": start,
            **event_fields,
        }
    )
    ticket = TicketFactory(event_seat__event=event, status=status)
    assert site._registry[Ticket].shown_as(ticket) == shown


def test_a_tickets_page_takes_seat_and_booking_ids_not_dropdowns(client):
    ticket = TicketFactory()
    elsewhere = EventSeatFactory()
    client.force_login(UserFactory(role="admin", is_staff=True, is_superuser=True))

    html = client.get(
        f"/django-admin/tickets/ticket/{ticket.pk}/change/"
    ).content.decode()

    assert html.count("vForeignKeyRawIdAdminField") == 2
    assert str(elsewhere.pk) not in html


def test_the_ticket_list_takes_the_same_queries_for_any_number(client):
    client.force_login(UserFactory(role="admin", is_staff=True, is_superuser=True))

    def queries():
        with CaptureQueriesContext(connection) as captured:
            assert client.get("/django-admin/tickets/ticket/").status_code == 200
        return len(captured)

    TicketFactory()
    one = queries()
    TicketFactory.create_batch(3)
    assert queries() == one
