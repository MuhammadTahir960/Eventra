from uuid import UUID

import pytest
from rest_framework import status

from apps.common.constants import Roles
from apps.events.factories import EventFactory
from apps.users.factories import UserFactory
from tests.helpers import auth_client, event_payload, venue_payload

from ..models import AuditEntry
from ..services import record

pytestmark = pytest.mark.django_db

URL = "/admin/audit-log/"


@pytest.fixture
def admin():
    return UserFactory(role=Roles.ADMIN, first_name="Ayesha", last_name="Khan")


class TestAdminAuditLogView:
    def test_only_admins_can_read_it(self, admin):
        organizer = UserFactory(role=Roles.ORGANIZER)

        assert auth_client(organizer).get(URL).status_code == status.HTTP_403_FORBIDDEN
        assert auth_client(admin).get(URL).status_code == status.HTTP_200_OK

    def test_newest_first_with_names_read_live(self, admin):
        person = UserFactory(first_name="Sana", last_name="Malik")
        record(
            actor=admin,
            action=AuditEntry.Action.APPROVED,
            target=EventFactory(title="Old one"),
        )
        record(
            actor=admin,
            action=AuditEntry.Action.CHANGED_ROLE,
            target=person,
            person=person,
        )
        person.first_name, person.last_name = "Deleted", "user"
        person.save(update_fields=["first_name", "last_name"])

        rows = auth_client(admin).get(URL).data["results"]

        assert [row["action"] for row in rows] == ["changed_role", "approved"]
        assert rows[0]["target_name"] == rows[0]["person_name"] == "Deleted user"
        assert (rows[1]["actor_name"], rows[1]["target_name"]) == (
            "Ayesha Khan",
            "Old one",
        )
        assert rows[1]["actor_username"] == admin.username

    def test_filters_by_action_person_and_search(self, admin):
        other = UserFactory(
            role=Roles.ADMIN, first_name="Omar", last_name="Siddiqui", username="omar_s"
        )
        record(
            actor=admin,
            action=AuditEntry.Action.APPROVED,
            target=EventFactory(title="Harbour Night"),
        )
        record(
            actor=other,
            action=AuditEntry.Action.SENT_BACK,
            target=EventFactory(title="Night Market"),
        )
        client = auth_client(admin)

        def titles(**params):
            return [
                row["target_name"] for row in client.get(URL, params).data["results"]
            ]

        assert titles(action="sent_back") == ["Night Market"]
        assert titles(actor=str(admin.id)) == ["Harbour Night"]
        assert titles(search="omar sidd") == ["Night Market"]
        assert titles(search="@omar_s") == ["Night Market"]
        assert client.get(URL, {"action": "deleted"}).status_code == 400

    def test_query_count_does_not_grow_with_entries(
        self, admin, django_assert_max_num_queries
    ):
        for _ in range(5):
            record(
                actor=UserFactory(),
                action=AuditEntry.Action.APPROVED,
                target=EventFactory(),
                person=UserFactory(),
            )
        client = auth_client(admin)

        with django_assert_max_num_queries(4):
            client.get(URL)


class TestActionsMadeThroughTheApi:
    def test_an_admin_creating_an_event_or_a_venue_is_recorded(self, admin):
        client = auth_client(admin)
        event = client.post("/events/", event_payload(), format="json")
        venue = client.post("/venues/", venue_payload(), format="json")

        assert (event.status_code, venue.status_code) == (201, 201)
        assert set(AuditEntry.objects.values_list("action", "target_id")) == {
            (AuditEntry.Action.CREATED_EVENT, UUID(event.data["id"])),
            (AuditEntry.Action.ADDED_VENUE, UUID(venue.data["id"])),
        }

    def test_an_organizer_creating_an_event_is_not(self):
        organizer = UserFactory(role=Roles.ORGANIZER)

        response = auth_client(organizer).post(
            "/events/", event_payload(), format="json"
        )

        assert response.status_code == 201
        assert not AuditEntry.objects.exists()
