from rest_framework import generics, permissions
from rest_framework.pagination import LimitOffsetPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.serializers import AuditEntrySerializer
from apps.common.permissions import IsAdmin, IsOrganizer
from apps.events.filters import PlaceFilterSet
from apps.events.models import Event

from .constants import COMPLETED_PAGE_SIZE
from .serializers import AdminCompletedEventSerializer, CompletedEventSerializer
from .services import admin_dashboard, completed_events, organizer_dashboard


class OrganizerDashboardView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOrganizer]

    def get(self, request):
        return Response(organizer_dashboard(request.user))


class AdminDashboardView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def get(self, request):
        data = admin_dashboard()
        data["recent_actions"] = AuditEntrySerializer(
            data["recent_actions"], many=True
        ).data
        return Response(data)


class CompletedEventsPagination(LimitOffsetPagination):
    default_limit = COMPLETED_PAGE_SIZE
    max_limit = 100


class CompletedEventListView(generics.ListAPIView):
    filterset_class = PlaceFilterSet
    pagination_class = CompletedEventsPagination
    scope = "organizer"

    def get_permissions(self):
        role = IsAdmin if self.scope == "admin" else IsOrganizer
        return [permissions.IsAuthenticated(), role()]

    def get_queryset(self):
        events = Event.all_objects.all()
        if self.scope == "organizer":
            events = events.filter(organizer=self.request.user)
        return completed_events(events)

    def get_serializer_class(self):
        if self.scope == "admin":
            return AdminCompletedEventSerializer
        return CompletedEventSerializer
