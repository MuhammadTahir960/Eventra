import uuid

from django.contrib.auth.base_user import BaseUserManager
from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin
from django.core.exceptions import ValidationError
from django.core.validators import EmailValidator
from django.db import models
from django.db.models.functions import Concat

from apps.common.constants import Roles
from apps.common.validators import validate_proper_name


def full_name_of(path: str) -> Concat:
    return Concat(f"{path}__first_name", models.Value(" "), f"{path}__last_name")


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

    created_at = models.DateTimeField(auto_now_add=True)
    last_updated = models.DateTimeField(auto_now=True)
    # set when the user deletes their account; personal data is wiped then
    deleted_at = models.DateTimeField(null=True, blank=True)

    objects = UserManager()

    class Meta:
        constraints = [
            models.UniqueConstraint(CanonicalEmail("email"), name="uniq_user_mailbox")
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
    REQUIRED_FIELDS = []

    def __str__(self):
        return self.full_name

    @property
    def full_name(self):
        return f"{self.first_name} {self.last_name}".strip()
