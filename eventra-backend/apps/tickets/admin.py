from django.contrib import admin

from apps.common.admin import KeepRecordsMixin

from .models import Ticket


@admin.register(Ticket)
class TicketAdmin(KeepRecordsMixin, admin.ModelAdmin):
    list_display = ("id", "ticket_code", "booking", "status", "shown_as", "created_at")
    list_select_related = ("booking", "event_seat__event")
    list_filter = ("status",)
    search_fields = (
        "id",
        "ticket_code",
        "booking__id",
        "booking__user__first_name",
        "booking__user__last_name",
    )
    readonly_fields = ("ticket_code", "shown_as", "created_at", "updated_at")
    raw_id_fields = ("booking", "event_seat")
    ordering = ("-created_at",)

    @admin.display(description="Shown as")
    def shown_as(self, ticket):
        if ticket.status == ticket.Status.VALID and ticket.event_seat.event.has_ended:
            return "Expired"
        return ticket.get_status_display()
