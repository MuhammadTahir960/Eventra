import django_filters
from django.utils import timezone

from apps.events.models import Event
from apps.tickets.models import Ticket

from .services import search_tickets, with_payout_window


class AwaitingPayoutFilterSet(django_filters.FilterSet):
    eligible = django_filters.BooleanFilter(method="filter_eligible")

    class Meta:
        model = Event
        fields = []

    def filter_eligible(self, queryset, name, value):
        return with_payout_window(queryset, is_open=value, now=timezone.now())


class SoldTicketFilterSet(django_filters.FilterSet):
    search = django_filters.CharFilter(method="filter_search", max_length=100)

    class Meta:
        model = Ticket
        fields = ["search"]

    def filter_search(self, queryset, name, value):
        return search_tickets(queryset, value)
