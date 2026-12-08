from django.core.exceptions import FieldDoesNotExist
from django.db import transaction
from django.db.models import ProtectedError, RestrictedError
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.generics import get_object_or_404
from rest_framework.response import Response

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.common.constants import Roles
from apps.common.exceptions import ConflictError
from apps.common.permissions import has_role


def _save_fields(instance, *fields):
    fields = list(fields)
    try:
        instance._meta.get_field("updated_at")
    except FieldDoesNotExist:
        pass
    else:
        fields.append("updated_at")
    instance.save(update_fields=fields)


def _flag(request, name: str) -> bool:
    return str(request.query_params.get(name, "")).lower() in ("1", "true", "yes")


class TrashLookupMixin:
    audit_trash = False

    def audit_trash_action(self, action, instance):
        if self.audit_trash:
            record(actor=self.request.user, action=action, target=instance)

    def get_trash_queryset(self):
        return self.get_queryset().model.all_objects.all()

    def get_trash_object(self, request, pk):
        instance = get_object_or_404(self.get_trash_queryset(), pk=pk)
        self.check_object_permissions(request, instance)
        return instance


class SoftDeleteDestroyMixin(TrashLookupMixin):
    hard_delete_blocked_message = (
        "Cannot permanently delete: this record is still referenced by other "
        "records. Soft-delete it instead."
    )

    def perform_delete_guard(self, instance):
        pass

    def perform_hard_delete_guard(self, instance):
        pass

    def destroy(self, request, *args, **kwargs):
        lookup_url_kwarg = self.lookup_url_kwarg or self.lookup_field
        model = self.get_queryset().model
        instance = self.get_trash_object(request, self.kwargs[lookup_url_kwarg])

        self.perform_delete_guard(instance)

        hard = _flag(request, "hard")

        if not hard:
            if not instance.is_active:
                return Response(status=status.HTTP_404_NOT_FOUND)
            with transaction.atomic():
                instance.is_active = False
                _save_fields(instance, "is_active")
                self.audit_trash_action(AuditEntry.Action.MOVED_TO_TRASH, instance)
            return Response(status=status.HTTP_204_NO_CONTENT)

        self.perform_hard_delete_guard(instance)

        try:
            with transaction.atomic():
                locked_instance = model.all_objects.select_for_update().get(
                    pk=instance.pk
                )
                self.audit_trash_action(
                    AuditEntry.Action.DELETED_FOREVER, locked_instance
                )
                locked_instance.delete()
        except (ProtectedError, RestrictedError) as exc:
            raise ConflictError(self.hard_delete_blocked_message) from exc

        return Response(status=status.HTTP_204_NO_CONTENT)


class SoftDeleteRestoreMixin(TrashLookupMixin):
    include_inactive_roles = (Roles.ADMIN,)

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.include_inactive():
            return queryset.model.all_objects.all()
        return queryset

    def include_inactive(self) -> bool:
        return _flag(self.request, "include_inactive") and any(
            has_role(self.request.user, role) for role in self.include_inactive_roles
        )

    def perform_restore_guard(self, instance):
        pass

    @action(detail=True, methods=["post"])
    def restore(self, request, pk=None):
        instance = self.get_trash_object(request, pk)

        if instance.is_active:
            raise ConflictError("This record is already active.")

        self.perform_restore_guard(instance)

        with transaction.atomic():
            instance.is_active = True
            _save_fields(instance, "is_active")
            self.audit_trash_action(AuditEntry.Action.RESTORED, instance)
        serializer = self.get_serializer(instance)
        return Response(serializer.data, status=status.HTTP_200_OK)
