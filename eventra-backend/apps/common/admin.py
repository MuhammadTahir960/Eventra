from .exceptions import ConflictError


class GuardedDeleteMixin:
    delete_guard = None

    def has_delete_permission(self, request, obj=None):
        if obj is not None:
            try:
                self.delete_guard(obj)
            except ConflictError:
                return False
        return super().has_delete_permission(request, obj)


class SoftDeleteAdminMixin:
    def get_queryset(self, request):
        return self.model.all_objects.all()


class NoAddMixin:
    def has_add_permission(self, request, obj=None):
        return False


class KeepRecordsMixin(NoAddMixin):
    def has_delete_permission(self, request, obj=None):
        return False


class ReadOnlyRecordsMixin(KeepRecordsMixin):
    def has_change_permission(self, request, obj=None):
        return False


class ReadOnlyInlineMixin(ReadOnlyRecordsMixin):
    extra = 0
    can_delete = False
