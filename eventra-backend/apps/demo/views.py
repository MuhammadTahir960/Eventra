from django.conf import settings
from django.db import transaction
from rest_framework import permissions, status
from rest_framework.exceptions import NotFound, Throttled
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.rate_limit import is_rate_limited
from apps.users.serializers import token_pair
from apps.users.services import ensure_human

from .constants import DAY_SECONDS, MAX_DEMO_ACCOUNTS_PER_DAY
from .serializers import DemoSessionSerializer
from .services import create_demo_account


class DemoSessionView(APIView):
    authentication_classes = ()
    permission_classes = [permissions.AllowAny]
    throttle_scope = "auth-demo-session"

    def post(self, request):
        if not settings.DEMO_ENABLED:
            raise NotFound
        payload = DemoSessionSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        ensure_human(payload.validated_data.get("captcha_token"))
        if is_rate_limited(
            key="demo-accounts",
            limit=MAX_DEMO_ACCOUNTS_PER_DAY,
            window_seconds=DAY_SECONDS,
        ):
            raise Throttled
        with transaction.atomic():
            user = create_demo_account(payload.validated_data["role"])
            tokens = token_pair(user)
        return Response({**tokens, "role": user.role}, status=status.HTTP_201_CREATED)
