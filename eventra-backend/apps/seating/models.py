from django.db import models

from apps.common.models import UUIDBaseModel


class EventSeat(UUIDBaseModel):
    class Status(models.TextChoices):
        AVAILABLE = "available", "Available"
        HELD = "held", "Held"
        BOOKED = "booked", "Booked"
        CLOSED = "closed", "Closed"

    event = models.ForeignKey(
        "events.Event",
        on_delete=models.CASCADE,
        related_name="event_seats",
        db_index=False,
    )
    section = models.CharField(max_length=50)
    row_label = models.CharField(max_length=10, blank=True, default="")
    seat_number = models.PositiveIntegerField()
    standing = models.BooleanField(default=False)
    ticket_tier = models.ForeignKey(
        "events.TicketTier", on_delete=models.RESTRICT, related_name="event_seats"
    )
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.AVAILABLE
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["event", "section", "row_label", "seat_number"],
                name="unique_event_seat",
            ),
        ]
        indexes = [
            models.Index(fields=["event", "status"]),
        ]
        ordering = ["section", "row_label", "seat_number"]

    def __str__(self) -> str:
        return f"{self.event.title} — {self.label} ({self.status})"

    @property
    def label(self) -> str:
        if self.standing:
            return self.section
        if not self.row_label:
            return f"{self.section}, seat {self.seat_number}"
        return f"{self.section}, row {self.row_label}, seat {self.seat_number}"

    @property
    def price(self):
        return self.ticket_tier.price


class SeatHold(UUIDBaseModel):
    group_id = models.UUIDField()
    event_seat = models.OneToOneField(
        EventSeat, on_delete=models.CASCADE, related_name="hold"
    )
    user = models.ForeignKey(
        "users.User", on_delete=models.CASCADE, related_name="seat_holds"
    )
    held_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()

    class Meta:
        indexes = [
            models.Index(fields=["expires_at"]),
            models.Index(fields=["group_id"]),
        ]

    def __str__(self) -> str:
        return f"Hold on {self.event_seat_id} by user {self.user_id}, expires {self.expires_at}"
