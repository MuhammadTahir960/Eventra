import logging
import uuid
from collections import defaultdict
from datetime import timedelta
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal

import stripe
from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import F, Q, QuerySet, Sum
from django.utils import timezone

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.bookings.models import Booking
from apps.common.constants import CENT, ZERO
from apps.common.exceptions import ConflictError
from apps.common.queries import subtotal
from apps.events.locks import has_payout, lock_event, locked_event
from apps.events.models import Event
from apps.seating.models import EventSeat
from apps.seating.services import broadcast_seat_update, release_seats
from apps.tickets.models import Ticket

from .constants import (
    DEAD_STRIPE_REFUND_STATUSES,
    ORPHANED_PAYMENT_GRACE_MINUTES,
    REFUND_MAX_ATTEMPTS,
    REFUND_REQUEST_CUTOFF_HOURS,
    REFUND_RETRY_AFTER_MINUTES,
    STRIPE_TIMEOUT_SECONDS,
    UNFINISHED_REFUND_STATUSES,
    UNFULFILLABLE_EVENT_STATUSES,
)
from .models import Payment, Refund, RefundItem

stripe.api_key = settings.STRIPE_SECRET_KEY
stripe.default_http_client = stripe.RequestsClient(timeout=STRIPE_TIMEOUT_SECONDS)


logger = logging.getLogger(__name__)


class PaymentGatewayError(Exception):
    pass


class WebhookSignatureError(Exception):
    pass


class PaymentNotFoundError(Exception):
    pass


def _to_cents(total_amount):
    return int(round(total_amount * 100))


def create_or_refresh_payment_intent(booking):
    payment = Payment.objects.filter(booking=booking).first()
    if payment is not None and payment.stripe_payment_intent_id:
        return payment

    try:
        intent = stripe.PaymentIntent.create(
            amount=_to_cents(booking.total_amount),
            currency=booking.event.currency,
            allowed_payment_method_types=["card"],
            metadata={"booking_id": str(booking.id)},
            idempotency_key=f"payment-intent-{booking.id}",
        )
    except stripe.StripeError as exc:
        raise PaymentGatewayError(
            "Unable to reach the payment provider. Please try again."
        ) from exc

    with transaction.atomic():
        payment = Payment.objects.select_for_update().filter(booking=booking).first()

        if payment is not None and payment.stripe_payment_intent_id:
            return payment

        if payment is None:
            try:
                with transaction.atomic():
                    payment = Payment.objects.create(
                        booking=booking,
                        stripe_payment_intent_id=intent.id,
                        client_secret=intent.client_secret,
                        status=Payment.Status.PENDING,
                    )
            except IntegrityError:
                payment = Payment.objects.get(booking=booking)
        else:
            payment.stripe_payment_intent_id = intent.id
            payment.client_secret = intent.client_secret
            payment.save(
                update_fields=[
                    "stripe_payment_intent_id",
                    "client_secret",
                    "updated_at",
                ]
            )

    return payment


def verify_stripe_webhook_signature(payload: bytes, sig_header: str):
    try:
        return stripe.Webhook.construct_event(
            payload, sig_header, settings.STRIPE_WEBHOOK_SECRET
        )
    except (ValueError, stripe.SignatureVerificationError) as exc:
        raise WebhookSignatureError("Invalid webhook signature or payload") from exc


def fulfil_booking(booking: Booking, seats: list) -> None:
    booking.status = Booking.Status.CONFIRMED
    booking.save(update_fields=["status", "updated_at"])
    for seat in seats:
        seat.status = EventSeat.Status.BOOKED
    EventSeat.objects.bulk_update(seats, ["status"])
    booking.tickets.filter(status=Ticket.Status.PENDING).update(
        status=Ticket.Status.VALID, updated_at=timezone.now()
    )

    event = seats[0].event
    transaction.on_commit(
        lambda: broadcast_seat_update(event=event, seats=seats), robust=True
    )
    transaction.on_commit(
        lambda: _enqueue_confirmation_email(str(booking.id)), robust=True
    )


def confirm_payment_from_webhook(
    payment_intent_id: str, *, amount_received: int, currency: str
) -> Booking:
    payment = Payment.objects.filter(stripe_payment_intent_id=payment_intent_id).first()
    if payment is None:
        raise PaymentNotFoundError(
            f"No Payment row for PaymentIntent {payment_intent_id}"
        )
    with transaction.atomic():
        booking = Booking.objects.select_for_update().get(id=payment.booking_id)

        if booking.status in Booking.PAID_STATUSES:
            return booking

        seats = booking.lock_held_seats()

        event_status = locked_event(seats[0].event_id).status if seats else None
        expected = _to_cents(booking.total_amount)
        expected_currency = booking.event.currency
        paid_in_full = amount_received == expected and currency == expected_currency
        if not paid_in_full:
            logger.error(
                "PaymentIntent %s paid %s %s for booking %s, which costs %s %s: refunding",
                payment_intent_id,
                amount_received,
                currency,
                booking.id,
                expected,
                expected_currency,
            )
        fulfillable = (
            booking.status == Booking.Status.PENDING
            and bool(seats)
            and event_status not in UNFULFILLABLE_EVENT_STATUSES
            and paid_in_full
        )

        payment.status = Payment.Status.SUCCEEDED
        payment.save(update_fields=["status", "updated_at"])
        if not fulfillable:
            booking.cancel_pending_tickets()
            release_seats(seats)
        else:
            fulfil_booking(booking, seats)
            if event_status == Event.Status.APPROVED:
                refund_price_drops(seats[0].event, actor=booking.user, booking=booking)

    if not fulfillable:
        refund_booking(
            booking, Refund.Reason.UNAVAILABLE, total=Decimal(amount_received) / 100
        )
        booking.refresh_from_db()

    return booking


def mark_payment_from_webhook(payment_intent_id: str, new_status: str) -> None:
    Payment.objects.filter(
        stripe_payment_intent_id=payment_intent_id, status=Payment.Status.PENDING
    ).update(status=new_status, updated_at=timezone.now())


def cancel_payment_intent_if_unpaid(booking: Booking) -> bool:
    payment = Payment.objects.filter(booking=booking).first()
    if payment is None or not payment.stripe_payment_intent_id:
        return True

    try:
        stripe.PaymentIntent.cancel(payment.stripe_payment_intent_id)
    except stripe.InvalidRequestError:
        try:
            intent = stripe.PaymentIntent.retrieve(payment.stripe_payment_intent_id)
        except stripe.StripeError:
            return False
        if intent.status == "succeeded":
            try:
                confirm_payment_from_webhook(
                    intent.id,
                    amount_received=intent.amount_received,
                    currency=intent.currency,
                )
            except Exception:
                logger.exception("Could not confirm paid booking %s", booking.id)
            return False
        if intent.status != "canceled":
            return False
    except stripe.StripeError:
        logger.exception("Could not cancel PaymentIntent for booking %s", booking.id)
        return False

    Payment.objects.filter(id=payment.id).exclude(
        status=Payment.Status.SUCCEEDED
    ).update(status=Payment.Status.CANCELED, updated_at=timezone.now())
    return True


def _enqueue_confirmation_email(booking_id: str) -> None:
    from apps.notifications.tasks import send_confirmation_email

    send_confirmation_email.delay(booking_id)


def round_money(value: Decimal, rounding=ROUND_HALF_UP) -> Decimal:
    return value.quantize(CENT, rounding=rounding)


def _split(total: Decimal, owed: dict) -> dict:
    tickets = list(owed)
    weights = [owed[t] for t in tickets]
    if not any(weights):
        weights = [Decimal(1)] * len(tickets)
    base = sum(weights)
    shares = [round_money(total * w / base, ROUND_DOWN) for w in weights[:-1]]
    shares.append(total - sum(shares))
    return dict(zip(tickets, shares, strict=True))


def refund_booking(booking: Booking, reason: str, *, total=None) -> bool:
    with transaction.atomic():
        booking = Booking.objects.select_for_update().get(id=booking.id)
        if booking.status == Booking.Status.REFUNDED:
            return False
        tickets = booking.tickets.annotate(refunded=refunded_so_far())
        owed = {ticket: ticket.price - ticket.refunded for ticket in tickets}
        _create_refunds(reason, owed if total is None else _split(total, owed))
        now = timezone.now()
        booking.tickets.exclude(status=Ticket.Status.CANCELLED).update(
            status=Ticket.Status.CANCELLED, updated_at=now
        )
        booking.status = Booking.Status.REFUNDED
        booking.save(update_fields=["status", "updated_at"])
    return True


def refund_event_bookings(event_id) -> None:
    bookings = (
        Booking.objects.unrefunded()
        .filter(tickets__event_seat__event_id=event_id)
        .distinct()
    )
    for booking in bookings:
        try:
            refund_booking(booking, Refund.Reason.CANCELLED_EVENT)
        except Exception:
            logger.exception(
                "Refund failed for booking %s (event %s)", booking.id, event_id
            )


def event_ids_with_unrefunded_bookings() -> list:
    return list(
        Booking.objects.unrefunded()
        .values_list("tickets__event_seat__event_id", flat=True)
        .distinct()
    )


def refund_orphaned_payments() -> int:
    cutoff = timezone.now() - timedelta(minutes=ORPHANED_PAYMENT_GRACE_MINUTES)
    orphaned = Payment.objects.filter(
        status=Payment.Status.SUCCEEDED,
        booking__status__in=[Booking.Status.PENDING, Booking.Status.CANCELLED],
        updated_at__lt=cutoff,
    ).select_related("booking")

    refunded = 0
    for payment in orphaned:
        logger.error(
            "Orphaned captured payment %s (booking %s, status %s): refunding",
            payment.id,
            payment.booking_id,
            payment.booking.status,
        )
        refunded += refund_booking(payment.booking, Refund.Reason.UNAVAILABLE)
    return refunded


def unfinished_refunds(events) -> QuerySet:
    return Refund.objects.filter(
        items__ticket__event_seat__event__in=events,
        status__in=UNFINISHED_REFUND_STATUSES,
    )


def event_failed_refunds(event_id) -> QuerySet:
    return Refund.objects.filter(
        items__ticket__event_seat__event_id=event_id, status=Refund.Status.FAILED
    ).distinct()


def retry_event_refunds(event_id) -> None:
    ids = list(event_failed_refunds(event_id).values_list("id", flat=True))
    Refund.objects.filter(id__in=ids).update(attempts=0, updated_at=timezone.now())
    refund_event_bookings(event_id)
    for refund_id in ids:
        _enqueue_process_refund(refund_id)


class RefundNotAllowedError(ConflictError):
    pass


def refunded_so_far():
    return subtotal(RefundItem.objects.all(), "ticket", Sum("amount"), ZERO)


def _refundable_items(**filters):
    return (
        Ticket.objects.kept()
        .filter(**filters)
        .select_related("event_seat__ticket_tier")
        .annotate(refunded=refunded_so_far())
    )


def _create_refunds(reason, amounts) -> list:
    lines = defaultdict(list)
    for item, amount in amounts.items():
        if amount > 0:
            lines[item.booking_id].append(RefundItem(ticket=item, amount=amount))
    refunds = []
    for booking_id, items in lines.items():
        refund = Refund.objects.create(
            booking_id=booking_id, reason=reason, key=f"{reason}-{uuid.uuid4().hex}"
        )
        for item in items:
            item.refund = refund
        RefundItem.objects.bulk_create(items)
        refunds.append(refund)
        transaction.on_commit(
            lambda refund_id=refund.id: _enqueue_process_refund(refund_id),
            robust=True,
        )
    return refunds


def refund_part_of_event(event: Event, percent: int, *, actor) -> tuple[list, Decimal]:
    with transaction.atomic():
        lock_event(event)
        if event.status != Event.Status.COMPLETED:
            raise RefundNotAllowedError(
                "Only a completed event can be partly refunded."
            )
        if has_payout(event):
            raise RefundNotAllowedError("This event has already been paid out.")
        if Refund.objects.filter(
            reason=Refund.Reason.ABANDONED_EVENT,
            items__ticket__event_seat__event=event,
        ).exists():
            raise RefundNotAllowedError("This event has already been partly refunded.")
        share = Decimal(percent) / 100
        amounts = {
            item: round_money((item.price - item.refunded) * share)
            for item in _refundable_items(event_seat__event=event)
        }
        refunds = _create_refunds(Refund.Reason.ABANDONED_EVENT, amounts)
        total = sum(amounts.values(), ZERO)
        record(
            actor=actor,
            action=AuditEntry.Action.PARTIAL_REFUND,
            target=event,
            person=event.organizer,
            percent=percent,
            amount=total,
            currency=event.currency,
            buyers=len(refunds),
        )
        return refunds, total


def refund_price_drops(event: Event, *, actor, booking: Booking | None = None) -> list:
    narrow = {"booking": booking} if booking else {}
    paid = Booking.objects.confirmed_for(event).order_by("pk")
    if booking:
        paid = paid.filter(pk=booking.pk)
    list(paid.select_for_update(of=("self",)).values_list("pk"))
    amounts = {
        item: item.price - item.refunded - item.event_seat.ticket_tier.price
        for item in _refundable_items(event_seat__event=event, **narrow)
    }
    refunds = _create_refunds(Refund.Reason.PRICE_DROP, amounts)
    if refunds:
        record(
            actor=actor,
            action=AuditEntry.Action.PRICE_DROP_REFUND,
            target=event,
            person=event.organizer,
            amount=sum((a for a in amounts.values() if a > 0), ZERO),
            currency=event.currency,
            buyers=len(refunds),
        )
    return refunds


def process_refund(refund_id) -> None:
    refund = (
        Refund.objects.select_related("booking__payment")
        .annotate(total=Sum("items__amount"))
        .get(id=refund_id)
    )
    if refund.status not in UNFINISHED_REFUND_STATUSES:
        return
    try:
        made = _refund_at_stripe(refund) or stripe.Refund.create(
            payment_intent=refund.booking.payment.stripe_payment_intent_id,
            amount=_to_cents(refund.total),
            metadata={"refund_id": str(refund.id)},
            idempotency_key=refund.key,
        )
    except stripe.StripeError as exc:
        logger.exception("Refund %s failed", refund.id)
        _fail_refund(
            Refund.objects.filter(id=refund.id, status__in=UNFINISHED_REFUND_STATUSES),
            new_key=exc.http_status not in (None, 409),
        )
        return
    _record_stripe_status(refund, made.id, made.status)


def _refund_at_stripe(refund: Refund):
    refunds = stripe.Refund.list(
        payment_intent=refund.booking.payment.stripe_payment_intent_id, limit=100
    )
    for made in refunds.auto_paging_iter():
        if getattr(made.metadata, "refund_id", None) == str(refund.id) and (
            made.id == refund.stripe_refund_id
            or made.status not in DEAD_STRIPE_REFUND_STATUSES
        ):
            return made
    return None


def _fail_refund(refund: QuerySet, *, new_key: bool) -> None:
    changes = {"key": f"retry-{uuid.uuid4().hex}"} if new_key else {}
    refund.update(
        status=Refund.Status.FAILED,
        attempts=F("attempts") + 1,
        stripe_refund_id="",
        updated_at=timezone.now(),
        **changes,
    )


def _record_stripe_status(refund: Refund, stripe_id: str, stripe_status: str) -> None:
    unfinished = Q(status__in=UNFINISHED_REFUND_STATUSES)
    if stripe_status in DEAD_STRIPE_REFUND_STATUSES:
        logger.error("Stripe could not complete refund %s", refund.id)
        _fail_refund(
            Refund.objects.filter(
                unfinished | Q(stripe_refund_id=stripe_id), id=refund.id
            ),
            new_key=True,
        )
        return

    succeeded = stripe_status == "succeeded"
    updated = Refund.objects.filter(unfinished, id=refund.id).update(
        status=Refund.Status.SUCCEEDED if succeeded else Refund.Status.PENDING,
        stripe_refund_id=stripe_id,
        updated_at=timezone.now(),
    )
    if updated and succeeded:
        transaction.on_commit(lambda: _enqueue_refund_email(refund.id), robust=True)


def update_refund_from_webhook(stripe_id: str, stripe_status: str) -> None:
    refund = Refund.objects.filter(stripe_refund_id=stripe_id).first()
    if refund is not None:
        _record_stripe_status(refund, stripe_id, stripe_status)


def retry_unfinished_refunds() -> int:
    stale = timezone.now() - timedelta(minutes=REFUND_RETRY_AFTER_MINUTES)
    ids = list(
        Refund.objects.filter(
            Q(status=Refund.Status.FAILED)
            | Q(status=Refund.Status.PENDING, updated_at__lt=stale),
            attempts__lt=REFUND_MAX_ATTEMPTS,
        ).values_list("id", flat=True)
    )
    for refund_id in ids:
        _enqueue_process_refund(refund_id)
    return len(ids)


def exhausted_refunds():
    return Refund.objects.filter(
        status=Refund.Status.FAILED, attempts__gte=REFUND_MAX_ATTEMPTS
    )


def mark_refunds_paid_by_hand(refund_ids, *, actor) -> int:
    with transaction.atomic():
        refunds = list(
            exhausted_refunds()
            .filter(id__in=refund_ids)
            .select_for_update(of=("self",))
            .select_related("booking__user")
        )
        for refund in refunds:
            refund.status = Refund.Status.PAID_BY_HAND
            refund.save(update_fields=["status", "updated_at"])
            event = refund.booking.event
            record(
                actor=actor,
                action=AuditEntry.Action.REFUND_PAID_BY_HAND,
                target=event,
                person=refund.booking.user,
                amount=refund.items.aggregate(total=Sum("amount"))["total"],
                currency=event.currency,
            )
    return len(refunds)


def _enqueue_process_refund(refund_id) -> None:
    from .tasks import process_refund_task

    process_refund_task.delay(str(refund_id))


def _enqueue_refund_email(refund_id) -> None:
    from apps.notifications.tasks import send_refund_email

    send_refund_email.delay(str(refund_id))


class BookingNotCancellableError(ConflictError):
    pass


def refund_requests_close_at(event):
    return event.start_datetime - timedelta(hours=REFUND_REQUEST_CUTOFF_HOURS)


def cancel_booking(booking: Booking) -> Booking:
    if booking.status != Booking.Status.CONFIRMED:
        raise BookingNotCancellableError("Only a confirmed booking can be cancelled.")
    event = booking.event
    if booking.total_amount == 0:
        if timezone.now() >= event.start_datetime:
            raise BookingNotCancellableError(
                "Free tickets can be returned until the event starts."
            )
    elif event.postponed_from is None:
        raise BookingNotCancellableError(
            "Paid tickets can only be cancelled when the event is postponed."
        )
    elif timezone.now() >= refund_requests_close_at(event):
        raise BookingNotCancellableError(
            f"Cancellations closed {REFUND_REQUEST_CUTOFF_HOURS} hours "
            "before the new start."
        )

    with transaction.atomic():
        Booking.objects.select_for_update().get(pk=booking.pk)
        tickets = Ticket.objects.select_for_update().filter(booking=booking)
        if any(ticket.status == Ticket.Status.USED for ticket in tickets):
            raise BookingNotCancellableError(
                "A ticket on this booking has already been used at the door."
            )
        if refund_booking(booking, Refund.Reason.POSTPONED):
            seats = list(
                EventSeat.objects.select_for_update(of=("self",))
                .select_related("event")
                .filter(tickets__booking=booking, status=EventSeat.Status.BOOKED)
            )
            release_seats(seats)
    booking.refresh_from_db()
    return booking
