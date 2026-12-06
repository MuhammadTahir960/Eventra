from django.utils import timezone
from rest_framework import serializers

from apps.payouts.services import payout_state

from .services import event_money, money, payee_name

MONEY = {"max_digits": 18, "decimal_places": 2, "read_only": True}


class CompletedEventSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    title = serializers.CharField(read_only=True)
    start_datetime = serializers.DateTimeField(read_only=True)
    time_zone = serializers.CharField(read_only=True)
    city = serializers.CharField(source="venue.city", default="", read_only=True)
    country = serializers.CharField(source="venue.country", default="", read_only=True)
    currency = serializers.CharField(read_only=True)
    gross_revenue = serializers.DecimalField(source="gross", **MONEY)
    net_amount = serializers.SerializerMethodField()
    tickets_sold = serializers.IntegerField(source="sold", read_only=True)
    tickets_kept = serializers.IntegerField(source="kept", read_only=True)
    capacity = serializers.IntegerField(read_only=True)
    attended = serializers.IntegerField(read_only=True)
    payout_status = serializers.SerializerMethodField()
    settled_at = serializers.DateTimeField(
        source="payout.settled_at", default=None, read_only=True
    )

    def _money(self, event) -> dict:
        return event_money(event, timezone.now())

    def get_net_amount(self, event) -> str:
        return money(self._money(event)["share"])

    def get_payout_status(self, event) -> str:
        return payout_state(event, timezone.now())


class AdminCompletedEventSerializer(CompletedEventSerializer):
    payee = serializers.SerializerMethodField()
    platform_fee = serializers.SerializerMethodField()

    def get_payee(self, event) -> str:
        return payee_name(event)

    def get_platform_fee(self, event) -> str:
        return money(self._money(event)["fee"])
