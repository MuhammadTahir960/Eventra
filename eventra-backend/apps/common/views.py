import logging

from django.db import Error as DatabaseError
from django.db import connection
from redis.exceptions import RedisError
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from .redis import get_redis_client

logger = logging.getLogger(__name__)


class HealthCheckView(APIView):
    authentication_classes = []
    permission_classes = []
    throttle_classes = []

    def get(self, request):
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
            get_redis_client().ping()
        except (DatabaseError, RedisError) as exc:
            logger.warning("Health check failed: %s", exc)
            return Response(
                {"status": "unavailable"}, status=status.HTTP_503_SERVICE_UNAVAILABLE
            )
        return Response({"status": "ok"})
