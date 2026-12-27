from datetime import timedelta

import pytest
from django.utils import timezone

from apps.common.constants import Roles
from apps.events.factories import EventFactory, TicketTierFactory
from apps.events.models import Event
from apps.payouts.factories import OrganizerPayoutFactory, PartnerFactory
from apps.payouts.models import OrganizerPayout
from apps.tickets.models import Ticket
from apps.users.factories import UserFactory
from apps.venues.factories import VenueFactory
from tests.helpers import paid_booking, sold

from ..constants import RECENT_DAYS
from ..services import (
    daily_ticket_counts,
    money_by_currency,
    ticket_totals,
    upcoming_events,
)

pytestmark = pytest.mark.django_db


def by_currency(events=None):
    return {
        row["currency"]: row
        for row in money_by_currency(
            events or Event.all_objects.all(), eventra_cut=True
        )
    }


class TestMoneyByCurrency:
    def test_currencies_are_never_added_together(self):
        sold(
            EventFactory(venue=VenueFactory(country="GB", time_zone="Europe/London")),
            "40.00",
        )
        sold(
            EventFactory(venue=VenueFactory(country="PK", time_zone="Asia/Karachi")),
            "500.00",
        )

        rows = by_currency()

        assert set(rows) == {"gbp", "pkr"}
        assert (rows["gbp"]["gross"], rows["pkr"]["gross"]) == ("40.00", "500.00")

    def test_where_each_events_money_stands(self):
        paid_out = sold(EventFactory(status=Event.Status.COMPLETED), "100.00")
        OrganizerPayoutFactory(
            event=paid_out,
            gross_revenue="100.00",
            platform_fee="10.00",
            status=OrganizerPayout.Status.SETTLED,
        )
        sold(EventFactory(status=Event.Status.COMPLETED), "50.00")
        sold(EventFactory(), "20.00")

        row = by_currency()["usd"]

        assert (row["paid_out"], row["ready"], row["held"]) == (
            "90.00",
            "45.00",
            "18.00",
        )
        assert (row["earned"], row["to_come"]) == ("10.00", "7.00")
        assert row["share"] == "153.00"

    def test_eventra_keeps_all_of_its_own_events_once_completed(self):
        admin = UserFactory(role=Roles.ADMIN)
        sold(EventFactory(organizer=admin, status=Event.Status.COMPLETED), "30.00")
        sold(EventFactory(organizer=admin), "12.00")
        partner_event = EventFactory(
            organizer=admin,
            payee_partner=PartnerFactory(),
            status=Event.Status.COMPLETED,
        )
        sold(partner_event, "100.00")

        row = by_currency()["usd"]

        assert (row["earned"], row["to_come"]) == ("30.00", "22.00")
        assert row["ready"] == "90.00"

    def test_a_trashed_paid_out_event_still_counts(self):
        event = sold(
            EventFactory(status=Event.Status.COMPLETED, is_active=False), "60.00"
        )
        OrganizerPayoutFactory(
            event=event,
            gross_revenue="60.00",
            platform_fee="6.00",
            status=OrganizerPayout.Status.SETTLED,
        )

        assert by_currency()["usd"]["paid_out"] == "54.00"

    def test_free_tickets_count_as_tickets_but_bring_no_money(self):
        sold(EventFactory(), "0.00")

        row = by_currency()["usd"]

        assert (row["tickets"], row["gross"], row["share"]) == (1, "0.00", "0.00")


class TestTicketTotals:
    def test_attended_is_out_of_tickets_for_completed_events(self):
        done = EventFactory(status=Event.Status.COMPLETED)
        paid_booking(done, *[(TicketTierFactory(event=done), "10.00")] * 4)
        scanned = Ticket.objects.filter(event_seat__event=done).values_list(
            "id", flat=True
        )
        Ticket.objects.filter(pk__in=list(scanned[:3])).update(
            status=Ticket.Status.USED
        )
        sold(EventFactory(), "0.00")

        totals = ticket_totals(Ticket.objects.paid())

        assert (totals["sold"], totals["free"], totals["events"]) == (5, 1, 2)
        assert (totals["attended"], totals["attended_percent"]) == (3, 75)

    def test_door_scans_before_an_event_completes_never_skew_it(self):
        done = EventFactory(status=Event.Status.COMPLETED)
        tonight = EventFactory()
        for event in (done, tonight):
            paid_booking(event, (TicketTierFactory(event=event), "10.00"))
        Ticket.objects.update(status=Ticket.Status.USED)

        totals = ticket_totals(Ticket.objects.paid())

        assert (totals["attended"], totals["attended_percent"]) == (1, 100)


class TestUpcomingEvents:
    @pytest.mark.parametrize(
        "prices, is_free",
        [(["0.00"], True), (["0.00", "20.00"], False), ([], False)],
    )
    def test_free_means_every_tier_is_free_whatever_has_sold(self, prices, is_free):
        event = EventFactory(status=Event.Status.APPROVED)
        for price in prices:
            tier = TicketTierFactory(event=event, price=price)
            if tier.price == "0.00":
                paid_booking(event, (tier, "0.00"))

        [row] = upcoming_events(Event.objects.all())

        assert row["is_free"] is is_free


class TestDailyTicketCounts:
    def test_one_entry_per_day_with_empty_days_as_zero(self):
        sold(EventFactory(), "10.00")

        days = daily_ticket_counts(Ticket.objects.paid())

        assert len(days) == RECENT_DAYS
        assert days[-1] == {"date": timezone.localdate(), "tickets": 1}
        assert days[0]["date"] == timezone.localdate() - timedelta(days=RECENT_DAYS - 1)
        assert sum(day["tickets"] for day in days) == 1
