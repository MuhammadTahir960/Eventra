import pytest
from django.contrib.admin.sites import AdminSite

from apps.users.factories import UserFactory

from ..admin import EventSeatAdmin
from ..factories import EventSeatFactory, SeatHoldFactory
from ..models import EventSeat

pytestmark = pytest.mark.django_db


def test_a_seat_place_is_read_only_in_django_admin():
    admin = EventSeatAdmin(EventSeat, AdminSite())
    fields = admin.get_readonly_fields(request=None, obj=EventSeatFactory())
    assert {"event", "section", "row_label", "seat_number", "standing"} <= set(fields)


def test_a_holds_page_takes_a_seat_id_not_a_dropdown(client):
    hold = SeatHoldFactory()
    elsewhere = EventSeatFactory()
    client.force_login(UserFactory(role="admin", is_staff=True, is_superuser=True))

    html = client.get(
        f"/django-admin/seating/seathold/{hold.pk}/change/"
    ).content.decode()

    assert "vForeignKeyRawIdAdminField" in html
    assert str(elsewhere.pk) not in html
