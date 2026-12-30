import uuid

from django.contrib.auth.base_user import BaseUserManager
from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin
from django.core.exceptions import ValidationError
from django.core.validators import EmailValidator
from django.db import models
from django.db.models.functions import Concat
from django.db.models.lookups import IContains
from django.utils import timezone

from apps.common.constants import Roles
from apps.common.validators import validate_proper_name

from .constants import (
    USERNAME_MAX_LENGTH,
    USERNAME_PATTERN,
    USERNAME_RULE,
    USERNAME_TAKEN,
)
from .validators import validate_username


def full_name_of(path: str = "") -> Concat:
    prefix = f"{path}__" if path else ""
    return Concat(f"{prefix}first_name", models.Value(" "), f"{prefix}last_name")


def person_matches(search: str, path: str = "") -> models.Q:
    search = search.removeprefix("@")
    username = f"{path}__username" if path else "username"
    return models.Q(IContains(full_name_of(path), search)) | models.Q(
        **{f"{username}__icontains": search}
    )


class UserManager(BaseUserManager):
    def create_user(self, email, password=None, **extra_fields):
        if not email:
            raise ValueError("Users must have an email address")
        email = self.normalize_email(email.strip()).lower()
        try:
            EmailValidator()(email)
        except ValidationError as exc:
            raise ValueError("Users must have a valid email address") from exc
        user = self.model(email=email, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def find_active(self, user_id):
        return self.filter(pk=user_id, is_active=True).first()

    def never_activated(self):
        return self.filter(is_active=False, is_email_verified=False)

    def activated(self):
        return self.exclude(is_active=False, is_email_verified=False)

    def free_username(self, username) -> None:
        self.never_activated().filter(username=username).update(
            username=f"user.{uuid.uuid4().hex[:16]}", last_updated=timezone.now()
        )

    def create_superuser(self, email, password=None, **extra_fields):
        # Django admin checks these flags, not the role
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("is_active", True)
        extra_fields.setdefault("role", Roles.ADMIN)

        if extra_fields.get("is_staff") is not True:
            raise ValueError("Superuser must have is_staff=True.")
        if extra_fields.get("is_superuser") is not True:
            raise ValueError("Superuser must have is_superuser=True.")

        return self.create_user(email, password, **extra_fields)


class CanonicalEmail(models.Func):
    template = (
        "CASE WHEN split_part(lower(%(expressions)s), '@', 2) "
        "IN ('gmail.com', 'googlemail.com') "
        "THEN replace(split_part(split_part(lower(%(expressions)s), '@', 1), '+', 1),"
        " '.', '') || '@gmail.com' "
        "ELSE split_part(split_part(lower(%(expressions)s), '@', 1), '+', 1)"
        " || '@' || split_part(lower(%(expressions)s), '@', 2) END"
    )
    output_field = models.CharField()

    def as_sql(self, compiler, connection, **extra_context):
        sql, params = super().as_sql(compiler, connection, **extra_context)
        return sql, (*params,) * self.template.count("%(expressions)s")


class User(AbstractBaseUser, PermissionsMixin):
    class Gender(models.TextChoices):
        MALE = "male", "Male"
        FEMALE = "female", "Female"
        OTHER = "other", "Other"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)

    email = models.EmailField(unique=True, db_index=True)
    username = models.CharField(
        max_length=USERNAME_MAX_LENGTH,
        unique=True,
        validators=[validate_username],
        error_messages={"unique": USERNAME_TAKEN},
    )
    first_name = models.CharField(max_length=50, validators=[validate_proper_name])
    last_name = models.CharField(max_length=50, validators=[validate_proper_name])
    role = models.CharField(
        max_length=20, choices=Roles.choices, default=Roles.ATTENDEE
    )
    gender = models.CharField(
        max_length=10, choices=Gender.choices, blank=True, default=""
    )

    # False until POST /auth/email-verifications/ flips it
    is_active = models.BooleanField(default=False)
    is_email_verified = models.BooleanField(default=False)

    # For Django admin only; permissions in the API come from `role`
    is_staff = models.BooleanField(default=False)

    is_demo = models.BooleanField(default=False, editable=False)

    created_at = models.DateTimeField(auto_now_add=True)
    last_updated = models.DateTimeField(auto_now=True)
    # set when the user deletes their account; personal data is wiped then
    deleted_at = models.DateTimeField(null=True, blank=True)

    objects = UserManager()

    class Meta:
        constraints = [
            models.UniqueConstraint(CanonicalEmail("email"), name="uniq_user_mailbox"),
            models.CheckConstraint(
                condition=models.Q(username__regex=USERNAME_PATTERN),
                name="user_username_format",
                violation_error_message=USERNAME_RULE,
            ),
        ]

    def save(self, *args, **kwargs):
        if self.role != Roles.ADMIN and (self.is_staff or self.is_superuser):
            self.is_staff = False
            self.is_superuser = False
            update_fields = kwargs.get("update_fields")
            if update_fields is not None:
                kwargs["update_fields"] = {*update_fields, "is_staff", "is_superuser"}
        super().save(*args, **kwargs)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["username"]

    def __str__(self):
        return self.full_name

    @property
    def full_name(self):
        return f"{self.first_name} {self.last_name}".strip()
