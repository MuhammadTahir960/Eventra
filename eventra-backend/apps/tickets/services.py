import base64
import logging
from datetime import timedelta
from functools import lru_cache
from io import BytesIO
from pathlib import Path

import qrcode
import weasyprint
from django.core.cache import cache
from django.core.files.storage import default_storage
from django.db import transaction
from django.template.loader import render_to_string
from django.utils import timezone
from PIL import Image

from apps.common.exceptions import ConflictError
from apps.notifications.emails import LOGO_PNG

from .models import Ticket

logger = logging.getLogger(__name__)

TICKET_PDF_CACHE_TTL_SECONDS = 600
CHECK_IN_OPENS_BEFORE = timedelta(hours=4)
FALLBACK_PICTURE = "ticket_pictures/fallback.jpg"
TITLE_SIZES = (("short", 20, 10), ("medium", 45, 14), ("long", 70, 16))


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


def _data_uri(content_type: str, content: bytes) -> str:
    return f"data:{content_type};base64,{base64.b64encode(content).decode('ascii')}"


@lru_cache(maxsize=32)
def _load_picture(name: str) -> str:
    out = BytesIO()
    with default_storage.open(name) as file, Image.open(file) as image:
        image.convert("RGB").save(out, "JPEG", quality=80)
    return _data_uri("image/jpeg", out.getvalue())


def _ticket_picture(event) -> str:
    category = event.category
    name = (category and category.ticket_picture.name) or FALLBACK_PICTURE
    try:
        return _load_picture(name)
    except Exception:
        logger.warning("Ticket picture %s can't be read", name, exc_info=True)
        return ""


def _title_size(title: str) -> str:
    longest_word = max((len(word) for word in title.split()), default=0)
    for size, length, word in TITLE_SIZES:
        if len(title) <= length and longest_word <= word:
            return size
    return ""


def render_ticket_pdf(ticket: Ticket) -> bytes:
    qr_buffer = BytesIO()
    qrcode.make(ticket.ticket_code, border=0).save(qr_buffer, format="PNG")

    seat = ticket.event_seat
    event = seat.event
    ticket_html = render_to_string(
        "tickets/ticket.html",
        {
            "ticket": ticket,
            "event": event,
            "title_size": _title_size(event.title),
            "seat": seat,
            "small_seat": len(f"{seat.row_label}{seat.seat_number}") > 5,
            "starts": event.venue_time(event.start_datetime),
            "picture": _ticket_picture(event),
            "logo": _data_uri("image/png", LOGO_PNG),
            "qr": _data_uri("image/png", qr_buffer.getvalue()),
        },
    )
    assets = Path(__file__).parent / "assets"
    return weasyprint.HTML(string=ticket_html, base_url=f"{assets}/").write_pdf()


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
            .select_related("event_seat__event__venue", "booking__user")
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

        if event.status == event.Status.CANCELLED:
            raise TicketNotValidError("This event was cancelled.")
        if event.has_ended:
            raise CheckInClosedError("This event has ended, so check-in is closed.")
        opens = door_opens_at(event)
        if now < opens:
            raise CheckInClosedError(f"Check-in opens on {_at_venue(event, opens)}.")

        locked_ticket.status = Ticket.Status.USED
        locked_ticket.used_at = now
        locked_ticket.save(update_fields=["status", "used_at", "updated_at"])

    return locked_ticket
