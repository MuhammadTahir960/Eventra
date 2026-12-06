from django.contrib import admin

from apps.common.admin import ReadOnlyRecordsMixin

from .models import AuditEntry


@admin.register(AuditEntry)
class AuditEntryAdmin(ReadOnlyRecordsMixin, admin.ModelAdmin):
    list_display = ("created_at", "actor", "action", "target_type", "target_label")
    list_filter = ("action", "target_type")
    list_select_related = ("actor",)
    search_fields = ("target_label",)
    date_hierarchy = "created_at"
