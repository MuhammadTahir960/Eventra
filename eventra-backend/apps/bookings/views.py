from django.db.models import Prefetch, prefetch_related_objects
from rest_framework import generics, permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.payments.serializers import CheckoutResponseSerializer
from apps.payments.services import (
    PaymentGatewayError,
    cancel_booking,
)
from apps.tickets.models import Ticket

from .models import Booking
from .serializers import BookingSerializer, HoldIdSerializer
from .services import (
    HoldNotFoundError,
    checkout_booking,
    create_booking_from_hold,
)

BOOKING_TICKETS = Prefetch(
    "tickets", queryset=Ticket.objects.select_related("event_seat__event__venue")
)


def _own_bookings(user):
    return Booking.objects.filter(user=user)


def _booking_response(booking, status_code):
    prefetch_related_objects([booking], BOOKING_TICKETS)
    return Response(BookingSerializer(booking).data, status=status_code)


class BookingListCreateView(generics.ListCreateAPIView):
    serializer_class = BookingSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return _own_bookings(self.request.user).prefetch_related(BOOKING_TICKETS)

    def create(self, request, *args, **kwargs):
        input_serializer = HoldIdSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        hold_id = input_serializer.validated_data["hold_id"]

        try:
            booking, created = create_booking_from_hold(hold_id, request.user)
        except HoldNotFoundError:
            return Response(
                {"detail": "No matching hold found for this hold_id."},
                status=status.HTTP_404_NOT_FOUND,
            )

        response_status = status.HTTP_201_CREATED if created else status.HTTP_200_OK
        return _booking_response(booking, response_status)


class BookingDetailView(generics.RetrieveAPIView):
    serializer_class = BookingSerializer
    permission_classes = [permissions.IsAuthenticated]
    lookup_field = "id"
    lookup_url_kwarg = "id"

    def get_queryset(self):
        return _own_bookings(self.request.user).prefetch_related(BOOKING_TICKETS)


class BookingCheckoutView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    throttle_scope = "checkout"

    def post(self, request, id):
        booking = generics.get_object_or_404(
            _own_bookings(request.user).prefetch_related(BOOKING_TICKETS),
            id=id,
        )
        try:
            payment = checkout_booking(booking)
        except PaymentGatewayError as exc:
            return Response(
                {"detail": str(exc)},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        return Response(
            CheckoutResponseSerializer(
                payment or {"client_secret": "", "status": "confirmed"}
            ).data,
            status=status.HTTP_200_OK,
        )


class BookingCancelView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    throttle_scope = "booking-cancel"

    def post(self, request, id):
        booking = generics.get_object_or_404(_own_bookings(request.user), id=id)
        booking = cancel_booking(booking)
        return _booking_response(booking, status.HTTP_200_OK)
