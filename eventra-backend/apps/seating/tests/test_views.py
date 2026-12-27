import threading
import uuid

import pytest
from django.conf import settings
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.bookings.models import Booking
from apps.bookings.views import BookingCheckoutView
from apps.events.factories import (
    EventFactory,
    TicketTierFactory,
)
from apps.events.models import Event
from apps.users.factories import UserFactory
from apps.venues.factories import SIMPLE_LAYOUT
from tests.helpers import (
    add_sections,
    auth_client,
    section_tiers,
    standing_event,
)

from .. import services
from ..factories import EventSeatFactory
from ..models import EventSeat
from ..services import MAX_SEATS_PER_HOLD, seats_changed
from ..views import EventSeatHoldDetailView, EventSeatHoldView, EventSeatListView

pytestmark = pytest.mark.django_db


def _seated_approved_event(organizer=None, section="Main"):
    kwargs = {"status": Event.Status.APPROVED}
    if organizer is not None:
        kwargs["organizer"] = organizer
    main = {**SIMPLE_LAYOUT["elements"][0], "name": section, "rows": [["A", 2]]}
    event = EventFactory(
        layout_snapshot={"name": "Layout", "elements": [main]}, **kwargs
    )
    TicketTierFactory(event=event)
    return event


def _plan(event, **extra):
    plan = {name: str(tier) for name, tier in section_tiers(event).items()}
    return {"section_tiers": plan, **extra}


# ==================================================
# GET /events/{id}/seats/
# ==================================================


class TestGetSeats:
    def test_a_signed_in_buyer_sees_the_seat_map(self, attendee_user):
        event = EventFactory(status=Event.Status.APPROVED)
        seat = EventSeatFactory(event=event)

        response = auth_client(attendee_user).get(f"/events/{event.id}/seats/")
        assert response.status_code == status.HTTP_200_OK
        assert response.json()["layout"] == event.layout_snapshot
        assert response.json()["closed_sections"] == []
        assert [s["id"] for s in response.json()["seats"]] == [str(seat.id)]

    def test_signed_out_gets_no_seat_map(self, api_client):
        event = EventFactory(status=Event.Status.APPROVED)
        EventSeatFactory(event=event)

        response = api_client.get(f"/events/{event.id}/seats/")
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_a_seat_is_sent_in_its_one_shape(self, attendee_user):
        event = EventFactory(status=Event.Status.APPROVED)
        seat = EventSeatFactory(event=event, status=EventSeat.Status.HELD)
        tier = seat.ticket_tier

        response = auth_client(attendee_user).get(f"/events/{event.id}/seats/")
        assert response.json()["seats"] == [
            {
                "id": str(seat.id),
                "section": seat.section,
                "row_label": seat.row_label,
                "seat_number": seat.seat_number,
                "standing": False,
                "ticket_tier": str(tier.id),
                "tier_name": tier.name,
                "price": str(tier.price),
                "status": "held",
            }
        ]

    def test_seat_map_never_exposes_who_holds_a_seat(self, attendee_user):
        event = EventFactory(status=Event.Status.APPROVED)
        EventSeatFactory(event=event, status=EventSeat.Status.HELD)

        response = auth_client(attendee_user).get(f"/events/{event.id}/seats/")
        assert response.status_code == status.HTTP_200_OK
        seat = response.json()["seats"][0]
        assert "user_id" not in seat
        assert "user" not in seat
        assert seat["status"] == "held"

    def test_pending_event_seat_map_hidden_from_buyers(self, attendee_user):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        response = auth_client(attendee_user).get(f"/events/{event.id}/seats/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_one_buyer_gets_thirty_seat_lists_a_minute(self, attendee_user):
        event = EventFactory(status=Event.Status.APPROVED)
        client = auth_client(attendee_user)
        codes = [
            client.get(f"/events/{event.id}/seats/").status_code for _ in range(31)
        ]
        assert codes[:30] == [200] * 30
        assert codes[30] == status.HTTP_429_TOO_MANY_REQUESTS

    def test_a_repeat_request_is_served_without_reading_the_seats(self, attendee_user):
        event = EventFactory(status=Event.Status.APPROVED)
        EventSeatFactory(event=event)
        client = auth_client(attendee_user)
        first = client.get(f"/events/{event.id}/seats/").json()

        with CaptureQueriesContext(connection) as queries:
            again = client.get(f"/events/{event.id}/seats/").json()
        assert again == first
        assert not any("seating_eventseat" in q["sql"] for q in queries)

    def test_a_hold_a_tier_edit_and_new_seats_all_show_at_once(
        self, organizer_user, attendee_user, django_capture_on_commit_callbacks
    ):
        event = _seated_approved_event(organizer=organizer_user)
        client = auth_client(attendee_user)
        assert client.get(f"/events/{event.id}/seats/").json()["seats"] == []

        with django_capture_on_commit_callbacks(execute=True):
            auth_client(organizer_user).post(
                f"/events/{event.id}/seats/", _plan(event), format="json"
            )
        seats = client.get(f"/events/{event.id}/seats/").json()["seats"]
        assert len(seats) == 2

        with django_capture_on_commit_callbacks(execute=True):
            client.post(
                f"/events/{event.id}/seat-holds/",
                {"seat_ids": [seats[0]["id"]]},
                format="json",
            )
        seats = client.get(f"/events/{event.id}/seats/").json()["seats"]
        assert sorted(s["status"] for s in seats) == ["available", "held"]

        event.ticket_tiers.update(name="Renamed")
        seats = client.get(f"/events/{event.id}/seats/").json()["seats"]
        assert {s["tier_name"] for s in seats} == {"Renamed"}

    def test_after_a_change_only_the_changed_seats_are_read_again(self, attendee_user):
        event = EventFactory(status=Event.Status.APPROVED)
        tier = TicketTierFactory(event=event)
        first, second, third = (
            EventSeatFactory(event=event, ticket_tier=tier) for _ in range(3)
        )
        client = auth_client(attendee_user)
        before = client.get(f"/events/{event.id}/seats/").json()

        EventSeat.objects.update(status=EventSeat.Status.BOOKED)
        seats_changed(event.id, [first.id])
        seats_changed(event.id, [second.id])
        after = client.get(f"/events/{event.id}/seats/").json()

        assert [s["id"] for s in after["seats"]] == [s["id"] for s in before["seats"]]
        assert {s["id"]: s["status"] for s in after["seats"]} == {
            str(first.id): "booked",
            str(second.id): "booked",
            str(third.id): "available",
        }
        assert after["layout"] == before["layout"]

    def test_a_seat_sold_while_the_list_is_read_is_read_again(
        self, attendee_user, monkeypatch
    ):
        event = EventFactory(status=Event.Status.APPROVED)
        seat = EventSeatFactory(event=event)
        read_seats = services._seat_rows

        def read_then_sell(event, **filters):
            rows = read_seats(event, **filters)
            monkeypatch.setattr(services, "_seat_rows", read_seats)
            EventSeat.objects.update(status=EventSeat.Status.BOOKED)
            seats_changed(event.id, [seat.id])
            return rows

        monkeypatch.setattr(services, "_seat_rows", read_then_sell)
        client = auth_client(attendee_user)
        client.get(f"/events/{event.id}/seats/")

        seats = client.get(f"/events/{event.id}/seats/").json()["seats"]
        assert [s["status"] for s in seats] == ["booked"]


# ==================================================
# POST /events/{id}/seats/
# ==================================================


class TestCreateSeats:
    def test_owner_organizer_can_create_seats(self, organizer_user):
        event = _seated_approved_event(organizer=organizer_user)
        client = auth_client(organizer_user)

        response = client.post(
            f"/events/{event.id}/seats/", _plan(event), format="json"
        )
        assert response.status_code == status.HTTP_201_CREATED
        assert EventSeat.objects.filter(event=event).count() == 2

    def test_closed_sections_get_no_seats_and_read_back_from_them(self, organizer_user):
        event = _seated_approved_event(organizer=organizer_user)
        add_sections(event, "Balcony")
        body = _plan(event, closed_sections=["Balcony"])
        del body["section_tiers"]["Balcony"]
        client = auth_client(organizer_user)

        assert (
            client.post(f"/events/{event.id}/seats/", body, format="json").status_code
            == 201
        )
        seat_map = client.get(f"/events/{event.id}/seats/").json()
        assert seat_map["closed_sections"] == ["Balcony"]
        assert {seat["section"] for seat in seat_map["seats"]} == {"Main"}

    def test_named_seats_are_created_closed(self, organizer_user):
        event = _seated_approved_event(organizer=organizer_user)
        response = auth_client(organizer_user).post(
            f"/events/{event.id}/seats/",
            _plan(
                event,
                closed_seats=[{"section": "Main", "row_label": "A", "seat_number": 2}],
            ),
            format="json",
        )
        assert response.status_code == status.HTTP_201_CREATED
        statuses = dict(
            EventSeat.objects.filter(event=event).values_list("seat_number", "status")
        )
        assert statuses == {1: EventSeat.Status.AVAILABLE, 2: EventSeat.Status.CLOSED}

    def test_a_seat_not_on_the_map_is_refused(self, organizer_user):
        event = _seated_approved_event(organizer=organizer_user)
        response = auth_client(organizer_user).post(
            f"/events/{event.id}/seats/",
            _plan(
                event,
                closed_seats=[{"section": "Main", "row_label": "A", "seat_number": 9}],
            ),
            format="json",
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert not EventSeat.objects.filter(event=event).exists()

    def test_other_organizer_cannot_create_seats(self, organizer_user):
        owner = UserFactory(role="organizer")
        event = _seated_approved_event(organizer=owner)
        client = auth_client(organizer_user)

        response = client.post(f"/events/{event.id}/seats/")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_admin_cannot_create_seats_organizer_owned_event(self, admin_user):
        """Strict-owner semantics, same as PATCH and ticket-tiers — no admin override."""
        owner = UserFactory(role="organizer")
        event = _seated_approved_event(organizer=owner)
        client = auth_client(admin_user)

        response = client.post(f"/events/{event.id}/seats/")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_unauthenticated_cannot_create_seats(self, api_client):
        event = _seated_approved_event()
        response = api_client.post(f"/events/{event.id}/seats/")
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_uncovered_sections_returns_400_naming_sections(self, organizer_user):
        event = EventFactory(organizer=organizer_user)
        add_sections(event, "Balcony")
        tier = TicketTierFactory(event=event)
        client = auth_client(organizer_user)

        response = client.post(
            f"/events/{event.id}/seats/",
            {"section_tiers": {"Main": str(tier.id)}},
            format="json",
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert response.data["sections"] == ["Balcony"]

    def test_a_cancelled_event_gets_no_seats(self, organizer_user):
        event = _seated_approved_event(organizer=organizer_user)
        Event.objects.filter(pk=event.pk).update(status=Event.Status.CANCELLED)

        response = auth_client(organizer_user).post(
            f"/events/{event.id}/seats/", _plan(event), format="json"
        )
        assert response.status_code == status.HTTP_409_CONFLICT
        assert not EventSeat.objects.filter(event=event).exists()

    def test_creating_seats_twice_returns_409(self, organizer_user):
        event = _seated_approved_event(organizer=organizer_user)
        client = auth_client(organizer_user)
        client.post(f"/events/{event.id}/seats/", _plan(event), format="json")

        response = client.post(
            f"/events/{event.id}/seats/", _plan(event), format="json"
        )
        assert response.status_code == status.HTTP_409_CONFLICT


# ==================================================
# POST /events/{id}/seat-holds/
# ==================================================


class TestHoldSeats:
    def _event_with_seats(self, organizer):
        event = _seated_approved_event(organizer=organizer)
        auth_client(organizer).post(
            f"/events/{event.id}/seats/", _plan(event), format="json"
        )
        return event

    def test_hold_returns_hold_id_and_seats(self, organizer_user, attendee_user):
        event = self._event_with_seats(organizer_user)
        seat_ids = list(
            EventSeat.objects.filter(event=event).values_list("id", flat=True)
        )
        client = auth_client(attendee_user)

        response = client.post(
            f"/events/{event.id}/seat-holds/", {"seat_ids": [str(s) for s in seat_ids]}
        )
        assert response.status_code == status.HTTP_201_CREATED
        assert "hold_id" in response.data
        assert 290 <= response.data["expires_in"] <= 300
        assert len(response.data["seats"]) == len(seat_ids)
        assert all(s["status"] == "held" for s in response.data["seats"])

    def test_unauthenticated_cannot_hold(self, api_client, organizer_user):
        event = self._event_with_seats(organizer_user)
        seat_id = str(EventSeat.objects.filter(event=event).first().id)

        response = api_client.post(
            f"/events/{event.id}/seat-holds/", {"seat_ids": [seat_id]}
        )
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_hold_conflict_returns_409_naming_seats(
        self, organizer_user, attendee_user
    ):
        event = self._event_with_seats(organizer_user)
        seat_id = str(EventSeat.objects.filter(event=event).first().id)
        auth_client(UserFactory(role="attendee")).post(
            f"/events/{event.id}/seat-holds/", {"seat_ids": [seat_id]}
        )

        response = auth_client(attendee_user).post(
            f"/events/{event.id}/seat-holds/", {"seat_ids": [seat_id]}
        )
        assert response.status_code == status.HTTP_409_CONFLICT
        assert {str(sid) for sid in response.data["seat_ids"]} == {seat_id}

    def test_over_cap_returns_400(self, organizer_user, attendee_user):
        event = self._event_with_seats(organizer_user)
        import uuid

        too_many = [str(uuid.uuid4()) for _ in range(MAX_SEATS_PER_HOLD + 1)]

        response = auth_client(attendee_user).post(
            f"/events/{event.id}/seat-holds/", {"seat_ids": too_many}
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_hold_against_non_approved_event_returns_409(self, organizer_user):
        event = EventFactory(
            organizer=organizer_user,
            status=Event.Status.PENDING_APPROVAL,
        )
        seat = EventSeatFactory(event=event)

        response = auth_client(organizer_user).post(
            f"/events/{event.id}/seat-holds/", {"seat_ids": [str(seat.id)]}
        )
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_attendee_cannot_see_or_hold_seats_on_pending_event(
        self, organizer_user, attendee_user
    ):
        event = EventFactory(
            organizer=organizer_user,
            status=Event.Status.PENDING_APPROVAL,
        )
        seat = EventSeatFactory(event=event)

        response = auth_client(attendee_user).post(
            f"/events/{event.id}/seat-holds/", {"seat_ids": [str(seat.id)]}
        )
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_hold_unknown_seat_id_returns_400_naming_seat_ids(
        self, organizer_user, attendee_user
    ):
        event = self._event_with_seats(organizer_user)
        unknown_id = str(uuid.uuid4())

        response = auth_client(attendee_user).post(
            f"/events/{event.id}/seat-holds/", {"seat_ids": [unknown_id]}
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert {str(sid) for sid in response.data["seat_ids"]} == {unknown_id}

    @pytest.mark.django_db(transaction=True)
    def test_hold_returns_409_when_seat_row_is_locked_by_another_transaction(
        self, organizer_user, attendee_user
    ):
        event = self._event_with_seats(organizer_user)
        seat_id = str(EventSeat.objects.filter(event=event).first().id)

        lock_acquired = threading.Event()
        release_lock = threading.Event()

        def hold_row_lock():
            with connection.cursor() as cursor:
                cursor.execute("BEGIN")
                cursor.execute(
                    "SELECT id FROM seating_eventseat WHERE id = %s FOR UPDATE",
                    [seat_id],
                )
                lock_acquired.set()
                release_lock.wait(timeout=10)
                cursor.execute("COMMIT")
            connection.close()

        locker = threading.Thread(target=hold_row_lock)
        locker.start()
        lock_acquired.wait(timeout=10)

        try:
            response = auth_client(attendee_user).post(
                f"/events/{event.id}/seat-holds/", {"seat_ids": [seat_id]}
            )
        finally:
            release_lock.set()
            locker.join(timeout=10)

        assert not locker.is_alive(), "locking thread hung — test setup is broken"
        assert response.status_code == status.HTTP_409_CONFLICT
        assert "being processed by another request" in response.data["detail"]

    def _book(self, client, event, seat_id):
        hold = client.post(f"/events/{event.id}/seat-holds/", {"seat_ids": [seat_id]})
        booking = client.post("/bookings/", {"hold_id": hold.data["hold_id"]})
        return Booking.objects.get(id=booking.data["id"])

    def test_picking_a_seat_keeps_the_buyers_unpaid_booking(
        self, organizer_user, attendee_user
    ):
        event = self._event_with_seats(organizer_user)
        seat_a, seat_b = EventSeat.objects.filter(event=event)[:2]
        client = auth_client(attendee_user)
        first = self._book(client, event, str(seat_a.id))

        response = client.post(
            f"/events/{event.id}/seat-holds/", {"seat_ids": [str(seat_b.id)]}
        )

        assert response.status_code == status.HTTP_201_CREATED
        first.refresh_from_db()
        assert first.status == Booking.Status.PENDING

    def test_letting_go_frees_the_users_unpaid_booking(
        self, organizer_user, attendee_user
    ):
        event = self._event_with_seats(organizer_user)
        seat = EventSeat.objects.filter(event=event).first()
        client = auth_client(attendee_user)
        booking = self._book(client, event, str(seat.id))

        response = client.delete(f"/events/{event.id}/seat-holds/")

        assert response.status_code == status.HTTP_204_NO_CONTENT
        booking.refresh_from_db()
        seat.refresh_from_db()
        assert booking.status == Booking.Status.CANCELLED
        assert seat.status == EventSeat.Status.AVAILABLE

    def test_letting_go_frees_a_hold_that_never_became_a_booking(
        self, organizer_user, attendee_user
    ):
        event = self._event_with_seats(organizer_user)
        mine, theirs = EventSeat.objects.filter(event=event)[:2]
        client = auth_client(attendee_user)
        client.post(f"/events/{event.id}/seat-holds/", {"seat_ids": [str(mine.id)]})
        other = auth_client(UserFactory())
        other.post(f"/events/{event.id}/seat-holds/", {"seat_ids": [str(theirs.id)]})

        response = client.delete(f"/events/{event.id}/seat-holds/")

        assert response.status_code == status.HTTP_204_NO_CONTENT
        mine.refresh_from_db()
        theirs.refresh_from_db()
        assert mine.status == EventSeat.Status.AVAILABLE
        assert theirs.status == EventSeat.Status.HELD

    def test_letting_go_requires_sign_in(self, api_client, organizer_user):
        event = self._event_with_seats(organizer_user)

        response = api_client.delete(f"/events/{event.id}/seat-holds/")

        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_a_standing_quantity_holds_spots_the_server_picks(self, attendee_user):
        event = standing_event()

        response = auth_client(attendee_user).post(
            f"/events/{event.id}/seat-holds/",
            {"section": "Pit", "quantity": 2},
            format="json",
        )

        assert response.status_code == status.HTTP_201_CREATED
        assert [s["standing"] for s in response.data["seats"]] == [True, True]

    @pytest.mark.parametrize(
        "body",
        [
            {},
            {"section": "Pit"},
            {"quantity": 2},
            {"seat_ids": [str(uuid.uuid4())], "section": "Pit", "quantity": 1},
            {"section": "Pit", "quantity": 0},
        ],
    )
    def test_a_hold_is_by_seat_or_by_standing_quantity(
        self, organizer_user, attendee_user, body
    ):
        event = self._event_with_seats(organizer_user)

        response = auth_client(attendee_user).post(
            f"/events/{event.id}/seat-holds/", body, format="json"
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_clicking_a_held_seat_again_releases_only_it(
        self, organizer_user, attendee_user
    ):
        event = self._event_with_seats(organizer_user)
        first, second = EventSeat.objects.filter(event=event)
        client = auth_client(attendee_user)
        for seat in (first, second):
            client.post(
                f"/events/{event.id}/seat-holds/",
                {"seat_ids": [str(seat.id)]},
                format="json",
            )

        response = client.delete(f"/events/{event.id}/seat-holds/{first.id}/")
        again = client.delete(f"/events/{event.id}/seat-holds/{first.id}/")

        assert response.status_code == again.status_code == 204
        first.refresh_from_db()
        second.refresh_from_db()
        assert (first.status, second.status) == ("available", "held")

    def test_another_buyer_cannot_release_a_seat(self, organizer_user, attendee_user):
        event = self._event_with_seats(organizer_user)
        seat = EventSeat.objects.filter(event=event).first()
        auth_client(attendee_user).post(
            f"/events/{event.id}/seat-holds/",
            {"seat_ids": [str(seat.id)]},
            format="json",
        )

        response = auth_client(UserFactory(role="attendee")).delete(
            f"/events/{event.id}/seat-holds/{seat.id}/"
        )

        assert response.status_code == 204
        seat.refresh_from_db()
        assert seat.status == "held"

    def test_releasing_a_seat_needs_a_visible_event_and_a_login(
        self, api_client, attendee_user
    ):
        event = _seated_approved_event()
        Event.objects.filter(pk=event.pk).update(status=Event.Status.PENDING_APPROVAL)
        path = f"/events/{event.id}/seat-holds/{uuid.uuid4()}/"

        assert auth_client(attendee_user).delete(path).status_code == 404
        assert api_client.delete(path).status_code == 401


def test_hold_and_checkout_have_a_configured_throttle():
    rates = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]
    assert rates[EventSeatHoldView.throttle_scope] == "60/min"
    assert rates[EventSeatListView.throttle_scope] == "30/min"
    assert EventSeatHoldDetailView.throttle_scope == EventSeatHoldView.throttle_scope
    assert rates[BookingCheckoutView.throttle_scope] == "20/min"


# ==================================================
# PATCH /events/{id}/seats/{seat_id}/
# ==================================================


class TestCloseSeat:
    def _url(self, seat):
        return f"/events/{seat.event_id}/seats/{seat.id}/"

    def test_owner_closes_and_reopens_an_unsold_seat(self, organizer_user):
        seat = EventSeatFactory(event=EventFactory(organizer=organizer_user))
        client = auth_client(organizer_user)

        closed = client.patch(self._url(seat), {"status": "closed"}, format="json")
        assert closed.status_code == 200 and closed.data["status"] == "closed"
        reopened = client.patch(self._url(seat), {"status": "available"}, format="json")
        assert reopened.data["status"] == "available"

    def test_a_held_or_sold_seat_cant_be_closed(self, organizer_user):
        client = auth_client(organizer_user)
        for state in (EventSeat.Status.HELD, EventSeat.Status.BOOKED):
            seat = EventSeatFactory(
                event=EventFactory(organizer=organizer_user), status=state
            )
            response = client.patch(
                self._url(seat), {"status": "closed"}, format="json"
            )
            assert response.status_code == 409
            seat.refresh_from_db()
            assert seat.status == state

    def test_only_the_owner_closes_seats(self, organizer_user, admin_user):
        seat = EventSeatFactory()
        for user in (organizer_user, admin_user):
            response = auth_client(user).patch(
                self._url(seat), {"status": "closed"}, format="json"
            )
            assert response.status_code == 403

    def test_only_closed_or_available_can_be_asked_for(self, organizer_user):
        seat = EventSeatFactory(event=EventFactory(organizer=organizer_user))
        response = auth_client(organizer_user).patch(
            self._url(seat), {"status": "booked"}, format="json"
        )
        assert response.status_code == 400

    def test_a_closed_seat_cant_be_held(self, attendee_user):
        seat = EventSeatFactory(status=EventSeat.Status.CLOSED)
        response = auth_client(attendee_user).post(
            f"/events/{seat.event_id}/seat-holds/", {"seat_ids": [str(seat.id)]}
        )
        assert response.status_code == 409
