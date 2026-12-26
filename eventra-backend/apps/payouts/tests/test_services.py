from datetime import timedelta
from decimal import Decimal
from unittest.mock import MagicMock

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.audit.models import AuditEntry
from apps.bookings.factories import BookingFactory
from apps.bookings.models import Booking
from apps.common.constants import Roles
from apps.events.factories import EventFactory, TicketTierFactory
from apps.events.models import Event
from apps.events.services import ensure_event_deletable
from apps.payments.models import Refund, RefundItem
from apps.payments.services import refund_part_of_event
from apps.seating.factories import EventSeatFactory
from apps.seating.models import EventSeat
from apps.tickets.factories import TicketFactory
from apps.tickets.models import Ticket
from apps.users.factories import UserFactory
from tests.helpers import failed_refund, paid_booking, race, sell_ticket

from .. import account_numbers
from ..factories import OrganizerPayoutFactory, PartnerFactory
from ..models import OrganizerPayout, PayoutAccount
from ..services import (
    PAYOUT_WAIT_HOURS,
    PLATFORM_FEE_PERCENTAGE,
    AccountNumberTakenError,
    InvalidAccountNumberError,
    PayoutNotAvailableError,
    PayoutNotSettleableError,
    awaiting_payout,
    compute_payout_amounts,
    create_payout,
    create_payout_account,
    ensure_account_number_free,
    event_tickets,
    get_event_sales,
    load_event_money,
    pay_out_event,
    payee_account,
    request_payout_settlement,
    requeue_stuck_payouts,
    search_tickets,
    settle_payout,
    with_sales,
)

pytestmark = pytest.mark.django_db


class TestKeptAmount:
    def test_sums_only_confirmed_bookings(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(event, "50.00")
        sell_ticket(event, "30.00")

        cancelled = BookingFactory(status=Booking.Status.CANCELLED)
        seat = EventSeatFactory(event=event, status=EventSeat.Status.AVAILABLE)
        TicketFactory(
            booking=cancelled, event_seat=seat, status=Ticket.Status.CANCELLED
        )

        assert compute_payout_amounts(event)[0] == Decimal("80.00")

    def test_zero_when_no_confirmed_bookings(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        assert compute_payout_amounts(event)[0] == Decimal("0.00")


class TestLoadEventMoney:
    FIGURES = ("gross", "sold", "refunded", "kept_amount")

    def _figures(self, events):
        return {
            event.pk: tuple(getattr(event, name) for name in self.FIGURES)
            for event in events
        }

    def test_matches_with_sales_whatever_happened_to_the_tickets(self):
        mixed, unsold = EventFactory(), EventFactory()
        sell_ticket(mixed, "50.00")
        partly = sell_ticket(mixed, "30.00")
        Refund.objects.create(
            booking=partly, reason=Refund.Reason.PRICE_DROP, key="partly"
        ).items.create(ticket=partly.tickets.get(), amount="7.50")
        failed_refund(sell_ticket(mixed, "20.00", status=Booking.Status.REFUNDED))
        sell_ticket(mixed, "99.00", status=Booking.Status.CANCELLED)
        sell_ticket(EventFactory(), "12.00")
        events = Event.objects.all()

        figures = self._figures(load_event_money(events))

        assert figures == self._figures(with_sales(events))
        assert figures[mixed.pk] == (
            Decimal("100.00"),
            3,
            Decimal("27.50"),
            Decimal("72.50"),
        )
        assert figures[unsold.pk] == (Decimal(0), 0, Decimal(0), Decimal(0))

    def test_counts_only_the_events_asked_for(self):
        mine = sell_ticket(EventFactory(), "10.00").tickets.get().event_seat.event
        sell_ticket(EventFactory(), "90.00")

        [event] = load_event_money(Event.objects.filter(pk=mine.pk))

        assert (event.pk, event.gross) == (mine.pk, Decimal("10.00"))

    def test_more_events_take_no_more_queries(self, django_assert_num_queries):
        for _ in range(3):
            sell_ticket(EventFactory(), "10.00")

        with django_assert_num_queries(6):
            load_event_money(Event.objects.all())


class TestComputePayoutAmounts:
    def test_platform_fee_is_ten_percent(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(event, "100.00")

        gross, fee, net = compute_payout_amounts(event)

        assert gross == Decimal("100.00")
        assert fee == Decimal("100.00") * PLATFORM_FEE_PERCENTAGE
        assert net == gross - fee

    @pytest.mark.parametrize(
        "gross,expected_fee",
        [
            (Decimal("1.25"), Decimal("0.13")),
            (Decimal("9.99"), Decimal("1.00")),
            (Decimal("0.05"), Decimal("0.01")),
        ],
    )
    def test_rounding_boundary_uses_round_half_up(self, gross, expected_fee):
        event = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(event, gross)

        _, fee, _ = compute_payout_amounts(event)

        assert fee == expected_fee


class TestGetEventSales:
    def test_totals_cover_paid_tickets_refunds_and_who_attended(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        stalls, balcony = TicketTierFactory(event=event), TicketTierFactory(event=event)
        kept = paid_booking(event, (stalls, "40.00"), (balcony, "20.00"))
        paid_booking(event, (stalls, "40.00"))
        EventSeatFactory(event=event, ticket_tier=balcony)
        kept.tickets.filter(price=Decimal("40.00")).update(status=Ticket.Status.USED)

        sales = get_event_sales(event)

        assert (sales["tickets_sold"], sales["attended"], sales["capacity"]) == (
            3,
            1,
            4,
        )
        assert sales["gross_revenue"] == Decimal("100.00")
        assert sales["refunded"] == Decimal("0.00")
        assert sales["net_amount"] == Decimal("90.00")
        by_tier = {tier.pk: tier for tier in sales["tiers"]}
        assert (by_tier[stalls.pk].sold, by_tier[stalls.pk].capacity) == (2, 2)
        assert by_tier[stalls.pk].gross_revenue == Decimal("80.00")
        assert (by_tier[balcony.pk].sold, by_tier[balcony.pk].capacity) == (1, 2)

    def test_tiers_count_returned_tickets_as_sold_but_not_kept(self):
        event = EventFactory(status=Event.Status.APPROVED)
        tier = TicketTierFactory(event=event)
        paid_booking(event, (tier, "20.00"))
        returned = paid_booking(event, (tier, "20.00"), (tier, "20.00"))
        returned.status = Booking.Status.REFUNDED
        returned.save(update_fields=["status"])

        [row] = get_event_sales(event)["tiers"]

        assert (row.sold, row.kept) == (3, 1)

    def test_closed_seats_are_not_capacity(self):
        event = EventFactory(status=Event.Status.APPROVED)
        tier = TicketTierFactory(event=event)
        EventSeatFactory(event=event, ticket_tier=tier)
        EventSeatFactory(event=event, ticket_tier=tier, status=EventSeat.Status.CLOSED)

        sales = get_event_sales(event)

        assert sales["capacity"] == 1
        assert sales["tiers"][0].capacity == 1

    def test_counts_failed_refunds_so_they_can_be_retried(self):
        event = EventFactory(status=Event.Status.CANCELLED)
        for key, state in (("a", Refund.Status.FAILED), ("b", Refund.Status.SUCCEEDED)):
            booking = sell_ticket(event, "20.00")
            refund = Refund.objects.create(
                booking=booking,
                reason=Refund.Reason.CANCELLED_EVENT,
                key=key,
                status=state,
                attempts=1,
            )
            RefundItem.objects.create(
                refund=refund, ticket=booking.tickets.get(), amount="20.00"
            )

        assert get_event_sales(event)["failed_refunds"] == 1

    def test_no_sales_is_all_zero_with_nothing_to_pay_out(self):
        event = EventFactory(status=Event.Status.COMPLETED)

        sales = get_event_sales(event)

        assert (sales["tickets_sold"], sales["gross_revenue"], sales["net_amount"]) == (
            0,
            Decimal("0.00"),
            Decimal("0.00"),
        )
        assert sales["payout_status"] == "free"

    def test_eventras_own_event_has_no_organizers_share(self):
        event = EventFactory(
            status=Event.Status.COMPLETED, organizer=UserFactory(role="admin")
        )
        sell_ticket(event, "50.00")

        sales = get_event_sales(event)

        assert sales["gross_revenue"] == Decimal("50.00")
        assert sales["net_amount"] == Decimal("0.00")
        assert sales["payout_status"] == "eventra"

    def test_pending_and_cancelled_bookings_never_appear(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(event, "50.00")

        for excluded_status in (Booking.Status.PENDING, Booking.Status.CANCELLED):
            excluded_booking = BookingFactory(status=excluded_status)
            seat = EventSeatFactory(event=event, status=EventSeat.Status.AVAILABLE)
            TicketFactory(booking=excluded_booking, event_seat=seat)

        sales = get_event_sales(event)

        assert sales["tickets_sold"] == 1
        assert sales["gross_revenue"] == Decimal("50.00")
        assert event_tickets(event).count() == 1

    def test_only_includes_tickets_for_the_requested_event(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        other_event = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(event, "50.00")
        sell_ticket(other_event, "500.00")

        sales = get_event_sales(event)

        assert sales["tickets_sold"] == 1
        assert sales["gross_revenue"] == Decimal("50.00")

    def test_a_refunded_booking_stays_listed_and_leaves_the_share(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(event, "40.00")
        refunded = sell_ticket(event, "60.00")
        refunded.status = Booking.Status.REFUNDED
        refunded.save(update_fields=["status"])

        sales = get_event_sales(event)

        assert (
            sales["tickets_sold"],
            sales["tickets_kept"],
            sales["tickets_refunded"],
        ) == (2, 1, 1)
        assert sales["gross_revenue"] == Decimal("100.00")
        assert sales["net_amount"] == Decimal("36.00")
        assert event_tickets(event).count() == 2

    def test_a_paid_out_event_reports_the_payout_it_was_paid(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        booking = sell_ticket(event, "100.00")
        payout, _ = create_payout(event)
        booking.status = Booking.Status.REFUNDED
        booking.save(update_fields=["status"])

        sales = get_event_sales(event)

        assert sales["net_amount"] == payout.net_amount == Decimal("90.00")
        assert sales["payout_status"] == OrganizerPayout.Status.PENDING


class TestEventTickets:
    def test_search_finds_a_buyer_by_name_or_ticket_code(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        tier = TicketTierFactory(event=event)
        amelia = paid_booking(
            event,
            (tier, "10.00"),
            user=UserFactory(first_name="Amelia", last_name="Hart"),
        )
        paid_booking(
            event,
            (tier, "10.00"),
            user=UserFactory(first_name="Bilal", last_name="Khan"),
        )
        code = amelia.tickets.get().ticket_code

        tickets = event_tickets(event)
        assert [t.booking_id for t in search_tickets(tickets, "lia ha")] == [amelia.id]
        for typed in (code, code.lower(), code.replace("-", ""), f" {code} "):
            found = search_tickets(tickets, typed)
            assert [t.booking_id for t in found] == [amelia.id]
        assert search_tickets(tickets, "nobody").count() == 0


class TestCreatePayout:
    def test_creates_with_expected_fields(self):
        event = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(event, "100.00")

        payout, created = create_payout(event)

        assert created is True
        assert payout.event_id == event.id
        assert payout.status == OrganizerPayout.Status.PENDING
        assert payout.gross_revenue == Decimal("100.00")
        assert payout.platform_fee == Decimal("10.00")
        assert payout.net_amount == Decimal("90.00")

    def test_pre_check_returns_existing_row_without_creating_a_second_one(self):
        event = EventFactory(status=Event.Status.COMPLETED)

        first, first_created = create_payout(event)
        second, second_created = create_payout(event)

        assert first_created is True
        assert second_created is False
        assert first.id == second.id
        assert OrganizerPayout.objects.filter(event=event).count() == 1

    @pytest.mark.django_db(transaction=True)
    def test_concurrent_calls_for_the_same_event_yield_exactly_one_payout(self):
        event = EventFactory(status=Event.Status.COMPLETED)

        results = race(lambda: create_payout(event), lambda: create_payout(event))

        assert OrganizerPayout.objects.filter(event=event).count() == 1
        assert len({payout.id for payout, _ in results}) == 1
        assert sorted(created for _, created in results) == [False, True]


class TestPayOutEvent:
    def _completed(self, hours_ago, sold=True):
        event = EventFactory(
            status=Event.Status.COMPLETED,
            completed_at=timezone.now() - timedelta(hours=hours_ago),
        )
        if sold:
            sell_ticket(event, "100.00")
        return event

    def test_creates_a_processing_payout_and_settles_it(
        self, django_capture_on_commit_callbacks
    ):
        event = self._completed(hours_ago=25)

        with django_capture_on_commit_callbacks(execute=True):
            payout = pay_out_event(event, actor=event.organizer)

        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.SETTLED
        assert payout.net_amount == Decimal("90.00")
        entry = AuditEntry.objects.get()
        assert (entry.action, entry.target_id, entry.person) == (
            AuditEntry.Action.SENT_PAYOUT,
            event.id,
            event.organizer,
        )
        assert entry.details["amount"] == "90.00"
        assert entry.details["account"].startswith("••••")

    def test_refused_before_the_wait_is_over(self):
        event = self._completed(hours_ago=PAYOUT_WAIT_HOURS - 1)

        with pytest.raises(PayoutNotAvailableError, match="isn.t available yet"):
            pay_out_event(event, actor=event.organizer)
        assert not OrganizerPayout.objects.filter(event=event).exists()
        assert not AuditEntry.objects.exists()

    def test_refused_when_already_paid_out(self):
        event = self._completed(hours_ago=25)
        OrganizerPayoutFactory(event=event)

        with pytest.raises(PayoutNotAvailableError, match="already"):
            pay_out_event(event, actor=event.organizer)

    def test_refused_when_nothing_was_sold(self):
        event = self._completed(hours_ago=25, sold=False)

        with pytest.raises(PayoutNotAvailableError, match="nothing to pay"):
            pay_out_event(event, actor=event.organizer)

    def test_refused_for_an_event_that_is_not_completed(self):
        event = EventFactory(status=Event.Status.APPROVED)

        with pytest.raises(PayoutNotAvailableError, match="completed"):
            pay_out_event(event, actor=event.organizer)

    @pytest.mark.django_db(transaction=True)
    def test_concurrent_pay_outs_create_exactly_one_payout(self, monkeypatch):
        monkeypatch.setattr("apps.payouts.tasks.settle_payout", MagicMock())
        event = self._completed(hours_ago=25)
        outcomes = race(
            lambda: pay_out_event(event, actor=event.organizer),
            lambda: pay_out_event(event, actor=event.organizer),
        )

        assert sorted(type(outcome).__name__ for outcome in outcomes) == [
            "OrganizerPayout",
            "PayoutNotAvailableError",
        ]
        assert OrganizerPayout.objects.filter(event=event).count() == 1

    def test_soft_deleted_completed_event_can_still_be_paid(self):
        event = self._completed(hours_ago=25)
        Event.all_objects.filter(pk=event.pk).update(is_active=False)

        assert pay_out_event(event, actor=event.organizer).event_id == event.id


class TestAwaitingPayout:
    def test_lists_completed_unpaid_events_that_sold_tickets(self):
        waiting = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(waiting, "10.00")
        EventFactory(status=Event.Status.COMPLETED)
        paid = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(paid, "10.00")
        OrganizerPayoutFactory(event=paid)
        upcoming = EventFactory(status=Event.Status.APPROVED)
        sell_ticket(upcoming, "10.00")

        assert list(awaiting_payout(Event.all_objects.all())) == [waiting]

    def test_an_event_that_only_gave_away_free_tickets_has_nothing_to_pay_out(self):
        free = EventFactory(status=Event.Status.COMPLETED)
        sell_ticket(free, "0.00")

        assert not awaiting_payout(Event.all_objects.filter(pk=free.pk)).exists()
        with pytest.raises(PayoutNotAvailableError):
            pay_out_event(free, actor=free.organizer)


class TestRequestPayoutSettlement:
    def test_flips_pending_to_processing_and_enqueues_settle_task(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        mock_task = MagicMock()
        monkeypatch.setattr("apps.payouts.tasks.settle_payout", mock_task)
        payout = OrganizerPayoutFactory(status=OrganizerPayout.Status.PENDING)

        with django_capture_on_commit_callbacks(execute=True):
            result = request_payout_settlement(payout, actor=payout.event.organizer)

        assert result.status == OrganizerPayout.Status.PROCESSING
        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.PROCESSING
        mock_task.delay.assert_called_once_with(str(payout.id))

    def test_enqueue_failure_leaves_a_recoverable_failed_payout(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        mock_task = MagicMock()
        mock_task.delay.side_effect = ConnectionError("broker down")
        monkeypatch.setattr("apps.payouts.tasks.settle_payout", mock_task)
        payout = OrganizerPayoutFactory(status=OrganizerPayout.Status.PENDING)

        with django_capture_on_commit_callbacks(execute=True):
            request_payout_settlement(payout, actor=payout.event.organizer)

        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.FAILED
        assert (
            request_payout_settlement(payout, actor=payout.event.organizer).status
            == OrganizerPayout.Status.PROCESSING
        )

    def test_failed_can_be_re_settled(self):
        payout = OrganizerPayoutFactory(status=OrganizerPayout.Status.FAILED)

        result = request_payout_settlement(payout, actor=payout.event.organizer)

        assert result.status == OrganizerPayout.Status.PROCESSING

    @pytest.mark.parametrize(
        "status",
        [OrganizerPayout.Status.PROCESSING, OrganizerPayout.Status.SETTLED],
    )
    def test_raises_when_not_pending_or_failed(self, status):
        payout = OrganizerPayoutFactory(status=status)

        with pytest.raises(PayoutNotSettleableError):
            request_payout_settlement(payout, actor=payout.event.organizer)


class TestRequeueStuckPayouts:
    def test_only_a_payout_left_in_processing_is_settled_again(self):
        stuck, recent, failed = (
            OrganizerPayoutFactory(status=payout_status)
            for payout_status in (
                OrganizerPayout.Status.PROCESSING,
                OrganizerPayout.Status.PROCESSING,
                OrganizerPayout.Status.FAILED,
            )
        )
        OrganizerPayout.objects.exclude(pk=recent.pk).update(
            updated_at=timezone.now() - timedelta(minutes=11)
        )

        assert requeue_stuck_payouts() == 1

        for payout in (stuck, recent, failed):
            payout.refresh_from_db()
        assert stuck.status == OrganizerPayout.Status.SETTLED
        assert recent.status == OrganizerPayout.Status.PROCESSING
        assert failed.status == OrganizerPayout.Status.FAILED


class TestSettlePayout:
    def test_active_organizer_settles_and_stamps_settled_at(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        mock_task = MagicMock()
        monkeypatch.setattr(
            "apps.payouts.tasks.send_payout_settled_notification", mock_task
        )
        payout = OrganizerPayoutFactory(status=OrganizerPayout.Status.PROCESSING)

        with django_capture_on_commit_callbacks(execute=True):
            settle_payout(payout.id)

        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.SETTLED
        assert payout.settled_at is not None
        mock_task.delay.assert_called_once_with(str(payout.id))

    def test_inactive_organizer_results_in_failed_not_an_unhandled_exception(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        mock_task = MagicMock()
        monkeypatch.setattr(
            "apps.payouts.tasks.send_payout_settled_notification", mock_task
        )
        organizer = UserFactory(role=Roles.ORGANIZER, is_active=False)
        event = EventFactory(status=Event.Status.COMPLETED, organizer=organizer)
        payout = OrganizerPayoutFactory(
            event=event, status=OrganizerPayout.Status.PROCESSING
        )

        with django_capture_on_commit_callbacks(execute=True):
            settle_payout(payout.id)

        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.FAILED
        assert payout.settled_at is None
        mock_task.delay.assert_not_called()

    def test_reactivating_organizer_then_retrying_settle_succeeds(self):
        organizer = UserFactory(role=Roles.ORGANIZER, is_active=False)
        event = EventFactory(status=Event.Status.COMPLETED, organizer=organizer)
        payout = OrganizerPayoutFactory(
            event=event, status=OrganizerPayout.Status.PENDING
        )

        request_payout_settlement(payout, actor=payout.event.organizer)
        settle_payout(payout.id)
        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.FAILED

        organizer.is_active = True
        organizer.save(update_fields=["is_active"])

        request_payout_settlement(payout, actor=payout.event.organizer)
        settle_payout(payout.id)
        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.SETTLED

    def test_noop_if_row_is_no_longer_processing(self, monkeypatch):
        mock_task = MagicMock()
        monkeypatch.setattr(
            "apps.payouts.tasks.send_payout_settled_notification", mock_task
        )
        payout = OrganizerPayoutFactory(status=OrganizerPayout.Status.SETTLED)

        settle_payout(payout.id)

        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.SETTLED
        mock_task.delay.assert_not_called()

    def test_lock_is_scoped_to_the_payout_row_only(self):
        organizer = UserFactory(role=Roles.ORGANIZER, is_active=True)
        event = EventFactory(status=Event.Status.COMPLETED, organizer=organizer)
        payout = OrganizerPayoutFactory(
            event=event, status=OrganizerPayout.Status.PROCESSING
        )

        with CaptureQueriesContext(connection) as queries:
            settle_payout(payout.id)

        locking = [q["sql"] for q in queries if "FOR UPDATE" in q["sql"]]
        assert len(locking) == 1
        assert 'FOR UPDATE OF "payouts_organizerpayout"' in locking[0]

    def test_soft_deleted_completed_event_with_active_organizer_still_settles(self):
        organizer = UserFactory(role=Roles.ORGANIZER, is_active=True)
        event = EventFactory(
            status=Event.Status.COMPLETED, organizer=organizer, is_active=False
        )
        payout = OrganizerPayoutFactory(
            event=event, status=OrganizerPayout.Status.PROCESSING
        )

        settle_payout(payout.id)

        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.SETTLED


class TestPartialRefundsAndPayouts:
    def _refunded(self, monkeypatch):
        create = MagicMock(return_value=MagicMock(id="re_test", status="succeeded"))
        monkeypatch.setattr("apps.payments.services.stripe.Refund.create", create)
        event = EventFactory(
            status=Event.Status.COMPLETED,
            completed_at=timezone.now() - timedelta(hours=PAYOUT_WAIT_HOURS + 1),
        )
        paid_booking(event, (TicketTierFactory(event=event), "100.00"))
        refund_part_of_event(event, 25, actor=event.organizer)
        return event

    def test_gross_and_sales_are_net_of_partial_refunds(self, monkeypatch):
        event = self._refunded(monkeypatch)
        Refund.objects.update(status=Refund.Status.SUCCEEDED)

        assert compute_payout_amounts(event)[0] == Decimal("75.00")
        assert awaiting_payout(Event.all_objects.all()).get().gross_revenue == Decimal(
            "75.00"
        )
        sale = event_tickets(event).get()
        assert (sale.price - sale.refunded, sale.refunded) == (
            Decimal("75.00"),
            Decimal("25.00"),
        )
        assert pay_out_event(event, actor=event.organizer).net_amount == Decimal(
            "67.50"
        )

    def test_payout_waits_for_refunds_in_flight(self, monkeypatch):
        event = self._refunded(monkeypatch)
        Refund.objects.update(status=Refund.Status.PENDING)

        with pytest.raises(PayoutNotAvailableError, match="still being processed"):
            pay_out_event(event, actor=event.organizer)


class TestPayoutAccounts:
    def _fields(self):
        return {
            "method": PayoutAccount.Method.WALLET,
            "provider": "JazzCash",
            "holder_name": "Amira Khan",
        }

    def test_creates_the_account_with_the_issued_number_encrypted(self):
        organizer = UserFactory(role=Roles.ORGANIZER, payout_account=False)
        issued = account_numbers.issue()

        account = create_payout_account(
            number_token=issued["token"], organizer=organizer, **self._fields()
        )

        assert account_numbers.decrypt(account.account_number) == issued["number"]

    def test_a_forged_token_is_refused(self):
        organizer = UserFactory(role=Roles.ORGANIZER, payout_account=False)

        with pytest.raises(InvalidAccountNumberError):
            create_payout_account(
                number_token="1234567812345678", organizer=organizer, **self._fields()
            )

    def test_a_reused_token_is_refused_before_and_at_save(self):
        token = account_numbers.issue()["token"]
        create_payout_account(
            number_token=token,
            organizer=UserFactory(role=Roles.ORGANIZER, payout_account=False),
            **self._fields(),
        )

        with pytest.raises(AccountNumberTakenError):
            ensure_account_number_free(token)
        with pytest.raises(AccountNumberTakenError):
            create_payout_account(
                number_token=token,
                partner=PartnerFactory(payout_account=False),
                **self._fields(),
            )


class TestPayee:
    def _admin_event(self, **kwargs):
        return EventFactory(
            status=Event.Status.COMPLETED,
            completed_at=timezone.now() - timedelta(hours=25),
            organizer=UserFactory(role=Roles.ADMIN),
            **kwargs,
        )

    def test_an_organizer_event_pays_the_organizers_account(self):
        event = EventFactory()

        assert payee_account(event) == event.organizer.payout_account

    def test_an_admin_event_with_a_partner_pays_the_partner(self):
        partner = PartnerFactory()

        assert payee_account(self._admin_event(payee_partner=partner)) == (
            partner.payout_account
        )

    def test_an_admin_event_without_a_partner_pays_no_one_and_can_be_deleted(self):
        event = self._admin_event()
        sell_ticket(event, "100.00")

        assert payee_account(event) is None
        assert not awaiting_payout(Event.all_objects.filter(pk=event.pk)).exists()
        with pytest.raises(PayoutNotAvailableError):
            pay_out_event(event, actor=event.organizer)
        ensure_event_deletable(event)

    def test_a_deactivated_partner_cant_be_paid(self):
        partner = PartnerFactory(is_active=False)
        event = self._admin_event(payee_partner=partner)
        sell_ticket(event, "100.00")

        with pytest.raises(PayoutNotAvailableError, match="no active payout account"):
            pay_out_event(event, actor=event.organizer)

    def test_partner_payouts_settle_without_an_email(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        mock_task = MagicMock()
        monkeypatch.setattr(
            "apps.payouts.tasks.send_payout_settled_notification", mock_task
        )
        event = self._admin_event(payee_partner=PartnerFactory())
        sell_ticket(event, "100.00")

        with django_capture_on_commit_callbacks(execute=True):
            payout = pay_out_event(event, actor=event.organizer)

        payout.refresh_from_db()
        assert payout.status == OrganizerPayout.Status.SETTLED
        mock_task.delay.assert_not_called()
