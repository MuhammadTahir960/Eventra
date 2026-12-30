import django_filters
from django.db.models import Q

from apps.users.models import person_matches

from .models import AuditEntry


class AuditEntryFilterSet(django_filters.FilterSet):
    action = django_filters.ChoiceFilter(choices=AuditEntry.Action.choices)
    actor = django_filters.UUIDFilter(field_name="actor_id")
    search = django_filters.CharFilter(method="filter_search", max_length=100)

    class Meta:
        model = AuditEntry
        fields = ["action", "actor", "search"]

    def filter_search(self, queryset, name, value):
        return queryset.filter(
            Q(target_label__icontains=value)
            | person_matches(value, "actor")
            | person_matches(value, "person")
        )
