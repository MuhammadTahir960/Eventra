import logging
import re
from datetime import timedelta

from django.conf import settings
from django.core.mail import mailers
from django.db import IntegrityError, transaction
from django.db.models import F
from django.template.defaultfilters import pluralize
from django.utils import timezone

from apps.audit.models import AuditEntry
from apps.events.models import Event
from apps.payments.models import Refund
from apps.payments.services import refund_requests_close_at
from apps.payouts import account_numbers
from apps.payouts.constants import PLATFORM_FEE_PERCENTAGE
from apps.payouts.services import event_payout_account
from apps.tickets.models import Ticket
from apps.tickets.services import get_or_render_ticket_pdf

from .constants import (
    REASON_BOOKED,
    REASON_ORGANIZER,
    REFUND_LINES,
    REMINDER_CLAIM_STALE_MINUTES,
    REMINDER_MAX_ATTEMPTS,
    REMINDER_WINDOW_HOURS,
)
from .emails import build_email, greeting_name, reaches_nobody
from .models import Notification

logger = logging.getLogger(__name__)


def _touched_by_demo(event) -> bool:
    return (
        event.organizer.is_demo
        or AuditEntry.objects.filter(target_id=event.id, actor__is_demo=True).exists()
    )


def _send_and_record(
    user, notification_type, subject, content, *, record, event=None, attachments=()
) -> None:
    if reaches_nobody(user.email):
        return
    notification = Notification(
        user=user,
        event=event,
        type=notification_type,
        status=Notification.Status.FAILED,
        message=record,
    )
    try:
        email = build_email(user.email, subject, **content)
        for name, data, mimetype in attachments:
            email.attach(name, data, mimetype)
        email.send(fail_silently=False)
    except Exception:
        logger.exception(
            "Failed to send %s email to user %s", notification_type, user.id
        )
        notification.save()
        raise
    notification.status = Notification.Status.SENT
    notification.sent_at = timezone.now()
    notification.save()


def _money(amount, currency) -> str:
    return f"{currency.upper()} {amount:,.2f}"


def _where(event) -> str:
    return f"{event.venue.name}, {event.venue.city}"


def _natural(label: str) -> list:
    parts = re.split(r"(\d+)", label.casefold())
    return [int(part) if part.isdecimal() else part for part in parts]


def _seats(tickets) -> str:
    rows = {}
    for seat in sorted(
        (t.event_seat for t in tickets),
        key=lambda s: (
            _natural(s.section),
            len(s.row_label),
            s.row_label,
            s.seat_number,
        ),
    ):
        rows.setdefault((seat.section, seat.row_label, seat.standing), []).append(
            str(seat.seat_number)
        )
    parts = []
    for (section, row, standing), numbers in rows.items():
        if standing:
            parts.append(f"{section}, {len(numbers)} standing")
            continue
        seats = (
            f"seats {', '.join(numbers[:-1])} and {numbers[-1]}"
            if len(numbers) > 1
            else f"seat {numbers[0]}"
        )
        parts.append(f"{section}, row {row}, {seats}" if row else f"{section}, {seats}")
    return "; ".join(parts)


def _bookings_url() -> str:
    return f"{settings.FRONTEND_URL}/bookings"


def _has_paid_tickets(event, user) -> bool:
    return (
        Ticket.objects.paid()
        .filter(booking__user=user, event_seat__event=event, price__gt=0)
        .exists()
    )


def send_booking_confirmation_email(booking) -> None:
    tickets = list(
        booking.tickets.select_related(
            "event_seat__event__venue", "event_seat__event__category", "booking__user"
        )
    )
    if not tickets:
        logger.warning("Booking %s has no tickets; no confirmation sent", booking.id)
        return
    event = tickets[0].event_seat.event
    total = booking.total_amount
    pdfs = "The PDFs are attached" if len(tickets) > 1 else "The PDF is attached"
    _send_and_record(
        booking.user,
        Notification.NotificationType.BOOKING_CONFIRMATION,
        f"Your tickets for {event.title}",
        {
            "pill": f"{len(tickets)} ticket{pluralize(len(tickets))}",
            "headline": "You're in,",
            "turn": f"{greeting_name(booking.user)}!",
            "paragraphs": [
                f"Your tickets are booked. {pdfs}, and they're in your Eventra "
                "account too."
            ],
            "ticket": {
                "title": event.title,
                "lines": [event.venue_time(event.start_datetime), _where(event)],
                "rows": [
                    ("Seats", _seats(tickets)),
                    ("Paid", _money(total, event.currency) if total else "Free"),
                ],
            },
            "button": ("View your tickets", _bookings_url()),
            "after": "Each ticket has a QR code that's scanned at the door. "
            + (
                "Paid tickets are refunded only if the event is cancelled or moved."
                if total
                else "Can't make it? Hand your ticket back from your account until "
                "the event starts, so someone else can go."
            ),
            "reason": REASON_BOOKED,
        },
        record=f"Booking confirmation, {len(tickets)} ticket(s)",
        event=event,
        attachments=(
            (
                f"ticket-{ticket.ticket_code}.pdf",
                get_or_render_ticket_pdf(ticket),
                "application/pdf",
            )
            for ticket in tickets
        ),
    )


def _paid_to(event) -> str:
    account = event_payout_account(event)
    return f"{account.provider} {account_numbers.masked(account.account_number)}"


def send_payout_settled_email(payout) -> None:
    event = payout.event
    if _touched_by_demo(event):
        return
    currency = event.currency
    _send_and_record(
        event.organizer,
        Notification.NotificationType.PAYOUT_SETTLED,
        f"Your payout for {event.title} has been sent",
        {
            "pill": _money(payout.net_amount, currency),
            "headline": "Your payout has been sent",
            "paragraphs": [
                f"Hi {greeting_name(event.organizer)}, {event.title} wrapped up and an "
                "Eventra admin has sent your payout. Here is how it adds up."
            ],
            "ticket": {
                "title": event.title,
                "rows": [
                    ("Sales after refunds", _money(payout.gross_revenue, currency)),
                    (
                        "Eventra fee",
                        f"{_money(payout.platform_fee, currency)} "
                        f"({PLATFORM_FEE_PERCENTAGE * 100:.0f}%, card fees included)",
                    ),
                    ("You receive", _money(payout.net_amount, currency)),
                    ("Paid to", _paid_to(payout.event)),
                ],
            },
            "button": (
                "View your payouts",
                f"{settings.FRONTEND_URL}/organizer/payouts",
            ),
            "reason": REASON_ORGANIZER,
        },
        record=f"Payout settled: {event.title}",
    )


def _email_buyer(
    event, user, notification_type, subject, content, *, requested=False
) -> None:
    if not requested and _touched_by_demo(event):
        return
    _send_and_record(
        user,
        notification_type,
        subject,
        {**content, "reason": REASON_BOOKED},
        record=f"{notification_type}: {event.id}",
        event=event,
    )


def send_event_updated_notice(event, user) -> None:
    _email_buyer(
        event,
        user,
        Notification.NotificationType.EVENT_UPDATED,
        f"{event.title} has been updated",
        {
            "pill": "Updated",
            "headline": "Same event,",
            "turn": "new details.",
            "paragraphs": [
                f"Hi {greeting_name(user)}, a quick heads-up: the organizer has made some "
                f"changes to {event.title}, and Eventra has approved them. Here is "
                "where and when it is now."
            ],
            "ticket": {
                "title": event.title,
                "lines": [event.venue_time(event.start_datetime), _where(event)],
            },
            "button": ("See the event", f"{settings.FRONTEND_URL}/events/{event.id}"),
            "after": "Your tickets are still valid. The full details are on the "
            "event page.",
        },
    )


def send_event_running_late_notice(event, user) -> None:
    end = event.venue_time(event.end_datetime)
    _email_buyer(
        event,
        user,
        Notification.NotificationType.EVENT_UPDATED,
        f"{event.title} now ends later",
        {
            "pill": "New end time",
            "headline": "It runs",
            "turn": "a little longer.",
            "paragraphs": [
                f"Hi {greeting_name(user)}, {event.title} is finishing later than planned. "
                f"The new end time is {end}."
            ],
            "ticket": {
                "title": event.title,
                "lines": [_where(event)],
                "rows": [("Now ends", end)],
            },
            "after": "Your tickets still work. Plan your trip home with the new time "
            "in mind.",
        },
    )


def send_event_postponed_notice(event, user) -> None:
    if _has_paid_tickets(event, user):
        refund_line = (
            "Can't make the new date? Request a full refund from your bookings "
            f"until {event.venue_time(refund_requests_close_at(event))}."
        )
    else:
        refund_line = (
            "Can't make the new date? Hand your ticket back from your account "
            "until the event starts."
        )
    rows = [("Now", event.venue_time(event.start_datetime))]
    if event.postponed_from:
        rows.insert(0, ("Was", event.venue_time(event.postponed_from)))
    _email_buyer(
        event,
        user,
        Notification.NotificationType.EVENT_UPDATED,
        f"{event.title} has a new date",
        {
            "pill": event.venue_date(event.start_datetime, year=False),
            "headline": "New date.",
            "turn": "Same tickets.",
            "paragraphs": [
                f"Change of plan, {greeting_name(user)}: {event.title} has moved. Your "
                "tickets are valid for it; download them again to see the new date.",
                refund_line,
            ],
            "ticket": {"title": event.title, "lines": [_where(event)], "rows": rows},
            "button": ("View your bookings", _bookings_url()),
            "after": "Going on the new date? You don't need to do anything.",
        },
    )


def send_refund_notice(refund) -> None:
    items = list(
        refund.items.select_related(
            "ticket__event_seat__event__venue", "ticket__event_seat__event__organizer"
        )
    )
    event = items[0].ticket.event_seat.event
    amount = _money(sum(item.amount for item in items), event.currency)
    full = refund.reason in Refund.FULL_REASONS
    user = refund.booking.user
    _email_buyer(
        event,
        user,
        (
            Notification.NotificationType.EVENT_CANCELLED_REFUND
            if full
            else Notification.NotificationType.PARTIAL_REFUND
        ),
        f"Your refund of {amount} has been sent",
        {
            "pill": "Full refund" if full else "Partial refund",
            "headline": f"{amount},",
            "turn": "heading home.",
            "paragraphs": [
                f"Hi {greeting_name(user)}, {REFUND_LINES[refund.reason]}",
                "It goes back to the card you paid with. Your bank usually shows it "
                "within 5 to 10 working days.",
            ],
            "ticket": {
                "title": event.title,
                "rows": [("Refunded", amount), ("To", "The card you paid with")],
            },
        },
        requested=refund.reason == Refund.Reason.POSTPONED,
    )


def send_event_cancelled_notice(event, user) -> None:
    paid = _has_paid_tickets(event, user)
    rows = [("Was", event.venue_time(event.start_datetime))]
    if paid:
        rows.append(("Refund", "In full, automatically"))
    _email_buyer(
        event,
        user,
        Notification.NotificationType.EVENT_CANCELLED,
        f"{event.title} has been cancelled",
        {
            "pill": "Cancelled",
            "headline": "Bad news:",
            "turn": "it's cancelled.",
            "paragraphs": [
                f"Hi {greeting_name(user)}, we're sorry: {event.title} on "
                f"{event.venue_date(event.start_datetime)} has been cancelled.",
                (
                    "You'll get a full refund to your original payment method. "
                    "We'll email you once it's done. You don't need to do anything."
                    if paid
                    else "Your free tickets are cancelled."
                ),
            ],
            "ticket": {"title": event.title, "rows": rows},
        },
    )


def _claim_reminder(user, event):
    key = f"Event reminder: {event.id}"
    try:
        with transaction.atomic():
            return Notification.objects.create(
                user=user,
                event=event,
                type=Notification.NotificationType.EVENT_REMINDER,
                status=Notification.Status.PENDING,
                message=key,
            )
    except IntegrityError:
        pass

    now = timezone.now()
    stale = Notification.objects.filter(
        user=user,
        event=event,
        type=Notification.NotificationType.EVENT_REMINDER,
        status=Notification.Status.PENDING,
        created_at__lt=now - timedelta(minutes=REMINDER_CLAIM_STALE_MINUTES),
    ).first()
    if stale is None:
        return None
    won = Notification.objects.filter(
        pk=stale.pk, status=Notification.Status.PENDING, created_at=stale.created_at
    ).update(created_at=now)
    return stale if won == 1 else None


def _reminder_email(user, event, tickets):
    start = event.venue_time(event.start_datetime)
    return build_email(
        user.email,
        f"Reminder: {event.title} is coming up",
        pill="Reminder",
        headline="Nearly time.",
        turn="Bring your QR code.",
        paragraphs=[
            f"Hi {greeting_name(user)}, a reminder that {event.title} starts on {start}."
        ],
        ticket={
            "title": event.title,
            "lines": [start, _where(event)],
            "rows": [("Seats", _seats(tickets))],
        },
        button=("View your tickets", _bookings_url()),
        after="Your tickets are in your Eventra account. Each one has a QR code "
        "that's scanned at the door.",
        reason=REASON_BOOKED,
    )


def send_event_reminders_batch() -> int:
    now = timezone.now()
    window = timedelta(hours=REMINDER_WINDOW_HOURS)
    Notification.objects.filter(
        type=Notification.NotificationType.EVENT_REMINDER,
        event__start_datetime__gt=now,
        event__start_datetime__lte=now + window,
        created_at__lt=F("event__start_datetime") - window,
    ).delete()
    tickets = Ticket.objects.filter(
        status=Ticket.Status.VALID,
        event_seat__event__status=Event.Status.APPROVED,
        event_seat__event__start_datetime__gt=now,
        event_seat__event__start_datetime__lte=now + window,
    ).select_related(
        "booking__user", "event_seat__event__venue", "event_seat__event__organizer"
    )

    pairs = {}
    for ticket in tickets:
        event = ticket.event_seat.event
        pairs.setdefault(
            (ticket.booking.user_id, event.id), (ticket.booking.user, event, [])
        )[2].append(ticket)

    events = {event.id: event for _, event, _ in pairs.values()}
    touched = {pk for pk, event in events.items() if _touched_by_demo(event)}
    mailer = mailers.default
    sent = 0
    for (_user_id, event_id), (user, event, user_tickets) in pairs.items():
        if event_id in touched or reaches_nobody(user.email):
            continue
        failed_attempts = Notification.objects.filter(
            user=user,
            event=event,
            type=Notification.NotificationType.EVENT_REMINDER,
            status=Notification.Status.FAILED,
        ).count()
        if failed_attempts >= REMINDER_MAX_ATTEMPTS:
            continue
        claim = _claim_reminder(user, event)
        if claim is None:
            continue
        try:
            email = _reminder_email(user, event, user_tickets)
            mailer.open()
            mailer.send_messages([email])
        except Exception:
            logger.exception("Failed to send reminder for event %s", event_id)
            claim.status = Notification.Status.FAILED
            claim.message = f"Failed: {claim.message}"
            claim.save(update_fields=["status", "message"])
            mailer.close()
            continue
        claim.status = Notification.Status.SENT
        claim.sent_at = timezone.now()
        claim.save(update_fields=["status", "sent_at"])
        sent += 1
    mailer.close()
    return sent
