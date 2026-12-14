import copy

import factory
from factory.django import DjangoModelFactory

from apps.users.factories import UserFactory
from apps.venues.models import Venue, VenueLayout, VenueRequest


class VenueFactory(DjangoModelFactory):
    class Meta:
        model = Venue

    name = factory.Sequence(lambda n: f"Venue {n}")
    address = factory.Faker("street_address")
    city = "Guayaquil"
    country = "EC"
    time_zone = "America/Guayaquil"
    capacity = 100
    is_active = True


SIMPLE_LAYOUT = {
    "elements": [
        {
            "id": "s1",
            "kind": "rows",
            "shape": "grid",
            "name": "Main",
            "rows": [["A", 10]],
            "x": 0,
            "y": 0,
            "rot": 0,
            "rowGap": 10,
            "seatGap": 10,
        }
    ]
}


class VenueLayoutFactory(DjangoModelFactory):
    class Meta:
        model = VenueLayout

    venue = factory.SubFactory(VenueFactory)
    name = factory.Sequence(lambda n: f"Layout {n}")
    layout = factory.LazyFunction(lambda: copy.deepcopy(SIMPLE_LAYOUT))


class VenueRequestFactory(DjangoModelFactory):
    class Meta:
        model = VenueRequest

    requested_by = factory.SubFactory(UserFactory, role="organizer")
    venue_name = factory.Sequence(lambda n: f"Requested Venue {n}")
    city = "Nairobi"
    country = "KE"
    notes = ""
    status = VenueRequest.Status.PENDING
