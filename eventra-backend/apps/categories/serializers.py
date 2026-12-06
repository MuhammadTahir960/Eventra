from rest_framework import serializers

from apps.common.serializers import (
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    RejectUnknownFieldsMixin,
    ensure_unique,
)

from .models import Category
from .services import same_name


class CategorySerializer(
    RejectUnknownFieldsMixin,
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    serializers.ModelSerializer,
):
    integrity_error_field = "name"
    integrity_error_message = "A category with this name or slug already exists."

    class Meta:
        model = Category
        fields = ["id", "name", "slug", "icon", "sort_order", "admin_only"]
        read_only_fields = ["id", "slug"]

    def validate(self, attrs):
        name = attrs.get("name", getattr(self.instance, "name", None))
        if name:
            ensure_unique(
                self,
                Category.all_objects.filter(same_name(name)),
                "name",
                "A category with this name or slug already exists.",
                "A category with this name or slug already exists (inactive). "
                "Please restore the existing category.",
            )
        return attrs
