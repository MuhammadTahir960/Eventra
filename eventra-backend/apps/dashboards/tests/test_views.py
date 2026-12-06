from datetime import timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import status

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.common.constants import Roles
from apps.events.factories import EventFactory, TicketTierFactory
from apps.events.models import Event
from apps.payments.models import Refund, RefundItem
from apps.payouts.factories import OrganizerPayoutFactory, PartnerFactory
from apps.payouts.models import OrganizerPayout
from apps.tickets.models import Ticket
from apps.users.factories import UserFactory
from apps.venues.factories import VenueFactory, VenueRequestFactory
from tests.helpers import auth_client, paid_booking, sold

pytestmark = pytest.mark.django_db


class TestOrganizerDashboardView:
    URL = "/organizer/dashboard/"

    def test_only_organizers_get_it(self, organizer_user, admin_user):
        assert (
            auth_client(admin_user).get(self.URL).status_code
            == status.HTTP_403_FORBIDDEN
        )
        assert (
            auth_client(organizer_user).get(self.URL).status_code == status.HTTP_200_OK
        )

    def test_shows_only_their_own_events_and_never_eventras_cut(self, organizer_user):
        mine = EventFactory(organizer=organizer_user)
        sold(mine, "40.00")
        sold(EventFactory(), "999.00")

        data = auth_client(organizer_user).get(self.URL).data

        (row,) = data["money"]
        assert (row["gross"], row["share"]) == ("40.00", "36.00")
        assert "earned" not in row and "to_come" not in row
        assert data["tickets"]["sold"] == 1
        (upcoming,) = data["upcoming"]
        assert upcoming["tickets_sold"] == 1
        assert upcoming["door_opens_at"] == mine.start_datetime - timedelta(hours=4)

    def test_attention_lists_what_needs_doing(self, organizer_user):
        EventFactory(
            organizer=organizer_user,
            status=Event.Status.REJECTED,
            rejection_reason="Add the start time.",
        )
        EventFactory(organizer=organizer_user, status=Event.Status.PENDING_APPROVAL)
        soon = timezone.now() + timedelta(days=2)
        EventFactory(
            organizer=organizer_user,
            start_datetime=soon,
            end_datetime=soon + timedelta(hours=2),
        )
        sold(
            EventFactory(organizer=organizer_user, status=Event.Status.COMPLETED),
            "50.00",
        )

        attention = auth_client(organizer_user).get(self.URL).data["attention"]

        assert attention["sent_back"] == 1
        assert "in_review" not in attention
        [starting] = attention["starting_soon"]
        assert starting["door_opens_at"] == soon - timedelta(hours=4)
        assert attention["payouts_ready"] == [
            {"currency": "usd", "payouts": 1, "amount": "45.00"}
        ]

    def test_latest_sales_newest_first_own_and_still_held(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        stalls = TicketTierFactory(event=event, name="Stalls")
        circle = TicketTierFactory(event=event, name="Circle")
        older = paid_booking(event, (stalls, "20.00"))
        newer = paid_booking(event, (stalls, "20.00"), (circle, "35.00"))
        refunded = paid_booking(event, (stalls, "20.00"))
        refunded.tickets.update(status=Ticket.Status.CANCELLED)
        sold(EventFactory(status=Event.Status.APPROVED))

        sales = auth_client(organizer_user).get(self.URL).data["latest_sales"]

        assert [row["booking_id"] for row in sales] == [newer.id, older.id]
        assert sales[0]["tickets"] == 2
        assert sales[0]["tiers"] == ["Circle", "Stalls"]
        assert sales[0]["amount"] == "55.00"
        assert sales[0]["event_title"] == event.title


class TestAdminDashboardView:
    URL = "/admin/dashboard/"

    def test_only_admins_get_it(self, organizer_user, admin_user):
        assert (
            auth_client(organizer_user).get(self.URL).status_code
            == status.HTTP_403_FORBIDDEN
        )
        assert auth_client(admin_user).get(self.URL).status_code == status.HTTP_200_OK

    def test_needs_action_counts(self, admin_user):
        start = timezone.now() + timedelta(hours=20)
        EventFactory(
            status=Event.Status.PENDING_APPROVAL,
            start_datetime=start,
            end_datetime=start + timedelta(hours=2),
        )
        EventFactory(status=Event.Status.PENDING_APPROVAL)
        VenueRequestFactory()
        event = EventFactory()
        tier = TicketTierFactory(event=event)
        late, stuck = paid_booking(event, (tier, "10.00")), paid_booking(
            event, (tier, "10.00")
        )
        Refund.objects.create(
            booking=late, reason=Refund.Reason.UNAVAILABLE, key="unavailable-1"
        )
        Refund.objects.create(
            booking=stuck,
            reason=Refund.Reason.CANCELLED_EVENT,
            key="cancelled-1",
            status=Refund.Status.FAILED,
            attempts=5,
        )
        sold(EventFactory(status=Event.Status.COMPLETED), "50.00")

        attention = auth_client(admin_user).get(self.URL).data["attention"]

        assert attention["in_review"] == 2
        assert len(attention["review_urgent"]) == 1
        assert attention["venue_requests"] == 1
        assert attention["payment_problems"] == 1
        assert attention["failed_refunds"][0]["refunds"] == 1
        assert attention["payouts_ready"] == [
            {"currency": "usd", "payouts": 1, "amount": "45.00"}
        ]

    def test_eventras_cut_and_recent_actions(self, admin_user):
        event = sold(EventFactory(status=Event.Status.COMPLETED), "100.00")
        OrganizerPayoutFactory(
            event=event,
            gross_revenue="100.00",
            platform_fee="10.00",
            status=OrganizerPayout.Status.SETTLED,
        )
        record(actor=admin_user, action=AuditEntry.Action.APPROVED, target=event)

        data = auth_client(admin_user).get(self.URL).data

        assert (data["money"][0]["earned"], data["money"][0]["paid_out"]) == (
            "10.00",
            "90.00",
        )
        assert data["recent_actions"][0]["action"] == "approved"


class TestCompletedEventListView:
    def test_organizers_see_their_own_and_admins_see_who_is_paid(
        self, organizer_user, admin_user
    ):
        own = sold(
            EventFactory(organizer=organizer_user, status=Event.Status.COMPLETED)
        )
        sold(EventFactory(status=Event.Status.COMPLETED))

        mine = auth_client(organizer_user).get("/organizer/events/completed/").data
        everyone = auth_client(admin_user).get("/admin/events/completed/").data

        assert [row["id"] for row in mine["results"]] == [str(own.id)]
        assert "payee" not in mine["results"][0]
        assert everyone["count"] == 2
        assert everyone["results"][0]["platform_fee"] == "1.00"

    def test_roles_are_kept_apart(self, organizer_user, admin_user):
        assert (
            auth_client(admin_user).get("/organizer/events/completed/").status_code
            == status.HTTP_403_FORBIDDEN
        )
        assert (
            auth_client(organizer_user).get("/admin/events/completed/").status_code
            == status.HTTP_403_FORBIDDEN
        )

    def test_filters_by_location_and_pages_ten_at_a_time(self, organizer_user):
        london = VenueFactory(country="GB", time_zone="Europe/London", city="London")
        for _ in range(12):
            sold(EventFactory(organizer=organizer_user, status=Event.Status.COMPLETED))
        sold(
            EventFactory(
                organizer=organizer_user, venue=london, status=Event.Status.COMPLETED
            )
        )
        client = auth_client(organizer_user)

        first = client.get("/organizer/events/completed/").data
        uk = client.get("/organizer/events/completed/", {"country": "GB"}).data

        assert (first["count"], len(first["results"])) == (13, 10)
        assert [row["city"] for row in uk["results"]] == ["London"]

    def test_query_count_does_not_grow_with_events(
        self, admin_user, django_assert_max_num_queries
    ):
        for _ in range(6):
            sold(EventFactory(status=Event.Status.COMPLETED))
        client = auth_client(admin_user)

        with django_assert_max_num_queries(6):
            client.get("/admin/events/completed/")

    def test_an_event_without_a_venue_is_listed(self, admin_user):
        EventFactory(venue=None, status=Event.Status.COMPLETED)

        rows = auth_client(admin_user).get("/admin/events/completed/").data["results"]

        assert [(row["city"], row["country"], row["currency"]) for row in rows] == [
            ("", "", None)
        ]

    def test_a_fully_refunded_paid_event_is_not_called_free(self, admin_user):
        event = sold(EventFactory(status=Event.Status.COMPLETED), "20.00")
        ticket = Ticket.objects.get(event_seat__event=event)
        refund = Refund.objects.create(
            booking=ticket.booking,
            reason=Refund.Reason.CANCELLED_EVENT,
            key="full-1",
            status=Refund.Status.SUCCEEDED,
        )
        RefundItem.objects.create(refund=refund, ticket=ticket, amount="20.00")
        sold(EventFactory(status=Event.Status.COMPLETED), "0.00")

        rows = auth_client(admin_user).get("/admin/events/completed/").data["results"]

        assert sorted(row["payout_status"] for row in rows) == ["free", "nothing"]


class TestQueryCounts:
    @staticmethod
    def _queries(client, url):
        with CaptureQueriesContext(connection) as captured:
            assert client.get(url).status_code == status.HTTP_200_OK
        return len(captured)

    def _sell(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.COMPLETED)
        paid_booking(event, *[(TicketTierFactory(event=event), "10.00")] * 3)
        sold(EventFactory(organizer=organizer_user))
        sold(
            EventFactory(
                organizer=UserFactory(role=Roles.ADMIN),
                payee_partner=PartnerFactory(),
                status=Event.Status.COMPLETED,
            )
        )

    def test_dashboards(self, organizer_user, admin_user):
        record(
            actor=admin_user, action=AuditEntry.Action.APPROVED, target=EventFactory()
        )
        mine, everyone = auth_client(organizer_user), auth_client(admin_user)
        self._sell(organizer_user)
        before = (
            self._queries(mine, "/organizer/dashboard/"),
            self._queries(everyone, "/admin/dashboard/"),
        )
        for _ in range(3):
            self._sell(organizer_user)

        assert (
            self._queries(mine, "/organizer/dashboard/"),
            self._queries(everyone, "/admin/dashboard/"),
        ) == before

    def test_ticket_list(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.COMPLETED)
        tier = TicketTierFactory(event=event)
        paid_booking(event, (tier, "10.00"))
        client = auth_client(organizer_user)
        url = f"/events/{event.id}/sales/tickets/"
        before = self._queries(client, url)
        for _ in range(6):
            paid_booking(event, (TicketTierFactory(event=event), "10.00"))

        assert self._queries(client, url) == before
