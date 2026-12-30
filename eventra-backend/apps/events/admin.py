from django.contrib import admin

from apps.common.admin import NoAddMixin, SoftDeleteAdminMixin
from apps.payouts.models import Partner
from apps.tickets.models import Ticket

from .constants import FIXED_ONCE_SEATED
from .models import Event, TicketTier


@admin.register(Event)
class EventAdmin(NoAddMixin, SoftDeleteAdminMixin, admin.ModelAdmin):
    list_display = (
        "title",
        "status",
        "event_type",
        "organizer",
        "venue",
        "start_datetime",
        "is_active",
    )
    list_filter = ("status", "event_type", "is_active")
    readonly_fields = (
        "is_active",
        "venue",
        "layout_snapshot",
        "status",
        "start_datetime",
        "end_datetime",
        "postponed_from",
        "completed_at",
        "completed_in_review",
    )
    search_fields = ("title", "slug")
    list_select_related = ("organizer", "venue", "category")

    def formfield_for_foreignkey(self, db_field, request, **kwargs):
        if db_field.name == "payee_partner":
            kwargs["queryset"] = Partner.objects.payable()
        return super().formfield_for_foreignkey(db_field, request, **kwargs)

    def get_readonly_fields(self, request, obj=None):
        fields = super().get_readonly_fields(request, obj)
        return fields + FIXED_ONCE_SEATED if obj and obj.has_seats else fields

    def has_delete_permission(self, request, obj=None):
        if obj is not None and Ticket.objects.filter(event_seat__event=obj).exists():
            return False
        return super().has_delete_permission(request, obj)


@admin.register(TicketTier)
class TicketTierAdmin(admin.ModelAdmin):
    list_display = ("name", "event", "price")
    search_fields = ("name", "event__title")
    list_select_related = ("event",)

    def get_readonly_fields(self, request, obj=None):
        if obj is not None and obj.event_seats.exists():
            return ("event", "price")
        return ()
