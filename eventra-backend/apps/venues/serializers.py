from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from apps.common.constants import MAX_NOTE_LENGTH
from apps.common.serializers import (
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    RejectUnknownFieldsMixin,
    current_value,
    ensure_unique,
    note_field,
)
from apps.common.validators import validate_no_web_address
from apps.events.models import Event

from .constants import COUNTRY_TIME_ZONES
from .layouts import seat_total, validate_layout
from .models import Venue, VenueLayout, VenueRequest
from .services import same_venue


class VenueSerializer(
    RejectUnknownFieldsMixin,
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    serializers.ModelSerializer,
):
    integrity_error_field = "name"
    integrity_error_message = "A venue with this name already exists in this city."

    class Meta:
        model = Venue
        fields = [
            "id",
            "name",
            "address",
            "city",
            "country",
            "time_zone",
            "capacity",
            "photo",
            "photo_small",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]
        extra_kwargs = {"time_zone": {"required": False}}

    def _without_web_address(self, value):
        validate_no_web_address(value)
        return value

    validate_name = validate_city = validate_address = _without_web_address

    def _validate_place(self, attrs):
        country = current_value(self, attrs, "country")
        zones = COUNTRY_TIME_ZONES.get(country, ())
        if "country" in attrs and "time_zone" not in attrs and len(zones) == 1:
            attrs["time_zone"] = zones[0]
        time_zone = current_value(self, attrs, "time_zone")
        try:
            Venue(country=country, time_zone=time_zone).clean()
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.message_dict) from exc
        moved = self.instance is not None and (
            country != self.instance.country or time_zone != self.instance.time_zone
        )
        if not moved:
            return
        Venue.all_objects.select_for_update(no_key=True).get(pk=self.instance.pk)
        if Event.all_objects.filter(venue=self.instance).exists():
            raise serializers.ValidationError(
                {
                    "country": "The country and time zone can't change once "
                    "the venue has events."
                }
            )

    def validate_capacity(self, value):
        if self.instance is not None:
            largest = max(
                (seat_total(layout.layout) for layout in self.instance.layouts.all()),
                default=0,
            )
            if value < largest:
                raise serializers.ValidationError(
                    f"A seat map here has {largest:,} seats, "
                    "so the capacity can't be lower."
                )
        return value

    def validate(self, attrs):
        if "country" in attrs or "time_zone" in attrs:
            self._validate_place(attrs)
        name = current_value(self, attrs, "name")
        city = current_value(self, attrs, "city")
        if name and city:
            ensure_unique(
                self,
                Venue.all_objects.filter(same_venue(name, city)),
                "name",
                self.integrity_error_message,
                "A venue with this name already exists in this city (inactive). "
                "If you want to add this venue, please restore the existing venue.",
            )
        return attrs


class VenueLayoutSummarySerializer(serializers.ModelSerializer):
    seat_total = serializers.SerializerMethodField()

    class Meta:
        model = VenueLayout
        fields = ["id", "venue", "name", "seat_total", "created_at", "updated_at"]
        read_only_fields = fields

    def get_seat_total(self, layout) -> int:
        return seat_total(layout.layout)


class VenueLayoutSerializer(
    RejectUnknownFieldsMixin,
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    VenueLayoutSummarySerializer,
):
    integrity_error_field = "name"
    integrity_error_message = "This venue already has a layout with this name."

    class Meta(VenueLayoutSummarySerializer.Meta):
        fields = [*VenueLayoutSummarySerializer.Meta.fields, "layout"]
        read_only_fields = ["id", "venue", "seat_total", "created_at", "updated_at"]

    def validate_layout(self, value):
        try:
            return validate_layout(value, capacity=self.context["venue"].capacity)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.messages) from exc

    def validate(self, attrs):
        if "name" in attrs:
            ensure_unique(
                self,
                VenueLayout.objects.filter(
                    venue=self.context["venue"], name__iexact=attrs["name"]
                ),
                "name",
                self.integrity_error_message,
            )
        return attrs

    def create(self, validated_data):
        validated_data["venue"] = self.context["venue"]
        return super().create(validated_data)


class VenueRequestSerializer(
    RejectUnknownFieldsMixin, AllowedTextMixin, serializers.ModelSerializer
):
    class Meta:
        model = VenueRequest
        fields = [
            "id",
            "requested_by",
            "venue_name",
            "city",
            "country",
            "notes",
            "status",
            "admin_notes",
            "created_at",
            "reviewed_at",
        ]
        extra_kwargs = {"notes": {"max_length": MAX_NOTE_LENGTH}}
        read_only_fields = [
            "id",
            "requested_by",
            "status",
            "admin_notes",
            "created_at",
            "reviewed_at",
        ]


class VenueRequestRejectionSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    admin_notes = note_field()
