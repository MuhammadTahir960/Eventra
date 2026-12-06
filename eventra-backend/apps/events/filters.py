import django_filters
from django.contrib.postgres.search import SearchQuery, SearchVector

from apps.venues.models import COUNTRY_CHOICES

from .models import EVENT_SEARCH_CONFIG, Event


class PlaceFilterSet(django_filters.FilterSet):
    city = django_filters.CharFilter(
        field_name="venue__city", lookup_expr="iexact", max_length=100
    )
    country = django_filters.ChoiceFilter(
        field_name="venue__country", choices=COUNTRY_CHOICES
    )

    class Meta:
        model = Event
        fields = ["city", "country"]


class EventFilterSet(PlaceFilterSet):
    category = django_filters.UUIDFilter(field_name="category_id")
    status = django_filters.MultipleChoiceFilter(choices=Event.Status.choices)
    date_from = django_filters.DateTimeFilter(
        field_name="start_datetime", lookup_expr="gte"
    )
    date_to = django_filters.DateTimeFilter(
        field_name="start_datetime", lookup_expr="lte"
    )
    search = django_filters.CharFilter(method="filter_search", max_length=100)
    is_active = django_filters.BooleanFilter()
    ordering = django_filters.OrderingFilter(
        fields=(("created_at", "listed"), ("start_datetime", "start"))
    )

    class Meta:
        model = Event
        fields = [
            "event_type",
            "category",
            "city",
            "country",
            "status",
            "date_from",
            "date_to",
            "search",
            "is_active",
            "ordering",
        ]

    def filter_search(self, queryset, name, value):
        return queryset.annotate(
            search=SearchVector("title", "description", config=EVENT_SEARCH_CONFIG)
        ).filter(
            search=SearchQuery(
                value, config=EVENT_SEARCH_CONFIG, search_type="websearch"
            )
        )
