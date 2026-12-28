import logging

from django.http import HttpResponse
from rest_framework import generics, permissions, status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.permissions import IsAdmin
from apps.common.rate_limit import is_rate_limited
from apps.events.models import Event

from .models import Payment
from .serializers import PartialRefundSerializer
from .services import (
    PaymentNotFoundError,
    WebhookSignatureError,
    confirm_payment_from_webhook,
    mark_payment_from_webhook,
    refund_part_of_event,
    update_refund_from_webhook,
    verify_stripe_webhook_signature,
)

logger = logging.getLogger(__name__)


class StripeWebhookView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = []

    def post(self, request):
        sig_header = request.META.get("HTTP_STRIPE_SIGNATURE", "")

        try:
            event = verify_stripe_webhook_signature(request.body, sig_header)
        except WebhookSignatureError:
            alerted = is_rate_limited(
                key="alert:webhook-signature", limit=1, window_seconds=60 * 60
            )
            logger.log(
                logging.WARNING if alerted else logging.ERROR,
                "Rejected Stripe webhook: invalid signature",
            )
            return HttpResponse(status=400)

        if event["type"] == "payment_intent.succeeded":
            intent = event["data"]["object"]
            payment_intent_id = intent["id"]
            try:
                confirm_payment_from_webhook(
                    payment_intent_id,
                    amount_received=intent["amount_received"],
                    currency=intent["currency"],
                )
            except PaymentNotFoundError:
                logger.warning(
                    "Webhook for unknown PaymentIntent %s", payment_intent_id
                )

        elif event["type"] == "payment_intent.payment_failed":
            mark_payment_from_webhook(
                event["data"]["object"]["id"], Payment.Status.FAILED
            )
        elif event["type"] == "payment_intent.canceled":
            mark_payment_from_webhook(
                event["data"]["object"]["id"], Payment.Status.CANCELED
            )
        elif event["type"] in ("refund.updated", "refund.failed"):
            refund = event["data"]["object"]
            update_refund_from_webhook(refund["id"], refund["status"])

        return HttpResponse(status=200)


class AdminEventPartialRefundsView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def post(self, request, event_id):
        event = generics.get_object_or_404(Event.all_objects, pk=event_id)
        serializer = PartialRefundSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        refunds, total = refund_part_of_event(
            event, serializer.validated_data["percent"], actor=request.user
        )
        return Response(
            {"refunds": len(refunds), "amount": str(total)},
            status=status.HTTP_201_CREATED,
        )
