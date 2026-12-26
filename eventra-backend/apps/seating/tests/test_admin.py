import pytest
from django.contrib.admin.sites import AdminSite

from apps.users.factories import UserFactory

from ..admin import EventSeatAdmin
from ..factories import EventSeatFactory, SeatHoldFactory
from ..models import EventSeat, SeatHold

pytestmark = pytest.mark.django_db


def test_a_seat_is_read_only_in_django_admin():
    admin = EventSeatAdmin(EventSeat, AdminSite())
    fields = admin.get_readonly_fields(request=None, obj=EventSeatFactory())
    assert {
        "event",
        "section",
        "row_label",
        "seat_number",
        "standing",
        "ticket_tier",
        "status",
    } <= set(fields)


def test_a_hold_is_view_only_in_django_admin(client):
    hold = SeatHoldFactory()
    url = f"/django-admin/seating/seathold/{hold.pk}"
    elsewhere = EventSeatFactory()
    client.force_login(UserFactory(role="admin", is_staff=True, is_superuser=True))

    html = client.get(f"{url}/change/").content.decode()

    assert 'name="_save"' not in html
    assert str(elsewhere.pk) not in html
    assert client.post(f"{url}/delete/", {"post": "yes"}).status_code == 403


def test_a_user_with_a_held_seat_cannot_be_deleted_in_django_admin(client):
    hold = SeatHoldFactory()
    client.force_login(UserFactory(role="admin", is_staff=True, is_superuser=True))
    url = f"/django-admin/users/user/{hold.user_id}/delete/"

    assert client.post(url, {"post": "yes"}).status_code == 403
    assert SeatHold.objects.filter(pk=hold.pk).exists()

    hold.delete()
    assert client.post(url, {"post": "yes"}).status_code == 302
