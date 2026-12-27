import uuid
from zoneinfo import ZoneInfo

from django.contrib.postgres.indexes import GinIndex
from django.contrib.postgres.search import SearchVector
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower
from django.utils.text import slugify
from django.utils.timezone import now

from apps.common.constants import SMALL_PHOTO_SIDE, Roles
from apps.common.fields import ShrunkImageField
from apps.common.models import SoftDeleteModel, UUIDBaseModel
from apps.common.validators import validate_display_name, validate_ticket_price

from .validators import validate_no_web_address

EVENT_SEARCH_CONFIG = "english"


class Event(SoftDeleteModel):
    class EventType(models.TextChoices):
        GENERAL = "general", "General"
        SPORTS_MATCH = "sports_match", "Sports Match"

    class Status(models.TextChoices):
        PENDING_APPROVAL = "pending_approval", "Pending Approval"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Sent back"
        CANCELLED = "cancelled", "Cancelled"
        COMPLETED = "completed", "Completed"

    organizer = models.ForeignKey(
        "users.User", on_delete=models.PROTECT, related_name="organized_events"
    )
    payee_partner = models.ForeignKey(
        "payouts.Partner",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="events",
    )
    venue = models.ForeignKey(
        "venues.Venue",
        on_delete=models.PROTECT,
        null=True,
        related_name="events",
    )
    category = models.ForeignKey(
        "categories.Category",
        on_delete=models.SET_NULL,
        null=True,
        related_name="events",
    )

    league = models.ForeignKey(
        "sports.League",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="events",
    )
    home_team = models.ForeignKey(
        "sports.Team",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="home_events",
    )
    away_team = models.ForeignKey(
        "sports.Team",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="away_events",
    )

    title = models.CharField(
        max_length=100, validators=[validate_display_name, validate_no_web_address]
    )
    slug = models.SlugField(max_length=220, blank=True, db_index=False)
    description = models.TextField()
    photo = ShrunkImageField(
        upload_to="event_photos/", blank=True, small_field="photo_small"
    )
    photo_small = ShrunkImageField(
        upload_to="event_photos/small/",
        max_side=SMALL_PHOTO_SIDE,
        blank=True,
        editable=False,
    )
    event_type = models.CharField(max_length=20, choices=EventType.choices)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING_APPROVAL
    )
    layout_snapshot = models.JSONField()
    max_tickets_per_buyer = models.PositiveSmallIntegerField(
        default=10, validators=[MinValueValidator(1), MaxValueValidator(50)]
    )
    rejection_reason = models.TextField(blank=True, default="")
    start_datetime = models.DateTimeField()
    end_datetime = models.DateTimeField()
    completed_at = models.DateTimeField(null=True, blank=True)
    completed_in_review = models.BooleanField(default=False)
    postponed_from = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-start_datetime"]
        indexes = [
            models.Index(fields=["status"]),
            models.Index(fields=["event_type", "start_datetime"]),
            GinIndex(
                SearchVector("title", "description", config=EVENT_SEARCH_CONFIG),
                name="event_search_gin_idx",
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["slug"],
                condition=Q(is_active=True),
                name="uniq_active_event_slug",
            ),
            models.CheckConstraint(
                condition=Q(end_datetime__gt=F("start_datetime")),
                name="event_end_after_start",
            ),
            models.CheckConstraint(
                condition=~Q(status="completed") | Q(completed_at__isnull=False),
                name="event_completed_has_completed_at",
            ),
            models.CheckConstraint(
                condition=(
                    Q(home_team__isnull=True)
                    | Q(away_team__isnull=True)
                    | ~Q(home_team=F("away_team"))
                ),
                name="event_home_away_team_distinct",
            ),
        ]

    def _generate_unique_slug(self) -> str:
        base = slugify(self.title)[:80].strip("-") or "event"
        while True:
            slug = f"{base}-{uuid.uuid4().hex[:6]}"
            if not Event.all_objects.filter(slug=slug).exists():
                return slug

    @property
    def has_seats(self) -> bool:
        return self.event_seats.exists()

    @property
    def time_zone(self) -> str:
        return self.venue.time_zone if self.venue_id else "UTC"

    @property
    def currency(self) -> str | None:
        return self.venue.currency if self.venue_id else None

    @staticmethod
    def ended_q(prefix: str = "") -> Q:
        return Q(**{f"{prefix}status": Event.Status.COMPLETED}) | Q(
            **{f"{prefix}end_datetime__lte": now()}
        )

    @property
    def has_ended(self) -> bool:
        return self.status == Event.Status.COMPLETED or self.end_datetime <= now()

    @property
    def listed_by_admin(self) -> bool:
        return self.organizer.role == Roles.ADMIN

    @property
    def on_sale(self) -> bool:
        return self.status == Event.Status.APPROVED and self.start_datetime > now()

    def clean(self):
        if self.payee_partner_id and not self.listed_by_admin:
            raise ValidationError(
                {"payee_partner": "Only admin-listed events can pay a Partner."}
            )

    def local_time(self, moment):
        return moment.astimezone(ZoneInfo(self.time_zone))

    def venue_date(self, moment, *, year=True) -> str:
        local = self.local_time(moment)
        return f"{local:%a} {local.day} {local:%b}" + (f" {local:%Y}" if year else "")

    def venue_time(self, moment) -> str:
        city = self.time_zone.rsplit("/", 1)[-1].replace("_", " ")
        return f"{self.venue_date(moment)}, {self.local_time(moment):%H:%M} {city} time"

    def save(self, *args, **kwargs):
        is_new = self._state.adding
        if is_new and not self.slug:
            self.slug = self._generate_unique_slug()

        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.title


class TicketTier(UUIDBaseModel):
    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="ticket_tiers", db_index=False
    )
    name = models.CharField(max_length=100, validators=[validate_display_name])
    price = models.DecimalField(
        max_digits=18, decimal_places=2, validators=[MinValueValidator(0)]
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["price"]
        constraints = [
            models.UniqueConstraint(
                "event", Lower("name"), name="unique_tier_name_per_event"
            )
        ]

    def __str__(self) -> str:
        return f"{self.name} — {self.event.title} ({self.price})"

    def clean(self):
        if self.event_id and self.price is not None:
            validate_ticket_price(self.price, self.event.currency, "price")
