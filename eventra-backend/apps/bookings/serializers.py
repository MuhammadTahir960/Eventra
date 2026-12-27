from django.utils import timezone
from rest_framework import serializers

from apps.common.constants import MONEY
from apps.common.serializers import RejectUnknownFieldsMixin

from .models import Booking
from .services import booking_expires_at


class HoldIdSerializer(RejectUnknownFieldsMixin, serializers.Serializer):

    hold_id = serializers.UUIDField()


class BookingSerializer(serializers.ModelSerializer):
    total_amount = serializers.DecimalField(**MONEY)
    currency = serializers.CharField(
        source="event.currency", read_only=True, allow_null=True
    )
    expires_in = serializers.SerializerMethodField()

    class Meta:
        model = Booking
        fields = [
            "id",
            "status",
            "total_amount",
            "currency",
            "source_hold_group_id",
            "expires_in",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_expires_in(self, booking) -> int | None:
        if booking.status != Booking.Status.PENDING:
            return None
        return int((booking_expires_at(booking) - timezone.now()).total_seconds())
