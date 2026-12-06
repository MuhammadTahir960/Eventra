from rest_framework import generics, permissions

from apps.common.permissions import IsAdmin

from .filters import AuditEntryFilterSet
from .models import AuditEntry
from .serializers import AuditEntrySerializer


class AdminAuditLogView(generics.ListAPIView):
    serializer_class = AuditEntrySerializer
    permission_classes = [permissions.IsAuthenticated, IsAdmin]
    filterset_class = AuditEntryFilterSet

    def get_queryset(self):
        return AuditEntry.objects.select_related("actor", "person")
