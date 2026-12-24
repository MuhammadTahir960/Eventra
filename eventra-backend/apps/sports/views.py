import django_filters
from rest_framework import viewsets
from rest_framework.parsers import FormParser, MultiPartParser

from apps.common.parsers import SafeJSONParser
from apps.common.permissions import IsAdminForWrite

from .models import League, Sport, Team
from .serializers import LeagueSerializer, SportSerializer, TeamSerializer
from .services import (
    ensure_league_deletable,
    ensure_league_sport_reassignable,
    ensure_sport_deletable,
    ensure_team_deletable,
    ensure_team_sport_reassignable,
)


class SportRelatedFilterSet(django_filters.FilterSet):
    sport = django_filters.UUIDFilter(field_name="sport_id")


class LeagueFilterSet(SportRelatedFilterSet):
    class Meta:
        model = League
        fields = ["sport"]


class TeamFilterSet(SportRelatedFilterSet):
    class Meta:
        model = Team
        fields = ["sport"]


class DeleteGuardMixin:
    delete_guard = None

    def perform_destroy(self, instance):
        self.delete_guard(instance)
        super().perform_destroy(instance)


class SportReassignmentGuardMixin:
    reassignment_guard = None

    def perform_update(self, serializer):
        instance = serializer.instance
        self.reassignment_guard(
            instance, serializer.validated_data.get("sport", instance.sport)
        )
        super().perform_update(serializer)


class SportViewSet(
    DeleteGuardMixin,
    viewsets.ModelViewSet,
):
    queryset = Sport.objects.all()
    serializer_class = SportSerializer
    permission_classes = [IsAdminForWrite]
    http_method_names = ["get", "post", "patch", "delete"]
    delete_guard = staticmethod(ensure_sport_deletable)


class LeagueViewSet(
    SportReassignmentGuardMixin,
    DeleteGuardMixin,
    viewsets.ModelViewSet,
):
    queryset = League.objects.select_related("sport").all()
    serializer_class = LeagueSerializer
    permission_classes = [IsAdminForWrite]
    parser_classes = [MultiPartParser, FormParser, SafeJSONParser]
    filterset_class = LeagueFilterSet
    http_method_names = ["get", "post", "patch", "delete"]
    reassignment_guard = staticmethod(ensure_league_sport_reassignable)
    delete_guard = staticmethod(ensure_league_deletable)


class TeamViewSet(
    SportReassignmentGuardMixin,
    DeleteGuardMixin,
    viewsets.ModelViewSet,
):
    queryset = Team.objects.select_related("sport").all()
    serializer_class = TeamSerializer
    permission_classes = [IsAdminForWrite]
    parser_classes = [MultiPartParser, FormParser, SafeJSONParser]
    filterset_class = TeamFilterSet
    http_method_names = ["get", "post", "patch", "delete"]
    reassignment_guard = staticmethod(ensure_team_sport_reassignable)
    delete_guard = staticmethod(ensure_team_deletable)
