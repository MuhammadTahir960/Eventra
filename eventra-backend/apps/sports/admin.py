from django.contrib import admin

from apps.common.admin import GuardedDeleteMixin

from .models import League, Sport, Team
from .services import (
    ensure_league_deletable,
    ensure_sport_deletable,
    ensure_team_deletable,
)


@admin.register(Sport)
class SportAdmin(GuardedDeleteMixin, admin.ModelAdmin):
    delete_guard = staticmethod(ensure_sport_deletable)
    list_display = ("name",)
    search_fields = ("name",)


@admin.register(League)
class LeagueAdmin(GuardedDeleteMixin, admin.ModelAdmin):
    delete_guard = staticmethod(ensure_league_deletable)
    list_display = ("name", "sport")
    list_filter = ("sport",)
    search_fields = ("name", "sport__name")
    list_select_related = ("sport",)


@admin.register(Team)
class TeamAdmin(GuardedDeleteMixin, admin.ModelAdmin):
    delete_guard = staticmethod(ensure_team_deletable)
    list_display = ("name", "sport")
    list_filter = ("sport",)
    search_fields = ("name", "sport__name")
    list_select_related = ("sport",)
