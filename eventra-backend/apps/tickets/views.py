from django.http import HttpResponse
from rest_framework import generics, permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.exceptions import ConflictError
from apps.common.permissions import IsOwnerOrAdmin
from apps.events.models import Event

from .filters import TicketFilterSet
from .models import Ticket
from .serializers import TicketCodeSerializer, TicketSerializer
from .services import (
    render_ticket_pdf,
    validate_ticket,
)

_TICKET_RELATED = (
    "event_seat",
    "event_seat__event__venue",
    "booking__user",
)


def _own_tickets(user):
    return (
        Ticket.objects.paid()
        .filter(booking__user=user)
        .select_related(*_TICKET_RELATED)
    )


class TicketListView(generics.ListAPIView):
    serializer_class = TicketSerializer
    permission_classes = [permissions.IsAuthenticated]
    filterset_class = TicketFilterSet

    def get_queryset(self):
        return _own_tickets(self.request.user)


class TicketDetailView(generics.RetrieveAPIView):
    serializer_class = TicketSerializer
    permission_classes = [permissions.IsAuthenticated]
    lookup_field = "id"
    lookup_url_kwarg = "id"

    def get_queryset(self):
        return _own_tickets(self.request.user)


class TicketPdfView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    throttle_scope = "ticket-pdf"

    def get(self, request, id):
        tickets = _own_tickets(request.user).select_related(
            "event_seat__event__category"
        )
        ticket = generics.get_object_or_404(tickets, id=id)
        if ticket.status != Ticket.Status.VALID:
            raise ConflictError("Only a valid ticket can be downloaded.")
        if ticket.event_seat.event.has_ended:
            raise ConflictError("This event has ended.")
        pdf_bytes = render_ticket_pdf(ticket)
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = (
            f'attachment; filename="ticket-{ticket.ticket_code}.pdf"'
        )
        return response


class TicketCheckInView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsOwnerOrAdmin]
    owner_field = "organizer_id"
    throttle_scope = "ticket-check-in"

    def post(self, request, event_id):
        event = generics.get_object_or_404(Event.objects, pk=event_id)
        self.check_object_permissions(request, event)
        serializer = TicketCodeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        ticket = Ticket.objects.filter(
            event_seat__event=event, ticket_code=serializer.validated_data["code"]
        ).first()
        if ticket is None:
            return Response(
                {"detail": "No ticket with this code for this event."},
                status=status.HTTP_404_NOT_FOUND,
            )

        ticket = validate_ticket(ticket=ticket)

        return Response(TicketSerializer(ticket).data, status=status.HTTP_201_CREATED)
