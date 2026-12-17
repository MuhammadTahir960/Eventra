from rest_framework import serializers

from apps.common.serializers import RejectUnknownFieldsMixin
from apps.venues.constants import LAYOUT_MAX_ELEMENTS

from .constants import MAX_CLOSED_SEATS, MAX_SEATS_PER_HOLD
from .models import EventSeat

SEAT_FIELDS = (
    "id",
    "section",
    "row_label",
    "seat_number",
    "standing",
    "ticket_tier_id",
    "ticket_tier__name",
    "ticket_tier__price",
    "status",
)


def seat_rows_json(rows) -> list[dict]:
    return [
        {
            "id": str(seat_id),
            "section": section,
            "row_label": row_label,
            "seat_number": seat_number,
            "standing": standing,
            "ticket_tier": str(tier_id),
            "tier_name": tier_name,
            "price": str(price),
            "status": status,
        }
        for (
            seat_id,
            section,
            row_label,
            seat_number,
            standing,
            tier_id,
            tier_name,
            price,
            status,
        ) in rows
    ]


def seats_json(seats) -> list[dict]:
    return seat_rows_json(
        (
            seat.id,
            seat.section,
            seat.row_label,
            seat.seat_number,
            seat.standing,
            seat.ticket_tier_id,
            seat.ticket_tier.name,
            seat.price,
            seat.status,
        )
        for seat in seats
    )


class SeatClosingSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    status = serializers.ChoiceField(
        choices=[EventSeat.Status.AVAILABLE, EventSeat.Status.CLOSED]
    )


class ClosedSeatSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    section = serializers.CharField(max_length=50)
    row_label = serializers.CharField(max_length=10, allow_blank=True)
    seat_number = serializers.IntegerField(min_value=1)


class SeatCreationSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    section_tiers = serializers.DictField(
        child=serializers.UUIDField(), allow_empty=False
    )
    closed_sections = serializers.ListField(
        child=serializers.CharField(max_length=50),
        required=False,
        max_length=LAYOUT_MAX_ELEMENTS,
    )
    closed_seats = serializers.ListField(
        child=ClosedSeatSerializer(), required=False, max_length=MAX_CLOSED_SEATS
    )

    def validate_section_tiers(self, value):
        if len(value) > LAYOUT_MAX_ELEMENTS or any(len(name) > 50 for name in value):
            raise serializers.ValidationError("That isn't this seat map's sections.")
        return value


class SeatHoldRequestSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    seat_ids = serializers.ListField(
        child=serializers.UUIDField(),
        allow_empty=False,
        max_length=MAX_SEATS_PER_HOLD,
        required=False,
    )
    section = serializers.CharField(max_length=50, required=False)
    quantity = serializers.IntegerField(
        min_value=1, max_value=MAX_SEATS_PER_HOLD, required=False
    )

    def validate(self, attrs):
        area_fields = {"section", "quantity"} & attrs.keys()
        valid = not area_fields if "seat_ids" in attrs else len(area_fields) == 2
        if not valid:
            raise serializers.ValidationError(
                "Send seat_ids, or a section and a quantity."
            )
        return attrs
