from datetime import timedelta
from decimal import Decimal
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import resolve
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from apps.bookings.models import Booking
from apps.common.constants import Roles
from apps.events.factories import EventFactory, TicketTierFactory
from apps.events.models import Event
from apps.seating.factories import EventSeatFactory
from apps.seating.models import EventSeat
from apps.tickets.factories import TicketFactory
from apps.users.factories import UserFactory
from tests.helpers import auth_client, confirmed_booking_with_ticket, paid_booking

from .. import account_numbers
from ..factories import OrganizerPayoutFactory, PartnerFactory
from ..models import OrganizerPayout
from ..views import (
    AdminPayoutListView,
    AdminPayoutSettleView,
    EventSalesView,
    OrganizerPayoutListView,
)

pytestmark = pytest.mark.django_db


class TestUrlsResolveToDedicatedViews:
    def test_admin_payout_list_route(self):
        assert resolve("/admin/payouts/").func.cls == AdminPayoutListView

    def test_admin_payout_settle_route(self):
        payout = OrganizerPayoutFactory()
        match = resolve(f"/admin/payouts/{payout.id}/settle/")
        assert match.func.cls == AdminPayoutSettleView

    def test_organizer_payout_list_route(self):
        assert resolve("/organizer/payouts/").func.cls == OrganizerPayoutListView

    def test_organizer_event_sales_route(self):
        event = EventFactory()
        match = resolve(f"/events/{event.id}/sales/")
        assert match.func.cls == EventSalesView


class TestEventSalesView:
    def test_owning_organizer_sees_sales(self):
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=organizer, status=Event.Status.COMPLETED)
        confirmed_booking_with_ticket(event, Decimal("40.00"))

        response = auth_client(organizer).get(f"/events/{event.id}/sales/")

        assert response.status_code == status.HTTP_200_OK
        assert response.data["tickets_sold"] == 1
        assert response.data["currency"] == "usd"
        assert Decimal(response.data["gross_revenue"]) == Decimal("40.00")
        assert "tickets" not in response.data

    def test_refunded_ticket_is_reflected_over_http(self):
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=organizer, status=Event.Status.COMPLETED)
        booking = confirmed_booking_with_ticket(event, Decimal("60.00"))
        booking.status = Booking.Status.REFUNDED
        booking.save(update_fields=["status"])

        response = auth_client(organizer).get(f"/events/{event.id}/sales/")

        assert response.status_code == status.HTTP_200_OK
        assert (response.data["tickets_sold"], response.data["tickets_refunded"]) == (
            1,
            1,
        )
        assert Decimal(response.data["net_amount"]) == Decimal("0.00")

    def test_event_with_no_sales_returns_zeroed_response(self):
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=organizer, status=Event.Status.COMPLETED)

        response = auth_client(organizer).get(f"/events/{event.id}/sales/")

        assert response.status_code == status.HTTP_200_OK
        assert response.data["tickets_sold"] == 0
        assert Decimal(response.data["gross_revenue"]) == Decimal("0.00")
        assert response.data["tiers"] == []

    def test_owning_organizer_can_still_see_sales_for_a_soft_deleted_event(self):
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(
            organizer=organizer, status=Event.Status.COMPLETED, is_active=False
        )
        confirmed_booking_with_ticket(event, Decimal("20.00"))

        response = auth_client(organizer).get(f"/events/{event.id}/sales/")

        assert response.status_code == status.HTTP_200_OK
        assert Decimal(response.data["gross_revenue"]) == Decimal("20.00")

    def test_nonexistent_event_returns_404(self):
        organizer = UserFactory(role=Roles.ORGANIZER)
        missing_id = "11111111-1111-1111-1111-111111111111"

        response = auth_client(organizer).get(f"/events/{missing_id}/sales/")

        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_malformed_event_id_returns_404_not_500(self):
        organizer = UserFactory(role=Roles.ORGANIZER)

        response = auth_client(organizer).get("/events/not-a-real-uuid/sales/")

        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_non_owning_organizer_is_rejected(self):
        event = EventFactory()
        other_organizer = UserFactory(role=Roles.ORGANIZER)

        response = auth_client(other_organizer).get(f"/events/{event.id}/sales/")

        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_admin_can_open_any_events_sales(self):
        event = EventFactory()
        admin = UserFactory(role=Roles.ADMIN)

        response = auth_client(admin).get(f"/events/{event.id}/sales/")

        assert response.status_code == status.HTTP_200_OK

    def test_unauthenticated_is_rejected(self):
        event = EventFactory()

        response = APIClient().get(f"/events/{event.id}/sales/")

        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_attendee_is_rejected_even_with_a_ticket(self):
        event = EventFactory()
        attendee = UserFactory(role=Roles.ATTENDEE)
        paid_booking(event, (TicketTierFactory(event=event), "10.00"), user=attendee)
        client = auth_client(attendee)

        for url in (f"/events/{event.id}/sales/", f"/events/{event.id}/sales/tickets/"):
            assert client.get(url).status_code == status.HTTP_403_FORBIDDEN


class TestEventSoldTicketListView:
    def _sold(self):
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=organizer, status=Event.Status.COMPLETED)
        buyer = UserFactory(first_name="Amelia", last_name="Hart")
        booking = paid_booking(
            event, (TicketTierFactory(event=event), "30.00"), user=buyer
        )
        return organizer, event, booking

    def test_lists_tickets_with_names_and_never_emails(self):
        organizer, event, booking = self._sold()

        response = auth_client(organizer).get(f"/events/{event.id}/sales/tickets/")

        assert response.status_code == status.HTTP_200_OK
        (row,) = response.data["results"]
        seat = booking.tickets.get().event_seat.seat
        assert row["buyer_name"] == "Amelia Hart"
        assert row["seat"] == (
            f"{seat.section}, row {seat.row_label}, seat {seat.seat_number}"
        )
        assert row["status"] == "valid"
        assert booking.user.email not in str(response.data)

    def test_a_deleted_account_shows_as_deleted_user(self):
        organizer, event, booking = self._sold()
        booking.user.first_name, booking.user.last_name = "Deleted", "user"
        booking.user.save(update_fields=["first_name", "last_name"])

        response = auth_client(organizer).get(f"/events/{event.id}/sales/tickets/")

        assert response.data["results"][0]["buyer_name"] == "Deleted user"

    def test_search_is_bounded_and_filters_by_name(self):
        organizer, event, _ = self._sold()
        url = f"/events/{event.id}/sales/tickets/"

        client = auth_client(organizer)
        assert client.get(url, {"search": "hart"}).data["count"] == 1
        for bad in ("x" * 101, "ha\x00rt"):
            assert client.get(url, {"search": bad}).status_code == 400

    def test_another_organizer_is_refused_and_admins_are_let_in(self):
        _, event, _ = self._sold()
        url = f"/events/{event.id}/sales/tickets/"

        other = auth_client(UserFactory(role=Roles.ORGANIZER)).get(url)
        admin = auth_client(UserFactory(role=Roles.ADMIN)).get(url)

        assert (other.status_code, admin.status_code) == (
            status.HTTP_403_FORBIDDEN,
            status.HTTP_200_OK,
        )


class TestOrganizerPayoutListView:
    def test_only_lists_own_events_payouts(self):
        organizer = UserFactory(role=Roles.ORGANIZER)
        own_event = EventFactory(organizer=organizer, status=Event.Status.COMPLETED)
        own_payout = OrganizerPayoutFactory(event=own_event)
        OrganizerPayoutFactory()

        response = auth_client(organizer).get("/organizer/payouts/")

        assert response.status_code == status.HTTP_200_OK
        returned_ids = {row["id"] for row in response.data["results"]}
        assert returned_ids == {str(own_payout.id)}

    def test_attendee_is_rejected(self):
        response = auth_client(UserFactory(role=Roles.ATTENDEE)).get(
            "/organizer/payouts/"
        )

        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestAdminPayoutListView:
    def test_admin_sees_all_payouts(self):
        OrganizerPayoutFactory()
        OrganizerPayoutFactory()
        admin = UserFactory(role=Roles.ADMIN)

        response = auth_client(admin).get("/admin/payouts/")

        assert response.status_code == status.HTTP_200_OK
        assert response.data["count"] == 2

    def test_filters_by_status(self):
        OrganizerPayoutFactory(status=OrganizerPayout.Status.PENDING)
        settled = OrganizerPayoutFactory(status=OrganizerPayout.Status.SETTLED)
        admin = UserFactory(role=Roles.ADMIN)

        response = auth_client(admin).get("/admin/payouts/?status=settled")

        assert response.status_code == status.HTTP_200_OK
        returned_ids = {row["id"] for row in response.data["results"]}
        assert returned_ids == {str(settled.id)}

    def test_non_admin_is_rejected(self):
        organizer = UserFactory(role=Roles.ORGANIZER)

        response = auth_client(organizer).get("/admin/payouts/")

        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestAdminPayoutSettleView:
    def test_admin_settle_returns_202_and_flips_to_processing(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        monkeypatch.setattr("apps.payouts.tasks.settle_payout", MagicMock())
        payout = OrganizerPayoutFactory(status=OrganizerPayout.Status.PENDING)
        admin = UserFactory(role=Roles.ADMIN)

        with django_capture_on_commit_callbacks(execute=True):
            response = auth_client(admin).post(f"/admin/payouts/{payout.id}/settle/")

        assert response.status_code == status.HTTP_202_ACCEPTED
        assert response.data["status"] == OrganizerPayout.Status.PROCESSING
        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.PROCESSING

    def test_already_settled_returns_409(self):
        payout = OrganizerPayoutFactory(status=OrganizerPayout.Status.SETTLED)
        admin = UserFactory(role=Roles.ADMIN)

        response = auth_client(admin).post(f"/admin/payouts/{payout.id}/settle/")

        assert response.status_code == status.HTTP_409_CONFLICT

    def test_non_admin_is_rejected(self):
        payout = OrganizerPayoutFactory()
        organizer = UserFactory(role=Roles.ORGANIZER)

        response = auth_client(organizer).post(f"/admin/payouts/{payout.id}/settle/")

        assert response.status_code == status.HTTP_403_FORBIDDEN


def _completed_with_sale(organizer=None, hours_ago=25):
    kwargs = {"organizer": organizer} if organizer else {}
    event = EventFactory(
        status=Event.Status.COMPLETED,
        completed_at=timezone.now() - timedelta(hours=hours_ago),
        **kwargs,
    )
    confirmed_booking_with_ticket(event, Decimal("50.00"))
    return event


class TestAdminPayOut:
    def test_pays_out_after_the_wait(self, admin_client):
        event = _completed_with_sale()
        with patch("apps.payouts.tasks.settle_payout"):
            response = admin_client.post(f"/admin/events/{event.id}/payouts/")
        assert response.status_code == status.HTTP_201_CREATED
        assert response.data["status"] == OrganizerPayout.Status.PROCESSING
        assert response.data["net_amount"] == "45.00"

    def test_conflict_before_the_wait(self, admin_client):
        event = _completed_with_sale(hours_ago=2)
        response = admin_client.post(f"/admin/events/{event.id}/payouts/")
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_organizer_is_forbidden(self, organizer_user):
        event = _completed_with_sale(organizer=organizer_user)
        response = auth_client(organizer_user).post(
            f"/admin/events/{event.id}/payouts/"
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_unknown_event_is_404(self, admin_client):
        response = admin_client.post(f"/admin/events/{uuid4()}/payouts/")
        assert response.status_code == status.HTTP_404_NOT_FOUND


class TestAwaitingPayoutLists:
    def test_admin_ready_list_shows_eligibility(self, admin_client):
        ready = _completed_with_sale()
        waiting = _completed_with_sale(hours_ago=2)
        response = admin_client.get("/admin/payouts/ready/")
        assert response.status_code == status.HTTP_200_OK
        rows = {row["event_id"]: row for row in response.data["results"]}
        assert rows[str(ready.id)]["eligible"] is True
        assert rows[str(waiting.id)]["eligible"] is False
        assert rows[str(ready.id)]["net_amount"] == "45.00"

    def test_splits_by_whether_the_wait_is_over(self, admin_client, organizer_user):
        ready = _completed_with_sale(organizer=organizer_user)
        waiting = _completed_with_sale(organizer=organizer_user, hours_ago=2)

        for client, path in (
            (admin_client, "/admin/payouts/ready/"),
            (auth_client(organizer_user), "/organizer/payouts/upcoming/"),
        ):
            eligible = client.get(path, {"eligible": "true"}).data
            not_yet = client.get(path, {"eligible": "false"}).data
            assert [row["event_id"] for row in eligible["results"]] == [str(ready.id)]
            assert [row["event_id"] for row in not_yet["results"]] == [str(waiting.id)]
            assert (eligible["count"], not_yet["count"]) == (1, 1)

    def test_organizer_upcoming_list_is_scoped_to_own_events(self, organizer_user):
        own = _completed_with_sale(organizer=organizer_user, hours_ago=2)
        _completed_with_sale()
        response = auth_client(organizer_user).get("/organizer/payouts/upcoming/")
        assert response.status_code == status.HTTP_200_OK
        assert [row["event_id"] for row in response.data["results"]] == [str(own.id)]
        assert response.data["results"][0]["payout_available_at"]

    def test_attendee_cannot_see_the_upcoming_list(self, attendee_user):
        response = auth_client(attendee_user).get("/organizer/payouts/upcoming/")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_ready_list_query_count_does_not_grow_with_rows(
        self, admin_client, django_assert_max_num_queries
    ):
        _completed_with_sale()
        with CaptureQueriesContext(connection) as one_row:
            admin_client.get("/admin/payouts/ready/")
        for _ in range(5):
            _completed_with_sale()
        with django_assert_max_num_queries(len(one_row)):
            response = admin_client.get("/admin/payouts/ready/")
        assert len(response.data["results"]) == 6

    def test_a_booking_with_two_tickets_counts_each_ticket_once(self, admin_client):
        event = _completed_with_sale()
        booking = Booking.objects.get(tickets__event_seat__event=event)
        seat = EventSeatFactory(event=event, status=EventSeat.Status.BOOKED)
        TicketFactory(booking=booking, event_seat=seat, price=Decimal("20.00"))
        row = admin_client.get("/admin/payouts/ready/").data["results"][0]
        assert row["gross_revenue"] == "70.00"


class TestPayoutAccountNumbers:
    def test_anyone_can_get_a_number_and_its_token(self):
        response = APIClient().post("/payout-account-numbers/")

        assert response.status_code == status.HTTP_201_CREATED
        assert len(response.data["number"]) == 16
        assert account_numbers.redeem(response.data["token"]) == response.data["number"]

    def test_get_is_not_allowed(self):
        response = APIClient().get("/payout-account-numbers/")

        assert response.status_code == status.HTTP_405_METHOD_NOT_ALLOWED


class TestAdminPartnerList:
    def test_lists_only_active_partners_with_an_account(self):
        listed = PartnerFactory(name="Board A")
        PartnerFactory(name="Inactive", is_active=False)
        PartnerFactory(name="No account", payout_account=False)

        response = auth_client(UserFactory(role=Roles.ADMIN)).get("/admin/partners/")

        assert response.status_code == status.HTTP_200_OK
        assert response.data == [{"id": str(listed.id), "name": "Board A"}]

    def test_organizers_cant_list_partners(self):
        response = auth_client(UserFactory(role=Roles.ORGANIZER)).get(
            "/admin/partners/"
        )

        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestPaidTo:
    def test_payout_lists_show_the_masked_account_never_the_number(self):
        payout = OrganizerPayoutFactory()
        account = payout.event.organizer.payout_account
        number = account_numbers.decrypt(account.account_number)

        for client, url in (
            (auth_client(payout.event.organizer), "/organizer/payouts/"),
            (auth_client(UserFactory(role=Roles.ADMIN)), "/admin/payouts/"),
        ):
            response = client.get(url)
            paid_to = response.data["results"][0]["paid_to"]
            assert paid_to["account_number"] == f"•••• {number[-4:]}"
            assert number not in str(response.data)
