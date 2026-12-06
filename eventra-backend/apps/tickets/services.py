import base64
from datetime import timedelta
from io import BytesIO

import qrcode
import weasyprint
from django.core.cache import cache
from django.db import transaction
from django.template.loader import render_to_string
from django.utils import timezone

from apps.common.exceptions import ConflictError
from apps.events.models import Event

from .models import Ticket

TICKET_PDF_CACHE_TTL_SECONDS = 600
CHECK_IN_OPENS_BEFORE = timedelta(hours=4)


class TicketAlreadyUsedError(ConflictError):
    pass


class TicketNotValidError(ConflictError):
    pass


class CheckInClosedError(ConflictError):
    pass


def door_opens_at(event):
    return event.start_datetime - CHECK_IN_OPENS_BEFORE


def _at_venue(event, moment) -> str:
    return f"{event.venue_date(moment, year=False)}, {event.local_time(moment):%H:%M}"


def render_ticket_pdf(ticket: Ticket) -> bytes:
    qr_buffer = BytesIO()
    qrcode.make(ticket.ticket_code).save(qr_buffer, format="PNG")
    qr_data_uri = "data:image/png;base64," + base64.b64encode(
        qr_buffer.getvalue()
    ).decode("ascii")

    event = ticket.event_seat.event
    ticket_html = render_to_string(
        "tickets/ticket.html",
        {
            "ticket": ticket,
            "event": event,
            "seat": ticket.event_seat.seat,
            "starts": f"{event.local_time(event.start_datetime):%A, %B %d, %Y — %I:%M %p %Z}",
            "qr_data_uri": qr_data_uri,
        },
    )
    return weasyprint.HTML(string=ticket_html).write_pdf()


def _ticket_pdf_cache_key(ticket_id) -> str:
    return f"ticket-pdf:{ticket_id}"


def forget_ticket_pdfs(tickets) -> None:
    ids = tickets.values_list("id", flat=True)
    cache.delete_many([_ticket_pdf_cache_key(ticket_id) for ticket_id in ids])


def get_or_render_ticket_pdf(ticket: Ticket) -> bytes:
    key = _ticket_pdf_cache_key(ticket.id)
    cached = cache.get(key)
    if cached is not None:
        return cached

    pdf_bytes = render_ticket_pdf(ticket)
    cache.set(key, pdf_bytes, timeout=TICKET_PDF_CACHE_TTL_SECONDS)
    return pdf_bytes


def validate_ticket(*, ticket: Ticket) -> Ticket:
    with transaction.atomic():
        locked_ticket = (
            Ticket.objects.select_for_update(of=("self",))
            .select_related(
                "event_seat__event__venue", "event_seat__seat", "booking__user"
            )
            .get(pk=ticket.pk)
        )
        event = locked_ticket.event_seat.event
        now = timezone.now()

        if locked_ticket.status == Ticket.Status.USED:
            raise TicketAlreadyUsedError(
                f"Already checked in on {_at_venue(event, locked_ticket.used_at)}."
                if locked_ticket.used_at
                else "Already checked in."
            )
        if locked_ticket.status != Ticket.Status.VALID:
            raise TicketNotValidError(
                "This ticket isn't valid: it was cancelled or never paid for."
            )

        if event.status == Event.Status.COMPLETED:
            raise CheckInClosedError("This event has ended, so check-in is closed.")
        opens = door_opens_at(event)
        if now < opens:
            raise CheckInClosedError(f"Check-in opens on {_at_venue(event, opens)}.")

        locked_ticket.status = Ticket.Status.USED
        locked_ticket.used_at = now
        locked_ticket.save(update_fields=["status", "used_at", "updated_at"])

    return locked_ticket
