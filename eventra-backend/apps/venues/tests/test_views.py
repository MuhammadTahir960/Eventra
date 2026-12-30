import uuid
from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from apps.audit.models import AuditEntry
from apps.categories.factories import CategoryFactory
from apps.common.constants import Roles
from apps.events.factories import EventFactory, TicketTierFactory
from apps.seating.factories import EventSeatFactory
from apps.users.factories import UserFactory
from apps.venues.factories import VenueRequestFactory
from tests.helpers import auth_client, race, results, venue_payload, wall_clock

from ..constants import COUNTRY_CODES
from ..factories import SIMPLE_LAYOUT, VenueFactory, VenueLayoutFactory
from ..models import Venue, VenueRequest

pytestmark = pytest.mark.django_db


@pytest.fixture
def other_organizer():
    return UserFactory(role=Roles.ORGANIZER)


# ==================================================
# GET /venues/ (list)
# ==================================================


class TestListVenues:
    url = "/venues/"

    def test_anonymous_can_list(self, api_client):
        VenueFactory()
        response = api_client.get(self.url)
        assert response.status_code == status.HTTP_200_OK

    def test_soft_deleted_venues_excluded_from_list(self, api_client):
        VenueFactory(name="Visible")
        VenueFactory(name="Hidden", is_active=False)
        response = api_client.get(self.url)
        names = [v["name"] for v in results(response)]
        assert "Visible" in names
        assert "Hidden" not in names

    def test_only_admins_can_list_the_trash(self, admin_user, organizer_user):
        VenueFactory(name="Visible")
        VenueFactory(name="Trashed", is_active=False)
        trash = {"include_inactive": "true", "is_active": "false"}

        admin = auth_client(admin_user).get(self.url, trash)
        organizer = auth_client(organizer_user).get(self.url, trash)

        assert [v["name"] for v in results(admin)] == ["Trashed"]
        assert results(organizer) == []

    def test_filter_by_city_is_case_insensitive(self, api_client):
        VenueFactory(name="Nairobi Arena", city="Nairobi")
        VenueFactory(name="Mombasa Arena", city="Mombasa")
        response = api_client.get(self.url, {"city": "NAIROBI"})
        names = [v["name"] for v in results(response)]
        assert names == ["Nairobi Arena"]


# ==================================================
# GET /venues/{id}/ (retrieve)
# ==================================================


class TestRetrieveVenue:
    def test_anonymous_can_retrieve(self, api_client):
        venue = VenueFactory()
        response = api_client.get(f"/venues/{venue.pk}/")
        assert response.status_code == status.HTTP_200_OK
        assert response.data["id"] == str(venue.pk)

    def test_retrieve_soft_deleted_venue_returns_404(self, api_client):
        venue = VenueFactory(is_active=False)
        response = api_client.get(f"/venues/{venue.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_retrieve_nonexistent_venue_returns_404(self, api_client):
        response = api_client.get(f"/venues/{uuid.uuid4()}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND


# ==================================================
# POST /venues/ (create)
# ==================================================


class TestCreateVenue:
    url = "/venues/"

    def test_admin_can_create(self, admin_user):
        client = auth_client(admin_user)
        response = client.post(self.url, venue_payload())
        assert response.status_code == status.HTTP_201_CREATED
        assert Venue.objects.filter(name="New Arena").exists()

    def test_anonymous_cannot_create(self, api_client):
        response = api_client.post(self.url, venue_payload())
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
    def test_non_admin_cannot_create(self, role):
        user = UserFactory(role=role)
        client = auth_client(user)
        response = client.post(self.url, venue_payload())
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_duplicate_name_and_city_rejected(self, admin_user):
        VenueFactory(name="Existing Arena", city="Nairobi")
        client = auth_client(admin_user)
        response = client.post(
            self.url, venue_payload(name="Existing Arena", city="Nairobi")
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_invalid_capacity_rejected(self, admin_user):
        client = auth_client(admin_user)
        response = client.post(self.url, venue_payload(capacity=0))
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_capacity_above_the_largest_stadiums_rejected(self, admin_user):
        client = auth_client(admin_user)
        response = client.post(self.url, venue_payload(capacity=150_001))
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "capacity" in response.data

    def test_missing_fields_rejected(self, admin_user):
        client = auth_client(admin_user)
        response = client.post(self.url, {"name": "Incomplete Arena"})
        assert response.status_code == status.HTTP_400_BAD_REQUEST


# ==================================================
# PATCH /venues/{id}/ (update)
# ==================================================


class TestUpdateVenue:
    def test_admin_can_update(self, admin_user):
        venue = VenueFactory(name="Old Name")
        client = auth_client(admin_user)
        response = client.patch(f"/venues/{venue.pk}/", {"name": "New Name"})
        assert response.status_code == status.HTTP_200_OK
        venue.refresh_from_db()
        assert venue.name == "New Name"

    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
    def test_non_admin_cannot_update(self, role):
        user = UserFactory(role=role)
        venue = VenueFactory(name="Old Name")
        client = auth_client(user)
        response = client.patch(f"/venues/{venue.pk}/", {"name": "New Name"})
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_cannot_update(self, api_client):
        venue = VenueFactory(name="Old Name")
        response = api_client.patch(f"/venues/{venue.pk}/", {"name": "New Name"})
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_update_into_duplicate_name_and_city_rejected(self, admin_user):
        VenueFactory(name="Taken Name", city="Nairobi")
        venue = VenueFactory(name="Original Name", city="Nairobi")
        client = auth_client(admin_user)
        response = client.patch(f"/venues/{venue.pk}/", {"name": "Taken Name"})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    @pytest.mark.parametrize("field", ["name", "city", "address"])
    def test_a_web_address_is_refused(self, admin_user, field):
        venue = VenueFactory()
        response = auth_client(admin_user).patch(
            f"/venues/{venue.pk}/", {field: "Confirm at evil-site.com"}
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert set(response.data) == {field}

    def test_put_is_not_allowed_even_for_admin(self, admin_user):
        venue = VenueFactory(name="Old Name")
        client = auth_client(admin_user)
        response = client.put(f"/venues/{venue.pk}/", venue_payload())
        assert response.status_code == status.HTTP_405_METHOD_NOT_ALLOWED


# ==================================================
# DELETE /venues/{id}/ (soft + hard delete)
# ==================================================


class TestDestroyVenue:
    def test_admin_soft_deletes_by_default(self, admin_user):
        venue = VenueFactory()
        client = auth_client(admin_user)
        response = client.delete(f"/venues/{venue.pk}/")
        assert response.status_code == status.HTTP_204_NO_CONTENT
        venue.refresh_from_db()
        assert venue.is_active is False
        assert Venue.all_objects.filter(pk=venue.pk).exists()

    def test_soft_delete_bumps_updated_at(self, admin_user):
        venue = VenueFactory()
        original_updated_at = venue.updated_at
        client = auth_client(admin_user)
        client.delete(f"/venues/{venue.pk}/")
        venue.refresh_from_db()
        assert venue.updated_at > original_updated_at

    def test_admin_hard_deletes_with_query_param(self, admin_user):
        venue = VenueFactory()
        client = auth_client(admin_user)
        response = client.delete(f"/venues/{venue.pk}/?hard=true")
        assert response.status_code == status.HTTP_204_NO_CONTENT
        assert Venue.all_objects.filter(pk=venue.pk).exists() is False

    @pytest.mark.parametrize(
        "event_status", ["approved", "pending_approval", "rejected"]
    )
    def test_a_venue_with_unfinished_events_stays_out_of_the_trash(
        self, admin_user, event_status
    ):
        venue = VenueFactory()
        EventFactory(venue=venue, status=event_status)

        response = auth_client(admin_user).delete(f"/venues/{venue.pk}/")

        assert response.status_code == status.HTTP_409_CONFLICT
        assert "1 event that hasn't finished" in response.data["detail"]
        venue.refresh_from_db()
        assert venue.is_active is True

    @pytest.mark.parametrize("event_status", ["cancelled", "completed"])
    def test_finished_events_dont_keep_a_venue_out_of_the_trash(
        self, admin_user, event_status
    ):
        venue = VenueFactory()
        EventFactory(venue=venue, status=event_status, completed_at=timezone.now())

        response = auth_client(admin_user).delete(f"/venues/{venue.pk}/")

        assert response.status_code == status.HTTP_204_NO_CONTENT

    def test_trash_restore_and_delete_forever_are_audited(self, admin_user):
        venue = VenueFactory()
        client = auth_client(admin_user)

        client.delete(f"/venues/{venue.pk}/")
        client.post(f"/venues/{venue.pk}/restore/")
        client.delete(f"/venues/{venue.pk}/?hard=true")

        entries = AuditEntry.objects.filter(target_id=venue.pk).order_by("created_at")
        assert [e.action for e in entries] == [
            AuditEntry.Action.MOVED_TO_TRASH,
            AuditEntry.Action.RESTORED,
            AuditEntry.Action.DELETED_FOREVER,
        ]
        assert entries[2].target_label == venue.name

    def test_a_refused_trash_is_not_audited(self, admin_user):
        venue = VenueFactory()
        EventFactory(venue=venue, status="approved")

        auth_client(admin_user).delete(f"/venues/{venue.pk}/")

        assert not AuditEntry.objects.filter(target_id=venue.pk).exists()

    def test_soft_deleting_already_inactive_venue_returns_404(self, admin_user):
        venue = VenueFactory(is_active=False)
        client = auth_client(admin_user)
        response = client.delete(f"/venues/{venue.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_destroy_nonexistent_venue_returns_404(self, admin_user):
        client = auth_client(admin_user)
        response = client.delete(f"/venues/{uuid.uuid4()}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
    def test_non_admin_cannot_delete(self, role):
        venue = VenueFactory()
        client = auth_client(UserFactory(role=role))
        response = client.delete(f"/venues/{venue.pk}/")
        assert response.status_code == status.HTTP_403_FORBIDDEN
        venue.refresh_from_db()
        assert venue.is_active is True

    def test_anonymous_cannot_delete(self, api_client):
        venue = VenueFactory()
        response = api_client.delete(f"/venues/{venue.pk}/")
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_attendee_cannot_hard_delete(self, attendee_user):
        venue = VenueFactory()
        client = auth_client(attendee_user)
        response = client.delete(f"/venues/{venue.pk}/?hard=true")
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert Venue.all_objects.filter(pk=venue.pk).exists()


# ==================================================
# POST /venues/{id}/restore/
# ==================================================


class TestRestoreVenue:
    def test_admin_can_restore(self, admin_user):
        venue = VenueFactory(is_active=False)
        client = auth_client(admin_user)
        response = client.post(f"/venues/{venue.pk}/restore/")
        assert response.status_code == status.HTTP_200_OK
        venue.refresh_from_db()
        assert venue.is_active is True

    def test_restore_bumps_updated_at(self, admin_user):
        venue = VenueFactory(is_active=False)
        original_updated_at = venue.updated_at
        client = auth_client(admin_user)
        client.post(f"/venues/{venue.pk}/restore/")
        venue.refresh_from_db()
        assert venue.updated_at > original_updated_at

    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
    def test_non_admin_cannot_restore(self, role):
        user = UserFactory(role=role)
        venue = VenueFactory(is_active=False)
        client = auth_client(user)
        response = client.post(f"/venues/{venue.pk}/restore/")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_cannot_restore(self, api_client):
        venue = VenueFactory(is_active=False)
        response = api_client.post(f"/venues/{venue.pk}/restore/")
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_restoring_already_active_venue_returns_409(self, admin_user):
        venue = VenueFactory(is_active=True)
        client = auth_client(admin_user)
        response = client.post(f"/venues/{venue.pk}/restore/")
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_restoring_nonexistent_venue_returns_404(self, admin_user):
        client = auth_client(admin_user)
        response = client.post(f"/venues/{uuid.uuid4()}/restore/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_restore_blocked_by_conflicting_active_venue(self, admin_user):
        VenueFactory(name="Arena One", city="Nairobi", is_active=True)
        deleted = VenueFactory(name="Arena One", city="Nairobi", is_active=False)
        client = auth_client(admin_user)
        response = client.post(f"/venues/{deleted.pk}/restore/")
        assert response.status_code == status.HTTP_409_CONFLICT
        deleted.refresh_from_db()
        assert deleted.is_active is False


# ==================================================
# /venues/{id}/layouts/
# ==================================================


def _layouts_url(venue, layout=None, suffix=""):
    base = f"/venues/{venue.id}/layouts/"
    return f"{base}{layout.id}/{suffix}" if layout else base


class TestVenueLayouts:
    def test_organizers_and_admins_read_layouts_attendees_dont(
        self, organizer_user, admin_user, attendee_user, api_client
    ):
        layout = VenueLayoutFactory(name="Concert")
        listed = auth_client(organizer_user).get(_layouts_url(layout.venue))
        assert listed.status_code == 200
        assert listed.data == [
            {
                "id": str(layout.id),
                "venue": layout.venue_id,
                "name": "Concert",
                "seat_total": 10,
                "created_at": listed.data[0]["created_at"],
                "updated_at": listed.data[0]["updated_at"],
            }
        ]
        detail = auth_client(admin_user).get(_layouts_url(layout.venue, layout))
        assert detail.data["layout"] == layout.layout
        assert (
            auth_client(attendee_user).get(_layouts_url(layout.venue)).status_code
            == 403
        )
        assert api_client.get(_layouts_url(layout.venue)).status_code == 401

    def test_admin_adds_a_layout_and_it_is_audited(self, admin_user):
        venue = VenueFactory()
        response = auth_client(admin_user).post(
            _layouts_url(venue),
            {"name": "Qawwali", "layout": SIMPLE_LAYOUT},
            format="json",
        )
        assert response.status_code == 201
        assert venue.layouts.get().name == "Qawwali"
        entry = AuditEntry.objects.get()
        assert entry.action == AuditEntry.Action.ADDED_LAYOUT
        assert entry.details == {"layout": "Qawwali"}

    def test_organizers_cant_write_layouts(self, organizer_user):
        venue = VenueFactory()
        response = auth_client(organizer_user).post(
            _layouts_url(venue),
            {"name": "Mine", "layout": SIMPLE_LAYOUT},
            format="json",
        )
        assert response.status_code == 403

    def test_a_bad_layout_or_a_taken_name_is_a_400(self, admin_user):
        layout = VenueLayoutFactory(name="Concert")
        client = auth_client(admin_user)
        bad = client.post(
            _layouts_url(layout.venue),
            {"name": "Other", "layout": {"elements": []}},
            format="json",
        )
        taken = client.post(
            _layouts_url(layout.venue),
            {"name": "concert", "layout": SIMPLE_LAYOUT},
            format="json",
        )
        assert bad.status_code == 400 and "layout" in bad.data
        assert taken.status_code == 400 and "name" in taken.data

    def test_saving_needs_the_version_the_editor_opened(self, admin_user):
        layout = VenueLayoutFactory(name="Concert")
        url = _layouts_url(layout.venue, layout)
        first = auth_client(admin_user)
        second = auth_client(UserFactory(role=Roles.ADMIN))
        opened = first.get(url)["ETag"]
        assert opened == f'"{first.get(url).data["updated_at"]}"'

        def save(client, name, **headers):
            return client.patch(url, {"name": name}, format="json", **headers)

        saved = save(first, "Gig", HTTP_IF_MATCH=opened)
        assert saved.status_code == 200
        assert save(second, "Show", HTTP_IF_MATCH=opened).status_code == 412
        assert save(first, "Show").status_code == 428
        bad = '"2026-13-45T00:00:00Z"'
        assert save(first, "Show", HTTP_IF_MATCH=bad).status_code == 412
        weak = f"W/{saved['ETag']}"
        assert save(first, "Show", HTTP_IF_MATCH=weak).status_code == 200
        layout.refresh_from_db()
        assert layout.name == "Show"

    def test_deleting_a_layout_leaves_events_their_copy(self, admin_user):
        layout = VenueLayoutFactory()
        event = EventFactory(venue=layout.venue)
        response = auth_client(admin_user).delete(_layouts_url(layout.venue, layout))
        assert response.status_code == 204
        event.refresh_from_db()
        assert event.layout_snapshot["elements"]

    def test_layouts_of_a_trashed_venue_are_gone(self, admin_user):
        layout = VenueLayoutFactory(venue=VenueFactory(is_active=False))
        response = auth_client(admin_user).get(_layouts_url(layout.venue))
        assert response.status_code == 404


def test_venue_request_notes_are_length_capped():
    organizer_user = UserFactory(role=Roles.ORGANIZER)
    response = auth_client(organizer_user).post(
        "/venue-requests/",
        {
            "venue_name": "Arena",
            "city": "Karachi",
            "country": "PK",
            "notes": "x" * 2001,
        },
        format="json",
    )
    assert response.status_code == 400


def test_venue_request_submissions_are_throttled(settings):
    from django.core.cache import cache

    cache.clear()
    organizer_user = UserFactory(role=Roles.ORGANIZER)
    client = auth_client(organizer_user)
    codes = [
        client.post(
            "/venue-requests/",
            {"venue_name": f"Arena {i}", "city": "Karachi", "country": "PK"},
            format="json",
        ).status_code
        for i in range(12)
    ]
    assert codes[:10] == [201] * 10
    assert 429 in codes[10:]


@pytest.mark.parametrize("notes", [["x"], 123, None])
def test_reject_with_non_string_admin_notes_is_a_400(notes):
    admin_user = UserFactory(role=Roles.ADMIN)
    request = VenueRequestFactory()
    response = auth_client(admin_user).post(
        f"/venue-requests/{request.id}/reject/", {"admin_notes": notes}, format="json"
    )
    assert response.status_code == 400
    request.refresh_from_db()
    assert request.status == VenueRequest.Status.PENDING


class TestProtectedHardDelete:
    def test_a_venue_that_ever_had_an_event_is_kept_for_its_money_records(self):
        admin_user = UserFactory(role=Roles.ADMIN)
        venue = VenueFactory()
        EventFactory(venue=venue, status="completed", completed_at=timezone.now())

        response = auth_client(admin_user).delete(f"/venues/{venue.id}/?hard=true")

        assert response.status_code == 409
        assert "can't be deleted forever" in response.data["detail"]
        assert Venue.all_objects.filter(id=venue.id).exists()

    def test_hard_deleting_a_venue_with_event_history_is_a_409(self):
        admin_user = UserFactory(role=Roles.ADMIN)
        venue = VenueFactory()
        event = EventFactory(venue=venue, status="cancelled")
        EventSeatFactory(event=event, ticket_tier=TicketTierFactory(event=event))
        client = APIClient(raise_request_exception=False)
        client.force_authenticate(admin_user)

        response = client.delete(f"/venues/{venue.id}/?hard=true")

        assert response.status_code == 409
        assert Venue.all_objects.filter(id=venue.id).exists()


# ==================================================
# POST /venue-requests/
# ==================================================


class TestCreateVenueRequest:
    url = "/venue-requests/"

    def test_organizer_can_create(self, organizer_user):
        client = auth_client(organizer_user)
        payload = {
            "venue_name": "The Grand Hall",
            "city": "Karachi",
            "country": "PK",
            "notes": "500-seat capacity",
        }
        response = client.post(self.url, payload)
        assert response.status_code == status.HTTP_201_CREATED
        assert response.data["status"] == VenueRequest.Status.PENDING
        assert response.data["requested_by"] == organizer_user.pk

        request = VenueRequest.objects.get(pk=response.data["id"])
        assert request.requested_by == organizer_user

    def test_duplicate_pending_requests_from_same_organizer_are_allowed(
        self, organizer_user
    ):
        client = auth_client(organizer_user)
        payload = {"venue_name": "Same Venue", "city": "Karachi", "country": "PK"}
        first = client.post(self.url, payload)
        second = client.post(self.url, payload)
        assert first.status_code == status.HTTP_201_CREATED
        assert second.status_code == status.HTTP_201_CREATED
        assert VenueRequest.objects.filter(venue_name="Same Venue").count() == 2

    @pytest.mark.parametrize("role", [Roles.ADMIN, Roles.ATTENDEE])
    def test_only_organizers_can_create(self, role):
        client = auth_client(UserFactory(role=role))
        response = client.post(
            self.url, {"venue_name": "X", "city": "Y", "country": "PK"}
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_cannot_create(self, api_client):
        response = api_client.post(
            self.url, {"venue_name": "X", "city": "Y", "country": "PK"}
        )
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_requested_by_cannot_be_spoofed(self, organizer_user, other_organizer):
        client = auth_client(organizer_user)
        response = client.post(
            self.url,
            {
                "venue_name": "X",
                "city": "Y",
                "country": "PK",
                "requested_by": str(other_organizer.pk),
            },
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert not VenueRequest.objects.filter(venue_name="X").exists()


# ==================================================
# GET /venue-requests/
# ==================================================


class TestListVenueRequests:
    url = "/venue-requests/"

    def test_organizer_sees_only_their_own(self, organizer_user, other_organizer):
        mine = VenueRequestFactory(requested_by=organizer_user)
        VenueRequestFactory(requested_by=other_organizer)

        response = auth_client(organizer_user).get(self.url)

        ids = {row["id"] for row in results(response)}
        assert ids == {str(mine.pk)}

    def test_admin_sees_all(self, admin_user, organizer_user, other_organizer):
        first = VenueRequestFactory(requested_by=organizer_user)
        second = VenueRequestFactory(requested_by=other_organizer)

        response = auth_client(admin_user).get(self.url)

        ids = {row["id"] for row in results(response)}
        assert ids == {str(first.pk), str(second.pk)}

    def test_ordered_oldest_first(self, admin_user):
        first = VenueRequestFactory()
        second = VenueRequestFactory()

        response = auth_client(admin_user).get(self.url)

        ids = [row["id"] for row in results(response)]
        assert ids == [str(first.pk), str(second.pk)]

    def test_newest_first_on_request(self, organizer_user):
        first = VenueRequestFactory(requested_by=organizer_user)
        second = VenueRequestFactory(requested_by=organizer_user)

        response = auth_client(organizer_user).get(self.url, {"ordering": "-asked"})

        ids = [row["id"] for row in results(response)]
        assert ids == [str(second.pk), str(first.pk)]

    def test_filters_by_status(self, admin_user):
        pending = VenueRequestFactory()
        VenueRequestFactory(status=VenueRequest.Status.REJECTED)

        response = auth_client(admin_user).get(self.url, {"status": "pending"})

        assert [row["id"] for row in results(response)] == [str(pending.pk)]
        assert response.data["count"] == 1

    def test_anonymous_rejected(self, api_client):
        response = api_client.get(self.url)
        assert response.status_code == status.HTTP_401_UNAUTHORIZED


# ==================================================
# POST /venue-requests/{id}/reject/
# ==================================================


class TestRejectVenueRequest:
    def url(self, venue_request):
        return f"/venue-requests/{venue_request.pk}/reject/"

    def test_admin_can_reject_with_notes(self, admin_user):
        venue_request = VenueRequestFactory()
        response = auth_client(admin_user).post(
            self.url(venue_request), {"admin_notes": "No capacity data provided."}
        )
        assert response.status_code == status.HTTP_200_OK
        venue_request.refresh_from_db()
        assert venue_request.status == VenueRequest.Status.REJECTED
        assert venue_request.admin_notes == "No capacity data provided."
        assert venue_request.reviewed_at is not None

    def test_blank_admin_notes_returns_400(self, admin_user):
        venue_request = VenueRequestFactory()
        response = auth_client(admin_user).post(
            self.url(venue_request), {"admin_notes": "   "}
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_missing_admin_notes_returns_400(self, admin_user):
        venue_request = VenueRequestFactory()
        response = auth_client(admin_user).post(self.url(venue_request))
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_reject_non_pending_returns_409(self, admin_user):
        venue_request = VenueRequestFactory(status=VenueRequest.Status.FULFILLED)
        response = auth_client(admin_user).post(
            self.url(venue_request), {"admin_notes": "Late."}
        )
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_organizer_cannot_reject(self, organizer_user):
        venue_request = VenueRequestFactory()
        response = auth_client(organizer_user).post(
            self.url(venue_request), {"admin_notes": "Nice try."}
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN


# ==================================================
# POST /venue-requests/{id}/fulfil/
# ==================================================


class TestFulfilVenueRequest:
    def url(self, venue_request):
        return f"/venue-requests/{venue_request.pk}/fulfil/"

    def test_admin_can_fulfil(self, admin_user):
        venue_request = VenueRequestFactory()
        response = auth_client(admin_user).post(self.url(venue_request))
        assert response.status_code == status.HTTP_200_OK
        venue_request.refresh_from_db()
        assert venue_request.status == VenueRequest.Status.FULFILLED
        assert venue_request.reviewed_at is not None

    def test_fulfil_never_creates_a_venue_as_a_side_effect(self, admin_user):
        venue_request = VenueRequestFactory(venue_name="Never Auto-Created Arena")
        before_count = Venue.objects.count()

        auth_client(admin_user).post(self.url(venue_request))

        assert Venue.objects.count() == before_count
        assert not Venue.objects.filter(name="Never Auto-Created Arena").exists()

    def test_fulfil_non_pending_returns_409(self, admin_user):
        venue_request = VenueRequestFactory(status=VenueRequest.Status.REJECTED)
        response = auth_client(admin_user).post(self.url(venue_request))
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_organizer_cannot_fulfil(self, organizer_user):
        venue_request = VenueRequestFactory()
        response = auth_client(organizer_user).post(self.url(venue_request))
        assert response.status_code == status.HTTP_403_FORBIDDEN


def test_countries_are_public_and_list_each_countrys_time_zones(api_client):
    response = api_client.get("/countries/")
    assert response.status_code == status.HTTP_200_OK
    assert "max-age=86400" in response["Cache-Control"]
    countries = {row["code"]: row["time_zones"] for row in response.data}
    assert set(countries) == set(COUNTRY_CODES)
    assert countries["PK"] == ["Asia/Karachi"]
    assert "America/Chicago" in countries["US"]
    assert "JP" not in countries
    pakistan = next(row for row in response.data if row["code"] == "PK")
    assert pakistan["currency"] == "pkr"
    assert (pakistan["min_price"], pakistan["max_price"]) == ("300", "3000000")


@pytest.mark.django_db(transaction=True)
def test_a_zone_move_racing_an_event_being_created_never_leaves_the_wrong_time():
    admin = UserFactory(role=Roles.ADMIN)
    organizer = UserFactory(role=Roles.ORGANIZER)
    category = CategoryFactory()
    start = timezone.now() + timedelta(days=10)
    typed = wall_clock(start, "Australia/Sydney")

    for _ in range(8):
        venue = VenueFactory(country="AU", time_zone="Australia/Sydney")
        moved, created = race(
            lambda venue=venue: auth_client(admin).patch(
                f"/venues/{venue.id}/", {"time_zone": "Australia/Perth"}, format="json"
            ),
            lambda venue=venue: auth_client(organizer).post(
                "/events/",
                {
                    "venue": str(venue.id),
                    "layout": str(VenueLayoutFactory(venue=venue).id),
                    "category": str(category.id),
                    "title": "Harbour Night",
                    "description": "Details here.",
                    "event_type": "general",
                    "start_datetime": typed,
                    "end_datetime": wall_clock(
                        start + timedelta(hours=2), "Australia/Sydney"
                    ),
                },
                format="json",
            ),
        )
        assert created.status_code == status.HTTP_201_CREATED
        venue.refresh_from_db()
        event = venue.events.get()
        assert wall_clock(event.start_datetime, venue.time_zone) == typed
        assert moved.status_code in (status.HTTP_200_OK, status.HTTP_400_BAD_REQUEST)
