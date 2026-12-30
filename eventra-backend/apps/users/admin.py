from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from django.db import transaction

from apps.audit.models import AuditEntry
from apps.audit.services import record

from .models import User


@admin.register(User)
class CustomUserAdmin(UserAdmin):
    model = User
    ordering = ("-created_at",)
    list_display = (
        "email",
        "username",
        "first_name",
        "last_name",
        "role",
        "is_active",
        "is_staff",
        "created_at",
    )
    list_filter = ("role", "is_active", "is_staff", "is_email_verified")
    search_fields = ("email", "username", "first_name", "last_name")

    fieldsets = (
        (None, {"fields": ("email", "username", "password")}),
        ("Personal info", {"fields": ("first_name", "last_name", "gender", "role")}),
        (
            "Permissions",
            {
                "fields": (
                    "is_active",
                    "is_email_verified",
                    "is_demo",
                    "is_staff",
                    "is_superuser",
                    "groups",
                    "user_permissions",
                )
            },
        ),
        ("Important dates", {"fields": ("last_login", "created_at", "last_updated")}),
    )
    add_fieldsets = (
        (
            None,
            {
                "classes": ("wide",),
                "fields": (
                    "email",
                    "username",
                    "password1",
                    "password2",
                    "first_name",
                    "last_name",
                    "gender",
                    "role",
                    "is_active",
                    "is_email_verified",
                ),
            },
        ),
    )
    readonly_fields = ("is_demo", "created_at", "last_updated", "last_login")

    def save_model(self, request, obj, form, change):
        old_role = (
            User.objects.filter(pk=obj.pk).values_list("role", flat=True).first()
            if change
            else ""
        )
        with transaction.atomic():
            super().save_model(request, obj, form, change)
            if obj.role != old_role:
                record(
                    actor=request.user,
                    action=AuditEntry.Action.CHANGED_ROLE,
                    target=obj,
                    person=obj,
                    old_role=old_role,
                    new_role=obj.role,
                )
