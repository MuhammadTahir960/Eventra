import copy

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import (
    MaxValueValidator,
    MinLengthValidator,
    MinValueValidator,
)
from django.db import models
from django.db.models.functions import Lower

from apps.common.constants import SMALL_PHOTO_SIDE
from apps.common.fields import ShrunkImageField
from apps.common.models import SoftDeleteModel, UUIDBaseModel
from apps.common.validators import validate_display_name, validate_proper_name

from .constants import (
    COUNTRY_CODES,
    COUNTRY_CURRENCIES,
    COUNTRY_TIME_ZONES,
    VENUE_MAX_CAPACITY,
)

COUNTRY_CHOICES = [(code, code) for code in COUNTRY_CODES]


class Venue(SoftDeleteModel):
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
        validators=[MinValueValidator(1), MaxValueValidator(VENUE_MAX_CAPACITY)]
    )
    photo = ShrunkImageField(
        upload_to="venue_photos/", blank=True, small_field="photo_small"
    )
    photo_small = ShrunkImageField(
        upload_to="venue_photos/small/",
        max_side=SMALL_PHOTO_SIDE,
        blank=True,
        editable=False,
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


class VenueLayout(UUIDBaseModel):
    venue = models.ForeignKey(
        Venue, on_delete=models.CASCADE, related_name="layouts", db_index=False
    )
    name = models.CharField(max_length=100, validators=[validate_display_name])
    layout = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                "venue", Lower("name"), name="unique_layout_name_per_venue_ci"
            )
        ]
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.venue.name} — {self.name}"

    def snapshot(self) -> dict:
        return {"name": self.name, **copy.deepcopy(self.layout)}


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
