from django.contrib import admin

from apps.common.admin import SoftDeleteAdminMixin
from apps.events.models import Event

from .models import Venue, VenueRequest


@admin.register(Venue)
class VenueAdmin(SoftDeleteAdminMixin, admin.ModelAdmin):
    list_display = ("name", "city", "country", "capacity", "is_active")
    list_filter = ("is_active", "country")
    search_fields = ("name", "city")

    def get_readonly_fields(self, request, obj=None):
        if obj is not None and Event.all_objects.filter(venue=obj).exists():
            return ("is_active", "country", "time_zone")
        return ("is_active",)


@admin.register(VenueRequest)
class VenueRequestAdmin(admin.ModelAdmin):
    list_display = (
        "venue_name",
        "city",
        "country",
        "requested_by",
        "status",
        "created_at",
    )
    list_filter = ("status",)
    search_fields = ("venue_name", "city", "requested_by__email")
    list_select_related = ("requested_by",)
    readonly_fields = ("status",)
