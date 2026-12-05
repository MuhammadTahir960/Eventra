from django.contrib import admin

from apps.common.admin import SoftDeleteAdminMixin

from .models import Category


@admin.register(Category)
class CategoryAdmin(SoftDeleteAdminMixin, admin.ModelAdmin):
    list_display = ("name", "slug", "sort_order", "admin_only", "is_active")
    list_filter = ("is_active", "admin_only")
    search_fields = ("name", "slug")
    ordering = ("sort_order", "name")
