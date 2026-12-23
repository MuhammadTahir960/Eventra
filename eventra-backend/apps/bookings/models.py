from django.conf import settings
from django.db import models
from django.utils import timezone

from apps.common.constants import ZERO
from apps.common.models import UUIDBaseModel
from apps.events.models import Event
from apps.seating.models import EventSeat


class BookingQuerySet(models.QuerySet):
    def confirmed_for(self, event):
        return self.filter(
            tickets__event_seat__event=event, status=Booking.Status.CONFIRMED
        )

    def unrefunded(self):
        return self.filter(
            status=Booking.Status.CONFIRMED,
            tickets__event_seat__event__status=Event.Status.CANCELLED,
        )


class Booking(UUIDBaseModel):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        CONFIRMED = "confirmed", "Confirmed"
        CANCELLED = "cancelled", "Cancelled"
        REFUNDED = "refunded", "Refunded"

    PAID_STATUSES = (Status.CONFIRMED, Status.REFUNDED)

    objects = BookingQuerySet.as_manager()

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="bookings",
    )

    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )

    source_hold_group_id = models.UUIDField(unique=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"Booking {self.id} ({self.status})"

    @property
    def total_amount(self):
        return sum((ticket.price for ticket in self.tickets.all()), ZERO)

    def held_seats(self):
        return EventSeat.objects.filter(
            tickets__booking=self, tickets__status="pending"
        )

    def cancel_pending_tickets(self) -> None:
        self.tickets.filter(status="pending").update(
            status="cancelled", updated_at=timezone.now()
        )

    def lock_held_seats(self) -> list:
        return list(
            self.held_seats()
            .select_for_update(of=("self",))
            .select_related("event", "ticket_tier")
        )

    @property
    def event(self):
        ticket = next(iter(self.tickets.all()), None)
        return ticket.event_seat.event if ticket else None
