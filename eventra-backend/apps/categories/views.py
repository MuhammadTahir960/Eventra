from rest_framework import viewsets

from apps.common.exceptions import ConflictError
from apps.common.mixins import SoftDeleteDestroyMixin, SoftDeleteRestoreMixin
from apps.common.permissions import IsAdminForWrite
from apps.events.services import find_blocking_upcoming_event

from .models import Category
from .serializers import CategorySerializer
from .services import ensure_can_restore_category


class CategoryViewSet(
    SoftDeleteDestroyMixin, SoftDeleteRestoreMixin, viewsets.ModelViewSet
):
    serializer_class = CategorySerializer
    permission_classes = [IsAdminForWrite]
    http_method_names = ["get", "post", "patch", "delete"]

    queryset = Category.objects.all()

    def perform_restore_guard(self, instance):
        ensure_can_restore_category(instance)

    def perform_hard_delete_guard(self, instance):
        if find_blocking_upcoming_event(category_id=instance.pk):
            raise ConflictError(
                "Cannot hard-delete: this category is referenced by "
                "one or more upcoming, non-cancelled events."
            )
