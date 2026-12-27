import re
import secrets

from django.db import models

from apps.bookings.models import Booking
from apps.common.models import UUIDBaseModel

TICKET_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"


def format_ticket_code(raw: str) -> str:
    return f"{raw[:4]}-{raw[4:8]}-{raw[8:]}"


def parse_ticket_code(text: str) -> str:
    raw = re.sub(r"[\s-]", "", text).upper()
    if len(raw) != 12 or any(char not in TICKET_CODE_ALPHABET for char in raw):
        return ""
    return format_ticket_code(raw)


def _generate_ticket_code() -> str:
    return format_ticket_code(
        "".join(secrets.choice(TICKET_CODE_ALPHABET) for _ in range(12))
    )


class TicketQuerySet(models.QuerySet):
    def paid(self):
        return self.filter(booking__status__in=Booking.PAID_STATUSES)

    def kept(self):
        return self.filter(booking__status=Booking.Status.CONFIRMED)

    def held(self):
        return self.filter(status__in=[Ticket.Status.VALID, Ticket.Status.USED])


class Ticket(UUIDBaseModel):
    class Status(models.TextChoices):
        PENDING = "pending", "Awaiting payment"
        VALID = "valid", "Valid"
        USED = "used", "Used"
        CANCELLED = "cancelled", "Cancelled"

    # Not handed back: someone is paying for it, holds it or used it
    OWNED_STATUSES = (Status.PENDING, Status.VALID, Status.USED)

    objects = TicketQuerySet.as_manager()

    booking = models.ForeignKey(
        "bookings.Booking",
        on_delete=models.PROTECT,
        related_name="tickets",
        db_index=False,
    )
    event_seat = models.ForeignKey(
        "seating.EventSeat",
        on_delete=models.PROTECT,
        related_name="tickets",
    )
    ticket_code = models.CharField(
        max_length=32,
        unique=True,
        default=_generate_ticket_code,
        editable=False,
    )
    price = models.DecimalField(max_digits=18, decimal_places=2)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["booking", "event_seat"], name="uniq_ticket_booking_seat"
            ),
            models.UniqueConstraint(
                fields=["event_seat"],
                condition=~models.Q(status="cancelled"),
                name="uniq_active_ticket_per_seat",
            ),
        ]
        ordering = ["-created_at"]

    def __str__(self):
        return f"Ticket {self.ticket_code} ({self.status})"

    @property
    def attendee_name(self):
        user = self.booking.user
        return "" if user.deleted_at else user.full_name
