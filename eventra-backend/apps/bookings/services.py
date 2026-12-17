from datetime import timedelta

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.common.exceptions import ConflictError
from apps.events.services import locked_event
from apps.payments.services import (
    cancel_payment_intent_if_unpaid,
    create_or_refresh_payment_intent,
    fulfil_booking,
)
from apps.seating.models import EventSeat, SeatHold
from apps.seating.services import lock_buyer, release_seats
from apps.tickets.models import Ticket

from .models import Booking

BOOKING_EXPIRY_MINUTES = 5


class HoldNotFoundError(Exception):
    pass


class HoldExpiredError(ConflictError):
    def __init__(self):
        super().__init__("This hold has already expired.")


class BookingNotPendingError(ConflictError):
    def __init__(self):
        super().__init__("Checkout is only available for pending bookings.")


class BookingExpiredError(ConflictError):
    pass


class EventClosedError(ConflictError):
    pass


def _ensure_event_sellable(event) -> None:
    if not event.on_sale:
        raise EventClosedError("This event is no longer available for booking.")


def create_booking_from_hold(hold_id, user):
    existing = Booking.objects.filter(source_hold_group_id=hold_id, user=user).first()
    if existing is not None:
        return existing, False

    with transaction.atomic():
        lock_buyer(user)
        held_seat_ids = list(
            SeatHold.objects.filter(group_id=hold_id, user=user).values_list(
                "event_seat_id", flat=True
            )
        )
        list(
            EventSeat.objects.select_for_update(of=("self",))
            .filter(id__in=held_seat_ids)
            .order_by("id")
        )

        seat_holds = list(
            SeatHold.objects.select_for_update(of=("self",))
            .filter(group_id=hold_id, user=user)
            .select_related(
                "event_seat",
                "event_seat__ticket_tier",
                "event_seat__event",
            )
        )

        if not seat_holds:
            existing = Booking.objects.filter(
                source_hold_group_id=hold_id, user=user
            ).first()
            if existing is not None:
                return existing, False
            raise HoldNotFoundError(
                f"No active hold found for hold_id={hold_id} and this user."
            )

        now = timezone.now()
        if any(hold.expires_at < now for hold in seat_holds):
            raise HoldExpiredError()

        _ensure_event_sellable(seat_holds[0].event_seat.event)

        seats = [hold.event_seat for hold in seat_holds]

        SeatHold.objects.filter(group_id=hold_id, user=user).delete()

        try:
            with transaction.atomic():
                booking = Booking.objects.create(
                    user=user,
                    status=Booking.Status.PENDING,
                    source_hold_group_id=hold_id,
                )
                Ticket.objects.bulk_create(
                    Ticket(booking=booking, event_seat=seat, price=seat.price)
                    for seat in seats
                )
            created = True
        except IntegrityError:
            booking = Booking.objects.get(source_hold_group_id=hold_id, user=user)
            created = False

    return booking, created


def checkout_booking(booking):
    if booking.status != Booking.Status.PENDING:
        raise BookingNotPendingError()

    if booking.created_at < timezone.now() - timedelta(minutes=BOOKING_EXPIRY_MINUTES):
        raise BookingExpiredError(f"Booking {booking.id} has expired.")

    seat = booking.held_seats().select_related("event").first()
    if seat is not None:
        _ensure_event_sellable(seat.event)

    if booking.total_amount == 0:
        _confirm_free_booking(booking)
        return None
    return create_or_refresh_payment_intent(booking)


def _confirm_free_booking(booking) -> None:
    with transaction.atomic():
        booking = Booking.objects.select_for_update().get(id=booking.id)
        seats = booking.lock_held_seats()
        if booking.status != Booking.Status.PENDING:
            raise BookingNotPendingError()
        if not seats:
            raise BookingExpiredError(f"Booking {booking.id} has expired.")
        _ensure_event_sellable(locked_event(seats[0].event_id))
        fulfil_booking(booking, seats)


def sweep_expired_pending_bookings() -> None:
    cutoff = timezone.now() - timedelta(minutes=BOOKING_EXPIRY_MINUTES)
    _release_unpaid_bookings(created_at__lt=cutoff)


def release_pending_bookings_for_event(*, user, event) -> None:
    _release_unpaid_bookings(user=user, tickets__event_seat__event=event)


def cancel_pending_bookings_for_event(event_id) -> None:
    _release_unpaid_bookings(tickets__event_seat__event_id=event_id)


def _release_unpaid_bookings(**filters) -> None:
    booking_ids = list(
        Booking.objects.filter(status=Booking.Status.PENDING, **filters)
        .values_list("id", flat=True)
        .distinct()
    )
    for booking_id in booking_ids:
        booking = Booking.objects.filter(id=booking_id).first()
        if booking is None or not cancel_payment_intent_if_unpaid(booking):
            continue
        _release_booking(booking_id)


def _release_booking(booking_id) -> None:
    with transaction.atomic():
        booking = Booking.objects.select_for_update().filter(id=booking_id).first()
        if booking is None or booking.status != Booking.Status.PENDING:
            return

        seats = booking.lock_held_seats()
        release_seats(seats)

        booking.status = Booking.Status.CANCELLED
        booking.save(update_fields=["status", "updated_at"])
        booking.tickets.filter(status=Ticket.Status.PENDING).update(
            status=Ticket.Status.CANCELLED, updated_at=timezone.now()
        )
