from django.contrib import admin

from apps.common.admin import NoAddMixin, ReadOnlyRecordsMixin

from .models import EventSeat, SeatHold


@admin.register(EventSeat)
class EventSeatAdmin(NoAddMixin, admin.ModelAdmin):
    list_display = ("event", "section", "row_label", "seat_number", "status")
    list_filter = ("status",)
    search_fields = ("event__title", "section")
    list_select_related = ("event", "ticket_tier")
    show_full_result_count = False
    readonly_fields = (
        "event",
        "section",
        "row_label",
        "seat_number",
        "standing",
        "ticket_tier",
        "status",
    )


@admin.register(SeatHold)
class SeatHoldAdmin(ReadOnlyRecordsMixin, admin.ModelAdmin):
    list_display = ("group_id", "event_seat", "user", "held_at", "expires_at")
    list_filter = ("expires_at",)
    search_fields = ("group_id", "user__email")
    list_select_related = ("event_seat", "user")
