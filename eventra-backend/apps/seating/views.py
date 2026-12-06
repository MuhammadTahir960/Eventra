from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.bookings.services import release_pending_bookings_for_event
from apps.common.permissions import IsEventOwnerStrict
from apps.events.services import get_visible_event_or_404

from .models import EventSeat
from .serializers import (
    EventSeatSerializer,
    SeatHoldRequestSerializer,
)
from .services import (
    hold_seats,
    instantiate_event_seats,
)


class EventSeatListView(APIView):
    permission_classes = [AllowAny]

    def get(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)
        event_seats = EventSeat.objects.filter(event=event).select_related(
            "seat", "ticket_tier"
        )
        return Response(EventSeatSerializer(event_seats, many=True).data)


class EventSeatInstantiateView(APIView):
    permission_classes = [IsAuthenticated, IsEventOwnerStrict]

    def post(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)
        self.check_object_permissions(request, event)

        created = instantiate_event_seats(event)

        return Response(
            EventSeatSerializer(created, many=True).data,
            status=status.HTTP_201_CREATED,
        )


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
            status=status.HTTP_200_OK,
        )


class EventSeatReleaseView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, event_id):
        event = get_visible_event_or_404(request.user, event_id)
        release_pending_bookings_for_event(user=request.user, event=event)
        return Response(status=status.HTTP_204_NO_CONTENT)
