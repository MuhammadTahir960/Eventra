class SoftDeleteAdminMixin:
    def get_queryset(self, request):
        return self.model.all_objects.all()


class KeepRecordsMixin:
    def has_add_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


class ReadOnlyRecordsMixin(KeepRecordsMixin):
    def has_change_permission(self, request, obj=None):
        return False


class ReadOnlyInlineMixin(ReadOnlyRecordsMixin):
    extra = 0
    can_delete = False
