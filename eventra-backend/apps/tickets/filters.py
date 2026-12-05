import django_filters
from django.db.models import Q
from django.utils import timezone

from apps.events.models import Event

from .models import Ticket


class TicketFilterSet(django_filters.FilterSet):
    when = django_filters.ChoiceFilter(
        choices=[("upcoming", "Upcoming"), ("past", "Past")], method="filter_when"
    )

    class Meta:
        model = Ticket
        fields = []

    def filter_when(self, queryset, name, value):
        event = "event_seat__event__"
        over = (
            Q(status=Ticket.Status.CANCELLED)
            | Q(**{f"{event}status": Event.Status.CANCELLED})
            | Q(**{f"{event}status": Event.Status.COMPLETED})
            | Q(**{f"{event}end_datetime__lt": timezone.now()})
        )
        if value == "past":
            return queryset.filter(over).order_by(
                f"-{event}start_datetime", "booking_id", "id"
            )
        return queryset.exclude(over).order_by(
            f"{event}start_datetime", "booking_id", "id"
        )
