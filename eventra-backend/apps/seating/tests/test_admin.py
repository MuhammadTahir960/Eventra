import pytest
from django.contrib.admin.sites import AdminSite

from ..admin import EventSeatAdmin
from ..factories import EventSeatFactory
from ..models import EventSeat

pytestmark = pytest.mark.django_db


def test_a_seat_place_is_read_only_in_django_admin():
    admin = EventSeatAdmin(EventSeat, AdminSite())
    fields = admin.get_readonly_fields(request=None, obj=EventSeatFactory())
    assert {"event", "section", "row_label", "seat_number", "standing"} <= set(fields)
