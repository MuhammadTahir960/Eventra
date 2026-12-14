import copy
from datetime import timedelta

import factory
from django.utils import timezone
from factory.django import DjangoModelFactory

from apps.categories.factories import CategoryFactory
from apps.common.constants import Roles
from apps.users.factories import UserFactory
from apps.venues.factories import SIMPLE_LAYOUT, VenueFactory

from .models import Event, TicketTier


class EventFactory(DjangoModelFactory):
    class Meta:
        model = Event

    organizer = factory.SubFactory(UserFactory, role=Roles.ORGANIZER)
    venue = factory.SubFactory(VenueFactory)
    category = factory.SubFactory(CategoryFactory)
    title = factory.Sequence(lambda n: f"Event {n}")
    description = "A great event."
    event_type = Event.EventType.GENERAL
    status = Event.Status.APPROVED
    layout_snapshot = factory.LazyFunction(
        lambda: {"name": "Layout", **copy.deepcopy(SIMPLE_LAYOUT)}
    )
    is_active = True
    start_datetime = factory.LazyFunction(lambda: timezone.now() + timedelta(days=7))
    end_datetime = factory.LazyFunction(
        lambda: timezone.now() + timedelta(days=7, hours=3)
    )
    completed_at = factory.LazyAttribute(
        lambda o: (
            timezone.now() - timedelta(days=2)
            if o.status == Event.Status.COMPLETED
            else None
        )
    )


class TicketTierFactory(DjangoModelFactory):
    class Meta:
        model = TicketTier

    event = factory.SubFactory(EventFactory)
    name = factory.Sequence(lambda n: f"Tier {n + 1}")
    price = "25.00"
