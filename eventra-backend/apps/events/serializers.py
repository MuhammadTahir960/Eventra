import copy
from datetime import UTC, timedelta
from functools import cached_property
from zoneinfo import ZoneInfo

from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied

from apps.bookings.models import Booking
from apps.categories.serializers import CategorySerializer
from apps.common.constants import MONEY, Roles
from apps.common.permissions import has_role, is_owner_or_admin
from apps.common.serializers import (
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    RejectUnknownFieldsMixin,
    current_value,
    ensure_unique,
    note_field,
)
from apps.common.validators import validate_ticket_price
from apps.payments.services import refund_price_drops
from apps.payouts.models import Partner
from apps.sports.serializers import LeagueSerializer, TeamSerializer
from apps.tickets.services import door_opens_at
from apps.venues.models import Venue, VenueLayout
from apps.venues.serializers import VenueSerializer

from .constants import (
    FIXED_ONCE_SEATED,
    MAX_EVENT_LEAD_DAYS,
    ORGANIZER_MIN_NOTICE_HOURS,
    SENSITIVE_EVENT_FIELDS,
    WALL_CLOCK_FORMATS,
)
from .models import Event, TicketTier
from .services import (
    ensure_event_length,
    resolve_create_status,
    send_back_to_review,
    should_retrigger_approval,
    should_retrigger_approval_for_tier,
)

WORKSPACE_ONLY_FIELDS = (
    "rejection_reason",
    "payee_partner",
    "organizer_name",
    "sent_back_at",
    "door_opens_at",
    "tickets_held",
)


class NestedOnReadField(serializers.PrimaryKeyRelatedField):
    def __init__(self, *, serializer, **kwargs):
        self.serializer = serializer
        super().__init__(**kwargs)

    def use_pk_only_optimization(self):
        return False

    @cached_property
    def nested(self):
        return self.serializer(context=self.context)

    def to_representation(self, value):
        return self.nested.to_representation(value)


NESTED_ON_READ = {
    "venue": VenueSerializer,
    "category": CategorySerializer,
    "league": LeagueSerializer,
    "home_team": TeamSerializer,
    "away_team": TeamSerializer,
}


def wall_clock_field():
    return serializers.DateTimeField(
        input_formats=WALL_CLOCK_FORMATS,
        error_messages={
            "invalid": "Send the venue's local time without a UTC offset, "
            "like 2026-11-01T18:30."
        },
    )


def read_in_time_zone(attrs, fields, time_zone):
    zone = ZoneInfo(time_zone)
    for field in fields:
        if field not in attrs:
            continue
        wall_clock = attrs[field].replace(tzinfo=None)
        moment = wall_clock.replace(tzinfo=zone)
        try:
            round_trip = moment.astimezone(UTC).astimezone(zone)
        except OverflowError as exc:
            raise serializers.ValidationError({field: "Enter a valid time."}) from exc
        if round_trip.replace(tzinfo=None) != wall_clock:
            raise serializers.ValidationError(
                {field: "This time doesn't exist at the venue: the clocks go forward."}
            )
        attrs[field] = moment


def validate_schedule(start, end, now):
    if end <= start:
        raise serializers.ValidationError(
            {"end_datetime": "The end must be after the start."}
        )
    ensure_event_length(start, end)
    if start > now + timedelta(days=MAX_EVENT_LEAD_DAYS):
        raise serializers.ValidationError(
            {"start_datetime": "An event can start at most 2 years from now."}
        )


class EventSerializer(
    RejectUnknownFieldsMixin,
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    serializers.ModelSerializer,
):
    integrity_error_field = "slug"
    integrity_error_message = "An event with a conflicting slug already exists."

    start_datetime = wall_clock_field()
    end_datetime = wall_clock_field()
    time_zone = serializers.CharField(read_only=True)
    currency = serializers.CharField(read_only=True, allow_null=True)
    organizer_name = serializers.CharField(source="organizer.full_name", read_only=True)
    sent_back_at = serializers.DateTimeField(read_only=True, default=None)
    tickets_held = serializers.IntegerField(read_only=True, default=None)
    lowest_price = serializers.DecimalField(**MONEY, default=None)
    highest_price = serializers.DecimalField(**MONEY, default=None)
    sold_out = serializers.BooleanField(read_only=True, default=None)
    door_opens_at = serializers.SerializerMethodField()
    payee_partner = serializers.PrimaryKeyRelatedField(
        queryset=Partner.objects.payable(),
        required=False,
        allow_null=True,
    )
    layout = serializers.PrimaryKeyRelatedField(
        queryset=VenueLayout.objects.all(), write_only=True, required=False
    )
    layout_name = serializers.CharField(
        source="layout_snapshot.name", read_only=True, default=None
    )

    class Meta:
        model = Event
        fields = [
            "id",
            "organizer",
            "organizer_name",
            "payee_partner",
            "venue",
            "category",
            "league",
            "home_team",
            "away_team",
            "title",
            "slug",
            "description",
            "photo",
            "photo_small",
            "event_type",
            "status",
            "rejection_reason",
            "sent_back_at",
            "tickets_held",
            "lowest_price",
            "highest_price",
            "sold_out",
            "layout",
            "layout_name",
            "max_tickets_per_buyer",
            "start_datetime",
            "end_datetime",
            "time_zone",
            "currency",
            "door_opens_at",
            "completed_at",
            "postponed_from",
            "is_active",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "organizer",
            "slug",
            "status",
            "rejection_reason",
            "completed_at",
            "postponed_from",
            "is_active",
            "created_at",
            "updated_at",
        ]
        extra_kwargs = {
            "description": {"max_length": 5000},
            "venue": {"required": True, "allow_null": False},
            "category": {"required": True, "allow_null": False},
        }

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get("request")
        if not is_owner_or_admin(getattr(request, "user", None), instance.organizer_id):
            for field in WORKSPACE_ONLY_FIELDS:
                data.pop(field, None)
        return data

    def build_relational_field(self, field_name, relation_info):
        field_class, kwargs = super().build_relational_field(field_name, relation_info)
        if field_name in NESTED_ON_READ:
            return NestedOnReadField, {
                **kwargs,
                "serializer": NESTED_ON_READ[field_name],
            }
        return field_class, kwargs

    def get_door_opens_at(self, event) -> str:
        return serializers.DateTimeField().to_representation(door_opens_at(event))

    def _actor_is_admin(self):
        return has_role(getattr(self.context.get("request"), "user", None), Roles.ADMIN)

    def _validate_start_window(self, start, now):
        if not self._actor_is_admin() and start < now + timedelta(
            hours=ORGANIZER_MIN_NOTICE_HOURS
        ):
            raise serializers.ValidationError(
                {
                    "start_datetime": f"An event must start at least {ORGANIZER_MIN_NOTICE_HOURS} "
                    "hours from now, so it can be reviewed in time."
                }
            )

    def _validate_category(self, attrs, event_type):
        category = current_value(self, attrs, "category")
        if not category:
            return
        if "category" in attrs and category.admin_only and not self._actor_is_admin():
            raise serializers.ValidationError(
                {"category": "Only admins can list events in this category."}
            )
        if event_type == Event.EventType.SPORTS_MATCH and not category.admin_only:
            raise serializers.ValidationError(
                {"category": "A sports match must be in the Sports category."}
            )

    def _validate_venue_currency(self, attrs):
        venue = attrs.get("venue")
        if (
            self.instance is not None
            and venue is not None
            and venue.currency != self.instance.currency
        ):
            raise serializers.ValidationError(
                {"venue": "This venue uses another currency."}
            )

    def _read_times_at_venue(self, attrs):
        times = ("start_datetime", "end_datetime")
        if not any(field in attrs for field in ("venue", *times)):
            return
        venue = current_value(self, attrs, "venue")
        time_zone, is_active = (
            Venue.all_objects.select_for_update(no_key=True)
            .values_list("time_zone", "is_active")
            .get(pk=venue.pk)
            if venue
            else ("UTC", True)
        )
        if "venue" in attrs and not is_active:
            raise serializers.ValidationError(
                {"venue": "This venue was just removed. Pick another one."}
            )
        if (
            self.instance is not None
            and time_zone != self.instance.time_zone
            and not all(field in attrs for field in times)
        ):
            raise serializers.ValidationError(
                {
                    "venue": "This venue is in another time zone. Send the new "
                    "start and end times with it."
                }
            )
        read_in_time_zone(attrs, times, time_zone)

    def _freeze_once_seated(self, attrs):
        if self.instance is None or not self.instance.has_seats:
            return
        changed = {
            field: "This can't change once seats have been created."
            for field in FIXED_ONCE_SEATED
            if field in attrs and attrs[field] != getattr(self.instance, field)
        }
        if changed:
            raise serializers.ValidationError(changed)

    def _validate_seat_map(self, attrs):
        layout = attrs.pop("layout", None)
        venue = current_value(self, attrs, "venue")
        venue_changed = self.instance is not None and venue != self.instance.venue
        if (
            (layout or venue_changed)
            and self.instance is not None
            and self.instance.has_seats
        ):
            raise serializers.ValidationError(
                {"layout": "The seat map can't change once seats have been created."}
            )
        if layout is None and (self.instance is None or venue_changed):
            raise serializers.ValidationError(
                {"layout": "Pick one of the venue's layouts."}
            )
        if layout is not None:
            if layout.venue_id != venue.id:
                raise serializers.ValidationError(
                    {"layout": "This layout belongs to another venue."}
                )
            attrs["layout_snapshot"] = {
                "name": layout.name,
                "elements": copy.deepcopy(layout.layout["elements"]),
            }

    def _keep_start_buyers_know(self):
        if (
            self.instance is not None
            and self.instance.listed_by_admin
            and Booking.objects.confirmed_for(self.instance).exists()
        ):
            raise serializers.ValidationError(
                {
                    "start_datetime": "People have tickets for this date. Use "
                    "Postpone, which emails them and lets them ask for a refund."
                }
            )

    def validate(self, attrs):
        if attrs.get("payee_partner") and not self._actor_is_admin():
            raise serializers.ValidationError(
                {"payee_partner": "Only admin-listed events can pay a Partner."}
            )
        self._freeze_once_seated(attrs)
        self._validate_venue_currency(attrs)
        self._read_times_at_venue(attrs)
        start = current_value(self, attrs, "start_datetime")
        end = current_value(self, attrs, "end_datetime")
        now = timezone.now()
        start_changed = "start_datetime" in attrs and (
            self.instance is None
            or attrs["start_datetime"] != self.instance.start_datetime
        )
        if start_changed and attrs["start_datetime"] <= now:
            raise serializers.ValidationError(
                {"start_datetime": "start_datetime must be in the future."}
            )
        if start_changed:
            self._validate_start_window(attrs["start_datetime"], now)
            self._keep_start_buyers_know()
        dates_changed = "start_datetime" in attrs or "end_datetime" in attrs
        if dates_changed and start and end:
            validate_schedule(start, end, now)

        self._validate_seat_map(attrs)

        event_type = current_value(self, attrs, "event_type")
        home_team = current_value(self, attrs, "home_team")
        away_team = current_value(self, attrs, "away_team")
        league = current_value(self, attrs, "league")

        if event_type == Event.EventType.SPORTS_MATCH:
            if not self._actor_is_admin():
                raise PermissionDenied(
                    "Only admins can create or edit sports_match events "
                    "— sports fixtures are centrally curated data."
                )
            if not home_team or not away_team:
                raise serializers.ValidationError(
                    "sports_match events require both home_team and away_team."
                )
            if (
                home_team_id := getattr(home_team, "id", home_team)
            ) and home_team_id == getattr(away_team, "id", away_team):
                raise serializers.ValidationError(
                    {"away_team": "away_team must differ from home_team."}
                )
            if league and (
                home_team.sport_id != league.sport_id
                or away_team.sport_id != league.sport_id
            ):
                raise serializers.ValidationError(
                    "home_team/away_team must belong to the same sport as league."
                )
            if home_team.sport_id != away_team.sport_id:
                raise serializers.ValidationError(
                    "home_team and away_team must belong to the same sport."
                )
        elif home_team or away_team or league:
            raise serializers.ValidationError(
                "league/home_team/away_team may only be set on sports_match events."
            )

        if "category" in attrs or "event_type" in attrs:
            self._validate_category(attrs, event_type)

        return attrs

    def create(self, validated_data):
        request = self.context["request"]
        validated_data["organizer"] = request.user
        validated_data["status"] = resolve_create_status(request.user)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        changed_fields = {
            field
            for field in SENSITIVE_EVENT_FIELDS
            if field in validated_data
            and validated_data[field] != getattr(instance, field)
        }
        if should_retrigger_approval(event=instance, changed_fields=changed_fields) or (
            instance.status == Event.Status.REJECTED and not instance.listed_by_admin
        ):
            validated_data["status"] = Event.Status.PENDING_APPROVAL
        return super().update(instance, validated_data)


class PostponementSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    start_datetime = wall_clock_field()
    end_datetime = wall_clock_field()

    def validate(self, attrs):
        read_in_time_zone(
            attrs,
            ("start_datetime", "end_datetime"),
            self.context["event"].time_zone,
        )
        start, end = attrs["start_datetime"], attrs["end_datetime"]
        if start <= self.context["event"].start_datetime:
            raise serializers.ValidationError(
                {"start_datetime": "The new start must be later than the current one."}
            )
        validate_schedule(start, end, timezone.now())
        return attrs


class RejectionSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    reason = note_field()


class RunningLateSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    end_datetime = wall_clock_field()

    def validate(self, attrs):
        read_in_time_zone(attrs, ("end_datetime",), self.context["event"].time_zone)
        return attrs


class TicketTierSerializer(
    RejectUnknownFieldsMixin,
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    serializers.ModelSerializer,
):
    integrity_error_field = "name"
    integrity_error_message = "This event already has a tier with that name."

    class Meta:
        model = TicketTier
        fields = ["id", "event", "name", "price", "created_at"]
        read_only_fields = ["id", "event", "created_at"]

    def validate_name(self, value):
        if (
            self.instance is not None
            and value != self.instance.name
            and self.context["event"].has_seats
        ):
            raise serializers.ValidationError(
                "A tier's name can't change once seats have been created."
            )
        return value

    def validate_price(self, value):
        if (
            self.instance is not None
            and self.instance.price == 0
            and value != 0
            and self.context["event"].has_seats
        ):
            raise serializers.ValidationError(
                "A free tier stays free once seats have been created."
            )
        validate_ticket_price(value, self.context["event"].currency)
        return abs(value)

    def validate(self, attrs):
        if "name" in attrs:
            ensure_unique(
                self,
                self.context["event"].ticket_tiers.filter(name__iexact=attrs["name"]),
                "name",
                self.integrity_error_message,
            )
        return attrs

    def create(self, validated_data):
        validated_data["event"] = self.context["event"]
        return super().create(validated_data)

    def update(self, instance, validated_data):
        price_changing = (
            "price" in validated_data and validated_data["price"] != instance.price
        )

        needs_review = price_changing and should_retrigger_approval_for_tier(instance)
        if needs_review:
            send_back_to_review(instance.event)

        tier = super().update(instance, validated_data)
        if price_changing and not needs_review:
            refund_price_drops(tier.event, actor=self.context["request"].user)
        return tier
