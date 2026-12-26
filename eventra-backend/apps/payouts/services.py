import logging
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from django.core import signing
from django.db import IntegrityError, models, transaction
from django.utils import timezone

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.bookings.models import Booking
from apps.common.constants import ZERO, Roles
from apps.common.exceptions import ConflictError
from apps.common.queries import subtotal
from apps.events.locks import has_payout, lock_event
from apps.events.models import Event, TicketTier
from apps.payments.models import RefundItem
from apps.payments.services import (
    event_failed_refunds,
    refunded_so_far,
    round_money,
    unfinished_refunds,
)
from apps.seating.models import EventSeat
from apps.tickets.models import Ticket, parse_ticket_code
from apps.users.models import full_name_of

from . import account_numbers
from .constants import (
    PAYEE_RELATED,
    PAYOUT_STUCK_AFTER_MINUTES,
    PAYOUT_WAIT_HOURS,
    PLATFORM_FEE_PERCENTAGE,
    SALES_RELATED,
)
from .models import OrganizerPayout, PayoutAccount

logger = logging.getLogger(__name__)

SEAT_EVENT = "event_seat__event"
TICKET_EVENT = "ticket__event_seat__event"


class PayoutNotSettleableError(ConflictError):
    pass


class PayoutNotAvailableError(ConflictError):
    pass


class InvalidAccountNumberError(Exception):
    def __init__(self):
        super().__init__(
            "This account number has expired. Get a new one and try again."
        )


class AccountNumberTakenError(Exception):
    def __init__(self):
        super().__init__(
            "This account number is already in use. Get a new one and try again."
        )


def encrypted_number(number_token) -> bytes:
    try:
        return account_numbers.encrypt(account_numbers.redeem(number_token))
    except signing.BadSignature as exc:
        raise InvalidAccountNumberError() from exc


def ensure_account_number_free(number_token) -> None:
    if PayoutAccount.objects.filter(
        account_number=encrypted_number(number_token)
    ).exists():
        raise AccountNumberTakenError()


def create_payout_account(*, number_token, organizer=None, partner=None, **fields):
    try:
        with transaction.atomic():
            return PayoutAccount.objects.create(
                organizer=organizer,
                partner=partner,
                account_number=encrypted_number(number_token),
                **fields,
            )
    except IntegrityError as exc:
        raise AccountNumberTakenError() from exc


def _payee(event):
    if event.payee_partner_id:
        return event.payee_partner
    return None if event.listed_by_admin else event.organizer


def event_payout_account(event) -> PayoutAccount | None:
    return getattr(_payee(event), "payout_account", None)


def payee_account(event) -> PayoutAccount | None:
    payee = _payee(event)
    return event_payout_account(event) if payee and payee.is_active else None


def _partial_refund_lines() -> models.QuerySet:
    return RefundItem.objects.filter(refund__booking__status=Booking.Status.CONFIRMED)


def compute_payout_amounts(event: Event) -> tuple[Decimal, Decimal, Decimal]:
    kept = (
        Event.all_objects.filter(pk=event.pk)
        .annotate(kept=_kept_amount())
        .values_list("kept", flat=True)
        .get()
    )
    return split_gross_revenue(kept)


def split_gross_revenue(gross_revenue: Decimal) -> tuple[Decimal, Decimal, Decimal]:
    payout = OrganizerPayout(
        gross_revenue=gross_revenue,
        platform_fee=round_money(gross_revenue * PLATFORM_FEE_PERCENTAGE),
    )
    return gross_revenue, payout.platform_fee, payout.net_amount


def event_payout(event: Event) -> OrganizerPayout | None:
    try:
        return event.payout
    except OrganizerPayout.DoesNotExist:
        return None


def eventra_keeps_all(event: Event) -> bool:
    return _payee(event) is None


def event_fee_and_share(event: Event) -> tuple[Decimal, Decimal]:
    payout = event_payout(event)
    if payout is not None:
        return payout.platform_fee, payout.net_amount
    if eventra_keeps_all(event):
        return event.kept_amount, ZERO
    _, fee, share = split_gross_revenue(event.kept_amount)
    return fee, share


def payout_window_open(event: Event, now) -> bool:
    return event.status == Event.Status.COMPLETED and now >= payout_available_at(event)


def payout_state(event: Event, now) -> str:
    payout = event_payout(event)
    if payout is not None:
        return payout.status
    if eventra_keeps_all(event):
        return "eventra"
    if event.gross <= 0:
        return "free"
    if event.kept_amount <= 0:
        return "nothing"
    return "ready" if payout_window_open(event, now) else "waiting"


def _kept_sums():
    return (
        (Ticket.objects.kept(), SEAT_EVENT, models.Sum("price"), ZERO),
        (_partial_refund_lines(), TICKET_EVENT, models.Sum("amount"), ZERO),
    )


def _kept_amount():
    kept, given_back = (subtotal(*figure) for figure in _kept_sums())
    return kept - given_back


def _sales_sums():
    paid = Ticket.objects.paid()
    refunds = RefundItem.objects.all()
    return {
        "gross": (paid, SEAT_EVENT, models.Sum("price"), ZERO),
        "sold": (paid, SEAT_EVENT, models.Count("id"), 0),
        "refunded": (refunds, TICKET_EVENT, models.Sum("amount"), ZERO),
    }


def with_sales(events: models.QuerySet) -> models.QuerySet:
    count = models.Value(0, output_field=models.IntegerField())
    kept = Ticket.objects.kept()
    return events.annotate(
        **{name: subtotal(*figure) for name, figure in _sales_sums().items()},
        kept=subtotal(kept, SEAT_EVENT, models.Count("id"), count),
        attended=subtotal(
            kept.filter(status=Ticket.Status.USED),
            SEAT_EVENT,
            models.Count("id"),
            count,
        ),
        capacity=subtotal(
            EventSeat.objects.exclude(status=EventSeat.Status.CLOSED),
            "event",
            models.Count("id"),
            count,
        ),
        kept_amount=_kept_amount(),
    )


def load_event_money(events: models.QuerySet) -> list[Event]:
    def by_event(rows, path, aggregate, empty):
        rows = rows.filter(**{f"{path}__in": events}).order_by()
        return defaultdict(
            lambda: empty, rows.values_list(path).annotate(total=aggregate)
        )

    figures = {name: by_event(*figure) for name, figure in _sales_sums().items()}
    kept, given_back = (by_event(*figure) for figure in _kept_sums())
    loaded = list(events)
    for event in loaded:
        for name, totals in figures.items():
            setattr(event, name, totals[event.pk])
        event.kept_amount = kept[event.pk] - given_back[event.pk]
    return loaded


def get_event_sales(event: Event) -> dict:
    count = models.Value(0, output_field=models.IntegerField())
    paid = Ticket.objects.paid()
    seat_tier = "event_seat__ticket_tier"
    tiers = list(
        TicketTier.objects.filter(event=event)
        .annotate(
            capacity=subtotal(
                EventSeat.objects.exclude(status=EventSeat.Status.CLOSED),
                "ticket_tier",
                models.Count("id"),
                count,
            ),
            sold=subtotal(paid, seat_tier, models.Count("id"), count),
            kept=subtotal(Ticket.objects.kept(), seat_tier, models.Count("id"), count),
            gross_revenue=subtotal(
                paid, seat_tier, models.Sum("price"), models.Value(ZERO)
            ),
        )
        .order_by("-price", "name")
    )
    event = (
        with_sales(Event.all_objects.filter(pk=event.pk))
        .select_related(*SALES_RELATED)
        .get()
    )
    _, share = event_fee_and_share(event)
    return {
        "currency": event.currency,
        "capacity": event.capacity,
        "tickets_sold": event.sold,
        "tickets_kept": event.kept,
        "tickets_refunded": event.sold - event.kept,
        "attended": event.attended,
        "gross_revenue": event.gross,
        "refunded": event.refunded,
        "net_amount": share,
        "payout_status": payout_state(event, timezone.now()),
        "failed_refunds": event_failed_refunds(event.id).count(),
        "tiers": tiers,
    }


def event_tickets(event: Event) -> models.QuerySet:
    return (
        Ticket.objects.paid()
        .filter(event_seat__event=event)
        .select_related("booking__user", "event_seat")
        .annotate(refunded=refunded_so_far())
        .order_by("-booking__created_at", "ticket_code")
    )


def search_tickets(tickets: models.QuerySet, search: str) -> models.QuerySet:
    return tickets.annotate(buyer_name=full_name_of("booking__user")).filter(
        models.Q(buyer_name__icontains=search)
        | models.Q(ticket_code=parse_ticket_code(search))
    )


def create_payout(event: Event) -> tuple[OrganizerPayout, bool]:
    existing = OrganizerPayout.objects.filter(event=event).first()
    if existing is not None:
        return existing, False

    gross_revenue, platform_fee, _ = compute_payout_amounts(event)

    try:
        with transaction.atomic():
            payout = OrganizerPayout.objects.create(
                event=event,
                gross_revenue=gross_revenue,
                platform_fee=platform_fee,
                status=OrganizerPayout.Status.PENDING,
            )
        created = True
    except IntegrityError:
        payout = OrganizerPayout.objects.get(event=event)
        created = False

    return payout, created


def payout_available_at(event: Event):
    return event.completed_at + timedelta(hours=PAYOUT_WAIT_HOURS)


def with_payout_window(events, *, is_open: bool, now) -> models.QuerySet:
    cutoff = now - timedelta(hours=PAYOUT_WAIT_HOURS)
    if is_open:
        return events.filter(completed_at__lte=cutoff)
    return events.filter(completed_at__gt=cutoff)


def awaiting_payout(events) -> models.QuerySet:
    sold = Booking.objects.confirmed_for(models.OuterRef("pk"))
    return (
        events.filter(status=Event.Status.COMPLETED, payout__isnull=True)
        .filter(models.Exists(sold))
        .filter(
            models.Q(payee_partner__isnull=False)
            | ~models.Q(organizer__role=Roles.ADMIN)
        )
        .annotate(gross_revenue=_kept_amount())
        .filter(gross_revenue__gt=0)
        .select_related(*PAYEE_RELATED, "venue")
        .order_by("completed_at", "id")
    )


def _record_payout(payout: OrganizerPayout, actor) -> None:
    event = payout.event
    partner = event.payee_partner
    account = event_payout_account(event)
    record(
        actor=actor,
        action=AuditEntry.Action.SENT_PAYOUT,
        target=event,
        person=None if partner else _payee(event),
        partner=partner.name if partner else "",
        amount=payout.net_amount,
        currency=event.currency,
        account=account_numbers.masked(account.account_number) if account else "",
    )


def _start_settling(payout: OrganizerPayout) -> None:
    payout.status = OrganizerPayout.Status.PROCESSING
    payout.save(update_fields=["status", "updated_at"])
    transaction.on_commit(lambda: _enqueue_settle_payout_or_fail(payout.id))


def pay_out_event(event: Event, *, actor) -> OrganizerPayout:
    with transaction.atomic():
        lock_event(event)
        if event.status != Event.Status.COMPLETED:
            raise PayoutNotAvailableError("Only a completed event can be paid out.")
        if has_payout(event):
            raise PayoutNotAvailableError("This event has already been paid out.")
        if not awaiting_payout(Event.all_objects.filter(pk=event.pk)).exists():
            raise PayoutNotAvailableError(
                "No tickets were sold, so there is nothing to pay out."
            )
        if unfinished_refunds([event]).exists():
            raise PayoutNotAvailableError(
                "Refunds for this event are still being processed."
            )
        if not payout_window_open(event, timezone.now()):
            raise PayoutNotAvailableError("This payout isn't available yet.")
        if payee_account(event) is None:
            raise PayoutNotAvailableError(
                "The payee has no active payout account, so this can't be paid out."
            )

        payout, _ = create_payout(event)
        _start_settling(payout)
        _record_payout(payout, actor)

    return payout


def request_payout_settlement(payout: OrganizerPayout, *, actor) -> OrganizerPayout:
    with transaction.atomic():
        payout = OrganizerPayout.objects.select_for_update(of=("self",)).get(
            id=payout.id
        )

        if payout.status not in (
            OrganizerPayout.Status.PENDING,
            OrganizerPayout.Status.FAILED,
        ):
            raise PayoutNotSettleableError(
                f"Payout {payout.id} is '{payout.status}', not 'pending' or 'failed'."
            )

        _start_settling(payout)
        _record_payout(payout, actor)

    return payout


def settle_payout(payout_id) -> None:
    with transaction.atomic():
        payout = OrganizerPayout.objects.select_for_update(of=("self",)).get(
            id=payout_id
        )

        if payout.status != OrganizerPayout.Status.PROCESSING:
            return

        event = Event.all_objects.select_related(*PAYEE_RELATED).get(pk=payout.event_id)
        if payee_account(event) is None:
            logger.warning("Payout %s failed: the payee can't be paid", payout.id)
            payout.status = OrganizerPayout.Status.FAILED
            payout.save(update_fields=["status", "updated_at"])
            return

        payout.status = OrganizerPayout.Status.SETTLED
        payout.settled_at = timezone.now()
        payout.save(update_fields=["status", "settled_at", "updated_at"])

        if not event.payee_partner_id:
            transaction.on_commit(
                lambda: _enqueue_payout_settled_notification(payout.id), robust=True
            )


def requeue_stuck_payouts() -> int:
    stale = timezone.now() - timedelta(minutes=PAYOUT_STUCK_AFTER_MINUTES)
    ids = list(
        OrganizerPayout.objects.filter(
            status=OrganizerPayout.Status.PROCESSING, updated_at__lt=stale
        ).values_list("id", flat=True)
    )
    for payout_id in ids:
        _enqueue_settle_payout(payout_id)
    return len(ids)


def _enqueue_payout_settled_notification(payout_id) -> None:
    from apps.payouts.tasks import send_payout_settled_notification

    send_payout_settled_notification.delay(str(payout_id))


def _enqueue_settle_payout(payout_id) -> None:
    from apps.payouts.tasks import settle_payout

    settle_payout.delay(str(payout_id))


def _enqueue_settle_payout_or_fail(payout_id) -> None:
    try:
        _enqueue_settle_payout(payout_id)
    except Exception:
        logger.exception(
            "Could not enqueue settlement for payout %s; marking it failed", payout_id
        )
        OrganizerPayout.objects.filter(
            id=payout_id, status=OrganizerPayout.Status.PROCESSING
        ).update(status=OrganizerPayout.Status.FAILED, updated_at=timezone.now())
