import threading
import time
import uuid
from datetime import timedelta
from unittest.mock import MagicMock

import pytest
from django.db import OperationalError, connection, transaction
from django.utils import timezone
from psycopg import errors as pg_errors
from rest_framework.test import APIClient

from apps.bookings.factories import BookingFactory
from apps.bookings.models import Booking
from apps.bookings.services import create_booking_from_hold
from apps.events.factories import (
    EventFactory,
    TicketTierFactory,
)
from apps.events.models import Event
from apps.tickets.factories import TicketFactory
from apps.tickets.models import Ticket
from apps.users.factories import UserFactory
from apps.venues.factories import SIMPLE_LAYOUT
from tests.helpers import auth_client, race, seat_up, standing_event

from ..constants import MAX_ACTIVE_SEATS_PER_USER
from ..factories import EventSeatFactory, SeatHoldFactory
from ..models import EventSeat, SeatHold
from ..services import (
    MAX_SEATS_PER_HOLD,
    EmptySeatSelectionError,
    EventNotHoldableError,
    InvalidSeatPlanError,
    NotEnoughStandingSpotsError,
    SeatLockConflictError,
    SeatsAlreadyCreatedError,
    SeatsNotFoundError,
    SeatsUnavailableError,
    TicketLimitReachedError,
    TooManyActiveSeatsError,
    TooManySeatsError,
    UncoveredSectionsError,
    UnknownStandingAreaError,
    create_event_seats,
    hold_seats,
    hold_standing_spots,
    release_expired_holds,
    release_user_holds,
)

pytestmark = pytest.mark.django_db


# ==================================================
# create_event_seats
# ==================================================


def _snapshot(*sections, seats=2):
    return {
        "name": "Layout",
        "elements": [
            {
                **SIMPLE_LAYOUT["elements"][0],
                "id": f"s{n}",
                "name": name,
                "rows": [["A", seats]],
            }
            for n, name in enumerate(sections)
        ],
    }


def _approved_event_with_a_tier(*, section="Main"):
    event = EventFactory(
        layout_snapshot=_snapshot(section), status=Event.Status.APPROVED
    )
    TicketTierFactory(event=event)
    return event


def test_creating_seats_creates_one_event_seat_per_place_in_the_layout():
    event = _approved_event_with_a_tier()
    created = seat_up(event)
    assert len(created) == 2
    assert EventSeat.objects.filter(event=event).count() == 2
    assert all(es.status == EventSeat.Status.AVAILABLE for es in created)
    assert sorted(es.label for es in created) == [
        "Main, row A, seat 1",
        "Main, row A, seat 2",
    ]


def test_each_section_gets_its_own_tier():
    event = EventFactory(layout_snapshot=_snapshot("VIP", "Main"))
    vip, main = TicketTierFactory(event=event), TicketTierFactory(event=event)
    created = create_event_seats(event, {"VIP": vip.id, "Main": main.id})
    assert {(es.section, es.ticket_tier_id) for es in created} == {
        ("VIP", vip.id),
        ("Main", main.id),
    }


def test_creating_seats_rejects_second_call():
    event = _approved_event_with_a_tier()
    seat_up(event)
    with pytest.raises(SeatsAlreadyCreatedError):
        seat_up(event)


def test_creating_seats_reports_uncovered_sections_by_name():
    event = EventFactory(layout_snapshot=_snapshot("Main", "Balcony"))
    tier = TicketTierFactory(event=event)

    with pytest.raises(UncoveredSectionsError) as exc_info:
        create_event_seats(event, {"Main": tier.id})
    assert exc_info.value.sections == ["Balcony"]


def test_closed_sections_need_no_price_and_get_no_seats():
    event = EventFactory(layout_snapshot=_snapshot("Main", "Balcony"))
    tier = TicketTierFactory(event=event)
    create_event_seats(event, {"Main": tier.id}, frozenset({"Balcony"}))
    assert set(event.event_seats.values_list("section", flat=True)) == {"Main"}


@pytest.mark.parametrize(
    "section_tiers, closed, message",
    [
        ({"Main": None, "Nowhere": None}, set(), "no section Nowhere"),
        ({"Main": None, "Balcony": None}, {"Balcony"}, "Balcony is closed"),
        ({}, {"Main", "Balcony"}, "Leave at least one section open"),
        ({"Main": "foreign", "Balcony": None}, set(), "one of this event's tiers"),
    ],
)
def test_a_seat_plan_that_does_not_fit_the_event_is_refused(
    section_tiers, closed, message
):
    event = EventFactory(layout_snapshot=_snapshot("Main", "Balcony"))
    own, foreign = TicketTierFactory(event=event), TicketTierFactory()
    plan = {
        name: (foreign if tier == "foreign" else own).id
        for name, tier in section_tiers.items()
    }
    with pytest.raises(InvalidSeatPlanError, match=message):
        create_event_seats(event, plan, frozenset(closed))
    assert not event.has_seats


def test_standing_areas_and_tables_become_unnumbered_spots_and_chairs():
    event = EventFactory(
        layout_snapshot={
            "name": "Club",
            "elements": [
                {
                    "id": "p",
                    "kind": "standing",
                    "name": "Pit",
                    "capacity": 3,
                    "points": [[0, 0], [9, 0], [9, 9]],
                },
                {
                    "id": "t",
                    "kind": "table",
                    "name": "T1",
                    "chairs": 2,
                    "cx": 1,
                    "cy": 1,
                    "r": 1,
                },
            ],
        }
    )
    created = seat_up(event)
    assert sorted(es.label for es in created) == [
        "Pit",
        "Pit",
        "Pit",
        "T1, seat 1",
        "T1, seat 2",
    ]
    assert sum(es.standing for es in created) == 3


@pytest.mark.django_db(transaction=True)
def test_concurrent_seat_creation_calls_exactly_one_wins():
    event = _approved_event_with_a_tier()

    outcomes = race(lambda: seat_up(event), lambda: seat_up(event))

    assert sum(isinstance(o, SeatsAlreadyCreatedError) for o in outcomes) == 1
    assert sum(not isinstance(o, Exception) for o in outcomes) == 1
    assert EventSeat.objects.filter(event=event).count() == 2


# ==================================================
# hold_seats — validation guards
# ==================================================


def test_hold_seats_rejects_empty_selection():
    event = _approved_event_with_a_tier()
    with pytest.raises(EmptySeatSelectionError):
        hold_seats(event=event, seat_ids=[], user=UserFactory(role="attendee"))


def test_hold_seats_rejects_over_the_cap():
    event = _approved_event_with_a_tier()
    too_many = [uuid.uuid4() for _ in range(MAX_SEATS_PER_HOLD + 1)]
    with pytest.raises(TooManySeatsError):
        hold_seats(event=event, seat_ids=too_many, user=UserFactory(role="attendee"))


@pytest.mark.parametrize(
    "status",
    [
        Event.Status.PENDING_APPROVAL,
        Event.Status.REJECTED,
        Event.Status.CANCELLED,
        Event.Status.COMPLETED,
    ],
)
def test_hold_seats_rejects_non_approved_event(status):
    event = EventFactory(status=status)
    with pytest.raises(EventNotHoldableError):
        hold_seats(
            event=event, seat_ids=[uuid.uuid4()], user=UserFactory(role="attendee")
        )


def test_hold_seats_reports_unknown_seat_ids():
    event = _approved_event_with_a_tier()
    bogus_id = uuid.uuid4()
    with pytest.raises(SeatsNotFoundError) as exc_info:
        hold_seats(event=event, seat_ids=[bogus_id], user=UserFactory(role="attendee"))
    assert exc_info.value.seat_ids == [bogus_id]


def test_hold_seats_rejects_seat_belonging_to_a_different_event():
    event = _approved_event_with_a_tier()
    other_event = _approved_event_with_a_tier()
    seat_up(other_event)
    other_seat = EventSeat.objects.filter(event=other_event).first()

    with pytest.raises(SeatsNotFoundError):
        hold_seats(
            event=event, seat_ids=[other_seat.id], user=UserFactory(role="attendee")
        )


# ==================================================
# hold_seats — success path
# ==================================================


def test_hold_seats_marks_seats_held_and_returns_shared_group_id():
    event = _approved_event_with_a_tier()
    seat_up(event)
    seats = list(EventSeat.objects.filter(event=event))
    user = UserFactory(role="attendee")

    group_id, expires_at, held = hold_seats(
        event=event, seat_ids=[s.id for s in seats], user=user
    )

    assert len(held) == 2
    assert all(s.status == EventSeat.Status.HELD for s in held)
    db_seats = EventSeat.objects.filter(event=event)
    assert all(s.status == EventSeat.Status.HELD for s in db_seats)

    holds = SeatHold.objects.filter(event_seat__event=event)
    assert holds.count() == 2
    assert {h.group_id for h in holds} == {group_id}
    assert all(h.user_id == user.id for h in holds)
    assert all(h.expires_at == expires_at for h in holds)


def test_hold_seats_rejects_seat_held_by_a_different_user():
    event = _approved_event_with_a_tier()
    seat_up(event)
    seat = EventSeat.objects.filter(event=event).first()
    other_user = UserFactory(role="attendee")
    hold_seats(event=event, seat_ids=[seat.id], user=other_user)

    with pytest.raises(SeatsUnavailableError) as exc_info:
        hold_seats(event=event, seat_ids=[seat.id], user=UserFactory(role="attendee"))
    assert exc_info.value.seat_ids == [seat.id]


def test_hold_seats_re_hold_by_same_user_refreshes_instead_of_conflicting():
    event = _approved_event_with_a_tier()
    seat_up(event)
    seat = EventSeat.objects.filter(event=event).first()
    user = UserFactory(role="attendee")

    first_group_id, first_expiry, _ = hold_seats(
        event=event, seat_ids=[seat.id], user=user
    )
    SeatHold.objects.filter(event_seat=seat).update(
        expires_at=timezone.now() - timedelta(minutes=1)
    )

    second_group_id, second_expiry, held = hold_seats(
        event=event, seat_ids=[seat.id], user=user
    )

    assert second_group_id != first_group_id
    assert second_expiry > timezone.now()
    assert SeatHold.objects.filter(event_seat=seat).count() == 1
    assert SeatHold.objects.get(event_seat=seat).group_id == second_group_id
    seat.refresh_from_db()
    assert seat.status == EventSeat.Status.HELD


def test_holds_made_one_click_at_a_time_share_a_group_and_its_expiry():
    event = _approved_event_with_a_tier()
    seat_up(event)
    first, second = EventSeat.objects.filter(event=event)
    user = UserFactory(role="attendee")

    group_id, expires_at, _ = hold_seats(event=event, seat_ids=[first.id], user=user)
    again_group, again_expiry, _ = hold_seats(
        event=event, seat_ids=[second.id], user=user
    )

    assert (again_group, again_expiry) == (group_id, expires_at)
    booking, _ = create_booking_from_hold(group_id, user)
    assert {t.event_seat_id for t in booking.tickets.all()} == {first.id, second.id}


def test_another_buyer_or_event_starts_its_own_group():
    event = _approved_event_with_a_tier()
    seat_up(event)
    first, second = EventSeat.objects.filter(event=event)
    other_event = _approved_event_with_a_tier()
    seat_up(other_event)
    user = UserFactory(role="attendee")

    group_id, _, _ = hold_seats(event=event, seat_ids=[first.id], user=user)
    other_buyer_group, _, _ = hold_seats(
        event=event, seat_ids=[second.id], user=UserFactory(role="attendee")
    )
    other_event_group, _, _ = hold_seats(
        event=other_event,
        seat_ids=[EventSeat.objects.filter(event=other_event).first().id],
        user=user,
    )

    assert len({group_id, other_buyer_group, other_event_group}) == 3


def test_the_server_picks_free_standing_spots():
    event = standing_event()
    user = UserFactory(role="attendee")
    taken = EventSeat.objects.filter(event=event).order_by("seat_number").first()
    hold_seats(event=event, seat_ids=[taken.id], user=UserFactory(role="attendee"))

    _, _, held = hold_standing_spots(event=event, section="Pit", quantity=2, user=user)

    assert len(held) == 2
    assert taken.id not in {seat.id for seat in held}
    assert all(seat.standing and seat.status == "held" for seat in held)


def test_standing_spots_whose_hold_ran_out_can_be_picked_before_the_sweep():
    event = standing_event()
    hold_standing_spots(
        event=event, section="Pit", quantity=3, user=UserFactory(role="attendee")
    )
    SeatHold.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
    user = UserFactory(role="attendee")

    hold_standing_spots(event=event, section="Pit", quantity=2, user=user)

    assert SeatHold.objects.filter(user=user).count() == 2


def test_a_full_standing_area_says_so():
    event = standing_event(capacity=1)
    pick = {"event": event, "section": "Pit", "quantity": 1}
    hold_standing_spots(**pick, user=UserFactory(role="attendee"))

    with pytest.raises(NotEnoughStandingSpotsError, match="^Pit is full.$"):
        hold_standing_spots(**pick, user=UserFactory(role="attendee"))


def test_asking_for_more_standing_spots_than_are_left_holds_none():
    event = standing_event()

    with pytest.raises(NotEnoughStandingSpotsError, match="Only 3 places left in Pit"):
        hold_standing_spots(
            event=event, section="Pit", quantity=4, user=UserFactory(role="attendee")
        )
    assert not SeatHold.objects.filter(event_seat__event=event).exists()


@pytest.mark.parametrize(
    "name",
    ["Stage", "pit", "<img src=x onerror=alert(1)>", "Pit' OR '1'='1", "Pit\x00"],
)
def test_a_standing_quantity_only_names_this_events_standing_areas(name):
    event = standing_event()

    with pytest.raises(UnknownStandingAreaError) as caught:
        hold_standing_spots(
            event=event, section=name, quantity=1, user=UserFactory(role="attendee")
        )
    assert name not in str(caught.value)
    assert not SeatHold.objects.filter(event_seat__event=event).exists()


@pytest.mark.django_db(transaction=True)
def test_two_buyers_at_once_never_get_the_same_standing_spot():
    event = standing_event(capacity=4)
    users = [UserFactory(role="attendee") for _ in range(2)]

    outcomes = race(
        *(
            lambda user=user: hold_standing_spots(
                event=event, section="Pit", quantity=2, user=user
            )
            for user in users
        )
    )

    held = [seat.id for _, _, seats in outcomes for seat in seats]
    assert len(held) == len(set(held)) == 4


@pytest.mark.django_db(transaction=True)
def test_a_buyers_release_waits_for_a_locked_seat():
    event = standing_event(capacity=1)
    user = UserFactory(role="attendee")
    hold_standing_spots(event=event, section="Pit", quantity=1, user=user)
    locked = threading.Event()

    def another_request():
        with transaction.atomic():
            EventSeat.objects.select_for_update().get(event=event)
            locked.set()
            time.sleep(0.5)

    def release():
        assert locked.wait(timeout=10)
        release_user_holds(user=user, event=event)

    assert race(another_request, release) == [None, None]
    assert not SeatHold.objects.exists()
    assert EventSeat.objects.get(event=event).status == EventSeat.Status.AVAILABLE


def test_releasing_one_held_seat_keeps_the_rest_and_other_buyers_holds():
    event = _approved_event_with_a_tier()
    seat_up(event)
    first, second = EventSeat.objects.filter(event=event)
    user, other = UserFactory(role="attendee"), UserFactory(role="attendee")
    hold_seats(event=event, seat_ids=[first.id], user=user)
    hold_seats(event=event, seat_ids=[second.id], user=other)

    release_user_holds(user=user, event=event, seat_id=second.id)
    release_user_holds(user=user, event=event, seat_id=first.id)

    first.refresh_from_db()
    second.refresh_from_db()
    assert first.status == EventSeat.Status.AVAILABLE
    assert second.status == EventSeat.Status.HELD
    assert SeatHold.objects.get(event_seat=second).user == other


def test_hold_seats_rejects_booked_seat():
    event = _approved_event_with_a_tier()
    seat_up(event)
    seat = EventSeat.objects.filter(event=event).first()
    seat.status = EventSeat.Status.BOOKED
    seat.save(update_fields=["status"])

    with pytest.raises(SeatsUnavailableError) as exc_info:
        hold_seats(event=event, seat_ids=[seat.id], user=UserFactory(role="attendee"))
    assert exc_info.value.seat_ids == [seat.id]


def test_hold_seats_reclaims_seat_whose_hold_has_expired_but_not_yet_been_swept():
    event = _approved_event_with_a_tier()
    seat_up(event)
    seat = EventSeat.objects.filter(event=event).first()
    original_holder = UserFactory(role="attendee")
    new_user = UserFactory(role="attendee")

    original_group_id, _, _ = hold_seats(
        event=event, seat_ids=[seat.id], user=original_holder
    )
    SeatHold.objects.filter(event_seat=seat).update(
        expires_at=timezone.now() - timedelta(seconds=1)
    )
    seat.refresh_from_db()
    assert seat.status == EventSeat.Status.HELD

    new_group_id, new_expires_at, held = hold_seats(
        event=event, seat_ids=[seat.id], user=new_user
    )

    assert new_group_id != original_group_id
    assert new_expires_at > timezone.now()
    assert len(held) == 1
    seat.refresh_from_db()
    assert seat.status == EventSeat.Status.HELD

    hold = SeatHold.objects.get(event_seat=seat)
    assert hold.user_id == new_user.id
    assert hold.group_id == new_group_id
    assert hold.expires_at == new_expires_at


def test_hold_seats_reclaims_all_seats_in_a_multi_seat_request_when_every_hold_has_expired():
    event = _approved_event_with_a_tier()
    seat_up(event)
    seats = list(EventSeat.objects.filter(event=event))
    assert len(seats) == 2
    original_holder = UserFactory(role="attendee")
    new_user = UserFactory(role="attendee")

    hold_seats(event=event, seat_ids=[s.id for s in seats], user=original_holder)
    SeatHold.objects.filter(event_seat__in=seats).update(
        expires_at=timezone.now() - timedelta(seconds=1)
    )

    group_id, expires_at, held = hold_seats(
        event=event, seat_ids=[s.id for s in seats], user=new_user
    )

    assert len(held) == 2
    holds = SeatHold.objects.filter(event_seat__in=seats)
    assert holds.count() == 2
    assert {h.group_id for h in holds} == {group_id}
    assert all(h.user_id == new_user.id for h in holds)


def test_hold_seats_mixed_batch_one_reclaimable_one_still_live_conflicts_atomically():
    event = _approved_event_with_a_tier()
    seat_up(event)
    reclaimable_seat, still_live_seat = list(EventSeat.objects.filter(event=event))
    other_user_a = UserFactory(role="attendee")
    other_user_b = UserFactory(role="attendee")

    hold_seats(event=event, seat_ids=[reclaimable_seat.id], user=other_user_a)
    SeatHold.objects.filter(event_seat=reclaimable_seat).update(
        expires_at=timezone.now() - timedelta(seconds=1)
    )
    hold_seats(event=event, seat_ids=[still_live_seat.id], user=other_user_b)

    with pytest.raises(SeatsUnavailableError) as exc_info:
        hold_seats(
            event=event,
            seat_ids=[reclaimable_seat.id, still_live_seat.id],
            user=UserFactory(role="attendee"),
        )
    assert exc_info.value.seat_ids == [still_live_seat.id]

    assert SeatHold.objects.filter(event_seat=reclaimable_seat).count() == 1
    assert SeatHold.objects.get(event_seat=reclaimable_seat).user_id == other_user_a.id


def test_hold_seats_dedupes_repeated_seat_ids():
    event = _approved_event_with_a_tier()
    seat_up(event)
    seat = EventSeat.objects.filter(event=event).first()
    user = UserFactory(role="attendee")

    group_id, expires_at, held = hold_seats(
        event=event, seat_ids=[seat.id, seat.id], user=user
    )
    assert len(held) == 1
    assert SeatHold.objects.filter(event_seat=seat).count() == 1


# ==================================================
# hold_seats — concurrency (the highest-risk path)
# ==================================================


def _single_seat_event():
    event = EventFactory(
        layout_snapshot=_snapshot("Main", seats=1), status=Event.Status.APPROVED
    )
    TicketTierFactory(event=event)
    seat_up(event)
    return event, EventSeat.objects.get(event=event)


def _assert_one_hold_wins(event, event_seat, *users):
    outcomes = race(
        *(
            lambda user=user: hold_seats(
                event=event, seat_ids=[event_seat.id], user=user
            )
            for user in users
        )
    )
    losers = [o for o in outcomes if isinstance(o, Exception)]
    assert len(losers) == len(users) - 1
    assert all(
        isinstance(o, (SeatsUnavailableError, SeatLockConflictError)) for o in losers
    )


@pytest.mark.django_db(transaction=True)
def test_concurrent_holds_on_the_same_seat_exactly_one_wins():
    event, event_seat = _single_seat_event()

    user_a = UserFactory(role="attendee")
    user_b = UserFactory(role="attendee")

    _assert_one_hold_wins(event, event_seat, user_a, user_b)

    event_seat.refresh_from_db()
    assert event_seat.status == EventSeat.Status.HELD
    assert SeatHold.objects.filter(event_seat=event_seat).count() == 1


@pytest.mark.django_db(transaction=True)
def test_concurrent_reclaims_of_the_same_expired_unswept_hold_exactly_one_wins():
    event, event_seat = _single_seat_event()

    original_holder = UserFactory(role="attendee")
    hold_seats(event=event, seat_ids=[event_seat.id], user=original_holder)
    SeatHold.objects.filter(event_seat=event_seat).update(
        expires_at=timezone.now() - timedelta(seconds=1)
    )

    user_a = UserFactory(role="attendee")
    user_b = UserFactory(role="attendee")

    _assert_one_hold_wins(event, event_seat, user_a, user_b)

    event_seat.refresh_from_db()
    assert event_seat.status == EventSeat.Status.HELD
    assert SeatHold.objects.filter(event_seat=event_seat).count() == 1
    winning_hold = SeatHold.objects.get(event_seat=event_seat)
    assert winning_hold.user_id in {user_a.id, user_b.id}
    assert winning_hold.user_id != original_holder.id


def _seat(event, **kwargs):
    return EventSeatFactory(
        event=event,
        ticket_tier=TicketTierFactory(event=event),
        **kwargs,
    )


@pytest.mark.django_db(transaction=True)
class TestHoldEndpointResilience:
    def test_broadcast_failure_does_not_turn_a_committed_hold_into_a_500(
        self, monkeypatch
    ):
        monkeypatch.setattr(
            "apps.seating.services.broadcast_seat_update",
            MagicMock(side_effect=RuntimeError("channel layer down")),
        )
        event = EventFactory(status=Event.Status.APPROVED)
        seat = _seat(event)
        client = APIClient(raise_request_exception=False)
        client.force_authenticate(UserFactory())

        response = client.post(
            f"/events/{event.id}/seat-holds/",
            {"seat_ids": [str(seat.id)]},
            format="json",
        )

        assert response.status_code == 201
        seat.refresh_from_db()
        assert seat.status == EventSeat.Status.HELD


@pytest.mark.django_db
class TestHoldLimits:
    def test_a_user_cannot_reserve_more_than_the_active_seat_cap(self):
        user = UserFactory()
        event = EventFactory(status=Event.Status.APPROVED)
        for _ in range(MAX_ACTIVE_SEATS_PER_USER):
            seat = _seat(event, status=EventSeat.Status.HELD)
            SeatHoldFactory(
                event_seat=seat,
                user=user,
                expires_at=timezone.now() + timedelta(minutes=5),
            )
        extra = _seat(event)

        with pytest.raises(TooManyActiveSeatsError):
            hold_seats(event=event, seat_ids=[extra.id], user=user)

    def test_a_buyer_cannot_go_over_the_events_ticket_limit(self):
        user = UserFactory()
        event = EventFactory(status=Event.Status.APPROVED, max_tickets_per_buyer=3)
        held = _seat(event, status=EventSeat.Status.HELD)
        SeatHoldFactory(
            event_seat=held, user=user, expires_at=timezone.now() + timedelta(minutes=5)
        )
        owned = _seat(event, status=EventSeat.Status.BOOKED)
        TicketFactory(
            booking=BookingFactory(user=user, status=Booking.Status.CONFIRMED),
            event_seat=owned,
        )
        TicketFactory(
            booking=BookingFactory(user=user, status=Booking.Status.REFUNDED),
            event_seat=_seat(event),
            status=Ticket.Status.CANCELLED,
        )
        TicketFactory(
            booking=BookingFactory(user=user, status=Booking.Status.CONFIRMED),
            event_seat=_seat(EventFactory(status=Event.Status.APPROVED)),
        )
        first, second = _seat(event), _seat(event)

        with pytest.raises(TicketLimitReachedError, match="at most 3 tickets"):
            hold_seats(event=event, seat_ids=[first.id, second.id], user=user)
        hold_seats(event=event, seat_ids=[first.id], user=user)

    def test_the_ticket_limit_is_a_409_from_the_hold_endpoint(self):
        user = UserFactory()
        event = EventFactory(status=Event.Status.APPROVED, max_tickets_per_buyer=1)
        seats = [_seat(event), _seat(event)]
        client = auth_client(user)

        response = client.post(
            f"/events/{event.id}/seat-holds/",
            {"seat_ids": [str(seat.id) for seat in seats]},
            format="json",
        )

        assert response.status_code == 409
        assert response.data["detail"] == (
            "You can have at most 1 ticket for this event."
        )

    def test_refreshing_an_existing_hold_does_not_count_twice(self):
        user = UserFactory()
        event = EventFactory(status=Event.Status.APPROVED)
        seats = []
        for _ in range(MAX_ACTIVE_SEATS_PER_USER):
            seat = _seat(event, status=EventSeat.Status.HELD)
            SeatHoldFactory(
                event_seat=seat,
                user=user,
                expires_at=timezone.now() + timedelta(minutes=5),
            )
            seats.append(seat)

        hold_seats(event=event, seat_ids=[seats[0].id], user=user)

    def test_expired_holds_do_not_count_toward_the_cap(self):
        user = UserFactory()
        event = EventFactory(status=Event.Status.APPROVED)
        for _ in range(MAX_ACTIVE_SEATS_PER_USER):
            seat = _seat(event, status=EventSeat.Status.HELD)
            SeatHoldFactory(
                event_seat=seat,
                user=user,
                expires_at=timezone.now() - timedelta(minutes=1),
            )
        fresh = _seat(event)

        hold_seats(event=event, seat_ids=[fresh.id], user=user)

    def test_cannot_hold_seats_for_an_event_that_already_ended(self):
        event = EventFactory(status=Event.Status.APPROVED)
        Event.objects.filter(id=event.id).update(
            start_datetime=timezone.now() - timedelta(hours=5),
            end_datetime=timezone.now() - timedelta(hours=1),
        )
        event.refresh_from_db()
        seat = _seat(event)

        with pytest.raises(EventNotHoldableError):
            hold_seats(event=event, seat_ids=[seat.id], user=UserFactory())

    def test_cannot_hold_seats_once_the_event_has_started(self):
        event = EventFactory(status=Event.Status.APPROVED)
        Event.objects.filter(id=event.id).update(
            start_datetime=timezone.now() - timedelta(minutes=5),
            end_datetime=timezone.now() + timedelta(hours=2),
        )
        event.refresh_from_db()
        seat = _seat(event)

        with pytest.raises(EventNotHoldableError):
            hold_seats(event=event, seat_ids=[seat.id], user=UserFactory())


class TestHoldSeatsDatabaseErrors:
    def test_lock_not_available_becomes_a_seat_conflict(self, monkeypatch):
        event = EventFactory(status=Event.Status.APPROVED)
        seat = _seat(event)
        error = OperationalError("could not obtain lock")
        error.__cause__ = pg_errors.LockNotAvailable()
        monkeypatch.setattr(
            "apps.seating.services.lock_buyer", MagicMock(side_effect=error)
        )

        with pytest.raises(SeatLockConflictError):
            hold_seats(event=event, seat_ids=[seat.id], user=UserFactory())

    def test_other_database_errors_are_not_reported_as_a_seat_conflict(
        self, monkeypatch
    ):
        event = EventFactory(status=Event.Status.APPROVED)
        seat = _seat(event)
        monkeypatch.setattr(
            "apps.seating.services.lock_buyer",
            MagicMock(side_effect=OperationalError("connection lost")),
        )

        with pytest.raises(OperationalError, match="connection lost"):
            hold_seats(event=event, seat_ids=[seat.id], user=UserFactory())


@pytest.mark.django_db(transaction=True)
def test_concurrent_holds_by_one_user_cannot_exceed_the_active_seat_cap():
    event = EventFactory(status=Event.Status.APPROVED)
    per_request = MAX_ACTIVE_SEATS_PER_USER // 2 + 1
    assert per_request <= MAX_SEATS_PER_HOLD
    assert per_request * 2 > MAX_ACTIVE_SEATS_PER_USER
    batch_a = [_seat(event).id for _ in range(per_request)]
    batch_b = [_seat(event).id for _ in range(per_request)]
    user = UserFactory(role="attendee")

    outcomes = race(
        lambda: hold_seats(event=event, seat_ids=batch_a, user=user),
        lambda: hold_seats(event=event, seat_ids=batch_b, user=user),
    )

    assert sum(isinstance(o, TooManyActiveSeatsError) for o in outcomes) == 1
    assert sum(not isinstance(o, Exception) for o in outcomes) == 1
    assert SeatHold.objects.filter(user=user).count() == per_request


# ==================================================
# release_expired_holds()
# ==================================================


class TestReleaseExpiredHolds:
    def test_expired_hold_releases_seat_and_deletes_hold_row(self):
        event = EventFactory(status="approved")
        seat = EventSeatFactory(event=event, status=EventSeat.Status.HELD)
        hold = SeatHoldFactory(
            event_seat=seat, expires_at=timezone.now() - timedelta(minutes=1)
        )

        release_expired_holds()

        seat.refresh_from_db()
        assert seat.status == EventSeat.Status.AVAILABLE
        assert not SeatHold.objects.filter(id=hold.id).exists()

    def test_non_expired_hold_is_left_alone(self):
        event = EventFactory(status="approved")
        seat = EventSeatFactory(event=event, status=EventSeat.Status.HELD)
        hold = SeatHoldFactory(
            event_seat=seat, expires_at=timezone.now() + timedelta(minutes=5)
        )

        release_expired_holds()

        seat.refresh_from_db()
        assert seat.status == EventSeat.Status.HELD
        assert SeatHold.objects.filter(id=hold.id).exists()

    def test_broadcasts_release_per_affected_event(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        mock_notify = MagicMock()
        monkeypatch.setattr("apps.seating.services.broadcast_seat_update", mock_notify)

        event = EventFactory(status="approved")
        seat = EventSeatFactory(event=event, status=EventSeat.Status.HELD)
        SeatHoldFactory(
            event_seat=seat, expires_at=timezone.now() - timedelta(minutes=1)
        )

        with django_capture_on_commit_callbacks(execute=True):
            release_expired_holds()

        mock_notify.assert_called_once_with(event=event, seats=[seat])

    def test_no_expired_holds_is_a_no_op(self, monkeypatch):
        mock_notify = MagicMock()
        monkeypatch.setattr("apps.seating.services.broadcast_seat_update", mock_notify)

        release_expired_holds()

        mock_notify.assert_not_called()


@pytest.mark.django_db(transaction=True)
class TestReleaseExpiredHoldsLockOrder:
    def test_seat_locked_by_a_live_request_is_skipped_not_waited_on(self):
        event = EventFactory(status=Event.Status.APPROVED)
        seat = EventSeatFactory(event=event, status=EventSeat.Status.HELD)
        SeatHoldFactory(
            event_seat=seat, expires_at=timezone.now() - timedelta(minutes=1)
        )

        locked = threading.Event()
        release = threading.Event()

        def hold_the_seat_lock():
            try:
                with transaction.atomic():
                    EventSeat.objects.select_for_update().get(id=seat.id)
                    locked.set()
                    release.wait(timeout=10)
            finally:
                connection.close()

        thread = threading.Thread(target=hold_the_seat_lock)
        thread.start()
        assert locked.wait(timeout=10)

        try:
            release_expired_holds()
        finally:
            release.set()
            thread.join(timeout=10)

        seat.refresh_from_db()
        assert seat.status == EventSeat.Status.HELD
        assert SeatHold.objects.filter(event_seat=seat).exists()

        release_expired_holds()
        seat.refresh_from_db()
        assert seat.status == EventSeat.Status.AVAILABLE
