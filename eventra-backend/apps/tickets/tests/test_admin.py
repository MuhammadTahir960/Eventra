from datetime import timedelta

import pytest
from django.contrib.admin.sites import site
from django.utils import timezone

from apps.events.factories import EventFactory
from apps.events.models import Event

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
