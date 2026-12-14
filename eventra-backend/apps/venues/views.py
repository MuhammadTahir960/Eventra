import django_filters
from django.db import transaction
from django.utils.dateparse import parse_datetime
from django.utils.decorators import method_decorator
from django.views.decorators.cache import cache_control
from rest_framework import generics, permissions, status, viewsets
from rest_framework.exceptions import APIException
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.common.constants import Roles
from apps.common.exceptions import ConflictError
from apps.common.mixins import SoftDeleteDestroyMixin, SoftDeleteRestoreMixin
from apps.common.permissions import IsAdmin, IsAdminForWrite, IsOrganizer
from apps.events.constants import UNFINISHED_STATUSES

from .constants import COUNTRIES
from .filters import VenueRequestFilterSet
from .models import Venue, VenueLayout, VenueRequest
from .serializers import (
    VenueLayoutSerializer,
    VenueLayoutSummarySerializer,
    VenueRequestRejectionSerializer,
    VenueRequestSerializer,
    VenueSerializer,
)
from .services import (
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
    is_active = django_filters.BooleanFilter()

    class Meta:
        model = Venue
        fields = ["city", "is_active"]


class VenueViewSet(
    SoftDeleteDestroyMixin, SoftDeleteRestoreMixin, viewsets.ModelViewSet
):
    serializer_class = VenueSerializer
    permission_classes = [IsAdminForWrite]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    filterset_class = VenueFilterSet
    http_method_names = ["get", "post", "patch", "delete"]
    audit_trash = True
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

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        return super().destroy(request, *args, **kwargs)

    def perform_delete_guard(self, instance):
        Venue.all_objects.select_for_update().get(pk=instance.pk)
        unfinished = instance.events.filter(status__in=UNFINISHED_STATUSES).count()
        if unfinished:
            events = (
                "1 event that hasn't"
                if unfinished == 1
                else f"{unfinished} events that haven't"
            )
            raise ConflictError(
                f"This venue has {events} finished, so it can't go to the trash yet."
            )

    def perform_restore_guard(self, instance):
        if Venue.objects.filter(
            name__iexact=instance.name, city__iexact=instance.city
        ).exists():
            raise ConflictError(
                "Cannot restore: an active venue with this name already exists in this city"
            )

    def get_permissions(self):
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


class VenueLayoutMixin:
    pagination_class = None

    def get_permissions(self):
        if self.request.method in permissions.SAFE_METHODS:
            return [permissions.IsAuthenticated(), (IsOrganizer | IsAdmin)()]
        return [permissions.IsAuthenticated(), IsAdmin()]

    def get_venue(self) -> Venue:
        if not hasattr(self, "_venue"):
            self._venue = generics.get_object_or_404(Venue, pk=self.kwargs["venue_id"])
        return self._venue

    def get_queryset(self):
        return VenueLayout.objects.filter(venue=self.get_venue())

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "venue": self.get_venue()}

    def audit(self, action, layout):
        record(
            actor=self.request.user,
            action=action,
            target=layout.venue,
            layout=layout.name,
        )


class VenueLayoutListCreateView(VenueLayoutMixin, generics.ListCreateAPIView):
    def get_serializer_class(self):
        if self.request.method == "POST":
            return VenueLayoutSerializer
        return VenueLayoutSummarySerializer

    @transaction.atomic
    def perform_create(self, serializer):
        self.audit(AuditEntry.Action.ADDED_LAYOUT, serializer.save())


class LayoutVersionRequiredError(APIException):
    status_code = status.HTTP_428_PRECONDITION_REQUIRED
    default_detail = "Send the seat map's ETag in If-Match when saving it."


class LayoutChangedError(APIException):
    status_code = status.HTTP_412_PRECONDITION_FAILED
    default_detail = (
        "Another admin saved this seat map since you opened it. "
        "Reload to see their changes."
    )


class VenueLayoutDetailView(VenueLayoutMixin, generics.RetrieveUpdateDestroyAPIView):
    serializer_class = VenueLayoutSerializer
    lookup_url_kwarg = "layout_id"
    http_method_names = ["get", "patch", "delete"]

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        if response.status_code == status.HTTP_200_OK:
            response["ETag"] = f'"{response.data["updated_at"]}"'
        return response

    @transaction.atomic
    def perform_update(self, serializer):
        layout = VenueLayout.objects.select_for_update().get(pk=serializer.instance.pk)
        if_match = self.request.headers.get("If-Match")
        if not if_match:
            raise LayoutVersionRequiredError
        try:
            opened = parse_datetime(if_match.removeprefix("W/").strip('"'))
        except ValueError:
            opened = None
        if if_match != "*" and opened != layout.updated_at:
            raise LayoutChangedError
        self.audit(AuditEntry.Action.EDITED_LAYOUT, serializer.save())

    @transaction.atomic
    def perform_destroy(self, instance):
        self.audit(AuditEntry.Action.DELETED_LAYOUT, instance)
        instance.delete()
