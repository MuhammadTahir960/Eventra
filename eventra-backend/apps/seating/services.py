import uuid
from datetime import timedelta

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import IntegrityError, OperationalError, transaction
from django.db.models import Q
from django.template.defaultfilters import pluralize
from django.utils import timezone
from psycopg import errors as pg_errors
from rest_framework.renderers import JSONRenderer

from apps.common.exceptions import ConflictError, InvalidRequestError
from apps.common.redis import get_redis_client
from apps.events.models import Event
from apps.tickets.models import Ticket
from apps.venues.layouts import seat_specs, sections

from .constants import (
    HOLD_DURATION_MINUTES,
    MAX_ACTIVE_SEATS_PER_USER,
    MAX_SEATS_PER_HOLD,
    SEAT_LIST_CACHE_TTL_SECONDS,
)
from .models import EventSeat, SeatHold
from .serializers import SEAT_FIELDS, seat_rows_json, seats_json


class SeatsAlreadyCreatedError(ConflictError):
    pass


class InvalidSeatPlanError(InvalidRequestError):
    pass


class UncoveredSectionsError(InvalidRequestError):
    def __init__(self, sections: list[str]):
        self.sections = sections
        super().__init__(
            "Give these sections a tier or close them: " + ", ".join(sections)
        )

    def extra(self) -> dict:
        return {"sections": self.sections}


class EventNotHoldableError(ConflictError):
    pass


class EmptySeatSelectionError(InvalidRequestError):
    pass


class TooManySeatsError(InvalidRequestError):
    def __init__(self, requested: int):
        self.requested = requested
        super().__init__(
            f"A single hold request can cover at most {MAX_SEATS_PER_HOLD} seats "
            f"(requested {requested})."
        )


class TicketLimitReachedError(ConflictError):
    def __init__(self, limit):
        super().__init__(
            f"You can have at most {limit} ticket{pluralize(limit)} for this event."
        )


class TooManyActiveSeatsError(ConflictError):
    def __init__(self):
        super().__init__(
            f"You can have at most {MAX_ACTIVE_SEATS_PER_USER} seats reserved at once. "
            "Complete or wait out your current reservation first."
        )


class SeatsNotFoundError(InvalidRequestError):
    def __init__(self, seat_ids: list):
        self.seat_ids = seat_ids
        super().__init__(
            "Unknown seat ids for this event: " + ", ".join(str(s) for s in seat_ids)
        )

    def extra(self) -> dict:
        return {"seat_ids": self.seat_ids}


class SeatsUnavailableError(ConflictError):
    def __init__(self, seat_ids: list):
        self.seat_ids = seat_ids
        super().__init__(
            "Seats already held or booked: " + ", ".join(str(s) for s in seat_ids)
        )

    def extra(self) -> dict:
        return {"seat_ids": self.seat_ids}


class SeatLockConflictError(ConflictError):
    pass


class NotEnoughStandingSpotsError(ConflictError):
    pass


class UnknownStandingAreaError(InvalidRequestError):
    pass


def create_event_seats(
    event: Event,
    section_tiers: dict[str, uuid.UUID],
    closed_sections: frozenset[str] = frozenset(),
    closed_seats: frozenset[tuple[str, str, int]] = frozenset(),
) -> list[EventSeat]:
    if event.has_seats:
        raise SeatsAlreadyCreatedError(
            "Seats have already been created for this event."
        )

    names = {s["name"] for s in sections(event.layout_snapshot)}
    closed = set(closed_sections)
    if unknown := sorted((set(section_tiers) | closed) - names):
        raise InvalidSeatPlanError(f"This seat map has no section {unknown[0]}.")
    if both := sorted(set(section_tiers) & closed):
        raise InvalidSeatPlanError(f"{both[0]} is closed, so it can't have a tier.")
    if uncovered := sorted(names - set(section_tiers) - closed):
        raise UncoveredSectionsError(uncovered)
    if not section_tiers:
        raise InvalidSeatPlanError("Leave at least one section open.")
    tiers = {
        tier.id: tier
        for tier in event.ticket_tiers.filter(id__in=set(section_tiers.values()))
    }
    if len(tiers) != len(set(section_tiers.values())):
        raise InvalidSeatPlanError("Every tier must be one of this event's tiers.")
    tier_by_section = {name: tiers[tier_id] for name, tier_id in section_tiers.items()}

    seats_to_create = [
        EventSeat(
            event=event,
            section=section,
            row_label=row_label,
            seat_number=seat_number,
            standing=standing,
            ticket_tier=tier_by_section[section],
            status=(
                EventSeat.Status.CLOSED
                if (section, row_label, seat_number) in closed_seats
                else EventSeat.Status.AVAILABLE
            ),
        )
        for section, row_label, seat_number, standing in seat_specs(
            event.layout_snapshot, closed
        )
    ]
    numbered = {
        (seat.section, seat.row_label, seat.seat_number)
        for seat in seats_to_create
        if not seat.standing
    }
    if not closed_seats <= numbered:
        raise InvalidSeatPlanError(
            "Some of the seats to close aren't numbered seats in an open section."
        )

    try:
        with transaction.atomic():
            created = EventSeat.objects.bulk_create(seats_to_create, batch_size=5000)
    except IntegrityError as exc:
        raise SeatsAlreadyCreatedError(
            "Seats have already been created for this event."
        ) from exc
    return created


class SeatNotClosableError(ConflictError):
    pass


def set_seat_closed(seat: EventSeat, closed: bool) -> EventSeat:
    with transaction.atomic():
        seat = EventSeat.objects.select_for_update(of=("self",)).get(pk=seat.pk)
        wanted = EventSeat.Status.CLOSED if closed else EventSeat.Status.AVAILABLE
        if seat.status == wanted:
            return seat
        if seat.status not in (EventSeat.Status.AVAILABLE, EventSeat.Status.CLOSED):
            raise SeatNotClosableError(
                "This seat is held or sold, so it can't be closed."
            )
        seat.status = wanted
        seat.save(update_fields=["status"])
        transaction.on_commit(
            lambda: broadcast_seat_update(event=seat.event, seats=[seat]), robust=True
        )
    return seat


def lock_buyer(user) -> None:
    get_user_model().objects.select_for_update(no_key=True).only("id").get(pk=user.pk)


def hold_seats(
    *, event: Event, seat_ids: list, user
) -> tuple[uuid.UUID, "timezone.datetime", list]:
    seat_ids = list(dict.fromkeys(seat_ids))

    if not seat_ids:
        raise EmptySeatSelectionError("seat_ids must not be empty.")
    if len(seat_ids) > MAX_SEATS_PER_HOLD:
        raise TooManySeatsError(len(seat_ids))
    if not event.on_sale:
        raise EventNotHoldableError("Tickets for this event are no longer on sale.")

    group_id = uuid.uuid4()
    expires_at = timezone.now() + timedelta(minutes=HOLD_DURATION_MINUTES)

    try:
        with transaction.atomic():
            lock_buyer(user)
            now = timezone.now()
            active_holds = SeatHold.objects.filter(user=user, expires_at__gte=now)
            holds_here = active_holds.filter(event_seat__event=event)
            current = holds_here.values_list("group_id", "expires_at").first()
            if current is not None:
                group_id, expires_at = current

            locked_seats = list(
                EventSeat.objects.select_for_update(nowait=True, of=("self",))
                .select_related("ticket_tier")
                .filter(event=event, id__in=seat_ids)
            )
            found_ids = {seat.id for seat in locked_seats}
            missing_ids = [sid for sid in seat_ids if sid not in found_ids]
            if missing_ids:
                raise SeatsNotFoundError(missing_ids)

            existing_holds = {
                hold.event_seat_id: hold
                for hold in SeatHold.objects.filter(event_seat__in=locked_seats)
            }

            conflict_ids = []
            for seat in locked_seats:
                if seat.status == EventSeat.Status.AVAILABLE:
                    continue
                if seat.status == EventSeat.Status.BOOKED:
                    conflict_ids.append(seat.id)
                    continue
                hold = existing_holds.get(seat.id)
                if hold is not None and hold.user_id == user.id:
                    continue
                if hold is not None and hold.expires_at < now:
                    continue
                conflict_ids.append(seat.id)
            if conflict_ids:
                raise SeatsUnavailableError(conflict_ids)

            active_elsewhere = (
                active_holds.exclude(event_seat_id__in=found_ids).count()
                + EventSeat.objects.filter(
                    tickets__booking__user=user, tickets__status=Ticket.Status.PENDING
                )
                .exclude(id__in=found_ids)
                .count()
            )
            if active_elsewhere + len(found_ids) > MAX_ACTIVE_SEATS_PER_USER:
                raise TooManyActiveSeatsError()

            tickets_here = Ticket.objects.filter(
                booking__user=user,
                event_seat__event=event,
                status__in=Ticket.OWNED_STATUSES,
            )
            owned_here = (
                holds_here.exclude(event_seat_id__in=found_ids)
                .values_list("event_seat_id")
                .union(
                    tickets_here.exclude(event_seat_id__in=found_ids).values_list(
                        "event_seat_id"
                    )
                )
                .count()
            )
            if owned_here + len(found_ids) > event.max_tickets_per_buyer:
                raise TicketLimitReachedError(event.max_tickets_per_buyer)

            SeatHold.objects.filter(event_seat__in=locked_seats).delete()
            EventSeat.objects.filter(id__in=found_ids).update(
                status=EventSeat.Status.HELD
            )
            SeatHold.objects.bulk_create(
                SeatHold(
                    group_id=group_id,
                    event_seat=seat,
                    user=user,
                    expires_at=expires_at,
                )
                for seat in locked_seats
            )

            for seat in locked_seats:
                seat.status = EventSeat.Status.HELD

            transaction.on_commit(
                lambda: broadcast_seat_update(event=event, seats=locked_seats),
                robust=True,
            )
    except OperationalError as exc:
        if not isinstance(exc.__cause__, pg_errors.LockNotAvailable):
            raise
        raise SeatLockConflictError(
            "One or more of these seats are being processed by another request right now. "
            "Please try again."
        ) from exc

    return group_id, expires_at, locked_seats


def seat_list_keys(event_id) -> tuple[str, str]:
    return f"seat-list-version:{event_id}", f"seat-list-changes:{event_id}"


def seats_changed(event_id, seat_ids) -> None:
    version_key, changes_key = seat_list_keys(event_id)
    client = get_redis_client()
    version = client.incr(version_key)
    with client.pipeline() as pipe:
        pipe.zadd(changes_key, {str(seat_id): version for seat_id in seat_ids}, gt=True)
        pipe.expire(changes_key, 2 * SEAT_LIST_CACHE_TTL_SECONDS)
        pipe.execute()


def _seat_rows(event: Event, **filters) -> list[dict]:
    seats = EventSeat.objects.filter(event=event, **filters)
    return seat_rows_json(seats.values_list(*SEAT_FIELDS))


def _json_by_id(rows: list[dict]) -> dict[str, bytes]:
    renderer = JSONRenderer()
    return {row["id"]: renderer.render(row) for row in rows}


def seat_list_json(event: Event) -> bytes:
    client = get_redis_client()
    version_key, changes_key = seat_list_keys(event.id)
    cache_key = f"seat-list:{event.id}"
    tag = (
        event.updated_at,
        list(event.ticket_tiers.values_list("id", "name", "price")),
    )
    cached = cache.get(cache_key)
    if cached is not None and cached[0] == tag:
        _, version, head, rows = cached
        changed = client.zrange(changes_key, version + 1, "+inf", byscore=True)
        if changed:
            rows |= _json_by_id(
                _seat_rows(event, id__in=[seat_id.decode() for seat_id in changed])
            )
    else:
        version = int(client.get(version_key) or 0)
        seats = _seat_rows(event)
        rows = _json_by_id(seats)
        with_seats = {seat["section"] for seat in seats}
        closed_sections = [
            s["name"]
            for s in sections(event.layout_snapshot)
            if rows and s["name"] not in with_seats
        ]
        head = JSONRenderer().render(
            {"layout": event.layout_snapshot, "closed_sections": closed_sections}
        )
        if rows:
            cache.set(
                cache_key,
                (tag, version, head, rows),
                timeout=SEAT_LIST_CACHE_TTL_SECONDS,
            )
    return head[:-1] + b',"seats":[' + b",".join(rows.values()) + b"]}"


def seat_group(event: Event) -> str:
    return f"seats_{event.slug}"


def broadcast_seat_update(*, event: Event, seats: list[EventSeat]) -> None:
    seats_changed(event.id, [seat.id for seat in seats])
    channel_layer = get_channel_layer()
    async_to_sync(channel_layer.group_send)(
        seat_group(event),
        {
            "type": "seat_update",
            "seats": seats_json(seats),
        },
    )


def release_seats(seats) -> None:
    for seat in seats:
        seat.status = EventSeat.Status.AVAILABLE
    EventSeat.objects.bulk_update(seats, ["status"])
    seat_ids_by_event: dict[Event, list] = {}
    for seat in seats:
        seat_ids_by_event.setdefault(seat.event, []).append(seat.id)
    for event, seat_ids in seat_ids_by_event.items():
        transaction.on_commit(
            lambda event=event, seat_ids=seat_ids: broadcast_seat_update(
                event=event,
                seats=list(
                    EventSeat.objects.filter(id__in=seat_ids).select_related(
                        "ticket_tier"
                    )
                ),
            ),
            robust=True,
        )


def release_expired_holds() -> None:
    _release_holds(skip_locked=True, expires_at__lt=timezone.now())


def hold_standing_spots(*, event: Event, section: str, quantity: int, user):
    standing = {
        s["name"] for s in sections(event.layout_snapshot) if s["kind"] == "standing"
    }
    if section not in standing:
        raise UnknownStandingAreaError("This event has no standing area by that name.")
    return hold_any_places(event=event, section=section, quantity=quantity, user=user)


def hold_any_places(*, event: Event, section: str, quantity: int, user):
    with transaction.atomic():
        lock_buyer(user)
        spot_ids = list(
            EventSeat.objects.select_for_update(skip_locked=True, of=("self",))
            .filter(
                Q(status=EventSeat.Status.AVAILABLE)
                | Q(status=EventSeat.Status.HELD, hold__expires_at__lt=timezone.now()),
                event=event,
                section=section,
            )
            .order_by("row_label", "seat_number")
            .values_list("id", flat=True)[:quantity]
        )
        if not spot_ids:
            raise NotEnoughStandingSpotsError(f"{section} is full.")
        if len(spot_ids) < quantity:
            raise NotEnoughStandingSpotsError(
                f"Only {len(spot_ids)} place{pluralize(len(spot_ids))} left in {section}."
            )
        return hold_seats(event=event, seat_ids=spot_ids, user=user)


def release_user_holds(*, user, event: Event, seat_id=None) -> None:
    filters = {"user": user, "event_seat__event": event}
    if seat_id is not None:
        filters["event_seat_id"] = seat_id
    _release_holds(skip_locked=False, **filters)


def _release_holds(*, skip_locked: bool, **filters) -> None:
    candidate_seat_ids = list(
        SeatHold.objects.filter(**filters).values_list("event_seat_id", flat=True)
    )
    if not candidate_seat_ids:
        return

    with transaction.atomic():
        seats = list(
            EventSeat.objects.select_for_update(skip_locked=skip_locked, of=("self",))
            .filter(id__in=candidate_seat_ids)
            .select_related("event")
            .order_by("id")
        )
        holds = list(
            SeatHold.objects.select_for_update(of=("self",)).filter(
                event_seat_id__in=[seat.id for seat in seats], **filters
            )
        )
        if not holds:
            return

        held_seat_ids = {hold.event_seat_id for hold in holds}
        SeatHold.objects.filter(id__in=[hold.id for hold in holds]).delete()
        release_seats([seat for seat in seats if seat.id in held_seat_ids])
