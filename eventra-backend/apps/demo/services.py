import logging
import secrets
import time

from celery import current_app
from django.apps import apps
from django.conf import settings
from django.contrib.auth.models import Group, Permission
from django.contrib.contenttypes.models import ContentType
from django.core.cache import cache
from django.core.files.storage import default_storage
from django.core.management.color import no_style
from django.db import IntegrityError, OperationalError, connection, transaction
from django.utils import timezone
from rest_framework_simplejwt.token_blacklist.models import (
    BlacklistedToken,
    OutstandingToken,
)

from apps.common.constants import DEMO_EMAIL_DOMAIN, Roles
from apps.common.redis import get_redis_client
from apps.events.models import Event
from apps.payouts.models import PayoutAccount
from apps.seating.services import seat_list_keys
from apps.sports.models import League, Team
from apps.users.models import User
from apps.venues.models import Venue

from .constants import (
    FIRST_NAMES,
    LAST_NAMES,
    PAYOUT_PROVIDER,
    RESET_LOCK_ATTEMPTS,
    RESET_LOCK_PAUSE_SECONDS,
    UPLOAD_MIN_AGE,
)
from .sample_data import (
    add_event,
    buy_tickets,
    give_payout_account,
    load_sample_data,
    moderator,
    read_sample_data,
)

logger = logging.getLogger(__name__)


def create_demo_account(role: str) -> User:
    user = _create_demo_user(role)
    try:
        with transaction.atomic():
            _STARTERS[role](user, read_sample_data())
    except Exception:
        logger.warning("No starter data for a demo %s", role, exc_info=True)
    return user


def _create_demo_user(role: str) -> User:
    while True:
        first_name, gender = secrets.choice(FIRST_NAMES)
        last_name = secrets.choice(LAST_NAMES)
        number = 100 + secrets.randbelow(900)
        username = f"{first_name}.{last_name}{number}".lower()
        if User.objects.filter(username=username).exists():
            continue
        try:
            with transaction.atomic():
                user = User.objects.create_user(
                    email=f"{username}{DEMO_EMAIL_DOMAIN}",
                    username=username,
                    first_name=first_name,
                    last_name=last_name,
                    gender=gender,
                    role=role,
                    is_active=True,
                    is_email_verified=True,
                    is_demo=True,
                )
                if role == Roles.ORGANIZER:
                    give_payout_account(
                        organizer=user,
                        method=PayoutAccount.Method.WALLET,
                        provider=PAYOUT_PROVIDER,
                    )
            return user
        except IntegrityError:
            if not User.objects.filter(username=username).exists():
                raise


def _attendee_starter(user: User, data: dict) -> None:
    for title, sections, count in data["starters"]["attendee"]:
        event = Event.objects.filter(title=title, organizer__is_demo=False).earliest(
            "created_at"
        )
        buy_tickets(user, event, secrets.choice(sections), count)


def _organizer_starter(user: User, data: dict) -> None:
    for spec in data["starters"]["organizer"]:
        add_event(spec, organizer=user, actor=moderator(data))


def _admin_starter(user: User, data: dict) -> None:
    waiting = Event.objects.filter(
        status=Event.Status.PENDING_APPROVAL, start_datetime__gt=timezone.now()
    ).count()
    specs = data["starters"]["admin"]
    for spec in specs[: max(0, len(specs) - waiting)]:
        organizer = User.objects.get(username=spec["organizer"])
        add_event(spec, organizer=organizer, actor=moderator(data))


_STARTERS = {
    Roles.ATTENDEE: _attendee_starter,
    Roles.ORGANIZER: _organizer_starter,
    Roles.ADMIN: _admin_starter,
}


class DemoResetRefusedError(Exception):
    def __init__(self):
        super().__init__("DEMO_NIGHTLY_RESET is off, so nothing was deleted.")


def reset_demo() -> None:
    """Deletes everything except the superusers and loads the sample data again."""
    from .tasks import delete_unused_uploads

    if not settings.DEMO_NIGHTLY_RESET:
        raise DemoResetRefusedError
    data = read_sample_data()
    with transaction.atomic():
        tables = _tables_to_empty()
        _lock_tables(tables)
        owners = list(User.objects.filter(is_superuser=True))
        tokens = list(OutstandingToken.objects.filter(user__in=owners))
        signed_out = list(BlacklistedToken.objects.filter(token__in=tokens))
        connection.ops.execute_sql_flush(connection.ops.sql_flush(no_style(), tables))
        User.objects.bulk_create(owners)
        OutstandingToken.objects.bulk_create(tokens)
        BlacklistedToken.objects.bulk_create(signed_out)
        transaction.on_commit(_forget_old_data, robust=True)
        load_sample_data(data)
        transaction.on_commit(delete_unused_uploads.delay, robust=True)


def _tables_to_empty() -> list[str]:
    kept = {ContentType, Permission, Group, Group.permissions.through}
    return [
        model._meta.db_table
        for model in apps.get_models(include_auto_created=True)
        if model not in kept and model._meta.managed and not model._meta.proxy
    ]


def _lock_tables(tables: list[str]) -> None:
    names = ", ".join(connection.ops.quote_name(table) for table in tables)
    for attempt in range(1, RESET_LOCK_ATTEMPTS + 1):
        try:
            with transaction.atomic(), connection.cursor() as cursor:
                cursor.execute(f"LOCK TABLE {names} IN ACCESS EXCLUSIVE MODE NOWAIT")
            return
        except OperationalError:
            if attempt == RESET_LOCK_ATTEMPTS:
                raise
            time.sleep(RESET_LOCK_PAUSE_SECONDS)


def _forget_old_data() -> None:
    cache.delete_pattern("*")
    client = get_redis_client()
    for pattern in seat_list_keys("*"):
        for key in client.scan_iter(pattern, count=1000):
            client.delete(key)
    current_app.control.purge()


_UPLOAD_FIELDS = (
    (Event, "photo"),
    (Event, "photo_small"),
    (Venue, "photo"),
    (Venue, "photo_small"),
    (League, "logo"),
    (Team, "logo"),
)


def delete_unused_uploads() -> int:
    used, folders = set(), set()
    for model, field in _UPLOAD_FIELDS:
        folders.add(model._meta.get_field(field).upload_to)
        used.update(model._base_manager.values_list(field, flat=True))
    newest = timezone.now() - UPLOAD_MIN_AGE
    deleted = 0
    for folder in sorted(folders):
        try:
            _, names = default_storage.listdir(folder)
        except FileNotFoundError:
            continue
        for name in names:
            path = f"{folder}{name}"
            if path in used or default_storage.get_modified_time(path) > newest:
                continue
            default_storage.delete(path)
            deleted += 1
    return deleted
