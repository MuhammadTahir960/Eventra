from django.core.cache import cache
from django.db import transaction
from django.http import HttpResponse
from rest_framework import status
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import IsAuthenticated
from rest_framework.renderers import JSONRenderer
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

from .constants import SEAT_LIST_CACHE_TTL_SECONDS
from .models import EventSeat
from .serializers import (
    SEAT_FIELDS,
    SeatClosingSerializer,
    SeatCreationSerializer,
    SeatHoldRequestSerializer,
    seat_rows_json,
    seats_json,
)
from .services import (
    create_event_seats,
    hold_seats,
    hold_standing_spots,
    release_user_holds,
    seat_list_version_key,
    set_seat_closed,
)


class EventSeatListView(APIView):
    throttle_scope = "seat-list"

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAuthenticated(), IsEventOwnerStrict()]
        return [IsAuthenticated()]

    def get(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)
        tag = (
            cache.get(seat_list_version_key(event.id), 0),
            event.updated_at,
            list(event.ticket_tiers.values_list("id", "name", "price")),
        )
        key = f"seat-list:{event.id}"
        cached = cache.get(key)
        if cached is not None and cached[0] == tag:
            return HttpResponse(cached[1], content_type="application/json")

        event_seats = seat_rows_json(
            EventSeat.objects.filter(event=event).values_list(*SEAT_FIELDS)
        )
        with_seats = {seat["section"] for seat in event_seats}
        closed_sections = [
            s["name"]
            for s in sections(event.layout_snapshot)
            if event_seats and s["name"] not in with_seats
        ]
        body = JSONRenderer().render(
            {
                "layout": event.layout_snapshot,
                "closed_sections": closed_sections,
                "seats": event_seats,
            }
        )
        cache.set(key, (tag, body), timeout=SEAT_LIST_CACHE_TTL_SECONDS)
        return HttpResponse(body, content_type="application/json")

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
        return Response(seats_json([seat])[0])


class EventSeatHoldView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "seat-hold"

    def post(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)

        payload_serializer = SeatHoldRequestSerializer(data=request.data)
        payload_serializer.is_valid(raise_exception=True)

        data = payload_serializer.validated_data
        if "seat_ids" in data:
            group_id, expires_at, held_seats = hold_seats(
                event=event, seat_ids=data["seat_ids"], user=request.user
            )
        else:
            group_id, expires_at, held_seats = hold_standing_spots(
                event=event,
                section=data["section"],
                quantity=data["quantity"],
                user=request.user,
            )

        return Response(
            {
                "hold_id": group_id,
                "expires_at": expires_at,
                "seats": seats_json(held_seats),
            },
            status=status.HTTP_201_CREATED,
        )

    def delete(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)
        release_pending_bookings_for_event(user=request.user, event=event)
        release_user_holds(user=request.user, event=event)
        return Response(status=status.HTTP_204_NO_CONTENT)


class EventSeatHoldDetailView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "seat-hold"

    def delete(self, request, event_id, seat_id):
        event = get_visible_event_or_404(request.user, event_id)
        release_user_holds(user=request.user, event=event, seat_id=seat_id)
        return Response(status=status.HTTP_204_NO_CONTENT)
