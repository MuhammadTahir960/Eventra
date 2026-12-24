from django.db import transaction
from django.utils import timezone
from rest_framework import generics, permissions, status, views, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotAuthenticated, PermissionDenied
from rest_framework.generics import get_object_or_404
from rest_framework.response import Response

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.common.constants import Roles
from apps.common.mixins import SoftDeleteDestroyMixin, SoftDeleteRestoreMixin
from apps.common.permissions import (
    IsAdmin,
    IsEventOwnerStrict,
    IsOrganizer,
    IsOwnerOrAdmin,
    has_role,
)
from apps.common.preconditions import ensure_unchanged
from apps.payments.services import event_failed_refunds
from apps.payments.tasks import refund_event_bookings_task, retry_event_refunds_task

from .constants import EVENT_RELATED
from .filters import EventFilterSet
from .models import Event, TicketTier
from .serializers import (
    EventSerializer,
    PostponementSerializer,
    RejectionSerializer,
    RunningLateSerializer,
    TicketTierSerializer,
)
from .services import (
    InvalidEventEndError,
    approve_event,
    cancel_event,
    ensure_can_restore_event,
    ensure_event_deletable,
    ensure_event_editable,
    ensure_room_for_tier,
    ensure_tiers_open,
    event_locations,
    extend_event_end,
    lock_event,
    postpone_event,
    reject_event,
    visible_events_for_ticket_holder,
    visible_events_for_user,
    with_review_facts,
    with_sale_facts,
)


def _save_locked(event, serializer, success_status, *checks):
    checks = (ensure_event_editable, *checks)
    for check in checks:
        check(event)
    serializer.is_valid(raise_exception=True)
    with transaction.atomic():
        lock_event(event)
        for check in checks:
            check(event)
        serializer.save()
    return Response(serializer.data, status=success_status)


class EventViewSet(
    SoftDeleteDestroyMixin, SoftDeleteRestoreMixin, viewsets.ModelViewSet
):
    serializer_class = EventSerializer
    filterset_class = EventFilterSet
    permission_classes = [permissions.IsAuthenticated]
    owner_field = "organizer_id"
    http_method_names = ["get", "post", "patch", "delete"]
    throttle_scope = None
    include_inactive_roles = (Roles.ADMIN, Roles.ORGANIZER)
    audit_trash = True
    hard_delete_blocked_message = (
        "This event has bookings, tickets or payouts, so it can't be deleted "
        "forever. It stays in the trash."
    )

    def get_trash_queryset(self):
        events = Event.all_objects.select_related(*EVENT_RELATED)
        if has_role(self.request.user, Roles.ADMIN):
            return events
        return events.filter(organizer_id=self.request.user.id)

    def get_queryset(self):
        user = self.request.user
        if self.include_inactive():
            events = visible_events_for_user(user) | self.get_trash_queryset()
        elif (
            self.action in ("retrieve", "ticket_tiers") and self.request.method == "GET"
        ):
            events = visible_events_for_ticket_holder(user)
        else:
            events = visible_events_for_user(user)
        if has_role(user, Roles.ORGANIZER) or has_role(user, Roles.ADMIN):
            events = with_review_facts(events)
        if self.action in ("list", "retrieve"):
            events = with_sale_facts(events)
        return events.order_by("-start_datetime", "id")

    def get_throttles(self):
        if self.action == "create":
            self.throttle_scope = "event-create"
        return super().get_throttles()

    def get_permissions(self):
        if self.action in ("list", "retrieve", "locations"):
            return [permissions.AllowAny()]
        if self.action == "create":
            return [permissions.IsAuthenticated(), (IsOrganizer | IsAdmin)()]
        if self.action in ("update", "partial_update"):
            return [permissions.IsAuthenticated(), IsEventOwnerStrict()]
        if self.action in (
            "destroy",
            "restore",
            "cancel",
            "end_extensions",
            "postponements",
        ):
            return [permissions.IsAuthenticated(), IsOwnerOrAdmin()]
        return [perm() for perm in self.permission_classes]

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        event = serializer.save()
        if has_role(self.request.user, Roles.ADMIN):
            record(
                actor=self.request.user,
                action=AuditEntry.Action.CREATED_EVENT,
                target=event,
                payee=event.payee_partner.name if event.payee_partner else "",
            )

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        return super().update(request, *args, **kwargs)

    def get_object(self):
        event = super().get_object()
        if self.action in ("update", "partial_update"):
            lock_event(event)
            ensure_event_editable(event)
        return event

    def perform_delete_guard(self, instance):
        ensure_event_deletable(instance)

    def perform_restore_guard(self, instance):
        ensure_can_restore_event(instance)

    @action(detail=False, methods=["get"], filterset_class=None, pagination_class=None)
    def locations(self, request):
        return Response(
            event_locations(
                visible_events_for_user(None).filter(
                    start_datetime__gt=timezone.now(),
                    event_type=Event.EventType.GENERAL,
                )
            )
        )

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        event = self.get_object()

        with transaction.atomic():
            cancel_event(
                event,
                actor=request.user,
                allow_completed=has_role(request.user, Roles.ADMIN),
            )

            transaction.on_commit(
                lambda: refund_event_bookings_task.delay(str(event.id)), robust=True
            )

        return Response(self.get_serializer(event).data)

    @action(detail=True, methods=["post"], throttle_scope="event-postpone")
    def postponements(self, request, pk=None):
        event = self.get_object()
        serializer = PostponementSerializer(data=request.data, context={"event": event})
        serializer.is_valid(raise_exception=True)
        postpone_event(
            event,
            serializer.validated_data["start_datetime"],
            serializer.validated_data["end_datetime"],
        )
        return Response(self.get_serializer(event).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="end-extensions")
    def end_extensions(self, request, pk=None):
        event = self.get_object()
        serializer = RunningLateSerializer(data=request.data, context={"event": event})
        serializer.is_valid(raise_exception=True)

        try:
            extend_event_end(event, serializer.validated_data["end_datetime"])
        except InvalidEventEndError as exc:
            return Response(
                {"end_datetime": [str(exc)]}, status=status.HTTP_400_BAD_REQUEST
            )

        return Response(self.get_serializer(event).data)

    @action(
        detail=True,
        methods=["get", "post"],
        url_path="ticket-tiers",
        permission_classes=[permissions.AllowAny],
    )
    def ticket_tiers(self, request, pk=None):
        event = self.get_object()

        if request.method == "GET":
            tiers = event.ticket_tiers.all()
            return Response(TicketTierSerializer(tiers, many=True).data)

        if not (request.user and request.user.is_authenticated):
            raise NotAuthenticated()
        if not IsEventOwnerStrict().has_object_permission(request, self, event):
            raise PermissionDenied("Only the event's owner may add ticket tiers.")
        serializer = TicketTierSerializer(
            data=request.data, context={"event": event, "request": request}
        )
        return _save_locked(
            event,
            serializer,
            status.HTTP_201_CREATED,
            ensure_tiers_open,
            ensure_room_for_tier,
        )

    @action(
        detail=True,
        methods=["patch"],
        url_path=r"ticket-tiers/(?P<tier_id>[^/.]+)",
        permission_classes=[permissions.IsAuthenticated, IsEventOwnerStrict],
    )
    def ticket_tier_update(self, request, pk=None, tier_id=None):
        event = self.get_object()
        tier = get_object_or_404(TicketTier, pk=tier_id, event=event)
        tier.event = event
        serializer = TicketTierSerializer(
            tier,
            data=request.data,
            partial=True,
            context={"event": event, "request": request},
        )
        return _save_locked(event, serializer, status.HTTP_200_OK)


class EventRetryRefundsView(views.APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def post(self, request, event_id):
        event = get_object_or_404(Event.all_objects, pk=event_id)
        with transaction.atomic():
            record(
                actor=request.user,
                action=AuditEntry.Action.RETRIED_REFUNDS,
                target=event,
                failed_refunds=event_failed_refunds(event.id).count(),
            )
            transaction.on_commit(
                lambda: retry_event_refunds_task.delay(str(event.id)), robust=True
            )

        return Response(status=status.HTTP_202_ACCEPTED)


class EventApproveView(views.APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def post(self, request, event_id):
        event = get_object_or_404(Event.objects, pk=event_id)
        with transaction.atomic():
            lock_event(event)
            ensure_unchanged(
                request,
                event,
                "This event changed since you opened it. "
                "Check it again before you approve it.",
            )
            approve_event(event, actor=request.user)
        return Response(EventSerializer(event, context={"request": request}).data)


class EventRejectView(views.APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def post(self, request, event_id):
        event = get_object_or_404(Event.objects, pk=event_id)
        payload = RejectionSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        reject_event(event, payload.validated_data["reason"], actor=request.user)
        return Response(EventSerializer(event, context={"request": request}).data)


class OrganizerEventListView(generics.ListAPIView):
    serializer_class = EventSerializer
    permission_classes = [permissions.IsAuthenticated, IsOrganizer]
    filterset_class = EventFilterSet

    def get_queryset(self):
        return with_review_facts(
            Event.objects.filter(organizer=self.request.user)
            .select_related(*EVENT_RELATED)
            .order_by("-created_at", "id")
        )
