from datetime import timedelta
from decimal import Decimal
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import pytest
from django.db import IntegrityError
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.audit.models import AuditEntry
from apps.common.constants import Roles
from apps.payouts.factories import OrganizerPayoutFactory
from apps.users.factories import UserFactory
from tests.helpers import paid_booking, sell_ticket, with_a_seat

from ..constants import MAX_EVENT_LENGTH_DAYS, RUNNING_LATE_OPENS_HOURS
from ..factories import EventFactory, TicketTierFactory
from ..models import Event
from ..services import (
    DuplicateEventSlugError,
    EventEndNotExtendableError,
    EventNotCancellableError,
    EventNotDeletableError,
    EventNotPostponableError,
    EventStartPassedError,
    InvalidEventEndError,
    approve_event,
    cancel_event,
    complete_past_events,
    ensure_can_restore_event,
    ensure_event_deletable,
    extend_event_end,
    postpone_event,
    reject_event,
    resolve_create_status,
    should_retrigger_approval,
    should_retrigger_approval_for_tier,
    visible_events_for_ticket_holder,
    visible_events_for_user,
)

pytestmark = pytest.mark.django_db


# ==================================================
# ensure_event_deletable
# ==================================================


@pytest.mark.parametrize("status", [Event.Status.CANCELLED, Event.Status.COMPLETED])
def test_ensure_event_deletable_allows_terminal_statuses(status):
    event = EventFactory(status=status)
    ensure_event_deletable(event)


@pytest.mark.parametrize(
    "status",
    [Event.Status.PENDING_APPROVAL, Event.Status.APPROVED, Event.Status.REJECTED],
)
def test_ensure_event_deletable_blocks_non_terminal_statuses(status):
    event = EventFactory(status=status)
    with pytest.raises(EventNotDeletableError):
        ensure_event_deletable(event)


@pytest.mark.parametrize("price, deletable", [("0.00", True), ("10.00", False)])
def test_a_completed_event_waits_for_its_payout_only_if_it_took_money(price, deletable):
    event = EventFactory(status=Event.Status.COMPLETED)
    sell_ticket(event, Decimal(price))
    if deletable:
        ensure_event_deletable(event)
    else:
        with pytest.raises(EventNotDeletableError, match="paid out"):
            ensure_event_deletable(event)


# ==================================================
# resolve_create_status
# ==================================================


def test_resolve_create_status_admin_gets_approved():
    admin = UserFactory(role=Roles.ADMIN)
    assert resolve_create_status(admin) == Event.Status.APPROVED


def test_resolve_create_status_organizer_gets_pending():
    organizer = UserFactory(role=Roles.ORGANIZER)
    assert resolve_create_status(organizer) == Event.Status.PENDING_APPROVAL


# ==================================================
# should_retrigger_approval
# ==================================================


def test_should_retrigger_approval_true_for_organizer_sensitive_field():
    event = EventFactory(organizer=UserFactory(role=Roles.ORGANIZER))
    assert should_retrigger_approval(event=event, changed_fields={"venue"}) is True


def test_should_retrigger_approval_false_for_organizer_cosmetic_field_only():
    event = EventFactory(organizer=UserFactory(role=Roles.ORGANIZER))
    assert (
        should_retrigger_approval(event=event, changed_fields={"description"}) is False
    )


def test_should_retrigger_approval_false_for_admin_regardless_of_fields():
    event = EventFactory(organizer=UserFactory(role=Roles.ADMIN))
    assert (
        should_retrigger_approval(
            event=event, changed_fields={"venue", "start_datetime"}
        )
        is False
    )


def test_should_retrigger_approval_false_when_no_fields_changed():
    event = EventFactory(organizer=UserFactory(role=Roles.ORGANIZER))
    assert should_retrigger_approval(event=event, changed_fields=set()) is False


# ==================================================
# should_retrigger_approval_for_tier
# ==================================================


def test_should_retrigger_approval_for_tier_true_for_organizer():
    tier = TicketTierFactory(
        event=EventFactory(organizer=UserFactory(role=Roles.ORGANIZER))
    )
    assert should_retrigger_approval_for_tier(tier) is True


def test_should_retrigger_approval_for_tier_false_for_admin():
    tier = TicketTierFactory(
        event=EventFactory(organizer=UserFactory(role=Roles.ADMIN))
    )
    assert should_retrigger_approval_for_tier(tier) is False


# ==================================================
# ensure_can_restore_event
# ==================================================


def test_ensure_can_restore_event_allows_when_no_conflict():
    event = EventFactory(title="Unique Title")
    event.is_active = False
    event.save(update_fields=["is_active"])
    ensure_can_restore_event(event)  # should not raise


def test_ensure_can_restore_event_blocks_active_slug_collision():
    inactive = EventFactory(title="Shared Title", slug="shared-title")
    inactive.is_active = False
    inactive.save(update_fields=["is_active"])
    EventFactory(title="Shared Title", slug="shared-title")

    with pytest.raises(DuplicateEventSlugError):
        ensure_can_restore_event(inactive)


# ---- complete_past_events ----


def _past(hours_ago):
    end = timezone.now() - timedelta(hours=hours_ago)
    return end - timedelta(hours=3), end


def test_completes_approved_event_past_the_buffer():
    start, end = _past(hours_ago=3)
    event = EventFactory(
        status=Event.Status.APPROVED, start_datetime=start, end_datetime=end
    )
    original_updated_at = event.updated_at
    count = complete_past_events()
    event.refresh_from_db()
    assert count == 1
    assert event.status == Event.Status.COMPLETED
    assert event.updated_at > original_updated_at


def test_does_not_complete_event_still_within_buffer():
    # Ended 1 hour ago — inside the 2-hour breathing-room window.
    start, end = _past(hours_ago=1)
    event = EventFactory(
        status=Event.Status.APPROVED, start_datetime=start, end_datetime=end
    )
    count = complete_past_events()
    event.refresh_from_db()
    assert count == 0
    assert event.status == Event.Status.APPROVED


def test_does_not_complete_future_event():
    event = EventFactory(status=Event.Status.APPROVED)  # factory default: +7 days
    count = complete_past_events()
    event.refresh_from_db()
    assert count == 0
    assert event.status == Event.Status.APPROVED


@pytest.mark.parametrize(
    "status",
    [
        Event.Status.PENDING_APPROVAL,
        Event.Status.REJECTED,
        Event.Status.CANCELLED,
        Event.Status.COMPLETED,
    ],
)
def test_only_approved_status_is_swept(status):
    start, end = _past(hours_ago=3)
    event = EventFactory(status=status, start_datetime=start, end_datetime=end)
    complete_past_events()
    event.refresh_from_db()
    assert event.status == status


def test_returns_count_of_events_completed():
    start, end = _past(hours_ago=3)
    EventFactory(status=Event.Status.APPROVED, start_datetime=start, end_datetime=end)
    EventFactory(status=Event.Status.APPROVED, start_datetime=start, end_datetime=end)
    EventFactory(status=Event.Status.APPROVED)
    assert complete_past_events() == 2


# ==================================================
# manual payouts: completion, void, delete, running late
# ==================================================


def test_completion_records_completed_at():
    start, end = _past(hours_ago=3)
    event = EventFactory(
        status=Event.Status.APPROVED, start_datetime=start, end_datetime=end
    )
    complete_past_events()
    event.refresh_from_db()
    assert event.completed_at is not None


def test_event_in_review_with_sales_completes():
    start, end = _past(hours_ago=3)
    event = EventFactory(
        status=Event.Status.PENDING_APPROVAL, start_datetime=start, end_datetime=end
    )
    sell_ticket(event)
    assert complete_past_events() == 1
    event.refresh_from_db()
    assert event.status == Event.Status.COMPLETED


def test_event_completed_in_review_stays_hidden_from_the_public():
    start, end = _past(hours_ago=3)
    event = EventFactory(
        status=Event.Status.PENDING_APPROVAL, start_datetime=start, end_datetime=end
    )
    buyer = sell_ticket(event).user
    complete_past_events()
    event.refresh_from_db()
    assert event.completed_in_review is True

    assert not visible_events_for_user(None).filter(pk=event.pk).exists()
    stranger = UserFactory(role=Roles.ATTENDEE)
    assert not visible_events_for_ticket_holder(stranger).filter(pk=event.pk).exists()
    assert visible_events_for_ticket_holder(buyer).filter(pk=event.pk).exists()
    assert visible_events_for_user(event.organizer).filter(pk=event.pk).exists()


def test_approved_event_completes_publicly():
    start, end = _past(hours_ago=3)
    event = EventFactory(
        status=Event.Status.APPROVED, start_datetime=start, end_datetime=end
    )
    complete_past_events()
    event.refresh_from_db()
    assert event.completed_in_review is False
    assert visible_events_for_user(None).filter(pk=event.pk).exists()


def test_event_in_review_without_sales_stays_in_review():
    start, end = _past(hours_ago=3)
    event = EventFactory(
        status=Event.Status.PENDING_APPROVAL, start_datetime=start, end_datetime=end
    )
    assert complete_past_events() == 0
    event.refresh_from_db()
    assert event.status == Event.Status.PENDING_APPROVAL


def test_an_event_with_buyers_can_be_sent_back_and_they_keep_it():
    event = EventFactory(status=Event.Status.PENDING_APPROVAL)
    buyer = sell_ticket(event).user
    admin = UserFactory(role=Roles.ADMIN)

    reject_event(event, "Please keep the original date.", actor=admin)

    event.refresh_from_db()
    assert event.status == Event.Status.REJECTED
    assert visible_events_for_ticket_holder(buyer).filter(pk=event.pk).exists()
    assert not visible_events_for_user(None).filter(pk=event.pk).exists()
    stranger = UserFactory(role=Roles.ATTENDEE)
    assert not visible_events_for_ticket_holder(stranger).filter(pk=event.pk).exists()


def test_a_sent_back_event_with_sales_completes_for_an_admin_to_settle():
    start, end = _past(hours_ago=3)
    sold = EventFactory(
        status=Event.Status.REJECTED, start_datetime=start, end_datetime=end
    )
    sell_ticket(sold)
    unsold = EventFactory(
        status=Event.Status.REJECTED, start_datetime=start, end_datetime=end
    )

    assert complete_past_events() == 1

    sold.refresh_from_db()
    unsold.refresh_from_db()
    assert (sold.status, sold.completed_in_review) == (Event.Status.COMPLETED, True)
    assert unsold.status == Event.Status.REJECTED


def test_completed_event_needs_completed_at():
    with pytest.raises(IntegrityError):
        EventFactory(status=Event.Status.COMPLETED, completed_at=None)


def test_completed_unpaid_event_with_sales_cannot_be_deleted():
    event = EventFactory(status=Event.Status.COMPLETED)
    sell_ticket(event)
    with pytest.raises(EventNotDeletableError, match="paid out"):
        ensure_event_deletable(event)


def test_completed_event_can_be_deleted_once_paid_out():
    event = EventFactory(status=Event.Status.COMPLETED)
    sell_ticket(event)
    OrganizerPayoutFactory(event=event)
    ensure_event_deletable(event)


def test_only_an_admin_may_void_a_completed_event():
    event = EventFactory(status=Event.Status.COMPLETED)
    with pytest.raises(EventNotCancellableError, match="Only an admin"):
        cancel_event(event, actor=event.organizer)
    cancel_event(event, actor=event.organizer, allow_completed=True)
    event.refresh_from_db()
    assert event.status == Event.Status.CANCELLED


def test_a_paid_out_event_cannot_be_voided():
    event = EventFactory(status=Event.Status.COMPLETED)
    OrganizerPayoutFactory(event=event)
    with pytest.raises(EventNotCancellableError, match="paid out"):
        cancel_event(event, actor=event.organizer, allow_completed=True)


def _running(**kwargs):
    now = timezone.now()
    return EventFactory(
        start_datetime=now - timedelta(hours=2),
        end_datetime=now + timedelta(minutes=30),
        **kwargs,
    )


def test_running_late_moves_the_end_without_review():
    event = _running(status=Event.Status.APPROVED)
    new_end = event.end_datetime + timedelta(hours=2)
    extend_event_end(event, new_end, actor=event.organizer)
    event.refresh_from_db()
    assert event.end_datetime == new_end
    assert event.status == Event.Status.APPROVED


@pytest.mark.parametrize(
    "shift",
    [timedelta(0), -timedelta(minutes=10), timedelta(days=MAX_EVENT_LENGTH_DAYS)],
)
def test_running_late_rejects_earlier_or_too_far(shift):
    event = _running(status=Event.Status.APPROVED)
    with pytest.raises(InvalidEventEndError):
        extend_event_end(event, event.end_datetime + shift, actor=event.organizer)


@pytest.mark.parametrize(
    "status", [Event.Status.COMPLETED, Event.Status.CANCELLED, Event.Status.REJECTED]
)
def test_running_late_refused_for_finished_events(status):
    event = _running(status=status)
    with pytest.raises(EventEndNotExtendableError):
        extend_event_end(
            event, event.end_datetime + timedelta(hours=1), actor=event.organizer
        )


def test_running_late_emails_holders_only_when_the_day_changes(
    monkeypatch, django_capture_on_commit_callbacks
):
    task = MagicMock()
    monkeypatch.setattr("apps.notifications.tasks.send_event_running_late_email", task)
    midnight = (
        (timezone.now() + timedelta(hours=27))
        .astimezone(ZoneInfo("America/Guayaquil"))
        .replace(hour=0, minute=0, second=0, microsecond=0)
    )
    event = EventFactory(
        status=Event.Status.APPROVED,
        start_datetime=midnight - timedelta(hours=3),
        end_datetime=midnight - timedelta(hours=1),
    )
    booking = sell_ticket(event)

    with django_capture_on_commit_callbacks(execute=True):
        extend_event_end(event, midnight - timedelta(minutes=30), actor=event.organizer)
    task.delay.assert_not_called()

    with django_capture_on_commit_callbacks(execute=True):
        extend_event_end(event, midnight + timedelta(hours=3), actor=event.organizer)
    task.delay.assert_called_once_with(str(event.id), str(booking.user_id))


def test_running_late_is_closed_until_a_day_before_the_start():
    start = timezone.now() + timedelta(hours=RUNNING_LATE_OPENS_HOURS + 2)
    event = EventFactory(
        status=Event.Status.APPROVED,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
    )
    with pytest.raises(EventEndNotExtendableError, match="opens"):
        extend_event_end(
            event, event.end_datetime + timedelta(hours=1), actor=event.organizer
        )
    event.refresh_from_db()
    assert event.end_datetime == start + timedelta(hours=2)


def test_a_long_festival_can_run_late_up_to_the_length_limit():
    now = timezone.now()
    event = EventFactory(
        status=Event.Status.APPROVED,
        start_datetime=now + timedelta(hours=1),
        end_datetime=now + timedelta(days=10),
    )
    extend_event_end(event, now + timedelta(days=10, hours=2), actor=event.organizer)
    with pytest.raises(InvalidEventEndError, match="14 days"):
        extend_event_end(event, now + timedelta(days=15), actor=event.organizer)


def test_postponing_keeps_the_original_date_and_emails_ticket_holders(
    monkeypatch, django_capture_on_commit_callbacks
):
    task = MagicMock()
    monkeypatch.setattr("apps.notifications.tasks.send_event_postponed_email", task)
    event = EventFactory(status=Event.Status.APPROVED)
    first_start = event.start_datetime
    booking = paid_booking(event, (TicketTierFactory(event=event), "10.00"))

    with django_capture_on_commit_callbacks(execute=True):
        postpone_event(
            event,
            first_start + timedelta(days=7),
            first_start + timedelta(days=7, hours=2),
            actor=UserFactory(),
        )
    postpone_event(
        event,
        first_start + timedelta(days=9),
        first_start + timedelta(days=9, hours=2),
        actor=UserFactory(),
    )

    event.refresh_from_db()
    assert event.postponed_from == first_start
    assert event.start_datetime == first_start + timedelta(days=9)
    task.delay.assert_called_once_with(str(event.id), str(booking.user_id))


def test_postponing_only_moves_an_upcoming_event_later():
    event = EventFactory(status=Event.Status.APPROVED)
    start = event.start_datetime
    with pytest.raises(EventNotPostponableError, match="just been moved"):
        postpone_event(
            event,
            start - timedelta(hours=1),
            start + timedelta(hours=1),
            actor=UserFactory(),
        )
    with pytest.raises(EventNotPostponableError, match="started"):
        postpone_event(
            EventFactory(
                status=Event.Status.APPROVED,
                start_datetime=timezone.now() - timedelta(minutes=5),
                end_datetime=timezone.now() + timedelta(hours=1),
            ),
            start + timedelta(days=1),
            start + timedelta(days=1, hours=2),
            actor=UserFactory(),
        )
    with pytest.raises(EventNotPostponableError, match="on sale or in review"):
        postpone_event(
            EventFactory(status=Event.Status.CANCELLED),
            start + timedelta(days=1),
            start + timedelta(days=1, hours=2),
            actor=UserFactory(),
        )


def test_approving_a_price_drop_refunds_the_difference(monkeypatch):
    create = MagicMock(return_value=MagicMock(id="re_test", status="succeeded"))
    monkeypatch.setattr("apps.payments.services.stripe.Refund.create", create)
    event = EventFactory(status=Event.Status.PENDING_APPROVAL)
    tier = TicketTierFactory(event=event, price="50.00")
    booking = paid_booking(event, (tier, "50.00"))
    tier.price = "35.00"
    tier.save()

    approve_event(event, actor=event.organizer)

    assert booking.refunds.get().items.get().amount == 15


# ==================================================
# Events that are over, or have just moved
# ==================================================


def _hours_ago(start, end):
    now = timezone.now()
    return {
        "start_datetime": now - timedelta(hours=start),
        "end_datetime": now - timedelta(hours=end),
    }


@pytest.mark.parametrize("status", [Event.Status.APPROVED, Event.Status.REJECTED])
def test_only_an_admin_cancels_an_ended_event_that_has_buyers(status):
    event = EventFactory(status=status, **_hours_ago(4, 1))
    sell_ticket(event)

    with pytest.raises(EventNotCancellableError, match="Only an admin"):
        cancel_event(event, actor=event.organizer)
    assert (
        cancel_event(event, actor=UserFactory(), allow_completed=True).status
        == Event.Status.CANCELLED
    )


def test_an_organizer_can_still_cancel_an_ended_event_nobody_bought():
    event = EventFactory(status=Event.Status.REJECTED, **_hours_ago(4, 1))
    assert cancel_event(event, actor=event.organizer).status == Event.Status.CANCELLED


def test_an_event_whose_start_has_passed_is_approved_only_for_its_buyers():
    event = EventFactory(status=Event.Status.PENDING_APPROVAL, **_hours_ago(2, -1))
    with_a_seat(event)
    with pytest.raises(EventStartPassedError):
        approve_event(event, actor=UserFactory())

    sell_ticket(event)
    assert approve_event(event, actor=UserFactory()).status == Event.Status.APPROVED


def test_moving_an_event_is_in_the_audit_log():
    actor = UserFactory()
    event = EventFactory(status=Event.Status.APPROVED)
    first, moved = event.start_datetime, event.start_datetime + timedelta(days=7)
    postpone_event(event, moved, moved + timedelta(hours=2), actor=actor)

    entry = AuditEntry.objects.get(action=AuditEntry.Action.POSTPONED_EVENT)
    assert (entry.actor, entry.target_id) == (actor, event.pk)
    assert parse_datetime(entry.details["old"]) - first < timedelta(seconds=1)
    assert entry.details["time_zone"] == event.time_zone

    late = EventFactory(status=Event.Status.APPROVED, **_hours_ago(1, -1))
    extend_event_end(late, late.end_datetime + timedelta(hours=1), actor=actor)
    entry = AuditEntry.objects.get(action=AuditEntry.Action.EXTENDED_EVENT)
    assert (entry.actor, entry.target_id) == (actor, late.pk)
