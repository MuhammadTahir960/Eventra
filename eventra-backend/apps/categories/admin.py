from django.contrib import admin

from apps.common.admin import GuardedDeleteMixin, SoftDeleteAdminMixin

from .models import Category
from .services import ensure_category_hard_deletable


@admin.register(Category)
class CategoryAdmin(GuardedDeleteMixin, SoftDeleteAdminMixin, admin.ModelAdmin):
    delete_guard = staticmethod(ensure_category_hard_deletable)
    list_display = ("name", "slug", "sort_order", "admin_only", "is_active")
    list_filter = ("is_active", "admin_only")
    search_fields = ("name", "slug")
    ordering = ("sort_order", "name")
