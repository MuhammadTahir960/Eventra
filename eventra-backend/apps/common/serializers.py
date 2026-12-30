from django.db import IntegrityError, transaction
from rest_framework import serializers

from .constants import MAX_NOTE_LENGTH
from .validators import (
    validate_multiline_text,
    validate_single_line_text,
)


def current_value(serializer, attrs, field):
    return attrs.get(field, getattr(serializer.instance, field, None))


def ensure_unique(serializer, taken, field, message, inactive_message=None):
    if serializer.instance is not None:
        taken = taken.exclude(pk=serializer.instance.pk)
    clash = taken.first()
    if clash is not None:
        inactive = inactive_message and not clash.is_active
        raise serializers.ValidationError(
            {field: inactive_message if inactive else message}
        )


class RejectUnknownFieldsMixin:
    def to_internal_value(self, data):
        if hasattr(data, "keys"):
            accepted = {
                name for name, field in self.fields.items() if not field.read_only
            }
            unknown = sorted(set(data.keys()) - accepted)
            if unknown:
                raise serializers.ValidationError(
                    {name: ["This field isn't accepted here."] for name in unknown[:10]}
                )
            self._refuse_demo_uploads(data)
        return super().to_internal_value(data)

    def _refuse_demo_uploads(self, data):
        user = getattr(self.context.get("request"), "user", None)
        if not getattr(user, "is_demo", False):
            return
        uploads = [
            name
            for name, field in self.fields.items()
            if isinstance(field, serializers.FileField) and data.get(name)
        ]
        if uploads:
            raise serializers.ValidationError(
                {name: ["Demo accounts can't upload files."] for name in uploads}
            )


class StrictCharField(serializers.CharField):
    def to_internal_value(self, data):
        if not isinstance(data, str):
            self.fail("invalid")
        return super().to_internal_value(data)


def note_field():
    return StrictCharField(
        max_length=MAX_NOTE_LENGTH, validators=[validate_multiline_text]
    )


class AllowedTextMixin:
    def get_fields(self):
        fields = super().get_fields()
        for field in fields.values():
            if (
                type(field) is serializers.CharField
                and not field.read_only
                and not field.write_only
            ):
                multiline = field.style.get("base_template") == "textarea.html"
                field.validators.append(
                    validate_multiline_text if multiline else validate_single_line_text
                )
        return fields


class IntegrityErrorHandlingMixin:
    integrity_error_field = "non_field_errors"
    integrity_error_message = "This conflicts with an existing record."

    def create(self, validated_data):
        try:
            with transaction.atomic():
                return super().create(validated_data)
        except IntegrityError as exc:
            raise serializers.ValidationError(
                {self.integrity_error_field: self.integrity_error_message}
            ) from exc

    def update(self, instance, validated_data):
        try:
            with transaction.atomic():
                return super().update(instance, validated_data)
        except IntegrityError as exc:
            raise serializers.ValidationError(
                {self.integrity_error_field: self.integrity_error_message}
            ) from exc
