from rest_framework import viewsets

from apps.common.mixins import SoftDeleteDestroyMixin, SoftDeleteRestoreMixin
from apps.common.permissions import IsAdminForWrite

from .models import Category
from .serializers import CategorySerializer
from .services import ensure_can_restore_category, ensure_category_hard_deletable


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
        ensure_category_hard_deletable(instance)
