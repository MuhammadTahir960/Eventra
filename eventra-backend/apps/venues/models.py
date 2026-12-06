from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import (
    MaxValueValidator,
    MinLengthValidator,
    MinValueValidator,
)
from django.db import models
from django.db.models.functions import Lower

from apps.common.constants import IMAGE_EXTENSION_VALIDATOR
from apps.common.fields import ShrunkImageField
from apps.common.models import SoftDeleteModel, UUIDBaseModel
from apps.common.validators import (
    validate_display_name,
    validate_image_upload_size,
    validate_proper_name,
)

from .constants import COUNTRY_CODES, COUNTRY_CURRENCIES, COUNTRY_TIME_ZONES

COUNTRY_CHOICES = [(code, code) for code in COUNTRY_CODES]


class Venue(SoftDeleteModel):
    class LayoutShape(models.TextChoices):
        OVAL = "oval", "Oval"
        CIRCLE = "circle", "Circle"
        RECTANGLE = "rectangle", "Rectangle"
        U_SHAPE = "u_shape", "U-shape"
        SEMICIRCLE = "semicircle", "Semicircle"

    name = models.CharField(
        max_length=200, validators=[MinLengthValidator(2), validate_display_name]
    )
    address = models.CharField(max_length=255, validators=[validate_display_name])
    city = models.CharField(
        max_length=100, db_index=True, validators=[validate_proper_name]
    )
    country = models.CharField(max_length=2, choices=COUNTRY_CHOICES)
    time_zone = models.CharField(max_length=64)
    capacity = models.PositiveIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(150_000)]
    )
    layout_shape = models.CharField(
        max_length=20, choices=LayoutShape.choices, default=LayoutShape.OVAL
    )
    photo = ShrunkImageField(
        upload_to="venue_photos/",
        blank=True,
        validators=[IMAGE_EXTENSION_VALIDATOR, validate_image_upload_size],
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                Lower("name"),
                Lower("city"),
                condition=models.Q(is_active=True),
                name="unique_venue_name_per_city_ci",
            )
        ]
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.name} — ({self.city}, {self.country})"

    @property
    def currency(self) -> str:
        return COUNTRY_CURRENCIES[self.country]

    def clean(self):
        if self.time_zone not in COUNTRY_TIME_ZONES.get(self.country, ()):
            raise ValidationError(
                {"time_zone": "Choose a time zone in the venue's country."}
            )


class Seat(UUIDBaseModel):
    venue = models.ForeignKey(
        Venue, on_delete=models.CASCADE, related_name="seats", db_index=False
    )
    section = models.CharField(max_length=50)
    row_label = models.CharField(max_length=10)
    seat_number = models.PositiveIntegerField()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["venue", "section", "row_label", "seat_number"],
                name="unique_seat_per_venue",
            )
        ]
        ordering = ["section", "row_label", "seat_number"]

    def __str__(self) -> str:
        return f"{self.venue.name} — {self.section}/{self.row_label}/{self.seat_number}"

    @property
    def label(self) -> str:
        return f"{self.section}, row {self.row_label}, seat {self.seat_number}"


class VenueRequest(UUIDBaseModel):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        FULFILLED = "fulfilled", "Fulfilled"
        REJECTED = "rejected", "Rejected"

    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="venue_requests",
    )
    venue_name = models.CharField(max_length=200, validators=[validate_display_name])
    city = models.CharField(max_length=100, validators=[validate_proper_name])
    country = models.CharField(max_length=2, choices=COUNTRY_CHOICES)
    notes = models.TextField(blank=True, default="")
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING
    )
    admin_notes = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["status"])]
        ordering = ["created_at"]

    def __str__(self) -> str:
        return f"{self.venue_name} ({self.city}, {self.country}) — {self.status}"
