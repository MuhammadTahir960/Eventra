import importlib
import re
from types import SimpleNamespace

import pytest
from django.apps import apps
from django.core.exceptions import ValidationError
from django.db import DataError, IntegrityError, connection, transaction
from django.utils import timezone
from psycopg import sql

from apps.common.constants import Roles
from apps.users.models import User

from ..constants import USERNAME_PATTERN
from ..factories import UserFactory
from ..validators import validate_username

pytestmark = pytest.mark.django_db


# ==================================================
# UserManager.create_user
# ==================================================


def test_create_user_hashes_password():
    user = User.objects.create_user(
        username="person1", email="alice@example.com", password="s3cure-pass!"
    )
    assert user.password != "s3cure-pass!"
    assert user.check_password("s3cure-pass!") is True


@pytest.mark.parametrize(
    "raw, stored",
    [
        ("Alice@EXAMPLE.COM", "alice@example.com"),
        ("  bob@example.com  ", "bob@example.com"),
    ],
)
def test_create_user_lowercases_and_trims_the_email(raw, stored):
    user = User.objects.create_user(
        username="person2", email=raw, password="s3cure-pass!"
    )
    assert user.email == stored


@pytest.mark.parametrize(
    "email, message",
    [("", "Users must have an email address"), ("not-an-email", "valid email address")],
)
def test_create_user_needs_a_valid_email(email, message):
    with pytest.raises(ValueError, match=message):
        User.objects.create_user(
            username="person3", email=email, password="s3cure-pass!"
        )


def test_create_user_defaults():
    user = User.objects.create_user(
        username="person4", email="bob@example.com", password="s3cure-pass!"
    )
    assert user.role == Roles.ATTENDEE
    assert user.is_active is False
    assert user.is_email_verified is False
    assert user.is_staff is False
    assert user.is_superuser is False


@pytest.mark.parametrize(
    "first, second",
    [
        ("dupe@example.com", "dupe@example.com"),
        ("Alice@Example.com", "alice@example.com"),
    ],
)
def test_email_uniqueness_enforced_at_db_level_in_any_case(first, second):
    User.objects.create_user(username="person5", email=first, password="s3cure-pass!")
    with pytest.raises(IntegrityError):
        User.objects.create_user(
            username="person6", email=second, password="another-pass!"
        )


# ==================================================
# UserManager.create_superuser
# ==================================================


def test_create_superuser_grants_full_access():
    admin = User.objects.create_superuser(
        username="person7", email="root@example.com", password="s3cure-pass!"
    )
    assert admin.is_staff is True
    assert admin.is_superuser is True
    assert admin.is_active is True
    assert admin.role == Roles.ADMIN


def test_create_superuser_rejects_explicit_is_staff_false():
    with pytest.raises(ValueError, match="is_staff=True"):
        User.objects.create_superuser(
            username="person8",
            email="root2@example.com",
            password="s3cure-pass!",
            is_staff=False,
        )


def test_create_superuser_rejects_explicit_is_superuser_false():
    with pytest.raises(ValueError, match="is_superuser=True"):
        User.objects.create_superuser(
            username="person9",
            email="root3@example.com",
            password="s3cure-pass!",
            is_superuser=False,
        )


# ==================================================
# Misc model behavior
# ==================================================


def test_str_returns_full_name():
    user = UserFactory(first_name="Ada", last_name="Lovelace")
    assert str(user) == "Ada Lovelace"


def test_username_field_is_email():
    assert User.USERNAME_FIELD == "email"
    assert User.REQUIRED_FIELDS == ["username"]


@pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
def test_save_strips_django_admin_access_from_non_admin_roles(role):
    user = UserFactory(role=Roles.ADMIN, is_staff=True, is_superuser=True)

    user.role = role
    user.save(update_fields=["role"])

    user.refresh_from_db()
    assert user.is_staff is False
    assert user.is_superuser is False


def test_save_keeps_django_admin_access_for_admin_role():
    user = UserFactory(role=Roles.ADMIN, is_staff=True, is_superuser=True)
    user.save()
    user.refresh_from_db()
    assert user.is_staff is True
    assert user.is_superuser is True


@pytest.mark.parametrize(
    "first, second",
    [
        ("ana@gmail.com", "a.n.a+x@googlemail.com"),
        ("bo+old@example.com", "BO@example.com"),
    ],
)
def test_the_database_allows_one_account_per_mailbox(first, second):
    UserFactory(email=first)
    with pytest.raises(IntegrityError), transaction.atomic():
        UserFactory(email=second)


def test_different_mailboxes_are_still_allowed():
    UserFactory(email="a.na@example.com")
    UserFactory(email="ana@example.com")


# ==================================================
# Usernames
# ==================================================


@pytest.mark.parametrize("username", ["ana", "ana.ruiz", "_a_", "9.9", "a" * 30])
def test_good_usernames_pass_the_validator_and_the_database(username):
    validate_username(username)
    assert UserFactory(username=username).pk


@pytest.mark.parametrize(
    "username",
    [
        "",
        "ab",
        "a" * 31,
        "Ana",
        "ana ruiz",
        "ana\n",
        ".ana",
        "ana.",
        "a..b",
        "añá",
        "a-b",
    ],
)
def test_bad_usernames_fail_the_validator_and_the_database(username):
    with pytest.raises(ValidationError):
        validate_username(username)
    with pytest.raises((IntegrityError, DataError)), transaction.atomic():
        UserFactory(username=username)


@pytest.mark.parametrize("username", ["admin", "eventra", "demo", "deleted.123"])
def test_reserved_usernames_are_refused(username):
    with pytest.raises(ValidationError, match="taken"):
        validate_username(username)


def test_the_migration_gives_everyone_a_valid_username():
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT conname FROM pg_constraint WHERE conrelid = 'users_user'::regclass"
            " AND contype IN ('u', 'c') AND conname LIKE %s",
            ["%username%"],
        )
        names = [name for (name,) in cursor.fetchall()]
        assert len(names) == 2
        for name in names:
            cursor.execute(
                sql.SQL("ALTER TABLE users_user DROP CONSTRAINT {}").format(
                    sql.Identifier(name)
                )
            )
    people = [
        ("Ana", "Ruiz", "ana.ruiz"),
        ("Ana", "Ruiz", "ana.ruiz1"),
        ("José", "O'Neil-Smith", "jose.oneilsmith"),
        ("محمد", "طاہر", "user.1"),
        ("李", "雷", "user.2"),
        ("Bartholomew", "Fitzgerald-Montgomery", "bartholomew.fitzgeraldmo"),
    ]
    users = [UserFactory(username="", first_name=f, last_name=n) for f, n, _ in people]
    gone = UserFactory(username="", deleted_at=timezone.now())

    fill = importlib.import_module("apps.users.migrations.0006_fill_usernames")
    fill.fill_usernames(apps, SimpleNamespace(connection=connection))

    for user in [*users, gone]:
        user.refresh_from_db()
        assert re.match(USERNAME_PATTERN, user.username)
    assert [user.username for user in users] == [name for *_, name in people]
    assert gone.username == f"deleted.{gone.id.hex[:22]}"
