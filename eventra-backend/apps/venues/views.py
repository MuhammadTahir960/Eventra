import django_filters
from django.db import transaction
from django.utils.decorators import method_decorator
from django.views.decorators.cache import cache_control
from rest_framework import generics, permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.common.constants import Roles
from apps.common.exceptions import ConflictError
from apps.common.mixins import SoftDeleteDestroyMixin, SoftDeleteRestoreMixin
from apps.common.permissions import IsAdmin, IsAdminForWrite, IsOrganizer, has_role

from .constants import COUNTRIES
from .filters import VenueRequestFilterSet
from .models import Venue, VenueRequest
from .serializers import (
    BulkSeatTemplateSerializer,
    SeatSerializer,
    VenueRequestRejectionSerializer,
    VenueRequestSerializer,
    VenueSerializer,
)
from .services import (
    bulk_create_seat_template,
    fulfil_venue_request,
    reject_venue_request,
)


class CountryListView(APIView):
    permission_classes = [permissions.AllowAny]

    @method_decorator(cache_control(public=True, max_age=86400))
    def get(self, request):
        return Response(COUNTRIES)


class VenueFilterSet(django_filters.FilterSet):
    city = django_filters.CharFilter(lookup_expr="iexact", max_length=100)

    class Meta:
        model = Venue
        fields = ["city"]


class VenueViewSet(
    SoftDeleteDestroyMixin, SoftDeleteRestoreMixin, viewsets.ModelViewSet
):
    serializer_class = VenueSerializer
    permission_classes = [IsAdminForWrite]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    filterset_class = VenueFilterSet
    http_method_names = ["get", "post", "patch", "delete"]
    hard_delete_blocked_message = (
        "This venue has events, so it can't be deleted forever. It stays in the trash."
    )

    queryset = Venue.objects.all()

    def perform_create(self, serializer):
        with transaction.atomic():
            venue = serializer.save()
            record(
                actor=self.request.user,
                action=AuditEntry.Action.ADDED_VENUE,
                target=venue,
                city=venue.city,
                country=venue.country,
            )

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        return super().update(request, *args, **kwargs)

    def perform_restore_guard(self, instance):
        if Venue.objects.filter(
            name__iexact=instance.name, city__iexact=instance.city
        ).exists():
            raise ConflictError(
                "Cannot restore: an active venue with this name already exists in this city"
            )

    @action(detail=True, methods=["get", "post"], url_path="seats")
    def seats(self, request, pk=None):
        venue = self.get_object()

        if request.method == "GET":
            seats = venue.seats.all()
            serializer = SeatSerializer(seats, many=True)
            return Response(serializer.data)

        payload_serializer = BulkSeatTemplateSerializer(data=request.data)
        payload_serializer.is_valid(raise_exception=True)

        created_seats = bulk_create_seat_template(
            venue=venue,
            sections=payload_serializer.validated_data["sections"],
            allow_reseed=has_role(request.user, Roles.ADMIN),
        )

        return Response(
            SeatSerializer(created_seats, many=True).data,
            status=status.HTTP_201_CREATED,
        )

    def get_permissions(self):
        if self.action == "seats":
            if self.request.method == "POST":
                return [permissions.IsAuthenticated(), IsAdmin()]
            return [(IsOrganizer | IsAdmin)()]

        if self.action == "restore":
            return [IsAdmin()]

        return super().get_permissions()


class VenueRequestListCreateView(generics.ListCreateAPIView):
    serializer_class = VenueRequestSerializer
    filterset_class = VenueRequestFilterSet

    def get_permissions(self):
        if self.request.method == "POST":
            return [permissions.IsAuthenticated(), IsOrganizer()]
        return [permissions.IsAuthenticated()]

    def get_throttles(self):
        self.throttle_scope = "venue-request" if self.request.method == "POST" else None
        return super().get_throttles()

    def get_queryset(self):
        user = self.request.user
        queryset = VenueRequest.objects.all().order_by("created_at", "id")
        if user.role == Roles.ADMIN:
            return queryset
        return queryset.filter(requested_by=user)

    def perform_create(self, serializer):
        serializer.save(requested_by=self.request.user)


class VenueRequestRejectView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def post(self, request, request_id):
        venue_request = generics.get_object_or_404(VenueRequest, pk=request_id)
        payload = VenueRequestRejectionSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        reject_venue_request(
            venue_request, payload.validated_data["admin_notes"], actor=request.user
        )
        return Response(VenueRequestSerializer(venue_request).data)


class VenueRequestFulfilView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def post(self, request, request_id):
        venue_request = generics.get_object_or_404(VenueRequest, pk=request_id)
        fulfil_venue_request(venue_request, actor=request.user)
        return Response(VenueRequestSerializer(venue_request).data)
