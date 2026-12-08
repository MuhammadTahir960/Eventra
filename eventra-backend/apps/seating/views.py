from django.db import transaction
from rest_framework import status
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.bookings.services import release_pending_bookings_for_event
from apps.common.permissions import IsEventOwnerStrict
from apps.events.services import (
    ensure_event_editable,
    get_visible_event_or_404,
    lock_event,
)
from apps.venues.layouts import sections

from .models import EventSeat
from .serializers import (
    EventSeatSerializer,
    SeatClosingSerializer,
    SeatCreationSerializer,
    SeatHoldRequestSerializer,
)
from .services import (
    create_event_seats,
    hold_seats,
    release_user_holds,
    set_seat_closed,
)


class EventSeatListView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAuthenticated(), IsEventOwnerStrict()]
        return [AllowAny()]

    def get(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)
        event_seats = list(
            EventSeat.objects.filter(event=event).select_related("ticket_tier")
        )
        with_seats = {seat.section for seat in event_seats}
        closed_sections = [
            s["name"]
            for s in sections(event.layout_snapshot)
            if event_seats and s["name"] not in with_seats
        ]
        return Response(
            {
                "layout": event.layout_snapshot,
                "closed_sections": closed_sections,
                "seats": EventSeatSerializer(event_seats, many=True).data,
            }
        )

    def post(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)
        self.check_object_permissions(request, event)

        payload = SeatCreationSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        with transaction.atomic():
            lock_event(event)
            ensure_event_editable(event)
            create_event_seats(
                event,
                payload.validated_data["section_tiers"],
                frozenset(payload.validated_data.get("closed_sections", [])),
                frozenset(
                    (seat["section"], seat["row_label"], seat["seat_number"])
                    for seat in payload.validated_data.get("closed_seats", [])
                ),
            )
        return Response(status=status.HTTP_201_CREATED)


class EventSeatDetailView(APIView):
    permission_classes = [IsAuthenticated, IsEventOwnerStrict]

    def patch(self, request, event_id, seat_id):
        event = get_visible_event_or_404(request.user, event_id)
        self.check_object_permissions(request, event)
        ensure_event_editable(event)
        payload = SeatClosingSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        seat = set_seat_closed(
            get_object_or_404(EventSeat, event=event, pk=seat_id),
            payload.validated_data["status"] == EventSeat.Status.CLOSED,
        )
        return Response(EventSeatSerializer(seat).data)


class EventSeatHoldView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "seat-hold"

    def post(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)

        payload_serializer = SeatHoldRequestSerializer(data=request.data)
        payload_serializer.is_valid(raise_exception=True)

        release_pending_bookings_for_event(user=request.user, event=event)

        group_id, expires_at, held_seats = hold_seats(
            event=event,
            seat_ids=payload_serializer.validated_data["seat_ids"],
            user=request.user,
        )

        return Response(
            {
                "hold_id": group_id,
                "expires_at": expires_at,
                "seats": EventSeatSerializer(held_seats, many=True).data,
            },
            status=status.HTTP_201_CREATED,
        )

    def delete(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)
        release_pending_bookings_for_event(user=request.user, event=event)
        release_user_holds(user=request.user, event=event)
        return Response(status=status.HTTP_204_NO_CONTENT)
