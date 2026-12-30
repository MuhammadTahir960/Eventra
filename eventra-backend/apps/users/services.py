import logging
import secrets
import uuid
from datetime import datetime, timedelta

import requests
from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.contrib.auth.tokens import default_token_generator
from django.core.cache import cache
from django.db import IntegrityError, models, transaction
from django.template.defaultfilters import pluralize
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework_simplejwt.token_blacklist.models import (
    BlacklistedToken,
    OutstandingToken,
)

from apps.bookings.models import Booking
from apps.common.constants import Roles
from apps.common.exceptions import ConflictError
from apps.common.redis import get_redis_client
from apps.events.constants import UNFINISHED_STATUSES
from apps.events.models import Event
from apps.notifications.constants import (
    REASON_ACCOUNT_DELETED,
    REASON_RESET,
    REASON_SIGN_UP,
    REASON_SIGN_UP_ATTEMPT,
)
from apps.notifications.emails import build_email, greeting_name
from apps.payments.constants import UNFINISHED_REFUND_STATUSES
from apps.payments.models import Refund
from apps.payments.services import unfinished_refunds
from apps.payouts import account_numbers
from apps.payouts.models import OrganizerPayout, PayoutAccount
from apps.payouts.services import (
    AccountNumberTakenError,
    awaiting_payout,
    create_payout_account,
    encrypted_number,
    ensure_account_number_free,
)
from apps.seating.models import SeatHold
from apps.tickets.models import Ticket
from apps.tickets.services import forget_ticket_pdfs

from .constants import DELETED_USERNAME_PREFIX, USERNAME_TAKEN
from .models import CanonicalEmail, User
from .tokens import (
    TOKEN_MAX_AGE_SECONDS,
    generate_password_reset_token,
    generate_verification_token,
    read_password_reset_token,
    verify_token,
)

logger = logging.getLogger(__name__)

WS_TICKET_TTL_SECONDS = 30
_WS_TICKET_KEY_PREFIX = "ws_ticket:"


def _hours(seconds: int) -> str:
    hours = seconds // 3600
    return f"{hours} hour{pluralize(hours)}"


def send_verification_email(user: User) -> None:
    token = generate_verification_token(user.id)
    verification_link = f"{settings.FRONTEND_URL}/verify-email?token={token}"

    build_email(
        user.email,
        "Verify your email to finish signing up",
        pill="Welcome",
        headline="Welcome in.",
        turn="One quick step.",
        paragraphs=[
            "Good to have you! Verify your email address to finish setting up your "
            "account.",
            f"The link works for {_hours(TOKEN_MAX_AGE_SECONDS)}.",
        ],
        button=("Verify your email", verification_link),
        after="Didn't sign up? Ignore this email and nothing happens.",
        reason=REASON_SIGN_UP,
        review_line=False,
    ).send(fail_silently=False)


def _delete_never_activated(user: User) -> None:
    for stale in User.objects.never_activated().select_for_update().filter(pk=user.pk):
        PayoutAccount.objects.filter(organizer=stale).delete()
        stale.delete()


class UsernameTakenError(Exception):
    def __init__(self):
        super().__init__(USERNAME_TAKEN)


def _use_number_once(number_token) -> None:
    ensure_account_number_free(number_token)
    key = f"sign-up-number:{encrypted_number(number_token).hex()}"
    if not cache.add(key, True, account_numbers.MAX_AGE_SECONDS):
        raise AccountNumberTakenError()


def register_user(serializer) -> User | None:
    """Creates the account and returns it, or, when the mailbox already has one,
    emails its owner instead and returns None: the caller answers the same either
    way, so sign-up can't be used to find out who has an account."""
    from .tasks import send_account_exists_email_task, send_verification_email_task

    payout_account = serializer.validated_data.pop("payout_account", None)
    username = serializer.validated_data["username"]
    if User.objects.activated().filter(username=username).exists():
        raise UsernameTakenError()
    if payout_account:
        _use_number_once(payout_account["number_token"])

    for _ in range(2):
        existing = account_for_mailbox(serializer.validated_data["email"])
        if existing and (existing.is_active or existing.is_email_verified):
            make_password(serializer.validated_data["password"])
            break
        try:
            with transaction.atomic():
                if existing:
                    _delete_never_activated(existing)
                User.objects.free_username(username)
                user = serializer.save()
                if payout_account:
                    create_payout_account(organizer=user, **payout_account)
                transaction.on_commit(
                    lambda user_id=str(user.id): send_verification_email_task.delay(
                        user_id
                    ),
                    robust=True,
                )
            return user
        except IntegrityError:
            continue
    if existing is None:
        raise UsernameTakenError()

    # Someone who never verified is likely retrying: give them a fresh link
    task = (
        send_account_exists_email_task
        if existing.is_email_verified
        else send_verification_email_task
    )
    transaction.on_commit(lambda: task.delay(str(existing.id)), robust=True)
    return None


def send_password_reset_email(user: User) -> None:
    token = generate_password_reset_token(user)
    reset_link = f"{settings.FRONTEND_URL}/reset-password?token={token}"

    build_email(
        user.email,
        "Reset your Eventra password",
        headline="Locked out?",
        turn="Easy fix.",
        paragraphs=[
            f"Hi {greeting_name(user)}, we got a request to reset the "
            "password for this account. Use the button to choose a new one.",
            f"The link works for {_hours(settings.PASSWORD_RESET_TIMEOUT)}.",
        ],
        button=("Choose a new password", reset_link),
        after="Not you? Ignore this email. Your password stays the same.",
        reason=REASON_RESET,
        review_line=False,
    ).send(fail_silently=False)


def request_password_reset(email: str) -> None:
    from .tasks import send_password_reset_email_task

    user = User.objects.filter(email__iexact=email.strip(), is_active=True).first()
    if user is None:
        return

    transaction.on_commit(
        lambda: send_password_reset_email_task.delay(str(user.id)), robust=True
    )


def reset_password(token: str, new_password: str) -> bool:
    decoded = read_password_reset_token(token)
    if decoded is None:
        return False
    user_id, check = decoded

    with transaction.atomic():
        try:
            user = User.objects.select_for_update().get(id=user_id)
        except User.DoesNotExist:
            return False

        if not default_token_generator.check_token(user, check):
            return False

        _set_password(user, new_password)
        return True


def _set_password(user: User, new_password: str) -> None:
    user.set_password(new_password)
    user.save(update_fields=["password", "last_updated"])
    _sign_out_everywhere(user)


def _sign_out_everywhere(user: User) -> None:
    BlacklistedToken.objects.bulk_create(
        [
            BlacklistedToken(token=outstanding)
            for outstanding in OutstandingToken.objects.filter(user=user)
        ],
        ignore_conflicts=True,
    )


def verify_user_email(token: str) -> tuple[User, bool] | None:
    """(user, newly_verified), or None for a bad, expired or orphaned token."""
    user_id = verify_token(token)
    if user_id is None:
        return None

    with transaction.atomic():
        try:
            user = User.objects.select_for_update().get(id=user_id)
        except User.DoesNotExist:
            return None
        # a link sent before the account was deleted must not bring it back
        if user.deleted_at is not None:
            return None

        if user.is_email_verified:
            return user, False

        user.is_active = True
        user.is_email_verified = True
        user.save(update_fields=["is_active", "is_email_verified", "last_updated"])
        return user, True


def issue_ws_ticket(user: User) -> tuple[str, datetime]:
    ticket = secrets.token_urlsafe(32)
    expires_at = timezone.now() + timedelta(seconds=WS_TICKET_TTL_SECONDS)

    client = get_redis_client()
    client.set(
        f"{_WS_TICKET_KEY_PREFIX}{ticket}",
        str(user.id),
        ex=WS_TICKET_TTL_SECONDS,
    )
    return ticket, expires_at


def validate_and_consume_ws_ticket(ticket: str) -> uuid.UUID | None:
    # GETDEL: the ticket is gone the moment it's read, so it can't be replayed
    if not ticket:
        return None

    client = get_redis_client()
    raw_user_id = client.getdel(f"{_WS_TICKET_KEY_PREFIX}{ticket}")
    if raw_user_id is None:
        return None

    try:
        return uuid.UUID(raw_user_id.decode("utf-8"))
    except (ValueError, AttributeError, TypeError):
        return None


class IncorrectPasswordError(Exception):
    pass


def change_password(user: User, current_password: str, new_password: str) -> None:
    with transaction.atomic():
        user.refresh_from_db(from_queryset=User.objects.select_for_update(no_key=True))
        if not user.check_password(current_password):
            raise IncorrectPasswordError()
        _set_password(user, new_password)


class AccountDeletionBlockedError(ConflictError):
    def __init__(self, reasons: list[str]):
        self.reasons = reasons
        super().__init__("Your account can't be deleted yet.")

    def extra(self) -> dict:
        return {"reasons": self.reasons}


def account_deletion_blockers(user: User) -> list[str]:
    reasons = []
    bookings = Booking.objects.filter(user=user)
    if bookings.filter(
        status=Booking.Status.CONFIRMED,
        tickets__event_seat__event__status__in=UNFINISHED_STATUSES,
    ).exists():
        reasons.append(
            "You have tickets for events that haven't happened yet. "
            "You can delete your account once they have passed."
        )
    if bookings.filter(status=Booking.Status.PENDING).exists():
        reasons.append(
            "You have a checkout in progress. Finish it, or wait a few minutes "
            "for it to expire."
        )
    if (
        Refund.objects.filter(
            booking__user=user, status__in=UNFINISHED_REFUND_STATUSES
        ).exists()
        or Booking.objects.unrefunded().filter(user=user).exists()
    ):
        reasons.append("A refund to you is still being processed.")

    events = Event.all_objects.filter(organizer=user)
    sold = Booking.objects.confirmed_for(models.OuterRef("pk"))
    unfinished = events.filter(status__in=UNFINISHED_STATUSES).exclude(
        models.Q(status=Event.Status.REJECTED) & ~models.Exists(sold)
    )
    if unfinished.exists():
        reasons.append(
            "You have events that are on sale, in review, or sent back with "
            "buyers. Cancel them, or wait until they have finished and been "
            "paid out."
        )
    if (
        awaiting_payout(events).exists()
        or OrganizerPayout.objects.filter(event__in=events)
        .exclude(status=OrganizerPayout.Status.SETTLED)
        .exists()
    ):
        reasons.append("You have completed events that haven't been paid out yet.")
    cancelled = events.filter(status=Event.Status.CANCELLED)
    if (
        Booking.objects.unrefunded()
        .filter(tickets__event_seat__event__organizer=user)
        .exists()
        or unfinished_refunds(cancelled).exists()
    ):
        reasons.append("Refunds for a cancelled event of yours are still in progress.")

    if (
        user.role == Roles.ADMIN
        and not User.objects.filter(role=Roles.ADMIN, is_active=True)
        .exclude(pk=user.pk)
        .exists()
    ):
        reasons.append("You're the only admin. Make someone else an admin first.")
    return reasons


def delete_account(user: User, password: str) -> None:
    """Wipes personal data and signs the user out everywhere; money records stay."""
    with transaction.atomic():
        locked = User.objects.select_for_update(no_key=True)
        if user.role == Roles.ADMIN:
            list(locked.filter(role=Roles.ADMIN, is_active=True).order_by("id"))
        user = locked.get(pk=user.pk)
        if not user.check_password(password):
            raise IncorrectPasswordError()

        SeatHold.objects.filter(user=user).update(
            expires_at=timezone.now() - timedelta(seconds=1)
        )
        reasons = account_deletion_blockers(user)
        if reasons:
            raise AccountDeletionBlockedError(reasons)

        original_email, first_name = user.email, user.first_name
        user.email = f"deleted-{user.id}@deleted.eventra.invalid"
        user.username = f"{DELETED_USERNAME_PREFIX}{user.id.hex[:22]}"
        user.first_name, user.last_name, user.gender = "Deleted", "user", ""
        PayoutAccount.objects.filter(organizer=user).update(
            holder_name="Deleted user", updated_at=timezone.now()
        )
        tickets = Ticket.objects.filter(booking__user=user)
        transaction.on_commit(lambda: forget_ticket_pdfs(tickets), robust=True)
        user.set_unusable_password()
        user.is_active = False
        user.is_email_verified = False
        user.deleted_at = timezone.now()
        user.save()

        _sign_out_everywhere(user)

        from .tasks import send_account_deleted_email_task

        transaction.on_commit(
            lambda: send_account_deleted_email_task.delay(original_email, first_name),
            robust=True,
        )


def send_account_exists_email(user: User) -> None:
    build_email(
        user.email,
        "You already have an Eventra account",
        headline="Good news:",
        turn="you're already in.",
        paragraphs=[
            f"Hi {greeting_name(user)}, someone tried to sign up with this "
            "email address, but it already has an Eventra account. Sign in, or reset "
            "your password if it slipped your mind."
        ],
        button=("Sign in", f"{settings.FRONTEND_URL}/login"),
        link=("Reset your password", f"{settings.FRONTEND_URL}/forgot-password"),
        after="Not you? Ignore this email. Your account hasn't changed.",
        reason=REASON_SIGN_UP_ATTEMPT,
        review_line=False,
    ).send(fail_silently=False)


def send_account_deleted_email(email: str, first_name: str) -> None:
    build_email(
        email,
        "Your Eventra account has been deleted",
        pill="Account closed",
        headline="Sorry to see you go",
        paragraphs=[
            f"Hi {first_name or email}, your Eventra account has been deleted and "
            "your personal details have been removed. Records of past payments are "
            "kept.",
            "If you ever want back in, sign up again with this email address. "
            "We'll keep the lights on.",
        ],
        reason=REASON_ACCOUNT_DELETED,
        account_link=False,
        review_line=False,
    ).send(fail_silently=False)


def flush_expired_tokens() -> int:
    deleted, _ = OutstandingToken.objects.filter(expires_at__lt=timezone.now()).delete()
    return deleted


def account_for_mailbox(email: str) -> User | None:
    mailbox = CanonicalEmail(models.Value(email.strip()))
    return (
        User.objects.annotate(canonical=CanonicalEmail("email"))
        .filter(canonical=mailbox)
        .first()
    )


_TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


def ensure_human(token) -> None:
    if not verify_turnstile(token):
        raise ValidationError(
            {"captcha_token": ["Please confirm you're human, then try again."]}
        )


def verify_turnstile(token) -> bool:
    if not isinstance(token, str) or not token or len(token) > 2048:
        return False
    try:
        response = requests.post(
            _TURNSTILE_VERIFY_URL,
            data={"secret": settings.TURNSTILE_SECRET_KEY, "response": token},
            timeout=5,
        )
        result = response.json() if response.ok else None
    except (requests.RequestException, ValueError):
        logger.exception("Turnstile verification failed")
        return False
    if not isinstance(result, dict) or result.get("success") is not True:
        return False
    expected = settings.TURNSTILE_HOSTNAME
    return not expected or result.get("hostname") == expected
