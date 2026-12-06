from collections import defaultdict
from datetime import datetime, time, timedelta
from decimal import Decimal

from django.contrib.postgres.aggregates import ArrayAgg
from django.db.models import (
    Count,
    Exists,
    Max,
    OuterRef,
    Q,
    QuerySet,
    Sum,
)
from django.db.models.functions import TruncDate
from django.utils import timezone

from apps.audit.models import AuditEntry
from apps.bookings.models import Booking
from apps.common.constants import ZERO, Roles
from apps.events.constants import SCHEDULABLE_STATUSES
from apps.events.models import Event
from apps.events.services import event_locations, pending_events
from apps.payments.models import Refund
from apps.payments.services import exhausted_refunds
from apps.payouts.models import OrganizerPayout
from apps.payouts.services import (
    awaiting_payout,
    event_payout,
    eventra_keeps_all,
    payout_state,
    split_gross_revenue,
    with_payout_window,
    with_sales,
)
from apps.tickets.models import Ticket
from apps.tickets.services import door_opens_at
from apps.users.models import User
from apps.venues.constants import COUNTRY_CURRENCIES
from apps.venues.models import VenueRequest

from .constants import (
    LATEST_SALES_LIMIT,
    RECENT_ACTIONS_LIMIT,
    RECENT_DAYS,
    REVIEW_URGENT,
    STARTING_SOON,
    UPCOMING_LIMIT,
)


def money(value: Decimal) -> str:
    return f"{value:.2f}"


def event_money(event: Event, now) -> dict:
    state = payout_state(event, now)
    kept = event.kept_amount
    payout = event_payout(event)
    if payout is not None:
        settled = state == OrganizerPayout.Status.SETTLED
        return {
            "fee": payout.platform_fee,
            "share": payout.net_amount,
            "fee_final": True,
            "bucket": "paid_out" if settled else "ready",
        }
    if state == "eventra":
        return {
            "fee": kept,
            "share": ZERO,
            "fee_final": event.status == Event.Status.COMPLETED,
            "bucket": None,
        }
    _, fee, share = split_gross_revenue(kept)
    return {
        "fee": fee,
        "share": share,
        "fee_final": False,
        "bucket": "ready" if state == "ready" else "held",
    }


def money_by_currency(events: QuerySet, *, eventra_cut: bool) -> list[dict]:
    sold = Ticket.objects.paid().filter(event_seat__event=OuterRef("pk"))
    rows = defaultdict(
        lambda: {
            "gross": ZERO,
            "refunded": ZERO,
            "share": ZERO,
            "paid_out": ZERO,
            "ready": ZERO,
            "held": ZERO,
            "earned": ZERO,
            "to_come": ZERO,
            "tickets": 0,
        }
    )
    now = timezone.now()
    events = with_sales(events.filter(Exists(sold))).select_related(
        "venue", "organizer", "payee_partner", "payout"
    )
    for event in events:
        row = rows[event.currency]
        state = event_money(event, now)
        row["gross"] += event.gross
        row["refunded"] += event.refunded
        row["tickets"] += event.sold
        row["share"] += state["share"]
        row["earned" if state["fee_final"] else "to_come"] += state["fee"]
        if state["bucket"]:
            row[state["bucket"]] += state["share"]
    cut = () if eventra_cut else ("earned", "to_come")
    return [
        {
            "currency": currency,
            "tickets": row.pop("tickets"),
            **{key: money(value) for key, value in row.items() if key not in cut},
        }
        for currency, row in sorted(rows.items())
    ]


_ATTENDABLE = Q(
    booking__status=Booking.Status.CONFIRMED,
    event_seat__event__status=Event.Status.COMPLETED,
)


def ticket_totals(tickets: QuerySet) -> dict:
    totals = tickets.aggregate(
        sold=Count("id"),
        free=Count("id", filter=Q(price=0)),
        events=Count("event_seat__event", distinct=True),
        attended=Count("id", filter=_ATTENDABLE & Q(status=Ticket.Status.USED)),
        attendable=Count("id", filter=_ATTENDABLE),
    )
    attendable = totals.pop("attendable")
    totals["attended_percent"] = (
        round(totals["attended"] * 100 / attendable) if attendable else None
    )
    return totals


def daily_ticket_counts(tickets: QuerySet) -> list[dict]:
    first_day = timezone.localdate() - timedelta(days=RECENT_DAYS - 1)
    since = timezone.make_aware(datetime.combine(first_day, time.min))
    counts = dict(
        tickets.filter(booking__created_at__gte=since)
        .annotate(day=TruncDate("booking__created_at"))
        .order_by()
        .values("day")
        .annotate(total=Count("id"))
        .values_list("day", "total")
    )
    days = (first_day + timedelta(days=offset) for offset in range(RECENT_DAYS))
    return [{"date": day, "tickets": counts.get(day, 0)} for day in days]


def _sold_counts(event) -> dict:
    return {"tickets_sold": event.sold, "capacity": event.capacity}


def _event_brief(event) -> dict:
    return {
        "id": event.id,
        "title": event.title,
        "start_datetime": event.start_datetime,
        "time_zone": event.time_zone,
        "venue_name": event.venue.name if event.venue_id else "",
        "city": event.venue.city if event.venue_id else "",
    }


def upcoming_events(events: QuerySet) -> list[dict]:
    upcoming = (
        with_sales(
            events.filter(
                status__in=SCHEDULABLE_STATUSES, start_datetime__gt=timezone.now()
            )
        )
        .select_related("venue", "payee_partner", "league")
        .order_by("start_datetime", "id")[:UPCOMING_LIMIT]
    )
    return [
        {
            **_event_brief(event),
            **_sold_counts(event),
            "status": event.status,
            "door_opens_at": door_opens_at(event),
            "league": event.league.name if event.league_id else "",
            "payee": event.payee_partner.name if event.payee_partner_id else "",
            "is_free": event.sold > 0 and event.gross == 0,
        }
        for event in upcoming
    ]


def latest_sales(tickets: QuerySet) -> list[dict]:
    event = "event_seat__event"
    rows = (
        tickets.held()
        .order_by()
        .values("booking_id", "booking__created_at", event, f"{event}__title")
        .annotate(
            tickets=Count("id"),
            amount=Sum("price"),
            tiers=ArrayAgg("event_seat__ticket_tier__name", distinct=True),
            country=Max(f"{event}__venue__country"),
        )
        .order_by("-booking__created_at", "booking_id")[:LATEST_SALES_LIMIT]
    )
    return [
        {
            "booking_id": row["booking_id"],
            "bought_at": row["booking__created_at"],
            "event_id": row[event],
            "event_title": row[f"{event}__title"],
            "tickets": row["tickets"],
            "tiers": sorted(row["tiers"]),
            "amount": money(row["amount"]),
            "currency": COUNTRY_CURRENCIES.get(row["country"]),
        }
        for row in rows
    ]


def payee_name(event: Event) -> str:
    if event.payee_partner_id:
        return event.payee_partner.name
    return "" if eventra_keeps_all(event) else event.organizer.full_name


def completed_events(events: QuerySet) -> QuerySet:
    return (
        with_sales(events.filter(status=Event.Status.COMPLETED))
        .select_related("venue", "organizer", "payee_partner", "payout")
        .order_by("-completed_at", "-id")
    )


def organizer_dashboard(user: User) -> dict:
    now = timezone.now()
    events = Event.all_objects.filter(organizer=user)
    live = Event.objects.filter(organizer=user).select_related("venue")
    tickets = Ticket.objects.paid().filter(event_seat__event__organizer=user)
    soon = with_sales(
        live.filter(
            status=Event.Status.APPROVED,
            start_datetime__gt=now,
            start_datetime__lte=now + STARTING_SOON,
        )
    ).order_by("start_datetime")
    return {
        "attention": {
            "sent_back": live.filter(status=Event.Status.REJECTED).count(),
            "starting_soon": [
                {
                    **_event_brief(event),
                    **_sold_counts(event),
                    "door_opens_at": door_opens_at(event),
                }
                for event in soon
            ],
            "payouts_ready": _ready_by_currency(events, now),
        },
        "tickets": ticket_totals(tickets),
        "money": money_by_currency(events, eventra_cut=False),
        "latest_sales": latest_sales(tickets),
        "upcoming": upcoming_events(live),
        "daily_tickets": daily_ticket_counts(tickets),
        "locations": event_locations(events.filter(status=Event.Status.COMPLETED)),
    }


def _failed_refunds() -> list[dict]:
    event = "items__ticket__event_seat__event"
    groups = (
        exhausted_refunds()
        .order_by()
        .values(event, f"{event}__title", f"{event}__venue__country")
        .annotate(refunds=Count("id", distinct=True), amount=Sum("items__amount"))
    )
    return [
        {
            "event_id": group[event],
            "title": group[f"{event}__title"],
            "refunds": group["refunds"],
            "amount": money(group["amount"] or ZERO),
            "currency": COUNTRY_CURRENCIES.get(group[f"{event}__venue__country"]),
        }
        for group in groups
    ]


def _ready_by_currency(events: QuerySet, now) -> list[dict]:
    totals = defaultdict(lambda: {"payouts": 0, "amount": ZERO})
    for event in awaiting_payout(with_payout_window(events, is_open=True, now=now)):
        total = totals[event.currency]
        total["payouts"] += 1
        total["amount"] += split_gross_revenue(event.gross_revenue)[2]
    return [
        {
            "currency": currency,
            "payouts": total["payouts"],
            "amount": money(total["amount"]),
        }
        for currency, total in sorted(totals.items())
    ]


def admin_dashboard() -> dict:
    now = timezone.now()
    recent = now - timedelta(days=RECENT_DAYS)
    review = pending_events().select_related("venue")
    open_requests = VenueRequest.objects.filter(status=VenueRequest.Status.PENDING)
    people = User.objects.filter(is_active=True, deleted_at__isnull=True)
    eventra_events = Event.objects.filter(organizer__role=Roles.ADMIN).select_related(
        "venue"
    )
    tickets = Ticket.objects.paid()
    return {
        "attention": {
            "in_review": review.count(),
            "oldest_in_review": review.values_list("created_at", flat=True).first(),
            "review_urgent": [
                _event_brief(event)
                for event in review.filter(start_datetime__lte=now + REVIEW_URGENT)
            ],
            "failed_refunds": _failed_refunds(),
            "payouts_ready": _ready_by_currency(Event.all_objects.all(), now),
            "payment_problems": Refund.objects.filter(
                reason=Refund.Reason.UNAVAILABLE, created_at__gte=recent
            ).count(),
            "venue_requests": open_requests.count(),
            "oldest_venue_request": open_requests.values_list(
                "created_at", flat=True
            ).first(),
        },
        "tickets": ticket_totals(tickets),
        "events_by_status": dict(
            Event.objects.order_by()
            .values("status")
            .annotate(total=Count("id"))
            .values_list("status", "total")
        ),
        "users_by_role": dict(
            people.order_by()
            .values("role")
            .annotate(total=Count("id"))
            .values_list("role", "total")
        ),
        "joined_recently": people.filter(created_at__gte=recent).count(),
        "money": money_by_currency(Event.all_objects.all(), eventra_cut=True),
        "upcoming": upcoming_events(eventra_events),
        "daily_tickets": daily_ticket_counts(tickets),
        "recent_actions": AuditEntry.objects.select_related("actor", "person")[
            :RECENT_ACTIONS_LIMIT
        ],
        "locations": event_locations(
            Event.all_objects.filter(status=Event.Status.COMPLETED)
        ),
    }
