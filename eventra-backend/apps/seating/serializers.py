import json

from rest_framework import serializers
from rest_framework.utils.encoders import JSONEncoder as DRFJSONEncoder

from apps.common.serializers import RejectUnknownFieldsMixin
from apps.venues.constants import LAYOUT_MAX_ELEMENTS

from .constants import MAX_CLOSED_SEATS, MAX_SEATS_PER_HOLD
from .models import EventSeat


class EventSeatSerializer(serializers.ModelSerializer):
    tier_name = serializers.CharField(source="ticket_tier.name", read_only=True)
    price = serializers.DecimalField(max_digits=18, decimal_places=2, read_only=True)

    class Meta:
        model = EventSeat
        fields = [
            "id",
            "section",
            "row_label",
            "seat_number",
            "standing",
            "ticket_tier",
            "tier_name",
            "price",
            "status",
        ]
        read_only_fields = fields


def serialize_seats_for_ws(seats) -> list[dict]:
    data = EventSeatSerializer(seats, many=True).data
    return json.loads(json.dumps(data, cls=DRFJSONEncoder))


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
    )
