import threading
from datetime import timedelta
from unittest.mock import MagicMock, patch

import pytest
from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import status
from rest_framework.generics import GenericAPIView
from rest_framework.test import APIClient

from apps.audit.models import AuditEntry
from apps.bookings.factories import BookingFactory
from apps.bookings.models import Booking
from apps.categories.factories import CategoryFactory
from apps.common.constants import Roles
from apps.payments.models import Refund, RefundItem
from apps.payouts.factories import PartnerFactory
from apps.seating.factories import EventSeatFactory
from apps.seating.models import EventSeat
from apps.sports.factories import LeagueFactory, SportFactory, TeamFactory
from apps.tickets.factories import TicketFactory
from apps.tickets.models import Ticket
from apps.users.factories import UserFactory
from apps.venues.factories import VenueFactory, VenueLayoutFactory
from tests.helpers import (
    add_sections,
    auth_client,
    event_payload,
    paid_booking,
    png_upload,
    race,
    results,
    sell_ticket,
    wall_clock,
    with_a_seat,
)

from ..factories import EventFactory, TicketTierFactory
from ..models import Event, TicketTier
from ..services import reject_event

pytestmark = pytest.mark.django_db


# ==================================================
# GET /events/ (list) — visibility rules
# ==================================================


class TestListEvents:
    url = "/events/"

    def test_anonymous_sees_only_approved_and_completed(self, api_client):
        EventFactory(status=Event.Status.APPROVED, title="Approved")
        EventFactory(status=Event.Status.COMPLETED, title="Completed")
        EventFactory(status=Event.Status.PENDING_APPROVAL, title="Pending")
        EventFactory(status=Event.Status.REJECTED, title="Rejected")
        EventFactory(status=Event.Status.CANCELLED, title="Cancelled")

        response = api_client.get(self.url)
        assert response.status_code == status.HTTP_200_OK
        titles = {e["title"] for e in results(response)}
        assert titles == {"Approved", "Completed"}

    def test_attendee_sees_only_approved_and_completed(self, attendee_user):
        EventFactory(status=Event.Status.APPROVED, title="Approved")
        EventFactory(status=Event.Status.PENDING_APPROVAL, title="Pending")

        client = auth_client(attendee_user)
        response = client.get(self.url)
        titles = {e["title"] for e in results(response)}
        assert titles == {"Approved"}

    def test_organizer_sees_own_events_at_any_status(self, organizer_user):
        EventFactory(
            organizer=organizer_user,
            status=Event.Status.PENDING_APPROVAL,
            title="Mine Pending",
        )
        EventFactory(
            organizer=organizer_user,
            status=Event.Status.REJECTED,
            title="Mine Rejected",
        )

        client = auth_client(organizer_user)
        response = client.get(self.url)
        titles = {e["title"] for e in results(response)}
        assert titles == {"Mine Pending", "Mine Rejected"}

    def test_organizer_does_not_see_other_organizers_pending_event(
        self, organizer_user
    ):
        other = UserFactory(role=Roles.ORGANIZER)
        EventFactory(
            organizer=other, status=Event.Status.PENDING_APPROVAL, title="Not Mine"
        )

        client = auth_client(organizer_user)
        response = client.get(self.url)
        titles = {e["title"] for e in results(response)}
        assert "Not Mine" not in titles

    def test_organizer_sees_other_organizers_approved_event(self, organizer_user):
        other = UserFactory(role=Roles.ORGANIZER)
        EventFactory(
            organizer=other, status=Event.Status.APPROVED, title="Other Approved"
        )

        client = auth_client(organizer_user)
        response = client.get(self.url)
        titles = {e["title"] for e in results(response)}
        assert "Other Approved" in titles

    def test_admin_sees_everything(self, admin_client):
        EventFactory(status=Event.Status.PENDING_APPROVAL, title="Pending")
        EventFactory(status=Event.Status.REJECTED, title="Rejected")
        EventFactory(status=Event.Status.CANCELLED, title="Cancelled")

        response = admin_client.get(self.url)
        titles = {e["title"] for e in results(response)}
        assert {"Pending", "Rejected", "Cancelled"} <= titles

    def test_soft_deleted_event_excluded_for_everyone(self, admin_client):
        event = EventFactory(status=Event.Status.APPROVED, title="Gone")
        event.is_active = False
        event.save(update_fields=["is_active"])

        response = admin_client.get(self.url)
        titles = {e["title"] for e in results(response)}
        assert "Gone" not in titles

    # ---- filters ----

    def test_filter_by_event_type(self, api_client):
        EventFactory(
            status=Event.Status.APPROVED,
            event_type=Event.EventType.GENERAL,
            title="General",
        )
        EventFactory(
            status=Event.Status.APPROVED,
            event_type=Event.EventType.SPORTS_MATCH,
            title="Match",
        )
        response = api_client.get(
            self.url, {"event_type": Event.EventType.SPORTS_MATCH}
        )
        titles = {e["title"] for e in results(response)}
        assert titles == {"Match"}

    def test_filter_by_status(self, admin_client):
        EventFactory(status=Event.Status.APPROVED, title="Approved")
        EventFactory(status=Event.Status.REJECTED, title="Rejected")
        EventFactory(status=Event.Status.CANCELLED, title="Cancelled")

        response = admin_client.get(self.url, {"status": Event.Status.REJECTED})
        titles = {e["title"] for e in results(response)}
        assert titles == {"Rejected"}

    def test_status_filter_composes_with_visibility_not_bypass_it(self, api_client):
        EventFactory(status=Event.Status.PENDING_APPROVAL, title="Hidden Pending")

        response = api_client.get(self.url, {"status": Event.Status.PENDING_APPROVAL})
        assert response.status_code == status.HTTP_200_OK
        titles = {e["title"] for e in results(response)}
        assert titles == set()

    def test_filter_by_category(self, api_client):
        target_category = CategoryFactory()
        EventFactory(
            status=Event.Status.APPROVED, category=target_category, title="Target"
        )
        EventFactory(status=Event.Status.APPROVED, title="Other")
        response = api_client.get(self.url, {"category": str(target_category.id)})
        titles = {e["title"] for e in results(response)}
        assert titles == {"Target"}

    def test_filter_by_country_takes_only_offered_codes(self, api_client):
        EventFactory(
            status=Event.Status.APPROVED,
            title="In Lahore",
            venue=VenueFactory(country="PK", time_zone="Asia/Karachi"),
        )
        EventFactory(status=Event.Status.APPROVED, title="In Nairobi")

        response = api_client.get(self.url, {"country": "PK"})
        assert [e["title"] for e in results(response)] == ["In Lahore"]
        assert api_client.get(self.url, {"country": "Pakistan"}).status_code == 400

    def test_locations_list_the_places_with_events_to_browse(self, api_client):
        lahore = VenueFactory(city="Lahore", country="PK", time_zone="Asia/Karachi")
        EventFactory(status=Event.Status.APPROVED, venue=lahore)
        EventFactory(status=Event.Status.APPROVED, venue=lahore)
        hidden = {"country": "GB", "time_zone": "Europe/London"}
        EventFactory(
            status=Event.Status.PENDING_APPROVAL,
            venue=VenueFactory(city="Leeds", **hidden),
        )
        EventFactory(
            status=Event.Status.CANCELLED, venue=VenueFactory(city="York", **hidden)
        )
        EventFactory(
            status=Event.Status.APPROVED,
            is_active=False,
            venue=VenueFactory(city="Bath", **hidden),
        )
        now = timezone.now()
        EventFactory(
            status=Event.Status.COMPLETED,
            venue=VenueFactory(city="Ripon", **hidden),
            start_datetime=now - timedelta(days=2),
            end_datetime=now - timedelta(days=1),
        )
        EventFactory(
            status=Event.Status.APPROVED,
            venue=VenueFactory(city="Hull", **hidden),
            start_datetime=now - timedelta(hours=1),
            end_datetime=now + timedelta(hours=1),
        )
        EventFactory(
            status=Event.Status.APPROVED,
            event_type=Event.EventType.SPORTS_MATCH,
            venue=VenueFactory(city="Derby", **hidden),
        )

        response = api_client.get("/events/locations/")
        assert response.status_code == status.HTTP_200_OK
        assert response.data == [{"country": "PK", "city": "Lahore"}]

    def test_lists_read_every_events_time_zone_in_one_query(self, admin_client):
        url = "/events/"

        def queries():
            with CaptureQueriesContext(connection) as captured:
                assert admin_client.get(url).status_code == status.HTTP_200_OK
            return len(captured)

        EventFactory(status=Event.Status.PENDING_APPROVAL)
        one = queries()
        EventFactory.create_batch(3, status=Event.Status.PENDING_APPROVAL)
        assert queries() == one

    def test_each_event_in_a_list_shows_its_own_venue_and_category(self, api_client):
        events = [
            EventFactory(
                status=Event.Status.APPROVED,
                venue=VenueFactory(name=f"Hall {n}"),
                category=CategoryFactory(name=f"Kind {n}"),
            )
            for n in range(3)
        ]
        results = api_client.get("/events/").json()["results"]
        assert {
            e["id"]: (e["venue"]["name"], e["category"]["name"]) for e in results
        } == {str(e.id): (e.venue.name, e.category.name) for e in events}

    def test_events_read_back_their_venue_category_and_teams(self, api_client):
        venue = VenueFactory(name="The Foundry", city="Riverside")
        category = CategoryFactory(name="Football")
        home, away = TeamFactory(name="Harbour Athletic"), TeamFactory(name="Eastfield")
        league = LeagueFactory(name="Riverside League")
        EventFactory(
            status=Event.Status.APPROVED,
            venue=venue,
            category=category,
            event_type=Event.EventType.SPORTS_MATCH,
            league=league,
            home_team=home,
            away_team=away,
        )

        event = results(api_client.get(self.url))[0]

        assert {key: event["venue"][key] for key in ("id", "name", "city")} == {
            "id": str(venue.id),
            "name": "The Foundry",
            "city": "Riverside",
        }
        assert event["category"]["name"] == "Football"
        assert event["league"]["name"] == "Riverside League"
        assert [event["home_team"]["name"], event["away_team"]["name"]] == [
            "Harbour Athletic",
            "Eastfield",
        ]

    def test_public_list_skips_the_workspace_facts(self, api_client):
        EventFactory(status=Event.Status.APPROVED)
        with CaptureQueriesContext(connection) as captured:
            assert api_client.get(self.url).status_code == status.HTTP_200_OK
        assert not any("audit_auditentry" in q["sql"] for q in captured)

    def test_filter_by_city_case_insensitive(self, api_client):
        venue = VenueFactory(city="Nairobi")
        EventFactory(status=Event.Status.APPROVED, venue=venue, title="Nairobi Event")
        EventFactory(
            status=Event.Status.APPROVED,
            venue=VenueFactory(city="Mombasa"),
            title="Mombasa Event",
        )
        response = api_client.get(self.url, {"city": "NAIROBI"})
        titles = {e["title"] for e in results(response)}
        assert titles == {"Nairobi Event"}

    def test_filter_by_date_range(self, api_client):
        near = timezone.now() + timedelta(days=1)
        far = timezone.now() + timedelta(days=100)
        EventFactory(
            status=Event.Status.APPROVED,
            start_datetime=near,
            end_datetime=near + timedelta(hours=2),
            title="Near",
        )
        EventFactory(
            status=Event.Status.APPROVED,
            start_datetime=far,
            end_datetime=far + timedelta(hours=2),
            title="Far",
        )

        response = api_client.get(
            self.url,
            {
                "date_from": near.date().isoformat(),
                "date_to": (near + timedelta(days=5)).date().isoformat(),
            },
        )
        titles = {e["title"] for e in results(response)}
        assert titles == {"Near"}

    def test_filter_by_search_matches_title_and_description(self, api_client):
        EventFactory(
            status=Event.Status.APPROVED,
            title="Jazz Night",
            description="An evening of jazz.",
        )
        EventFactory(
            status=Event.Status.APPROVED,
            title="Football Final",
            description="The big match.",
        )

        response = api_client.get(self.url, {"search": "jazz"})
        titles = {e["title"] for e in results(response)}
        assert titles == {"Jazz Night"}

    @pytest.mark.parametrize(
        "words", ["foundry", "riverside", "harbour", "rovers", "premier league"]
    )
    def test_search_finds_the_venue_its_city_the_teams_and_the_league(
        self, api_client, words
    ):
        match = EventFactory(
            title="Cup final",
            venue=VenueFactory(name="The Foundry", city="Riverside"),
            home_team=TeamFactory(name="Harbour Athletic"),
            away_team=TeamFactory(name="Eastfield Rovers"),
            league=LeagueFactory(name="Coastal Premier League"),
        )
        EventFactory(title="Elsewhere")
        EventFactory(
            title="Not public", venue=match.venue, status=Event.Status.REJECTED
        )

        found = results(api_client.get(self.url, {"search": words}))

        assert [event["id"] for event in found] == [str(match.id)]

    def test_shows_the_lowest_and_highest_price(self, api_client):
        event = EventFactory()
        TicketTierFactory(event=event, price="45.00")
        TicketTierFactory(event=event, price="20.00")

        listed = results(api_client.get(self.url))[0]

        assert (listed["lowest_price"], listed["highest_price"]) == ("20.00", "45.00")

    @pytest.mark.parametrize(
        "statuses,sold_out",
        [
            ([], False),
            (["closed"], False),
            (["booked", "available"], False),
            (["booked", "held"], False),
            (["booked", "closed"], True),
        ],
    )
    def test_sold_out_means_booked_with_nothing_left(
        self, api_client, statuses, sold_out
    ):
        event = EventFactory()
        tier = TicketTierFactory(event=event)
        for seat_status in statuses:
            EventSeatFactory(
                event=event, ticket_tier=tier, status=EventSeat.Status(seat_status)
            )

        assert results(api_client.get(self.url))[0]["sold_out"] is sold_out


# ==================================================
# GET /events/{id}/ (retrieve)
# ==================================================


class TestRetrieveEvent:
    def test_anonymous_can_retrieve_approved_event(self, api_client):
        event = EventFactory(status=Event.Status.APPROVED)
        response = api_client.get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_200_OK
        assert response.data["id"] == str(event.pk)

    def test_anonymous_cannot_retrieve_pending_event(self, api_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        response = api_client.get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_organizer_can_retrieve_own_pending_event(self, organizer_user):
        event = EventFactory(
            organizer=organizer_user, status=Event.Status.PENDING_APPROVAL
        )
        client = auth_client(organizer_user)
        response = client.get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_200_OK

    def test_organizer_cannot_retrieve_other_organizers_pending_event(
        self, organizer_user
    ):
        other = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=other, status=Event.Status.PENDING_APPROVAL)
        client = auth_client(organizer_user)
        response = client.get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_says_when_the_event_is_sold_out(self, api_client):
        event = EventFactory()
        tier = TicketTierFactory(event=event, price="30.00")
        EventSeatFactory(event=event, ticket_tier=tier, status=EventSeat.Status.BOOKED)

        response = api_client.get(f"/events/{event.pk}/")

        assert response.data["sold_out"] is True
        assert response.data["lowest_price"] == "30.00"

    def test_soft_deleted_event_returns_404(self, admin_client):
        event = EventFactory(status=Event.Status.APPROVED)
        event.is_active = False
        event.save(update_fields=["is_active"])
        response = admin_client.get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_ticket_holder_can_retrieve_pending_event_and_tiers(self, attendee_user):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        sell_ticket(event, user=attendee_user)
        client = auth_client(attendee_user)

        assert client.get(f"/events/{event.pk}/").status_code == status.HTTP_200_OK
        tiers = client.get(f"/events/{event.pk}/ticket-tiers/")
        assert tiers.status_code == status.HTTP_200_OK
        assert len(tiers.data) == 1

    @pytest.mark.parametrize(
        "booking_status", [Booking.Status.PENDING, Booking.Status.REFUNDED]
    )
    def test_unpaid_or_refunded_booking_does_not_reveal_pending_event(
        self, attendee_user, booking_status
    ):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        sell_ticket(event, status=booking_status, user=attendee_user)
        response = auth_client(attendee_user).get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_other_users_ticket_does_not_reveal_pending_event(self, attendee_user):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        sell_ticket(event)
        response = auth_client(attendee_user).get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_ticket_holder_can_still_see_a_sent_back_event(self, attendee_user):
        event = EventFactory(status=Event.Status.REJECTED)
        sell_ticket(event, user=attendee_user)
        response = auth_client(attendee_user).get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_200_OK

    @pytest.mark.parametrize("trashed", [False, True])
    def test_refunded_buyer_can_retrieve_cancelled_event(self, attendee_user, trashed):
        event = EventFactory(status=Event.Status.CANCELLED, is_active=not trashed)
        sell_ticket(event, status=Booking.Status.REFUNDED, user=attendee_user)

        response = auth_client(attendee_user).get(f"/events/{event.pk}/")

        assert response.status_code == status.HTTP_200_OK
        assert response.data["status"] == Event.Status.CANCELLED

    def test_cancelled_event_stays_hidden_from_other_users(self, attendee_user):
        event = EventFactory(status=Event.Status.CANCELLED)
        sell_ticket(event, status=Booking.Status.REFUNDED)
        response = auth_client(attendee_user).get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_buyer_can_retrieve_completed_event_after_it_is_trashed(
        self, attendee_user
    ):
        event = EventFactory(status=Event.Status.COMPLETED, is_active=False)
        sell_ticket(event, user=attendee_user)
        response = auth_client(attendee_user).get(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_200_OK

    def test_ticket_holder_pending_event_stays_out_of_list(self, attendee_user):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        sell_ticket(event, user=attendee_user)
        response = auth_client(attendee_user).get("/events/")
        assert str(event.pk) not in {row["id"] for row in results(response)}


# ==================================================
# POST /events/ (create)
# ==================================================


class TestCreateEvent:
    url = "/events/"

    def test_organizer_create_lands_pending_approval(self, organizer_user):
        client = auth_client(organizer_user)
        response = client.post(self.url, event_payload(), format="json")
        assert response.status_code == status.HTTP_201_CREATED, response.data
        assert response.data["status"] == Event.Status.PENDING_APPROVAL
        assert str(response.data["organizer"]) == str(organizer_user.id)

    def test_admin_create_lands_approved(self, admin_user):
        client = auth_client(admin_user)
        response = client.post(self.url, event_payload(), format="json")
        assert response.status_code == status.HTTP_201_CREATED, response.data
        assert response.data["status"] == Event.Status.APPROVED

    def test_a_photo_can_be_sent_with_the_event(self, organizer_user):
        payload = event_payload(photo=png_upload())
        response = auth_client(organizer_user).post(
            self.url, payload, format="multipart"
        )
        assert response.status_code == status.HTTP_201_CREATED, response.data
        assert "/event_photos/photo" in response.data["photo"]
        assert response.data["photo"].endswith(".webp")
        assert "/event_photos/small/photo" in response.data["photo_small"]

    def test_relations_are_written_as_ids_and_read_back_whole(self, admin_user):
        payload = event_payload()
        response = auth_client(admin_user).post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_201_CREATED, response.data
        assert response.data["venue"]["id"] == payload["venue"]
        assert response.data["category"]["id"] == payload["category"]

        nested = event_payload(venue={"id": payload["venue"]})
        bad = auth_client(admin_user).post(self.url, nested, format="json")
        assert bad.status_code == status.HTTP_400_BAD_REQUEST
        assert "venue" in bad.data

    def test_event_longer_than_14_days_rejected(self, organizer_user):
        start = timezone.now() + timedelta(days=10)
        response = auth_client(organizer_user).post(
            self.url,
            event_payload(end_datetime=wall_clock(start + timedelta(days=15))),
            format="json",
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "end_datetime" in response.data

    def test_event_more_than_2_years_ahead_rejected(self, admin_user):
        start = timezone.now() + timedelta(days=731)
        response = auth_client(admin_user).post(
            self.url,
            event_payload(
                start_datetime=wall_clock(start),
                end_datetime=wall_clock(start + timedelta(hours=3)),
            ),
            format="json",
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "start_datetime" in response.data

    def test_organizer_needs_24_hours_notice_but_admin_does_not(
        self, organizer_user, admin_user
    ):
        start = timezone.now() + timedelta(hours=6)
        payload = event_payload(
            start_datetime=wall_clock(start),
            end_datetime=wall_clock(start + timedelta(hours=3)),
        )
        response = auth_client(organizer_user).post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "start_datetime" in response.data
        response = auth_client(admin_user).post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_201_CREATED, response.data

    def test_attendee_cannot_create(self, attendee_user):
        client = auth_client(attendee_user)
        response = client.post(self.url, event_payload(), format="json")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_cannot_create(self, api_client):
        response = api_client.post(self.url, event_payload(), format="json")
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_invalid_payload_rejected(self, organizer_user):
        client = auth_client(organizer_user)
        response = client.post(self.url, {"title": "Only A Title"}, format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_end_before_start_rejected(self, organizer_user):
        client = auth_client(organizer_user)
        start = timezone.now() + timedelta(days=5)
        payload = event_payload(
            start_datetime=wall_clock(start),
            end_datetime=wall_clock(start - timedelta(hours=1)),
        )
        response = client.post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_slug_auto_generated(self, organizer_user):
        client = auth_client(organizer_user)
        response = client.post(
            self.url, event_payload(title="My Great Event"), format="json"
        )
        assert response.data["slug"].startswith("my-great-event-")


# ==================================================
# POST /events/ with event_type=sports_match — admin-only
# ==================================================


class TestCreateSportsMatchEvent:
    url = "/events/"

    def _teams(self):
        sport = SportFactory()
        return TeamFactory(sport=sport), TeamFactory(sport=sport)

    def test_admin_can_create_sports_match_event(self, admin_user):
        home, away = self._teams()
        client = auth_client(admin_user)
        payload = event_payload(
            event_type=Event.EventType.SPORTS_MATCH,
            home_team=str(home.id),
            away_team=str(away.id),
            category=str(CategoryFactory(admin_only=True).id),
        )
        response = client.post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_201_CREATED, response.data
        assert response.data["status"] == Event.Status.APPROVED

    def test_sports_match_outside_the_sports_category_rejected(self, admin_user):
        home, away = self._teams()
        payload = event_payload(
            event_type=Event.EventType.SPORTS_MATCH,
            home_team=str(home.id),
            away_team=str(away.id),
        )
        response = auth_client(admin_user).post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "category" in response.data

    def test_organizer_cannot_use_an_admin_only_category(self, organizer_user):
        payload = event_payload(category=str(CategoryFactory(admin_only=True).id))
        response = auth_client(organizer_user).post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "category" in response.data

    def test_organizer_cannot_create_sports_match_event(self, organizer_user):
        home, away = self._teams()
        client = auth_client(organizer_user)
        payload = event_payload(
            event_type=Event.EventType.SPORTS_MATCH,
            home_team=str(home.id),
            away_team=str(away.id),
        )
        response = client.post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_sports_match_requires_both_teams(self, admin_user):
        home, _away = self._teams()
        client = auth_client(admin_user)
        payload = event_payload(
            event_type=Event.EventType.SPORTS_MATCH, home_team=str(home.id)
        )
        response = client.post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_sports_match_teams_must_differ(self, admin_user):
        home, _away = self._teams()
        client = auth_client(admin_user)
        payload = event_payload(
            event_type=Event.EventType.SPORTS_MATCH,
            home_team=str(home.id),
            away_team=str(home.id),
        )
        response = client.post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_teams_from_different_sports_rejected(self, admin_user):
        home = TeamFactory(sport=SportFactory())
        away = TeamFactory(sport=SportFactory())
        client = auth_client(admin_user)
        payload = event_payload(
            event_type=Event.EventType.SPORTS_MATCH,
            home_team=str(home.id),
            away_team=str(away.id),
        )
        response = client.post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_general_event_cannot_set_home_team(self, admin_user):
        home, away = self._teams()
        client = auth_client(admin_user)
        payload = event_payload(
            event_type=Event.EventType.GENERAL,
            home_team=str(home.id),
            away_team=str(away.id),
        )
        response = client.post(self.url, payload, format="json")
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_organizer_cannot_convert_own_event_to_sports_match(self, organizer_user):
        home, away = self._teams()
        event = EventFactory(
            organizer=organizer_user,
            event_type=Event.EventType.GENERAL,
            status=Event.Status.PENDING_APPROVAL,
        )
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/",
            {
                "event_type": Event.EventType.SPORTS_MATCH,
                "home_team": str(home.id),
                "away_team": str(away.id),
            },
            format="json",
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN


# ==================================================
# PATCH /events/{id}/ (update)
# ==================================================


class TestUpdateEvent:
    def test_owner_can_update_own_event(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/", {"title": "Updated"}, format="json"
        )
        assert response.status_code == status.HTTP_200_OK
        assert response.data["title"] == "Updated"

    def test_non_owner_organizer_cannot_update(self, organizer_user):
        other = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=other, status=Event.Status.APPROVED)
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/", {"title": "Hijacked"}, format="json"
        )
        assert response.status_code in (
            status.HTTP_403_FORBIDDEN,
            status.HTTP_404_NOT_FOUND,
        )

    def test_admin_cannot_update_organizers_event(self, admin_user):
        organizer_user = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        client = auth_client(admin_user)
        response = client.patch(
            f"/events/{event.pk}/", {"title": "Admin Edit"}, format="json"
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_admin_can_update_own_event(self, admin_user):
        event = EventFactory(organizer=admin_user, status=Event.Status.APPROVED)
        client = auth_client(admin_user)
        response = client.patch(
            f"/events/{event.pk}/", {"title": "Admin Self Edit"}, format="json"
        )
        assert response.status_code == status.HTTP_200_OK

    def test_sensitive_field_update_retriggers_approval(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        new_layout = VenueLayoutFactory()
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/",
            {"venue": str(new_layout.venue_id), "layout": str(new_layout.id)},
            format="json",
        )
        assert response.status_code == status.HTTP_200_OK
        assert response.data["status"] == Event.Status.PENDING_APPROVAL

    def test_cosmetic_field_update_does_not_retrigger_approval(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/", {"description": "New copy."}, format="json"
        )
        assert response.status_code == status.HTTP_200_OK
        assert response.data["status"] == Event.Status.APPROVED

    def test_a_new_photo_sends_the_event_back_even_under_the_same_name(
        self, organizer_user
    ):
        event = EventFactory(organizer=organizer_user, photo=png_upload())
        assert event.status == Event.Status.APPROVED
        response = auth_client(organizer_user).patch(
            f"/events/{event.pk}/",
            {"photo": png_upload(event.photo.name.split("/")[-1])},
            format="multipart",
        )
        assert response.status_code == status.HTTP_200_OK, response.data
        assert response.data["status"] == Event.Status.PENDING_APPROVAL

    @pytest.mark.parametrize(
        "photo",
        [
            SimpleUploadedFile("photo.png", b"<svg onload=alert(1)>"),
            SimpleUploadedFile("photo.svg", b"<svg onload=alert(1)>"),
            "https://example.com/photo.png",
        ],
    )
    def test_anything_but_an_image_file_is_refused(self, organizer_user, photo):
        event = EventFactory(organizer=organizer_user)
        response = auth_client(organizer_user).patch(
            f"/events/{event.pk}/", {"photo": photo}, format="multipart"
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "photo" in response.data
        event.refresh_from_db()
        assert not event.photo
        assert event.status == Event.Status.APPROVED

    def test_an_empty_photo_keeps_the_saved_one_and_the_event_on_sale(
        self, organizer_user
    ):
        event = EventFactory(organizer=organizer_user, photo=png_upload())
        client = auth_client(organizer_user)
        blank = client.patch(f"/events/{event.pk}/", {"photo": ""}, format="multipart")
        null = client.patch(f"/events/{event.pk}/", {"photo": None}, format="json")
        assert blank.status_code == status.HTTP_200_OK
        assert null.status_code == status.HTTP_400_BAD_REQUEST
        name = event.photo.name
        event.refresh_from_db()
        assert event.photo.name == name
        assert event.status == Event.Status.APPROVED

    def test_cannot_update_completed_event(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.COMPLETED)
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/", {"title": "Too Late"}, format="json"
        )
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_client_supplied_status_is_refused(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/", {"status": Event.Status.CANCELLED}, format="json"
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "status" in response.data
        event.refresh_from_db()
        assert event.status == Event.Status.APPROVED

    def test_anonymous_cannot_update(self, api_client):
        event = EventFactory(status=Event.Status.APPROVED)
        response = api_client.patch(
            f"/events/{event.pk}/", {"title": "Nope"}, format="json"
        )
        assert response.status_code == status.HTTP_401_UNAUTHORIZED


@pytest.mark.parametrize("limit, ok", [(0, False), (1, True), (50, True), (51, False)])
def test_owner_sets_the_per_buyer_ticket_limit(organizer_user, limit, ok):
    event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
    response = auth_client(organizer_user).patch(
        f"/events/{event.pk}/", {"max_tickets_per_buyer": limit}, format="json"
    )
    assert response.status_code == (200 if ok else 400)
    event.refresh_from_db()
    assert event.max_tickets_per_buyer == (limit if ok else 10)
    assert event.status == Event.Status.APPROVED


# ==================================================
# DELETE /events/{id}/
# ==================================================


class TestDeleteEvent:
    @pytest.mark.parametrize(
        "blocking_status",
        [Event.Status.PENDING_APPROVAL, Event.Status.APPROVED, Event.Status.REJECTED],
    )
    def test_delete_blocked_for_non_terminal_status(
        self, organizer_user, blocking_status
    ):
        event = EventFactory(organizer=organizer_user, status=blocking_status)
        client = auth_client(organizer_user)
        response = client.delete(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_409_CONFLICT

    @pytest.mark.parametrize(
        "terminal_status", [Event.Status.CANCELLED, Event.Status.COMPLETED]
    )
    def test_owner_can_soft_delete_terminal_event(
        self, organizer_user, terminal_status
    ):
        event = EventFactory(organizer=organizer_user, status=terminal_status)
        client = auth_client(organizer_user)
        response = client.delete(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_204_NO_CONTENT
        event.refresh_from_db()
        assert event.is_active is False

    def test_soft_delete_bumps_updated_at(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.CANCELLED)
        original_updated_at = event.updated_at
        client = auth_client(organizer_user)
        client.delete(f"/events/{event.pk}/")
        event.refresh_from_db()
        assert event.updated_at > original_updated_at

    def test_non_owner_organizer_cannot_delete(self, organizer_user):
        other = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=other, status=Event.Status.CANCELLED)
        client = auth_client(organizer_user)
        response = client.delete(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_non_owner_organizer_cannot_delete_visible_completed_event(
        self, organizer_user
    ):
        other = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=other, status=Event.Status.COMPLETED)
        client = auth_client(organizer_user)
        response = client.delete(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND
        event.refresh_from_db()
        assert event.is_active is True

    def test_admin_can_delete_organizers_event(self, admin_user):
        organizer_user = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=organizer_user, status=Event.Status.CANCELLED)
        client = auth_client(admin_user)
        response = client.delete(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_204_NO_CONTENT

    def test_hard_delete_removes_row(self, admin_user):
        event = EventFactory(organizer=admin_user, status=Event.Status.CANCELLED)
        client = auth_client(admin_user)
        response = client.delete(f"/events/{event.pk}/?hard=true")
        assert response.status_code == status.HTTP_204_NO_CONTENT
        assert not Event.all_objects.filter(id=event.id).exists()

    def test_hard_delete_still_enforces_status_precondition(self, admin_user):
        event = EventFactory(organizer=admin_user, status=Event.Status.APPROVED)
        client = auth_client(admin_user)
        response = client.delete(f"/events/{event.pk}/?hard=true")
        assert response.status_code == status.HTTP_409_CONFLICT
        assert Event.all_objects.filter(id=event.id).exists()

    def test_hard_delete_still_enforces_ownership(self, organizer_user):
        other = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=other, status=Event.Status.COMPLETED)
        client = auth_client(organizer_user)
        response = client.delete(f"/events/{event.pk}/?hard=true")
        assert response.status_code == status.HTTP_404_NOT_FOUND
        assert Event.all_objects.filter(id=event.id).exists()

    def test_anonymous_cannot_delete(self, api_client):
        event = EventFactory(status=Event.Status.CANCELLED)
        response = api_client.delete(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_owner_can_delete_forever_from_the_trash(self, organizer_user):
        event = _trashed(EventFactory(organizer=organizer_user))
        response = auth_client(organizer_user).delete(f"/events/{event.pk}/?hard=true")
        assert response.status_code == status.HTTP_204_NO_CONTENT
        assert not Event.all_objects.filter(id=event.id).exists()

    def test_deleting_an_event_already_in_the_trash_is_a_404(self, organizer_user):
        event = _trashed(EventFactory(organizer=organizer_user))
        response = auth_client(organizer_user).delete(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_trashed_event_with_sales_cannot_be_deleted_forever(self, organizer_user):
        event = _trashed(EventFactory(organizer=organizer_user))
        sell_ticket(event, status=Booking.Status.REFUNDED)
        response = auth_client(organizer_user).delete(f"/events/{event.pk}/?hard=true")
        assert response.status_code == status.HTTP_409_CONFLICT
        assert Event.all_objects.filter(id=event.id).exists()
        assert not AuditEntry.objects.filter(
            action=AuditEntry.Action.DELETED_FOREVER
        ).exists()

    def test_trash_restore_and_delete_forever_are_audited(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.CANCELLED)
        client = auth_client(organizer_user)

        client.delete(f"/events/{event.pk}/")
        client.post(f"/events/{event.pk}/restore/")
        client.delete(f"/events/{event.pk}/")
        client.delete(f"/events/{event.pk}/?hard=true")

        entries = AuditEntry.objects.filter(target_id=event.pk).order_by("created_at")
        assert [e.action for e in entries] == [
            AuditEntry.Action.MOVED_TO_TRASH,
            AuditEntry.Action.RESTORED,
            AuditEntry.Action.MOVED_TO_TRASH,
            AuditEntry.Action.DELETED_FOREVER,
        ]
        assert {(e.actor, e.target_type, e.target_label) for e in entries} == {
            (organizer_user, AuditEntry.TargetType.EVENT, event.title)
        }

    def test_attendee_cannot_delete(self, attendee_user):
        event = EventFactory(status=Event.Status.CANCELLED)
        response = auth_client(attendee_user).delete(f"/events/{event.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND
        event.refresh_from_db()
        assert event.is_active is True


def _trashed(event, status=Event.Status.CANCELLED):
    event.status = status
    event.is_active = False
    if status == Event.Status.COMPLETED:
        event.completed_at = timezone.now()
    event.save(update_fields=["status", "is_active", "completed_at"])
    return event


# ==================================================
# GET /events/?include_inactive=true&is_active=false (the trash)
# ==================================================


class TestTrash:
    url = "/events/?include_inactive=true&is_active=false"

    def test_organizer_sees_only_their_own_deleted_events(self, organizer_user):
        mine = _trashed(EventFactory(organizer=organizer_user))
        _trashed(EventFactory())
        EventFactory(organizer=organizer_user, status=Event.Status.CANCELLED)

        response = auth_client(organizer_user).get(self.url)

        assert response.status_code == status.HTTP_200_OK
        assert [row["id"] for row in results(response)] == [str(mine.pk)]

    def test_admin_sees_every_deleted_event(self, admin_client):
        trashed = {str(_trashed(EventFactory()).pk) for _ in range(2)}
        EventFactory(status=Event.Status.CANCELLED)
        response = admin_client.get(self.url)
        assert {row["id"] for row in results(response)} == trashed

    @pytest.mark.parametrize("who", ["attendee", "anonymous"])
    def test_others_never_see_deleted_events(self, attendee_user, api_client, who):
        _trashed(EventFactory(), Event.Status.COMPLETED)
        client = auth_client(attendee_user) if who == "attendee" else api_client
        assert results(client.get(self.url)) == []

    def test_owner_can_open_their_deleted_event(self, organizer_user):
        event = _trashed(EventFactory(organizer=organizer_user))
        client = auth_client(organizer_user)
        assert client.get(f"/events/{event.pk}/").status_code == 404
        response = client.get(f"/events/{event.pk}/?include_inactive=true")
        assert response.status_code == status.HTTP_200_OK

    def test_the_flag_never_hides_other_organizers_public_events(self, organizer_user):
        public = EventFactory(status=Event.Status.APPROVED)
        response = auth_client(organizer_user).get(
            f"/events/{public.pk}/?include_inactive=true"
        )
        assert response.status_code == status.HTTP_200_OK

    def test_other_organizer_cannot_open_a_deleted_event(self, organizer_user):
        event = _trashed(EventFactory())
        response = auth_client(organizer_user).get(
            f"/events/{event.pk}/?include_inactive=true"
        )
        assert response.status_code == status.HTTP_404_NOT_FOUND


# ==================================================
# POST /events/{id}/restore/
# ==================================================


class TestRestoreEvent:
    def test_admin_can_restore(self, admin_client):
        event = EventFactory(status=Event.Status.CANCELLED)
        event.is_active = False
        event.save(update_fields=["is_active"])
        response = admin_client.post(f"/events/{event.pk}/restore/")
        assert response.status_code == status.HTTP_200_OK
        event.refresh_from_db()
        assert event.is_active is True

    def test_owner_can_restore_their_event(self, organizer_user):
        event = _trashed(EventFactory(organizer=organizer_user))
        response = auth_client(organizer_user).post(f"/events/{event.pk}/restore/")
        assert response.status_code == status.HTTP_200_OK
        event.refresh_from_db()
        assert event.is_active is True

    def test_other_organizer_cannot_restore(self, organizer_user):
        event = _trashed(EventFactory())
        response = auth_client(organizer_user).post(f"/events/{event.pk}/restore/")
        assert response.status_code == status.HTTP_404_NOT_FOUND
        event.refresh_from_db()
        assert event.is_active is False

    def test_attendee_cannot_restore(self, attendee_user):
        event = _trashed(EventFactory())
        response = auth_client(attendee_user).post(f"/events/{event.pk}/restore/")
        assert response.status_code == status.HTTP_404_NOT_FOUND
        event.refresh_from_db()
        assert event.is_active is False

    def test_restore_nonexistent_event_returns_404(self, admin_client):
        response = admin_client.post(
            "/events/00000000-0000-0000-0000-000000000000/restore/"
        )
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_restore_already_active_event_returns_409(self, admin_client):
        event = EventFactory(status=Event.Status.CANCELLED)
        response = admin_client.post(f"/events/{event.pk}/restore/")
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_restore_blocked_by_active_slug_collision(self, admin_client):
        inactive = EventFactory(
            title="Shared Title", slug="shared-title", status=Event.Status.CANCELLED
        )
        inactive.is_active = False
        inactive.save(update_fields=["is_active"])
        EventFactory(title="Shared Title", slug="shared-title")

        response = admin_client.post(f"/events/{inactive.pk}/restore/")
        assert response.status_code == status.HTTP_409_CONFLICT


# ==================================================
# POST /admin/events/{id}/approve/, POST /admin/events/{id}/reject/
# ==================================================


class TestApproveRejectEvent:
    def test_admin_can_approve_pending_event(self, admin_client):
        event = with_a_seat(EventFactory(status=Event.Status.PENDING_APPROVAL))
        response = admin_client.post(
            f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*"
        )
        assert response.status_code == status.HTTP_200_OK
        event.refresh_from_db()
        assert event.status == Event.Status.APPROVED

    def test_approving_needs_the_version_the_admin_saw(self, admin_user):
        event = with_a_seat(EventFactory(status=Event.Status.PENDING_APPROVAL))
        url = f"/admin/events/{event.pk}/approve/"
        admin = auth_client(admin_user)
        seen = f'"{admin.get(f"/events/{event.pk}/").data["updated_at"]}"'
        auth_client(event.organizer).patch(
            f"/events/{event.pk}/", {"title": "Something else"}, format="json"
        )

        assert admin.post(url).status_code == 428
        assert admin.post(url, HTTP_IF_MATCH=seen).status_code == 412
        event.refresh_from_db()
        assert event.status == Event.Status.PENDING_APPROVAL

        now = f'"{admin.get(f"/events/{event.pk}/").data["updated_at"]}"'
        assert admin.post(url, HTTP_IF_MATCH=now).status_code == 200

    def test_approve_bumps_updated_at(self, admin_client):
        event = with_a_seat(EventFactory(status=Event.Status.PENDING_APPROVAL))
        original_updated_at = event.updated_at
        admin_client.post(f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*")
        event.refresh_from_db()
        assert event.updated_at > original_updated_at

    def test_an_event_without_seats_cant_be_approved(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)

        response = admin_client.post(
            f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*"
        )

        assert response.status_code == status.HTTP_409_CONFLICT
        assert "no seats yet" in response.data["detail"]
        event.refresh_from_db()
        assert event.status == Event.Status.PENDING_APPROVAL

    def test_admin_can_reject_pending_event(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        response = admin_client.post(
            f"/admin/events/{event.pk}/reject/", {"reason": "Missing venue permit."}
        )
        assert response.status_code == status.HTTP_200_OK
        event.refresh_from_db()
        assert event.status == Event.Status.REJECTED
        assert event.rejection_reason == "Missing venue permit."

    def test_reject_bumps_updated_at(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        original_updated_at = event.updated_at
        admin_client.post(
            f"/admin/events/{event.pk}/reject/", {"reason": "Needs more detail."}
        )
        event.refresh_from_db()
        assert event.updated_at > original_updated_at

    def test_reject_without_reason_returns_400(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        response = admin_client.post(f"/admin/events/{event.pk}/reject/")
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        event.refresh_from_db()
        assert event.status == Event.Status.PENDING_APPROVAL

    def test_reject_with_blank_reason_returns_400(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        response = admin_client.post(
            f"/admin/events/{event.pk}/reject/", {"reason": "   "}
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_reject_reason_checked_after_permission_and_status(self, organizer_user):
        event = EventFactory(status=Event.Status.APPROVED)
        client = auth_client(organizer_user)
        response = client.post(f"/admin/events/{event.pk}/reject/")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_reject_reason_persists_through_resubmission_and_clears_on_approve(
        self, admin_client, organizer_user
    ):
        event = with_a_seat(
            EventFactory(organizer=organizer_user, status=Event.Status.PENDING_APPROVAL)
        )
        admin_client.post(
            f"/admin/events/{event.pk}/reject/", {"reason": "Fix the start time."}
        )
        event.refresh_from_db()
        assert event.status == Event.Status.REJECTED
        assert event.rejection_reason == "Fix the start time."

        organizer_client = auth_client(organizer_user)
        new_start = event.start_datetime + timedelta(hours=1)
        new_end = event.end_datetime + timedelta(hours=1)
        organizer_client.patch(
            f"/events/{event.pk}/",
            {
                "start_datetime": wall_clock(new_start),
                "end_datetime": wall_clock(new_end),
            },
            format="json",
        )
        event.refresh_from_db()
        assert event.status == Event.Status.PENDING_APPROVAL
        assert event.rejection_reason == "Fix the start time."

        admin_client.post(f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*")
        event.refresh_from_db()
        assert event.status == Event.Status.APPROVED
        assert event.rejection_reason == ""

    def test_second_rejection_overwrites_first_reason(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        admin_client.post(f"/admin/events/{event.pk}/reject/", {"reason": "First."})
        admin_client.post(f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*")

        event.refresh_from_db()
        event.status = Event.Status.PENDING_APPROVAL
        event.save(update_fields=["status"])
        admin_client.post(f"/admin/events/{event.pk}/reject/", {"reason": "Second."})

        event.refresh_from_db()
        assert event.rejection_reason == "Second."

    def test_rejection_reason_visible_to_organizer_and_admin_only(
        self, admin_client, organizer_user
    ):
        event = EventFactory(
            organizer=organizer_user, status=Event.Status.PENDING_APPROVAL
        )
        admin_client.post(f"/admin/events/{event.pk}/reject/", {"reason": "Nope."})

        organizer_client = auth_client(organizer_user)
        own_response = organizer_client.get(f"/events/{event.pk}/")
        assert own_response.data["rejection_reason"] == "Nope."

        other_organizer = UserFactory(role=Roles.ORGANIZER)
        other_response = auth_client(other_organizer).get(f"/events/{event.pk}/")
        assert "rejection_reason" not in other_response.data

    def test_approve_already_approved_event_returns_409(self, admin_client):
        event = EventFactory(status=Event.Status.APPROVED)
        response = admin_client.post(
            f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*"
        )
        assert response.status_code == status.HTTP_409_CONFLICT
        event.refresh_from_db()
        assert event.status == Event.Status.APPROVED

    def test_reject_already_rejected_event_returns_409(self, admin_client):
        event = EventFactory(status=Event.Status.REJECTED)
        response = admin_client.post(
            f"/admin/events/{event.pk}/reject/", {"reason": "Still no."}
        )
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_approve_cancelled_event_returns_409(self, admin_client):
        event = EventFactory(status=Event.Status.CANCELLED)
        response = admin_client.post(
            f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*"
        )
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_approving_a_sold_event_emails_its_buyers(
        self, admin_client, attendee_user, django_capture_on_commit_callbacks
    ):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        sell_ticket(event, user=attendee_user)
        sell_ticket(event, user=attendee_user)
        sell_ticket(event, status=Booking.Status.REFUNDED)

        with django_capture_on_commit_callbacks(execute=True):
            response = admin_client.post(
                f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*"
            )

        assert response.status_code == status.HTTP_200_OK
        assert [m.to for m in mail.outbox] == [[attendee_user.email]]

    def test_approving_an_unsold_event_sends_no_email(
        self, admin_client, django_capture_on_commit_callbacks
    ):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)

        with django_capture_on_commit_callbacks(execute=True):
            admin_client.post(f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*")

        assert mail.outbox == []

    def test_an_event_with_paid_bookings_can_be_sent_back(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        sell_ticket(event)

        response = admin_client.post(
            f"/admin/events/{event.pk}/reject/", {"reason": "Wrong date."}
        )

        assert response.status_code == status.HTTP_200_OK
        event.refresh_from_db()
        booking = Booking.objects.get(tickets__event_seat__event=event)
        assert (event.status, event.rejection_reason) == (
            Event.Status.REJECTED,
            "Wrong date.",
        )
        assert booking.status == Booking.Status.CONFIRMED

    def test_reject_allowed_when_bookings_are_not_confirmed(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        sell_ticket(event, status=Booking.Status.REFUNDED)
        sell_ticket(event, status=Booking.Status.PENDING)

        response = admin_client.post(
            f"/admin/events/{event.pk}/reject/", {"reason": "Wrong date."}
        )

        assert response.status_code == status.HTTP_200_OK
        event.refresh_from_db()
        assert event.status == Event.Status.REJECTED

    def test_organizer_cannot_approve(self, organizer_user):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        client = auth_client(organizer_user)
        response = client.post(f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_organizer_cannot_reject(self, organizer_user):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        client = auth_client(organizer_user)
        response = client.post(
            f"/admin/events/{event.pk}/reject/", {"reason": "Trying anyway."}
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_cannot_approve(self, api_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        response = api_client.post(
            f"/admin/events/{event.pk}/approve/", HTTP_IF_MATCH="*"
        )
        assert response.status_code == status.HTTP_401_UNAUTHORIZED


# ==================================================
# GET /events/ — admin ?include_inactive=true
# ==================================================


class TestIncludeInactiveFilter:
    def test_admin_without_flag_does_not_see_soft_deleted_event(self, admin_client):
        event = EventFactory(status=Event.Status.CANCELLED)
        event.is_active = False
        event.save(update_fields=["is_active"])

        response = admin_client.get("/events/")
        titles = {e["title"] for e in results(response)}
        assert event.title not in titles

    def test_admin_with_flag_sees_soft_deleted_event(self, admin_client):
        event = EventFactory(status=Event.Status.CANCELLED, title="Soft Deleted")
        event.is_active = False
        event.save(update_fields=["is_active"])

        response = admin_client.get("/events/", {"include_inactive": "true"})
        titles = {e["title"] for e in results(response)}
        assert "Soft Deleted" in titles

    def test_organizer_with_flag_does_not_see_soft_deleted_event(self, organizer_user):
        event = EventFactory(status=Event.Status.CANCELLED, title="Hidden")
        event.is_active = False
        event.save(update_fields=["is_active"])

        client = auth_client(organizer_user)
        response = client.get("/events/", {"include_inactive": "true"})
        titles = {e["title"] for e in results(response)}
        assert "Hidden" not in titles


# ==================================================
# GET/POST /events/{id}/ticket-tiers/
# ==================================================


class TestTicketTiers:
    def test_anyone_can_list_ticket_tiers(self, api_client):
        event = EventFactory(status=Event.Status.APPROVED)
        TicketTierFactory(event=event, name="VIP", price="100.00")
        response = api_client.get(f"/events/{event.pk}/ticket-tiers/")
        assert response.status_code == status.HTTP_200_OK
        assert len(response.data) == 1

    def test_empty_tier_list_is_valid(self, api_client):
        event = EventFactory(status=Event.Status.APPROVED)
        response = api_client.get(f"/events/{event.pk}/ticket-tiers/")
        assert response.status_code == status.HTTP_200_OK
        assert response.data == []

    def test_owner_can_create_tier(self, organizer_user):
        event = EventFactory(organizer=organizer_user)
        client = auth_client(organizer_user)
        response = client.post(
            f"/events/{event.pk}/ticket-tiers/",
            {"name": "General", "price": "25.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_201_CREATED, response.data
        assert TicketTier.objects.filter(event=event, name="General").exists()

    @pytest.mark.parametrize("name", ["Gold", "  gold  ", "GOLD"])
    def test_two_tiers_of_one_event_cant_share_a_name(self, organizer_user, name):
        event = EventFactory(organizer=organizer_user)
        TicketTierFactory(event=event, name="Gold")

        response = auth_client(organizer_user).post(
            f"/events/{event.pk}/ticket-tiers/",
            {"name": name, "price": "10.00"},
            format="json",
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "already has a tier with that name" in str(response.data["name"])

    def test_a_tier_keeps_its_own_name_when_edited(self, organizer_user):
        event = EventFactory(organizer=organizer_user)
        tier = TicketTierFactory(event=event, name="Gold")

        response = auth_client(organizer_user).patch(
            f"/events/{event.pk}/ticket-tiers/{tier.pk}/",
            {"name": "Gold", "price": "30.00"},
            format="json",
        )

        assert response.status_code == status.HTTP_200_OK, response.data

    def test_another_event_may_reuse_a_tier_name(self, organizer_user):
        TicketTierFactory(name="Gold")
        event = EventFactory(organizer=organizer_user)

        response = auth_client(organizer_user).post(
            f"/events/{event.pk}/ticket-tiers/",
            {"name": "Gold", "price": "10.00"},
            format="json",
        )

        assert response.status_code == status.HTTP_201_CREATED

    def test_no_tier_can_be_added_once_seats_exist(self, organizer_user):
        event = with_a_seat(EventFactory(organizer=organizer_user))

        response = auth_client(organizer_user).post(
            f"/events/{event.pk}/ticket-tiers/",
            {"name": "Late add", "price": "10.00"},
            format="json",
        )

        assert response.status_code == status.HTTP_409_CONFLICT
        assert "its tiers can no longer change" in response.data["detail"]
        assert not event.ticket_tiers.filter(name="Late add").exists()

    def test_an_event_has_at_most_eight_tiers(self, organizer_user):
        event = EventFactory(organizer=organizer_user)
        TicketTierFactory.create_batch(8, event=event)

        response = auth_client(organizer_user).post(
            f"/events/{event.pk}/ticket-tiers/",
            {"name": "Ninth", "price": "10.00"},
            format="json",
        )

        assert response.status_code == status.HTTP_409_CONFLICT
        assert "up to 8 ticket tiers" in response.data["detail"]
        assert event.ticket_tiers.count() == 8

    @pytest.mark.django_db(transaction=True)
    def test_two_tiers_added_at_once_never_pass_eight(self, organizer_user):
        event = EventFactory(organizer=organizer_user)
        TicketTierFactory.create_batch(7, event=event)

        def add(name):
            return lambda: auth_client(organizer_user).post(
                f"/events/{event.pk}/ticket-tiers/",
                {"name": name, "price": "10.00"},
                format="json",
            )

        codes = sorted(r.status_code for r in race(add("Eighth"), add("Ninth")))

        assert codes == [status.HTTP_201_CREATED, status.HTTP_409_CONFLICT]
        assert event.ticket_tiers.count() == 8

    def test_non_owner_cannot_create_tier(self, organizer_user):
        other = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=other)
        client = auth_client(organizer_user)
        response = client.post(
            f"/events/{event.pk}/ticket-tiers/",
            {"name": "General", "price": "25.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_cannot_create_tier(self, api_client):
        event = EventFactory()
        response = api_client.post(
            f"/events/{event.pk}/ticket-tiers/",
            {"name": "General", "price": "25.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_negative_price_rejected(self, organizer_user):
        event = EventFactory(organizer=organizer_user)
        client = auth_client(organizer_user)
        response = client.post(
            f"/events/{event.pk}/ticket-tiers/",
            {"name": "General", "price": "-1.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_cannot_create_tier_on_completed_event(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.COMPLETED)
        client = auth_client(organizer_user)
        response = client.post(
            f"/events/{event.pk}/ticket-tiers/",
            {"name": "Late Tier", "price": "10.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_owner_can_update_tier_price(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        tier = TicketTierFactory(event=event, price="10.00")
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/ticket-tiers/{tier.pk}/",
            {"price": "15.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_200_OK
        assert response.data["price"] == "15.00"

    def test_price_update_retriggers_event_approval(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        original_event_updated_at = event.updated_at
        tier = TicketTierFactory(event=event, price="10.00")
        client = auth_client(organizer_user)
        client.patch(
            f"/events/{event.pk}/ticket-tiers/{tier.pk}/",
            {"price": "15.00"},
            format="json",
        )
        event.refresh_from_db()
        assert event.status == Event.Status.PENDING_APPROVAL
        assert event.updated_at > original_event_updated_at

    def test_non_owner_cannot_update_tier(self, organizer_user):
        other = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=other)
        tier = TicketTierFactory(event=event)
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/ticket-tiers/{tier.pk}/",
            {"price": "999.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_updating_tier_belonging_to_different_event_in_url_returns_404(
        self, organizer_user
    ):
        event = EventFactory(organizer=organizer_user)
        other_event_tier = TicketTierFactory()
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/ticket-tiers/{other_event_tier.pk}/",
            {"price": "1.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_price_change_after_seats_exist_goes_to_review(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        tier = TicketTierFactory(event=event, price="10.00")
        EventSeatFactory(event=event, ticket_tier=tier)
        response = auth_client(organizer_user).patch(
            f"/events/{event.pk}/ticket-tiers/{tier.pk}/",
            {"price": "15.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_200_OK
        tier.refresh_from_db()
        event.refresh_from_db()
        assert str(tier.price) == "15.00"
        assert event.status == Event.Status.PENDING_APPROVAL

    def test_non_price_tier_update_not_blocked_by_immutability_guard(
        self, organizer_user
    ):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        tier = TicketTierFactory(event=event, name="VIP", price="10.00")
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/ticket-tiers/{tier.pk}/",
            {"name": "VIP Plus"},
            format="json",
        )
        assert response.status_code == status.HTTP_200_OK

    def test_malformed_tier_id_in_url_returns_404_not_500(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.APPROVED)
        client = auth_client(organizer_user)
        response = client.patch(
            f"/events/{event.pk}/ticket-tiers/not-a-real-uuid/",
            {"price": "5.00"},
            format="json",
        )
        assert response.status_code == status.HTTP_404_NOT_FOUND


class TestCreateValidation:
    def test_two_events_with_the_same_title_can_both_be_created(self, admin_user):
        client = auth_client(admin_user)
        first = client.post("/events/", event_payload(), format="json")
        second = client.post("/events/", event_payload(), format="json")
        assert first.status_code == 201
        assert second.status_code == 201
        assert first.json()["slug"] != second.json()["slug"]

    def test_venue_and_category_are_required(self, admin_user):
        payload = event_payload()
        del payload["venue"]
        del payload["category"]
        response = auth_client(admin_user).post("/events/", payload, format="json")
        assert response.status_code == 400
        assert {"venue", "category"} <= set(response.json())

    def test_start_in_the_past_is_rejected(self, admin_user):
        past = timezone.now() - timedelta(days=2)
        response = auth_client(admin_user).post(
            "/events/",
            event_payload(
                start_datetime=wall_clock(past),
                end_datetime=wall_clock(past + timedelta(hours=2)),
            ),
            format="json",
        )
        assert response.status_code == 400
        assert "start_datetime" in response.json()

    def test_oversized_description_is_a_400_not_a_database_error(self, admin_user):
        huge = " ".join(f"w{i}" for i in range(300_000))
        response = auth_client(admin_user).post(
            "/events/", event_payload(description=huge), format="json"
        )
        assert response.status_code == 400
        assert "description" in response.json()

    def test_venue_cannot_be_nulled_on_patch(self, admin_user):
        event = EventFactory(organizer=admin_user)
        response = auth_client(admin_user).patch(
            f"/events/{event.id}/", {"venue": None}, format="json"
        )
        assert response.status_code == 400


class TestEditingTerminalAndSeatedEvents:
    def test_cancelled_event_cannot_be_edited_back_to_life(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.CANCELLED)
        start = timezone.now() + timedelta(days=30)
        response = auth_client(organizer_user).patch(
            f"/events/{event.id}/",
            {
                "start_datetime": wall_clock(start),
                "end_datetime": wall_clock(start + timedelta(hours=2)),
            },
            format="json",
        )
        event.refresh_from_db()
        assert response.status_code == 409
        assert event.status == Event.Status.CANCELLED

    def test_tiers_of_a_cancelled_event_are_frozen(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.CANCELLED)
        response = auth_client(organizer_user).post(
            f"/events/{event.id}/ticket-tiers/",
            {"name": "VIP", "price": "50.00"},
            format="json",
        )
        assert response.status_code == 409

    def test_editing_a_rejected_event_resubmits_it_for_approval(self, organizer_user):
        event = EventFactory(
            organizer=organizer_user,
            status=Event.Status.REJECTED,
            rejection_reason="Unclear description",
        )
        response = auth_client(organizer_user).patch(
            f"/events/{event.id}/", {"description": "Now much clearer."}, format="json"
        )
        event.refresh_from_db()
        assert response.status_code == 200
        assert event.status == Event.Status.PENDING_APPROVAL
        assert event.rejection_reason == "Unclear description"

    def test_venue_cannot_change_once_seats_exist(self, admin_user):
        event = EventFactory(organizer=admin_user)
        EventSeatFactory(
            event=event,
            ticket_tier=TicketTierFactory(event=event),
        )
        response = auth_client(admin_user).patch(
            f"/events/{event.id}/", {"venue": str(VenueFactory().id)}, format="json"
        )
        assert response.status_code == 400
        assert "layout" in response.json()


class TestHardDelete:
    def test_hard_delete_of_an_event_with_sold_tickets_is_a_409_not_a_500(
        self, organizer_user
    ):
        event = EventFactory(organizer=organizer_user, status=Event.Status.COMPLETED)
        seat = EventSeatFactory(
            event=event,
            ticket_tier=TicketTierFactory(event=event),
        )
        TicketFactory(booking=BookingFactory(), event_seat=seat)

        response = auth_client(organizer_user).delete(f"/events/{event.id}/?hard=true")

        assert response.status_code == 409
        assert Event.objects.filter(id=event.id).exists()

    def test_an_event_with_seats_but_no_tickets_can_be_deleted_forever(
        self, organizer_user
    ):
        event = EventFactory(organizer=organizer_user, status=Event.Status.CANCELLED)
        EventSeatFactory(
            event=event,
            ticket_tier=TicketTierFactory(event=event),
        )
        response = auth_client(organizer_user).delete(f"/events/{event.id}/?hard=true")
        assert response.status_code == 204
        assert not Event.all_objects.filter(id=event.id).exists()

    def test_hard_delete_of_a_clean_cancelled_event_still_works(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.CANCELLED)
        response = auth_client(organizer_user).delete(f"/events/{event.id}/?hard=true")
        assert response.status_code == 204


class TestRejectInputHandling:
    @pytest.mark.parametrize("body", [{"reason": 123}, {"reason": ["x"]}, ["x"], {}])
    def test_non_string_or_missing_reason_is_a_400(self, admin_user, body):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        response = auth_client(admin_user).post(
            f"/admin/events/{event.id}/reject/", body, format="json"
        )
        assert response.status_code == 400

    def test_overlong_reason_is_a_400(self, admin_user):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        response = auth_client(admin_user).post(
            f"/admin/events/{event.id}/reject/", {"reason": "x" * 2001}, format="json"
        )
        assert response.status_code == 400


class TestOrganizerEventList:
    def test_returns_only_own_events_at_every_status(self, organizer_user):
        mine = [
            EventFactory(organizer=organizer_user, status=status)
            for status in (
                Event.Status.PENDING_APPROVAL,
                Event.Status.REJECTED,
                Event.Status.APPROVED,
            )
        ]
        EventFactory(organizer=UserFactory(role=Roles.ORGANIZER))

        response = auth_client(organizer_user).get("/organizer/events/")

        assert response.status_code == 200
        assert {row["id"] for row in response.json()["results"]} == {
            str(event.id) for event in mine
        }

    def test_filters_by_status_and_search_within_own_events(self, organizer_user):
        wanted = EventFactory(
            organizer=organizer_user,
            status=Event.Status.REJECTED,
            title="Jazz on the Roof",
        )
        EventFactory(organizer=organizer_user, status=Event.Status.REJECTED)
        EventFactory(
            organizer=organizer_user, status=Event.Status.APPROVED, title="Jazz Brunch"
        )
        EventFactory(
            organizer=UserFactory(role=Roles.ORGANIZER),
            status=Event.Status.REJECTED,
            title="Jazz Elsewhere",
        )

        response = auth_client(organizer_user).get(
            "/organizer/events/", {"status": "rejected", "search": "jazz"}
        )

        assert [row["id"] for row in results(response)] == [str(wanted.id)]

    def test_orders_oldest_listed_first_on_request(self, organizer_user):
        first = EventFactory(organizer=organizer_user)
        second = EventFactory(organizer=organizer_user)

        response = auth_client(organizer_user).get(
            "/organizer/events/", {"ordering": "listed"}
        )

        assert [row["id"] for row in results(response)] == [
            str(first.id),
            str(second.id),
        ]

    def test_attendee_and_anonymous_are_refused(self):
        assert auth_client(UserFactory()).get("/organizer/events/").status_code == 403
        assert APIClient().get("/organizer/events/").status_code == 401


class TestRunningLateEndpoint:
    def _running(self, organizer_user):
        now = timezone.now()
        return EventFactory(
            organizer=organizer_user,
            start_datetime=now - timedelta(hours=2),
            end_datetime=now + timedelta(minutes=30),
        )

    def test_owner_pushes_the_end_later(self, organizer_user):
        event = self._running(organizer_user)
        new_end = event.end_datetime + timedelta(hours=1)
        response = auth_client(organizer_user).post(
            f"/events/{event.id}/end-extensions/",
            {"end_datetime": wall_clock(new_end)},
            format="json",
        )
        assert response.status_code == status.HTTP_200_OK
        assert response.data["status"] == Event.Status.APPROVED
        event.refresh_from_db()
        assert event.end_datetime == new_end.replace(microsecond=0)

    def test_admin_may_extend_any_event(self, organizer_user, admin_user):
        event = self._running(organizer_user)
        response = auth_client(admin_user).post(
            f"/events/{event.id}/end-extensions/",
            {"end_datetime": wall_clock(event.end_datetime + timedelta(hours=1))},
            format="json",
        )
        assert response.status_code == status.HTTP_200_OK

    def test_other_organizer_cannot_find_it(self, organizer_user):
        event = self._running(organizer_user)
        event.status = Event.Status.PENDING_APPROVAL
        event.save(update_fields=["status"])
        other = UserFactory(role=Roles.ORGANIZER)
        response = auth_client(other).post(
            f"/events/{event.id}/end-extensions/",
            {"end_datetime": wall_clock(event.end_datetime + timedelta(hours=1))},
            format="json",
        )
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_other_organizer_is_forbidden_on_a_public_event(self, organizer_user):
        event = self._running(organizer_user)
        other = UserFactory(role=Roles.ORGANIZER)
        response = auth_client(other).post(
            f"/events/{event.id}/end-extensions/",
            {"end_datetime": wall_clock(event.end_datetime + timedelta(hours=1))},
            format="json",
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN

    @pytest.mark.parametrize(
        "shift, message",
        [
            (
                -timedelta(minutes=5),
                "The new end time must be later than the current one.",
            ),
            (timedelta(days=14), "An event can last at most 14 days."),
        ],
    )
    def test_a_bad_end_is_a_field_error(self, organizer_user, shift, message):
        event = self._running(organizer_user)
        response = auth_client(organizer_user).post(
            f"/events/{event.id}/end-extensions/",
            {"end_datetime": wall_clock(event.end_datetime + shift)},
            format="json",
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert response.data == {"end_datetime": [message]}

    def test_completed_event_is_a_conflict(self, admin_user):
        event = EventFactory(status=Event.Status.COMPLETED)
        response = auth_client(admin_user).post(
            f"/events/{event.id}/end-extensions/",
            {"end_datetime": wall_clock(timezone.now() + timedelta(hours=1))},
            format="json",
        )
        assert response.status_code == status.HTTP_409_CONFLICT


class TestVoidCompletedEvent:
    def test_admin_voids_a_completed_unpaid_event_and_refunds_are_queued(
        self, admin_user, django_capture_on_commit_callbacks
    ):
        event = EventFactory(status=Event.Status.COMPLETED)
        with (
            patch("apps.events.views.refund_event_bookings_task") as task,
            django_capture_on_commit_callbacks(execute=True),
        ):
            response = auth_client(admin_user).post(f"/events/{event.id}/cancel/")
        assert response.status_code == status.HTTP_200_OK
        assert response.data["status"] == Event.Status.CANCELLED
        task.delay.assert_called_once_with(str(event.id))

    def test_organizer_cannot_void_their_completed_event(self, organizer_user):
        event = EventFactory(organizer=organizer_user, status=Event.Status.COMPLETED)
        response = auth_client(organizer_user).post(f"/events/{event.id}/cancel/")
        assert response.status_code == status.HTTP_409_CONFLICT


class TestInputAllowLists:
    def _organizer_client(self, event):
        return auth_client(event.organizer)

    @pytest.mark.parametrize("title", ["\u202eevil", "Night <3"])
    def test_title_refuses_characters_outside_the_allow_list(self, title):
        event = EventFactory()
        response = self._organizer_client(event).patch(
            f"/events/{event.id}/", {"title": title}, format="json"
        )
        assert response.status_code == 400 and "title" in response.data

    @pytest.mark.parametrize("field", ["search", "city"])
    def test_filters_have_a_length_limit(self, field):
        assert APIClient().get(f"/events/?{field}={'a' * 101}").status_code == 400
        assert APIClient().get(f"/events/?{field}={'a' * 100}").status_code == 200

    def test_rejection_reason_uses_the_allow_list(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        response = admin_client.post(
            f"/admin/events/{event.id}/reject/",
            {"reason": "bad\x07reason"},
            format="json",
        )
        assert response.status_code == 400 and "reason" in response.data


class TestPostponementsEndpoint:
    def _post(self, user, event, days=7):
        start = event.start_datetime + timedelta(days=days)
        return auth_client(user).post(
            f"/events/{event.id}/postponements/",
            {
                "start_datetime": wall_clock(start),
                "end_datetime": wall_clock(start + timedelta(hours=2)),
            },
            format="json",
        )

    def test_owner_postpones_and_gets_the_original_date_back(self):
        event = EventFactory(status=Event.Status.APPROVED)
        first_start = event.start_datetime

        response = self._post(event.organizer, event)

        assert response.status_code == 201
        assert response.data["postponed_from"] == first_start.isoformat().replace(
            "+00:00", "Z"
        )

    def test_only_the_owner_and_only_for_a_later_date(self):
        event = EventFactory(status=Event.Status.APPROVED)
        assert self._post(UserFactory(role=Roles.ORGANIZER), event).status_code == 403
        earlier = self._post(event.organizer, event, days=-1)
        assert (
            earlier.status_code == 400 and "later" in earlier.data["start_datetime"][0]
        )
        cancelled = EventFactory(status=Event.Status.CANCELLED)
        assert self._post(cancelled.organizer, cancelled).status_code == 409

    @pytest.mark.parametrize(
        "hours, field, text",
        [(-1, "end_datetime", "after the start"), (24 * 15, "end_datetime", "14 days")],
    )
    def test_bad_dates_come_back_as_field_errors(self, hours, field, text):
        event = EventFactory(status=Event.Status.APPROVED)
        start = event.start_datetime + timedelta(days=7)
        response = auth_client(event.organizer).post(
            f"/events/{event.id}/postponements/",
            {
                "start_datetime": wall_clock(start),
                "end_datetime": wall_clock(start + timedelta(hours=hours)),
            },
            format="json",
        )
        assert response.status_code == 400
        assert text in response.data[field][0]


def test_creating_events_is_rate_limited_but_editing_is_not(organizer_user):
    event = EventFactory(organizer=organizer_user)
    client = auth_client(organizer_user)
    codes = [client.post("/events/", {}, format="json").status_code for _ in range(21)]
    assert codes[:20] == [400] * 20 and codes[20] == 429
    edit = client.patch(f"/events/{event.id}/", {"description": "New"}, format="json")
    assert edit.status_code == 200


def test_postponing_is_rate_limited_because_each_one_emails_every_buyer():
    event = EventFactory(status=Event.Status.APPROVED)
    client = auth_client(event.organizer)
    codes = [
        client.post(f"/events/{event.id}/postponements/", {}, format="json").status_code
        for _ in range(11)
    ]
    assert codes[:10] == [400] * 10 and codes[10] == 429


class TestCancelledEventEmails:
    def test_buyers_get_the_notice_first_then_the_refund_email(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        monkeypatch.setattr(
            "apps.payments.services.stripe.Refund.create",
            MagicMock(return_value=MagicMock(id="re_test", status="succeeded")),
        )
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(status=Event.Status.APPROVED, organizer=organizer)
        buyer = UserFactory()
        tier = TicketTierFactory(event=event)
        booking = paid_booking(event, (tier, "25.00"), user=buyer)
        paid_booking(event, (tier, "25.00"), user=buyer)
        already_refunded = paid_booking(event, (tier, "25.00"))
        already_refunded.status = Booking.Status.REFUNDED
        already_refunded.save(update_fields=["status", "updated_at"])

        with django_capture_on_commit_callbacks(execute=True):
            response = auth_client(organizer).post(f"/events/{event.id}/cancel/")

        assert response.status_code == 200
        booking.refresh_from_db()
        assert booking.status == Booking.Status.REFUNDED
        assert [(m.to, m.subject) for m in mail.outbox] == [
            ([buyer.email], f"{event.title} has been cancelled"),
            ([buyer.email], "Your refund of USD 25.00 has been sent"),
            ([buyer.email], "Your refund of USD 25.00 has been sent"),
        ]

    def test_cancelling_an_unsold_event_sends_no_email(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        monkeypatch.setattr(
            "apps.events.views.refund_event_bookings_task.delay", MagicMock()
        )
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(status=Event.Status.APPROVED, organizer=organizer)

        with django_capture_on_commit_callbacks(execute=True):
            auth_client(organizer).post(f"/events/{event.id}/cancel/")

        assert mail.outbox == []


class TestEventCancelAction:
    def test_owning_organizer_can_cancel(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        mock_delay = MagicMock()
        monkeypatch.setattr(
            "apps.events.views.refund_event_bookings_task.delay", mock_delay
        )
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(status=Event.Status.APPROVED, organizer=organizer)

        client = auth_client(organizer)
        with django_capture_on_commit_callbacks(execute=True):
            response = client.post(f"/events/{event.id}/cancel/")

        assert response.status_code == 200
        event.refresh_from_db()
        assert event.status == Event.Status.CANCELLED
        mock_delay.assert_called_once_with(str(event.id))

    def test_non_owning_organizer_is_rejected(self, monkeypatch):
        monkeypatch.setattr(
            "apps.events.views.refund_event_bookings_task.delay", MagicMock()
        )
        owner = UserFactory(role=Roles.ORGANIZER)
        other = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(status=Event.Status.APPROVED, organizer=owner)

        client = auth_client(other)
        response = client.post(f"/events/{event.id}/cancel/")

        assert response.status_code == 403
        event.refresh_from_db()
        assert event.status == Event.Status.APPROVED

    def test_admin_can_cancel_any_event(self, monkeypatch):
        monkeypatch.setattr(
            "apps.events.views.refund_event_bookings_task.delay", MagicMock()
        )
        organizer = UserFactory(role=Roles.ORGANIZER)
        admin = UserFactory(role=Roles.ADMIN)
        event = EventFactory(status=Event.Status.APPROVED, organizer=organizer)

        client = auth_client(admin)
        response = client.post(f"/events/{event.id}/cancel/")

        assert response.status_code == 200

    def test_already_cancelled_returns_409(self, monkeypatch):
        monkeypatch.setattr(
            "apps.events.views.refund_event_bookings_task.delay", MagicMock()
        )
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(status=Event.Status.CANCELLED, organizer=organizer)

        client = auth_client(organizer)
        response = client.post(f"/events/{event.id}/cancel/")

        assert response.status_code == 409

    def test_completed_event_returns_409(self, monkeypatch):
        mock_delay = MagicMock()
        monkeypatch.setattr(
            "apps.events.views.refund_event_bookings_task.delay", mock_delay
        )
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(status=Event.Status.COMPLETED, organizer=organizer)

        client = auth_client(organizer)
        response = client.post(f"/events/{event.id}/cancel/")

        assert response.status_code == 409
        mock_delay.assert_not_called()


class TestEventRetryRefundsAction:
    def test_admin_can_retry_an_events_refunds(
        self, monkeypatch, django_capture_on_commit_callbacks
    ):
        mock_delay = MagicMock()
        monkeypatch.setattr(
            "apps.events.views.retry_event_refunds_task.delay", mock_delay
        )
        admin = UserFactory(role=Roles.ADMIN)
        event = EventFactory(status=Event.Status.CANCELLED)
        booking = paid_booking(event, (TicketTierFactory(event=event), "30.00"))
        refund = Refund.objects.create(
            booking=booking,
            reason=Refund.Reason.CANCELLED_EVENT,
            key="retry-1",
            status=Refund.Status.FAILED,
            attempts=1,
        )
        RefundItem.objects.create(
            refund=refund, ticket=booking.tickets.get(), amount="30.00"
        )

        with django_capture_on_commit_callbacks(execute=True):
            response = auth_client(admin).post(
                f"/admin/events/{event.id}/retry-refunds/"
            )

        assert response.status_code == 202
        mock_delay.assert_called_once_with(str(event.id))
        entry = AuditEntry.objects.get()
        assert (entry.actor, entry.action, entry.target_id, entry.details) == (
            admin,
            AuditEntry.Action.RETRIED_REFUNDS,
            event.id,
            {"failed_refunds": 1},
        )

    def test_non_admin_is_rejected(self, monkeypatch):
        mock_delay = MagicMock()
        monkeypatch.setattr(
            "apps.events.views.retry_event_refunds_task.delay", mock_delay
        )
        organizer = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(status=Event.Status.CANCELLED, organizer=organizer)

        response = auth_client(organizer).post(
            f"/admin/events/{event.id}/retry-refunds/"
        )

        assert response.status_code == 403
        mock_delay.assert_not_called()


class TestEditRacingCancel:
    @pytest.mark.django_db(transaction=True)
    @pytest.mark.parametrize("edit", ["event", "tier", "tier_create"])
    def test_edit_that_read_before_the_cancel_gets_409(self, monkeypatch, edit):
        monkeypatch.setattr(
            "apps.events.views.refund_event_bookings_task.delay", MagicMock()
        )
        owner = UserFactory(role=Roles.ORGANIZER)
        event = EventFactory(organizer=owner, status=Event.Status.APPROVED)
        add_sections(event, "Upper")
        tier = TicketTierFactory(event=event)
        request = {
            "event": ("patch", f"/events/{event.id}/", {"description": "Edited"}),
            "tier": (
                "patch",
                f"/events/{event.id}/ticket-tiers/{tier.id}/",
                {"price": "12.00"},
            ),
            "tier_create": (
                "post",
                f"/events/{event.id}/ticket-tiers/",
                {"name": "Late", "price": "20.00"},
            ),
        }[edit]

        read_done, release = threading.Event(), threading.Event()
        original_get_object = GenericAPIView.get_object

        def paused_get_object(self):
            obj = original_get_object(self)
            if self.request.user == owner:
                read_done.set()
                release.wait(10)
            return obj

        monkeypatch.setattr(GenericAPIView, "get_object", paused_get_object)
        out = {}

        def owner_edit():
            try:
                method, url, data = request
                out["response"] = getattr(auth_client(owner), method)(
                    url, data, format="json"
                )
            finally:
                connection.close()

        thread = threading.Thread(target=owner_edit)
        thread.start()
        assert read_done.wait(10)
        cancel = auth_client(UserFactory(role=Roles.ADMIN)).post(
            f"/events/{event.id}/cancel/"
        )
        assert cancel.status_code == 200
        release.set()
        thread.join(15)

        assert out["response"].status_code == 409
        event.refresh_from_db()
        assert event.status == Event.Status.CANCELLED


# ==================================================
# Workspace details and the admin Events page's two lists
# ==================================================


class TestWorkspaceDetails:
    def test_only_the_organizer_and_admins_see_them(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        reject_event(event, "Shorten it.", actor=UserFactory(role=Roles.ADMIN))
        Event.objects.filter(pk=event.pk).update(status=Event.Status.APPROVED)
        url = f"/events/{event.pk}/"

        mine = auth_client(event.organizer).get(url).data
        admin = admin_client.get(url).data
        public = APIClient().get(url).data

        for data in (mine, admin):
            assert data["organizer_name"] == event.organizer.full_name
            assert data["sent_back_at"] is not None
            assert data["door_opens_at"] is not None
        for field in (
            "organizer_name",
            "sent_back_at",
            "door_opens_at",
            "tickets_held",
        ):
            assert field not in public

    def test_counts_only_tickets_people_hold(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        for ticket_status in (Ticket.Status.VALID, Ticket.Status.USED):
            TicketFactory(
                event_seat=EventSeatFactory(event=event), status=ticket_status
            )
        for ticket_status in (Ticket.Status.PENDING, Ticket.Status.CANCELLED):
            TicketFactory(
                event_seat=EventSeatFactory(event=event), status=ticket_status
            )
        EventFactory(status=Event.Status.PENDING_APPROVAL)

        rows = results(admin_client.get("/events/", {"status": "pending_approval"}))

        assert {row["id"]: row["tickets_held"] for row in rows}[str(event.pk)] == 2
        assert sorted(row["tickets_held"] for row in rows) == [0, 2]

    def test_never_sent_back_is_null(self, admin_client):
        event = EventFactory(status=Event.Status.PENDING_APPROVAL)
        assert admin_client.get(f"/events/{event.pk}/").data["sent_back_at"] is None

    def test_they_cannot_be_written(self, admin_client):
        event = EventFactory(organizer=UserFactory(role=Roles.ADMIN))
        response = auth_client(event.organizer).patch(
            f"/events/{event.pk}/", {"organizer_name": "Someone else"}, format="json"
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST


class TestEventListOrdering:
    def test_upcoming_can_page_soonest_first(self):
        now = timezone.now()
        later, soonest, middle = (
            EventFactory(
                status=Event.Status.APPROVED,
                start_datetime=now + timedelta(days=days),
                end_datetime=now + timedelta(days=days, hours=2),
            )
            for days in (30, 2, 10)
        )

        response = APIClient().get(
            "/events/", {"status": "approved", "ordering": "start"}
        )

        assert [row["id"] for row in results(response)] == [
            str(soonest.id),
            str(middle.id),
            str(later.id),
        ]


class TestAdminEventLists:
    def test_waiting_for_review_first_to_start_then_first_listed(self, admin_client):
        start = timezone.now() + timedelta(days=30)
        later, listed_first, listed_second = (
            EventFactory(
                status=Event.Status.PENDING_APPROVAL,
                start_datetime=start + timedelta(days=days),
                end_datetime=start + timedelta(days=days, hours=2),
            )
            for days in (5, 0, 0)
        )
        EventFactory(status=Event.Status.APPROVED)

        response = admin_client.get(
            "/events/", {"status": "pending_approval", "ordering": "start,listed"}
        )

        assert [row["id"] for row in results(response)] == [
            str(listed_first.pk),
            str(listed_second.pk),
            str(later.pk),
        ]

    def test_all_other_events_newest_listed_first(self, admin_client):
        older = EventFactory(status=Event.Status.APPROVED)
        EventFactory(status=Event.Status.PENDING_APPROVAL)
        newer = EventFactory(status=Event.Status.REJECTED)

        response = admin_client.get(
            "/events/",
            {
                "status": ["approved", "rejected", "cancelled", "completed"],
                "ordering": "-listed",
            },
        )

        assert [row["id"] for row in results(response)] == [
            str(newer.pk),
            str(older.pk),
        ]

    def test_unknown_ordering_or_status_is_refused(self, admin_client):
        assert admin_client.get("/events/", {"status": "nope"}).status_code == 400
        assert admin_client.get("/events/", {"ordering": "title"}).status_code == 400


class TestFixedOnceSeated:
    def test_type_and_payee_can_change_until_seats_exist(self, admin_user):
        event = EventFactory(organizer=admin_user)
        partner = PartnerFactory()

        response = auth_client(admin_user).patch(
            f"/events/{event.pk}/", {"payee_partner": str(partner.pk)}, format="json"
        )

        assert response.status_code == status.HTTP_200_OK, response.data

    @pytest.mark.parametrize("field", ["event_type", "payee_partner"])
    def test_type_and_payee_are_fixed_once_seats_exist(self, admin_user, field):
        event = with_a_seat(EventFactory(organizer=admin_user))
        value = "sports_match" if field == "event_type" else str(PartnerFactory().pk)

        response = auth_client(admin_user).patch(
            f"/events/{event.pk}/", {field: value}, format="json"
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "can't change once seats" in str(response.data[field])


class TestAdminMovesTheirOwnEvent:
    def _move(self, admin, *, sold):
        event = EventFactory(organizer=admin, status=Event.Status.APPROVED)
        if sold:
            sell_ticket(event)
        start = event.start_datetime + timedelta(days=1)
        response = auth_client(admin).patch(
            f"/events/{event.id}/",
            {
                "start_datetime": wall_clock(start, event.time_zone),
                "end_datetime": wall_clock(start + timedelta(hours=2), event.time_zone),
            },
            format="json",
        )
        return response

    def test_buyers_are_not_moved_without_being_told(self):
        response = self._move(UserFactory(role=Roles.ADMIN), sold=True)
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "Postpone" in str(response.data["start_datetime"])

    def test_an_unsold_event_still_moves(self):
        response = self._move(UserFactory(role=Roles.ADMIN), sold=False)
        assert response.status_code == status.HTTP_200_OK
