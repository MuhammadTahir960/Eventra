from rest_framework import serializers

from apps.common.serializers import (
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    RejectUnknownFieldsMixin,
    ensure_unique,
)

from .models import League, Sport, Team


class SportSerializer(
    RejectUnknownFieldsMixin,
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    serializers.ModelSerializer,
):
    integrity_error_field = "name"
    integrity_error_message = "This name already exists in the given scope."

    class Meta:
        model = Sport
        fields = ["id", "name"]
        read_only_fields = ["id"]

    def validate(self, attrs):
        if "name" in attrs:
            ensure_unique(
                self,
                Sport.objects.filter(name__iexact=attrs["name"]),
                "name",
                "A sport with this name already exists.",
            )
        return attrs


class ScopedUniqueNameMixin:
    def validate(self, attrs):
        sport = attrs.get("sport", getattr(self.instance, "sport", None))
        name = attrs.get("name", getattr(self.instance, "name", None))
        if sport and name:
            model = self.Meta.model
            ensure_unique(
                self,
                model.objects.filter(sport=sport, name__iexact=name),
                "name",
                f"A {model._meta.verbose_name} with this name already exists "
                "for this sport.",
            )
        return attrs


class LeagueSerializer(
    RejectUnknownFieldsMixin,
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    ScopedUniqueNameMixin,
    serializers.ModelSerializer,
):
    integrity_error_field = "name"
    integrity_error_message = "This name already exists in the given scope."

    class Meta:
        model = League
        fields = ["id", "sport", "name", "logo"]
        read_only_fields = ["id"]


class TeamSerializer(
    RejectUnknownFieldsMixin,
    AllowedTextMixin,
    IntegrityErrorHandlingMixin,
    ScopedUniqueNameMixin,
    serializers.ModelSerializer,
):
    integrity_error_field = "name"
    integrity_error_message = "This name already exists in the given scope."

    class Meta:
        model = Team
        fields = ["id", "sport", "name", "logo"]
        read_only_fields = ["id"]
