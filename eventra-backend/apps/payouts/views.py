from rest_framework import generics, permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.permissions import IsAdmin, IsOrganizer, IsOwnerOrAdmin
from apps.events.models import Event

from . import account_numbers
from .constants import PAYEE_RELATED
from .filters import AwaitingPayoutFilterSet, SoldTicketFilterSet
from .models import OrganizerPayout, Partner
from .serializers import (
    AwaitingPayoutSerializer,
    EventSalesSerializer,
    OrganizerPayoutSerializer,
    PartnerSerializer,
    TicketSaleSerializer,
)
from .services import (
    awaiting_payout,
    event_tickets,
    get_event_sales,
    pay_out_event,
    request_payout_settlement,
)

_PAYOUT_RELATED = ("event__venue", *(f"event__{path}" for path in PAYEE_RELATED))


class EventSalesView(APIView):
    permission_classes = [IsOwnerOrAdmin]
    owner_field = "organizer_id"

    def get(self, request, event_id):
        event = generics.get_object_or_404(Event.all_objects, pk=event_id)
        self.check_object_permissions(request, event)

        sales = get_event_sales(event)
        return Response(EventSalesSerializer(sales).data)


class EventSoldTicketListView(generics.ListAPIView):
    serializer_class = TicketSaleSerializer
    permission_classes = [IsOwnerOrAdmin]
    owner_field = "organizer_id"
    filterset_class = SoldTicketFilterSet

    def get_queryset(self):
        event = generics.get_object_or_404(
            Event.all_objects, pk=self.kwargs["event_id"]
        )
        self.check_object_permissions(self.request, event)
        return event_tickets(event)


class OrganizerPayoutListView(generics.ListAPIView):
    serializer_class = OrganizerPayoutSerializer
    permission_classes = [permissions.IsAuthenticated, IsOrganizer]

    def get_queryset(self):
        return OrganizerPayout.objects.filter(
            event__organizer_id=self.request.user.id
        ).select_related(*_PAYOUT_RELATED)


class AdminPayoutListView(generics.ListAPIView):
    serializer_class = OrganizerPayoutSerializer
    permission_classes = [permissions.IsAuthenticated, IsAdmin]
    filterset_fields = ["status"]

    def get_queryset(self):
        return OrganizerPayout.objects.select_related(*_PAYOUT_RELATED)


class AdminPayoutSettleView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def post(self, request, payout_id):
        payout = generics.get_object_or_404(OrganizerPayout, pk=payout_id)

        payout = request_payout_settlement(payout, actor=request.user)

        return Response(
            OrganizerPayoutSerializer(payout).data, status=status.HTTP_202_ACCEPTED
        )


class AdminPayoutReadyListView(generics.ListAPIView):
    serializer_class = AwaitingPayoutSerializer
    permission_classes = [permissions.IsAuthenticated, IsAdmin]
    filterset_class = AwaitingPayoutFilterSet

    def get_queryset(self):
        return awaiting_payout(Event.all_objects.all())


class OrganizerPayoutUpcomingListView(generics.ListAPIView):
    serializer_class = AwaitingPayoutSerializer
    permission_classes = [permissions.IsAuthenticated, IsOrganizer]
    filterset_class = AwaitingPayoutFilterSet

    def get_queryset(self):
        return awaiting_payout(
            Event.all_objects.filter(organizer_id=self.request.user.id)
        )


class AdminEventPayOutView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def post(self, request, event_id):
        event = generics.get_object_or_404(Event.all_objects, pk=event_id)

        payout = pay_out_event(event, actor=request.user)

        return Response(
            OrganizerPayoutSerializer(payout).data, status=status.HTTP_201_CREATED
        )


class PayoutAccountNumberView(APIView):
    permission_classes = [permissions.AllowAny]
    throttle_scope = "payout-account-number"

    def post(self, request):
        return Response(account_numbers.issue(), status=status.HTTP_201_CREATED)


class AdminPartnerListView(generics.ListAPIView):
    serializer_class = PartnerSerializer
    permission_classes = [permissions.IsAuthenticated, IsAdmin]
    pagination_class = None

    def get_queryset(self):
        return Partner.objects.payable()
