import json
import logging
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

import stripe
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.bookings.models import Booking
from apps.bookings.services import checkout_booking, create_booking_from_hold
from apps.categories.models import Category
from apps.common.rate_limit import is_rate_limited
from apps.events.constants import COMPLETE_PAST_EVENTS_BUFFER_HOURS
from apps.events.models import Event, TicketTier
from apps.events.services import (
    approve_event,
    cancel_event,
    postpone_event,
    reject_event,
)
from apps.payments.services import confirm_payment_from_webhook
from apps.payouts import account_numbers
from apps.payouts.models import Partner
from apps.payouts.services import create_payout_account
from apps.seating.services import create_event_seats, hold_any_places
from apps.sports.models import League, Sport, Team
from apps.users.models import User
from apps.venues.layouts import validate_layout
from apps.venues.models import Venue, VenueLayout

from .constants import BOOKED_BEFORE_START, DAYS_AHEAD_WHILE_SELLING, SAMPLE_CARD

logger = logging.getLogger(__name__)


def read_sample_data() -> dict:
    return json.loads((settings.BASE_DIR / settings.DEMO_DATA_FILE).read_text())


def moderator(data: dict) -> User:
    return User.objects.get(username=data["moderator"])


def load_sample_data(data: dict) -> None:
    for spec in data["categories"]:
        Category.objects.create(**spec)
    for spec in data["users"]:
        _add_user(**spec)
    for spec in data["venues"]:
        _add_venue(**spec)
    for spec in data["sports"]:
        sport = Sport.objects.create(name=spec["name"])
        for name in spec["leagues"]:
            League.objects.create(sport=sport, name=name)
        for name in spec["teams"]:
            Team.objects.create(sport=sport, name=name)
    for spec in data["partners"]:
        partner = Partner.objects.create(name=spec["name"])
        give_payout_account(partner=partner, **spec["payout_account"])
    for spec in data["events"]:
        organizer = User.objects.get(username=spec["organizer"])
        add_event(spec, organizer=organizer, actor=moderator(data))


def give_payout_account(*, organizer=None, partner=None, **fields) -> None:
    create_payout_account(
        number_token=account_numbers.issue()["token"],
        organizer=organizer,
        partner=partner,
        holder_name=organizer.full_name if organizer else partner.name,
        **fields,
    )


def _add_user(*, payout_account=None, **fields) -> None:
    user = User.objects.create_user(is_active=True, is_email_verified=True, **fields)
    if payout_account:
        give_payout_account(organizer=user, **payout_account)


def _add_venue(*, venue: dict, layouts: list[dict]) -> None:
    venue = Venue.objects.create(**venue)
    for spec in layouts:
        VenueLayout.objects.create(
            venue=venue,
            name=spec["name"],
            layout=validate_layout(spec["layout"], capacity=venue.capacity),
        )


def _local_start(venue: Venue, days: int, hour: int) -> datetime:
    day = timezone.now().date() + timedelta(days=days)
    return datetime.combine(day, time(hour), tzinfo=ZoneInfo(venue.time_zone))


def _match_fields(spec: dict) -> dict:
    if "home_team" not in spec:
        return {"event_type": Event.EventType.GENERAL}
    return {
        "event_type": Event.EventType.SPORTS_MATCH,
        "league": League.objects.get(name=spec["league"]),
        "home_team": Team.objects.get(name=spec["home_team"]),
        "away_team": Team.objects.get(name=spec["away_team"]),
        "payee_partner": Partner.objects.get(name=spec["partner"]),
    }


@transaction.atomic
def add_event(spec: dict, *, organizer: User, actor: User) -> Event:
    from .tasks import sell_sample_tickets

    venue = Venue.objects.get(name=spec["venue"])
    layout = venue.layouts.first()
    days = spec["start_in_days"]
    over = spec["status"] == Event.Status.COMPLETED
    start = _local_start(
        venue, DAYS_AHEAD_WHILE_SELLING if over else days, spec["start_hour"]
    )
    event = Event.objects.create(
        organizer=organizer,
        title=spec["title"],
        description=spec["description"],
        category=Category.objects.get(name=spec["category"]),
        venue=venue,
        start_datetime=start,
        end_datetime=start + timedelta(hours=spec["hours"]),
        layout_snapshot=layout.snapshot(),
        photo=spec.get("photo", ""),
        photo_small=spec.get("photo_small", ""),
        **_match_fields(spec),
    )
    section_tiers = {}
    for name, (price, sections) in spec["tiers"].items():
        tier = TicketTier.objects.create(event=event, name=name, price=price)
        section_tiers.update(dict.fromkeys(sections, tier.id))
    create_event_seats(event, section_tiers)

    if spec["status"] == Event.Status.REJECTED:
        reject_event(event, spec["reason"], actor=actor)
    elif spec["status"] != Event.Status.PENDING_APPROVAL:
        approve_event(event, actor=actor)
    if spec["status"] == Event.Status.CANCELLED:
        cancel_event(event, actor=organizer)
    if later := spec.get("postponed_by_days"):
        move = timedelta(days=later)
        postpone_event(event, start + move, event.end_datetime + move, actor=organizer)

    sales = spec.get("sales", [])
    if sales or over:
        transaction.on_commit(
            lambda: sell_sample_tickets.delay(
                str(event.id), sales, DAYS_AHEAD_WHILE_SELLING - days if over else 0
            ),
            robust=True,
        )
    return event


def buy_tickets(user: User, event: Event, section: str, count: int) -> None:
    with transaction.atomic():
        hold_id, _, _ = hold_any_places(
            event=event, section=section, quantity=count, user=user
        )
        booking, _ = create_booking_from_hold(hold_id, user)
    payment = checkout_booking(booking)
    if payment is None:
        return
    intent = stripe.PaymentIntent.confirm(
        payment.stripe_payment_intent_id, payment_method=SAMPLE_CARD
    )
    confirm_payment_from_webhook(
        intent.id, amount_received=intent.amount_received, currency=intent.currency
    )


def sell_tickets(event_id, sales: list, days_back: int) -> None:
    event = Event.objects.select_related("venue").filter(id=event_id).first()
    if event is None:
        return
    try:
        for username, section, count in sales:
            buy_tickets(User.objects.get(username=username), event, section, count)
    except Exception:
        if not is_rate_limited(key="sample-sales-error", limit=1, window_seconds=3600):
            logger.exception("Sample ticket sales for event %s stopped", event_id)
    if days_back:
        _move_to_the_past(event, timedelta(days=days_back))


@transaction.atomic
def _move_to_the_past(event: Event, by: timedelta) -> None:
    start, end = event.start_datetime - by, event.end_datetime - by
    Event.objects.filter(pk=event.pk, status=Event.Status.APPROVED).update(
        start_datetime=start,
        end_datetime=end,
        status=Event.Status.COMPLETED,
        completed_at=end + timedelta(hours=COMPLETE_PAST_EVENTS_BUFFER_HOURS),
        updated_at=timezone.now(),
    )
    Booking.objects.filter(tickets__event_seat__event=event).update(
        created_at=start - BOOKED_BEFORE_START, updated_at=timezone.now()
    )
