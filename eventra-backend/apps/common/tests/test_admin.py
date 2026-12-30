import pytest

from apps.bookings.factories import BookingFactory
from apps.categories.factories import CategoryFactory
from apps.events.factories import EventFactory
from apps.notifications.models import Notification
from apps.payments.factories import PaymentFactory
from apps.payouts.factories import OrganizerPayoutFactory
from apps.sports.factories import LeagueFactory, TeamFactory
from apps.tickets.factories import TicketFactory
from apps.users.factories import UserFactory

pytestmark = pytest.mark.django_db

MONEY_RECORDS = [
    ("payments/payment", PaymentFactory, True),
    ("payouts/organizerpayout", OrganizerPayoutFactory, True),
    ("tickets/ticket", TicketFactory, False),
    ("bookings/booking", BookingFactory, False),
]


@pytest.mark.parametrize("path,factory,read_only", MONEY_RECORDS)
def test_superuser_cannot_add_or_delete_money_records(
    superuser_client, path, factory, read_only
):
    record = factory()
    base = f"/django-admin/{path}/"

    assert superuser_client.get(f"{base}add/").status_code == 403
    assert superuser_client.get(f"{base}{record.pk}/delete/").status_code == 403
    assert (
        superuser_client.post(f"{base}{record.pk}/delete/", {"post": "yes"}).status_code
        == 403
    )
    assert type(record)._base_manager.filter(pk=record.pk).exists()
    page = superuser_client.get(f"{base}{record.pk}/change/")
    assert page.status_code == 200
    assert ('name="_save"' in page.content.decode()) is not read_only


@pytest.mark.parametrize("path", ["events/event", "seating/eventseat"])
def test_records_only_the_app_can_make_have_no_add_page(superuser_client, path):
    assert superuser_client.get(f"/django-admin/{path}/add/").status_code == 403


@pytest.mark.parametrize("path,factory", [r[:2] for r in MONEY_RECORDS if r[2]])
def test_read_only_records_refuse_a_posted_change(superuser_client, path, factory):
    record = factory()

    response = superuser_client.post(
        f"/django-admin/{path}/{record.pk}/change/", {"status": "failed"}
    )

    assert response.status_code == 403
    record.refresh_from_db()
    assert record.status != "failed"


@pytest.mark.parametrize(
    "path,factory,field",
    [
        ("sports/team", TeamFactory, "home_team"),
        ("sports/league", LeagueFactory, "league"),
        ("categories/category", CategoryFactory, "category"),
    ],
)
def test_django_admin_deletes_only_what_the_api_would(
    superuser_client, path, factory, field
):
    used, free = factory(), factory()
    EventFactory(**{field: used})
    url = f"/django-admin/{path}/"

    def delete(record):
        return superuser_client.post(f"{url}{record.pk}/delete/", {"post": "yes"})

    def kept(record):
        return type(record)._base_manager.filter(pk=record.pk).exists()

    assert delete(used).status_code == 403
    superuser_client.post(
        url,
        {
            "action": "delete_selected",
            "_selected_action": [str(used.pk)],
            "post": "yes",
        },
    )
    assert kept(used)
    assert delete(free).status_code == 302
    assert not kept(free)


def test_a_sport_with_a_team_in_an_event_stays(superuser_client):
    team = TeamFactory()
    EventFactory(home_team=team)
    url = f"/django-admin/sports/sport/{team.sport_id}/delete/"
    assert superuser_client.post(url, {"post": "yes"}).status_code == 403


def test_sent_emails_are_view_only(superuser_client):
    sent = Notification.objects.create(
        user=UserFactory(), type="event_reminder", status="sent"
    )
    url = f"/django-admin/notifications/notification/{sent.pk}/"
    page = superuser_client.get(f"{url}change/")
    assert page.status_code == 200
    assert 'name="_save"' not in page.content.decode()
    assert superuser_client.post(f"{url}delete/", {"post": "yes"}).status_code == 403
