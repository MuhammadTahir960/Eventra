import django_filters

from .models import VenueRequest


class VenueRequestFilterSet(django_filters.FilterSet):
    status = django_filters.ChoiceFilter(choices=VenueRequest.Status.choices)
    ordering = django_filters.OrderingFilter(fields=(("created_at", "asked"),))

    class Meta:
        model = VenueRequest
        fields = ["status"]
