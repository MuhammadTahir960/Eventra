from datetime import timedelta

from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Q, QuerySet, Subquery
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework.generics import get_object_or_404

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.bookings.models import Booking
from apps.common.constants import Roles
from apps.common.exceptions import ConflictError
from apps.payments.services import refund_price_drops
from apps.payouts.services import awaiting_payout
from apps.seating.models import EventSeat
from apps.tickets.models import Ticket
from apps.tickets.services import forget_ticket_pdfs

from .constants import (
    COMPLETE_PAST_EVENTS_BUFFER_HOURS,
    EVENT_RELATED,
    MAX_EVENT_LENGTH_DAYS,
    MAX_TICKET_TIERS,
    PUBLIC_STATUSES,
    REVIEW_STATUSES,
    RUNNING_LATE_OPENS_HOURS,
    SCHEDULABLE_STATUSES,
    SENSITIVE_EVENT_FIELDS,
    TERMINAL_STATUSES,
)
from .models import Event, TicketTier


class EventNotDeletableError(ConflictError):
    pass


class DuplicateEventSlugError(ConflictError):
    pass


class EventNotPendingApprovalError(ConflictError):
    pass


class EventNotCancellableError(ConflictError):
    pass


class TooManyTiersError(ConflictError):
    pass


class EventHasNoSeatsError(ConflictError):
    pass


class SeatMapLockedError(ConflictError):
    pass


class EventEndNotExtendableError(ConflictError):
    pass


class EventNotPostponableError(ConflictError):
    pass


class InvalidEventEndError(Exception):
    pass


def ensure_event_deletable(event: Event) -> None:
    if event.status not in TERMINAL_STATUSES:
        raise EventNotDeletableError(
            "Event must be cancelled or completed before it can be deleted "
            f"(current status: {event.get_status_display()})."
        )
    if awaiting_payout(Event.all_objects.filter(pk=event.pk)).exists():
        raise EventNotDeletableError(
            "A completed event can't be deleted until its organizer has been paid out."
        )


def has_payout(event: Event) -> bool:
    return Event.all_objects.filter(pk=event.pk, payout__isnull=False).exists()


class EventNotEditableError(ConflictError):
    pass


def ensure_event_editable(event: Event) -> None:
    if event.status in TERMINAL_STATUSES:
        raise EventNotEditableError(
            f"A {event.get_status_display().lower()} event can no longer be edited."
        )


def ensure_tiers_open(event: Event) -> None:
    if event.has_seats:
        raise SeatMapLockedError(
            "Seats have already been created for this event, "
            "so its tiers can no longer change."
        )


def ensure_room_for_tier(event: Event) -> None:
    if event.ticket_tiers.count() >= MAX_TICKET_TIERS:
        raise TooManyTiersError(
            f"An event can have up to {MAX_TICKET_TIERS} ticket tiers."
        )


def resolve_create_status(actor) -> str:
    return (
        Event.Status.APPROVED
        if actor.role == Roles.ADMIN
        else Event.Status.PENDING_APPROVAL
    )


def should_retrigger_approval(*, event: Event, changed_fields: set[str]) -> bool:
    if event.organizer.role == Roles.ADMIN:
        return False
    return bool(SENSITIVE_EVENT_FIELDS & changed_fields)


def should_retrigger_approval_for_tier(tier: TicketTier) -> bool:
    return tier.event.organizer.role != Roles.ADMIN


def send_back_to_review(event: Event) -> None:
    event.status = Event.Status.PENDING_APPROVAL
    event.save(update_fields=["status", "updated_at"])


def with_review_facts(events: QuerySet) -> QuerySet:
    sent_back = AuditEntry.objects.filter(
        target_id=OuterRef("pk"), action=AuditEntry.Action.SENT_BACK
    ).order_by("-created_at")
    held = (
        Ticket.objects.held()
        .filter(event_seat__event=OuterRef("pk"))
        .order_by()
        .values("event_seat__event")
        .annotate(count=Count("pk"))
        .values("count")
    )
    return events.annotate(
        sent_back_at=Subquery(sent_back.values("created_at")[:1]),
        tickets_held=Coalesce(Subquery(held), 0),
    )


def with_sale_facts(events: QuerySet) -> QuerySet:
    prices = TicketTier.objects.filter(event=OuterRef("pk")).order_by("price")
    seats = EventSeat.objects.filter(event=OuterRef("pk"))
    left = seats.filter(status__in=[EventSeat.Status.AVAILABLE, EventSeat.Status.HELD])
    return events.annotate(
        lowest_price=Subquery(prices.values("price")[:1]),
        sold_out=Exists(seats.filter(status=EventSeat.Status.BOOKED)) & ~Exists(left),
    )


def pending_events() -> QuerySet:
    return Event.objects.filter(status=Event.Status.PENDING_APPROVAL).order_by(
        "created_at", "id"
    )


def event_locations(events: QuerySet) -> list[dict]:
    places = (
        events.filter(venue__isnull=False)
        .values_list("venue__country", "venue__city")
        .distinct()
        .order_by("venue__country", "venue__city")
    )
    return [{"country": country, "city": city} for country, city in places]


def _locking():
    return Event.all_objects.select_for_update(of=("self",))


def lock_event(event: Event) -> None:
    event.refresh_from_db(from_queryset=_locking())


def locked_event(event_id) -> Event:
    return _locking().get(pk=event_id)


def approve_event(event: Event, *, actor) -> Event:
    with transaction.atomic():
        return _approve_locked(event, actor)


def _lock_pending(event: Event, action: str) -> None:
    lock_event(event)
    if event.status != Event.Status.PENDING_APPROVAL:
        raise EventNotPendingApprovalError(
            f"Only events awaiting approval can be {action} "
            f"(current status: {event.get_status_display()})."
        )


def _approve_locked(event: Event, actor) -> Event:
    _lock_pending(event, "approved")
    if not event.has_seats:
        raise EventHasNoSeatsError(
            "This event has no seats yet, so it can't go on sale."
        )
    event.status = Event.Status.APPROVED
    event.rejection_reason = ""
    event.save(update_fields=["status", "rejection_reason", "updated_at"])
    record(
        actor=actor,
        action=AuditEntry.Action.APPROVED,
        target=event,
        person=event.organizer,
    )
    _email_buyers_on_commit("send_event_updated_email", event, _paid_buyer_ids(event))
    refund_price_drops(event, actor=actor)
    return event


def _paid_buyer_ids(event: Event) -> list[str]:
    return [
        str(user_id)
        for user_id in Booking.objects.confirmed_for(event)
        .order_by()
        .values_list("user_id", flat=True)
        .distinct()
    ]


def _email_buyers_on_commit(task_name: str, event: Event, user_ids: list[str]) -> None:
    if not user_ids:
        return
    event_id = str(event.id)

    def enqueue():
        from apps.notifications import tasks

        task = getattr(tasks, task_name)
        for user_id in user_ids:
            task.delay(event_id, user_id)

    transaction.on_commit(enqueue, robust=True)


@transaction.atomic
def reject_event(event: Event, reason: str, *, actor) -> Event:
    _lock_pending(event, "sent back")
    event.status = Event.Status.REJECTED
    event.rejection_reason = reason
    event.save(update_fields=["status", "rejection_reason", "updated_at"])
    record(
        actor=actor,
        action=AuditEntry.Action.SENT_BACK,
        target=event,
        person=event.organizer,
        note=reason,
    )
    return event


def cancel_event(event: Event, *, actor, allow_completed: bool = False) -> Event:
    with transaction.atomic():
        return _cancel_locked(event, actor=actor, allow_completed=allow_completed)


def _cancel_locked(event: Event, *, actor, allow_completed: bool = False) -> Event:
    lock_event(event)
    if event.status == Event.Status.COMPLETED:
        if not allow_completed:
            raise EventNotCancellableError(
                "This event has ended. Only an admin can void it."
            )
        if has_payout(event):
            raise EventNotCancellableError(
                "This event has been paid out, so it can no longer be voided."
            )
    if event.status == Event.Status.CANCELLED:
        raise EventNotCancellableError("Event is already cancelled.")

    buyer_ids = _paid_buyer_ids(event)
    voided = event.status == Event.Status.COMPLETED
    event.status = Event.Status.CANCELLED
    event.save(update_fields=["status", "updated_at"])
    record(
        actor=actor,
        action=(
            AuditEntry.Action.VOIDED_EVENT
            if voided
            else AuditEntry.Action.CANCELLED_EVENT
        ),
        target=event,
        person=event.organizer,
        tickets_refunded=Ticket.objects.kept()
        .filter(event_seat__event=event, price__gt=0)
        .count(),
    )
    _email_buyers_on_commit("send_event_cancelled_email", event, buyer_ids)
    return event


def ensure_can_restore_event(event: Event) -> None:
    conflict = Event.objects.filter(slug=event.slug).exclude(pk=event.pk).exists()
    if conflict:
        raise DuplicateEventSlugError(
            "Cannot restore: an active event with this slug already exists."
        )


def visible_events_for_user(user) -> QuerySet:
    qs = Event.objects.select_related(*EVENT_RELATED)
    public = Q(status__in=PUBLIC_STATUSES, completed_in_review=False)
    if not user or not user.is_authenticated:
        return qs.filter(public)
    if user.role == Roles.ADMIN:
        return qs
    if user.role == Roles.ORGANIZER:
        return qs.filter(Q(organizer=user) | public)
    return qs.filter(public)


def visible_events_for_ticket_holder(user) -> QuerySet:
    qs = visible_events_for_user(user)
    if not user or not user.is_authenticated or user.role == Roles.ADMIN:
        return qs
    own = Booking.objects.filter(user=user)
    confirmed = own.filter(status=Booking.Status.CONFIRMED)
    paid = own.filter(status__in=Booking.PAID_STATUSES)
    in_review = Q(status__in=REVIEW_STATUSES) | Q(completed_in_review=True)
    ended = Q(status=Event.Status.CANCELLED) | Q(
        status=Event.Status.COMPLETED, completed_in_review=False
    )
    return (
        qs
        | Event.objects.filter(
            in_review, pk__in=confirmed.values("tickets__event_seat__event")
        )
        | Event.all_objects.filter(
            ended, pk__in=paid.values("tickets__event_seat__event")
        )
    )


def get_visible_event_or_404(user, pk) -> Event:
    return get_object_or_404(visible_events_for_user(user), pk=pk)


def get_visible_event_by_slug_or_404(user, slug) -> Event:
    return get_object_or_404(visible_events_for_user(user), slug=slug)


def find_blocking_upcoming_event(*, category_id) -> bool:
    return (
        Event.objects.filter(category_id=category_id, start_datetime__gt=timezone.now())
        .exclude(
            status__in=[
                Event.Status.PENDING_APPROVAL,
                Event.Status.REJECTED,
                Event.Status.CANCELLED,
            ]
        )
        .exists()
    )


def complete_past_events() -> int:
    now = timezone.now()
    cutoff = now - timedelta(hours=COMPLETE_PAST_EVENTS_BUFFER_HOURS)
    sold = Booking.objects.confirmed_for(OuterRef("pk"))
    ended = Event.objects.filter(end_datetime__lt=cutoff)
    completed = ended.filter(status=Event.Status.APPROVED).update(
        status=Event.Status.COMPLETED, completed_at=now, updated_at=now
    )
    return completed + ended.filter(Exists(sold), status__in=REVIEW_STATUSES).update(
        status=Event.Status.COMPLETED,
        completed_at=now,
        completed_in_review=True,
        updated_at=now,
    )


def extend_event_end(event: Event, new_end) -> Event:
    with transaction.atomic():
        lock_event(event)
        if event.status not in SCHEDULABLE_STATUSES:
            raise EventEndNotExtendableError(
                "Only an event that is on sale or in review can run late."
            )
        opens_at = event.start_datetime - timedelta(hours=RUNNING_LATE_OPENS_HOURS)
        if timezone.now() < opens_at:
            raise EventEndNotExtendableError(
                f"Running late opens {RUNNING_LATE_OPENS_HOURS} hours before the start. "
                "To change the time earlier, edit the event; it goes back to review."
            )
        if new_end <= event.end_datetime:
            raise InvalidEventEndError(
                "The new end time must be later than the current one."
            )
        if new_end <= timezone.now():
            raise InvalidEventEndError("The new end time must be in the future.")
        if new_end > event.start_datetime + timedelta(days=MAX_EVENT_LENGTH_DAYS):
            raise InvalidEventEndError(
                f"An event can't end more than {MAX_EVENT_LENGTH_DAYS} days after it starts."
            )

        moved_day = (
            event.local_time(new_end).date()
            != event.local_time(event.end_datetime).date()
        )
        event.end_datetime = new_end
        event.save(update_fields=["end_datetime", "updated_at"])
        if moved_day:
            _email_buyers_on_commit(
                "send_event_running_late_email", event, _paid_buyer_ids(event)
            )
    return event


def postpone_event(event: Event, start, end) -> Event:
    with transaction.atomic():
        lock_event(event)
        if event.status not in SCHEDULABLE_STATUSES:
            raise EventNotPostponableError(
                "Only an event on sale or in review can be postponed."
            )
        if event.start_datetime <= timezone.now():
            raise EventNotPostponableError(
                "An event that has started can't be postponed."
            )
        if start <= event.start_datetime:
            raise EventNotPostponableError(
                "The event has just been moved. Reload and try again."
            )

        if event.postponed_from is None:
            event.postponed_from = event.start_datetime
        event.start_datetime, event.end_datetime = start, end
        event.save(
            update_fields=[
                "start_datetime",
                "end_datetime",
                "postponed_from",
                "updated_at",
            ]
        )
        forget_ticket_pdfs(Ticket.objects.filter(event_seat__event=event))
        _email_buyers_on_commit(
            "send_event_postponed_email", event, _paid_buyer_ids(event)
        )
    return event
