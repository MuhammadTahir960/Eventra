import django_filters
from django.contrib.postgres.search import SearchQuery, SearchVector
from django.db.models import Q

from apps.sports.models import League, Team
from apps.venues.models import COUNTRY_CHOICES, Venue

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
        query = SearchQuery(value, config=EVENT_SEARCH_CONFIG, search_type="websearch")

        def matching(rows, *fields):
            vector = SearchVector(*fields, config=EVENT_SEARCH_CONFIG)
            return rows.annotate(search=vector).filter(search=query).values("pk")

        venues = matching(Venue.all_objects, "name", "city")
        teams = matching(Team.objects, "name")
        leagues = matching(League.objects, "name")
        found = matching(Event.all_objects, "title", "description").union(
            Event.all_objects.filter(venue__in=venues).values("pk"),
            Event.all_objects.filter(
                Q(home_team__in=teams) | Q(away_team__in=teams)
            ).values("pk"),
            Event.all_objects.filter(league__in=leagues).values("pk"),
        )
        return queryset.filter(pk__in=found)
