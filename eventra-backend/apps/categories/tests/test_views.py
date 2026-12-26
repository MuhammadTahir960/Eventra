import uuid

import pytest
from rest_framework import status

from apps.common.constants import Roles
from apps.events.factories import EventFactory
from apps.events.models import Event
from apps.users.factories import UserFactory
from tests.helpers import auth_client, category_payload, results

from ..factories import CategoryFactory
from ..models import Category

pytestmark = pytest.mark.django_db


# ==================================================
# GET /categories/ (list) & retrieve
# ==================================================


class TestListAndRetrieveCategory:
    def test_anonymous_can_list(self, api_client):
        CategoryFactory()
        response = api_client.get("/categories/")
        assert response.status_code == status.HTTP_200_OK

    def test_soft_deleted_categories_excluded_from_list(self, api_client):
        CategoryFactory(name="Visible")
        CategoryFactory(name="Hidden", is_active=False)
        response = api_client.get("/categories/")
        names = [c["name"] for c in results(response)]
        assert "Visible" in names
        assert "Hidden" not in names

    def test_anonymous_can_retrieve(self, api_client):
        category = CategoryFactory()
        response = api_client.get(f"/categories/{category.pk}/")
        assert response.status_code == status.HTTP_200_OK

    def test_retrieve_soft_deleted_returns_404(self, api_client):
        category = CategoryFactory(is_active=False)
        response = api_client.get(f"/categories/{category.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_retrieve_nonexistent_returns_404(self, api_client):
        response = api_client.get(f"/categories/{uuid.uuid4()}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND


# ==================================================
# POST /categories/ (create)
# ==================================================


class TestCreateCategory:
    url = "/categories/"

    def test_admin_can_create(self, admin_user):
        client = auth_client(admin_user)
        response = client.post(self.url, category_payload())
        assert response.status_code == status.HTTP_201_CREATED
        assert Category.objects.filter(name="New Category").exists()

    def test_anonymous_cannot_create(self, api_client):
        response = api_client.post(self.url, category_payload())
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
    def test_non_admin_cannot_create(self, role):
        user = UserFactory(role=role)
        client = auth_client(user)
        response = client.post(self.url, category_payload())
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_duplicate_name_rejected(self, admin_user):
        CategoryFactory(name="Music")
        client = auth_client(admin_user)
        response = client.post(self.url, category_payload(name="Music"))
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_blank_name_rejected(self, admin_user):
        client = auth_client(admin_user)
        response = client.post(self.url, category_payload(name=""))
        assert response.status_code == status.HTTP_400_BAD_REQUEST


# ==================================================
# PATCH /categories/{id}/ (update)
# ==================================================


class TestUpdateCategory:
    def test_admin_can_update(self, admin_user):
        category = CategoryFactory(name="Old Name")
        client = auth_client(admin_user)
        response = client.patch(f"/categories/{category.pk}/", {"name": "New Name"})
        assert response.status_code == status.HTTP_200_OK
        category.refresh_from_db()
        assert category.name == "New Name"

    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
    def test_non_admin_cannot_update(self, role):
        user = UserFactory(role=role)
        category = CategoryFactory(name="Old Name")
        client = auth_client(user)
        response = client.patch(f"/categories/{category.pk}/", {"name": "New Name"})
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_cannot_update(self, api_client):
        category = CategoryFactory(name="Old Name")
        response = api_client.patch(f"/categories/{category.pk}/", {"name": "New Name"})
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_update_into_duplicate_name_rejected(self, admin_user):
        CategoryFactory(name="Taken")
        category = CategoryFactory(name="Original")
        client = auth_client(admin_user)
        response = client.patch(f"/categories/{category.pk}/", {"name": "Taken"})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_put_is_not_allowed_even_for_admin(self, admin_user):
        category = CategoryFactory(name="Old Name")
        client = auth_client(admin_user)
        response = client.put(f"/categories/{category.pk}/", category_payload())
        assert response.status_code == status.HTTP_405_METHOD_NOT_ALLOWED


# ==================================================
# DELETE /categories/{id}/ (soft + hard delete)
# ==================================================


class TestDestroyCategory:
    def test_admin_soft_deletes_by_default(self, admin_user):
        category = CategoryFactory()
        client = auth_client(admin_user)
        response = client.delete(f"/categories/{category.pk}/")
        assert response.status_code == status.HTTP_204_NO_CONTENT
        category.refresh_from_db()
        assert category.is_active is False

    def test_admin_hard_deletes_with_query_param(self, admin_user):
        category = CategoryFactory()
        client = auth_client(admin_user)
        response = client.delete(f"/categories/{category.pk}/?hard=true")
        assert response.status_code == status.HTTP_204_NO_CONTENT
        assert Category.all_objects.filter(pk=category.pk).exists() is False

    @pytest.mark.parametrize(
        "event_status, expected",
        [
            (Event.Status.PENDING_APPROVAL, status.HTTP_409_CONFLICT),
            (Event.Status.REJECTED, status.HTTP_409_CONFLICT),
            (Event.Status.APPROVED, status.HTTP_409_CONFLICT),
            (Event.Status.CANCELLED, status.HTTP_204_NO_CONTENT),
            (Event.Status.COMPLETED, status.HTTP_204_NO_CONTENT),
        ],
    )
    def test_hard_delete_waits_for_unfinished_events(
        self, admin_user, event_status, expected
    ):
        category = CategoryFactory()
        EventFactory(category=category, status=event_status)
        client = auth_client(admin_user)
        response = client.delete(f"/categories/{category.pk}/?hard=true")
        assert response.status_code == expected

    def test_soft_deleting_already_inactive_returns_404(self, admin_user):
        category = CategoryFactory(is_active=False)
        client = auth_client(admin_user)
        response = client.delete(f"/categories/{category.pk}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_destroy_nonexistent_returns_404(self, admin_user):
        client = auth_client(admin_user)
        response = client.delete(f"/categories/{uuid.uuid4()}/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
    def test_non_admin_cannot_delete(self, role):
        user = UserFactory(role=role)
        category = CategoryFactory()
        client = auth_client(user)
        response = client.delete(f"/categories/{category.pk}/")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_cannot_delete(self, api_client):
        category = CategoryFactory()
        response = api_client.delete(f"/categories/{category.pk}/")
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_attendee_cannot_hard_delete(self, attendee_user):
        category = CategoryFactory()
        client = auth_client(attendee_user)
        response = client.delete(f"/categories/{category.pk}/?hard=true")
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert Category.all_objects.filter(pk=category.pk).exists()


# ==================================================
# POST /categories/{id}/restore/
# ==================================================


class TestRestoreCategory:
    def test_admin_can_restore(self, admin_user):
        category = CategoryFactory(is_active=False)
        client = auth_client(admin_user)
        response = client.post(f"/categories/{category.pk}/restore/")
        assert response.status_code == status.HTTP_200_OK
        category.refresh_from_db()
        assert category.is_active is True

    @pytest.mark.parametrize("role", [Roles.ATTENDEE, Roles.ORGANIZER])
    def test_non_admin_cannot_restore(self, role):
        user = UserFactory(role=role)
        category = CategoryFactory(is_active=False)
        client = auth_client(user)
        response = client.post(f"/categories/{category.pk}/restore/")
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_anonymous_cannot_restore(self, api_client):
        category = CategoryFactory(is_active=False)
        response = api_client.post(f"/categories/{category.pk}/restore/")
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_restoring_already_active_returns_409(self, admin_user):
        category = CategoryFactory(is_active=True)
        client = auth_client(admin_user)
        response = client.post(f"/categories/{category.pk}/restore/")
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_restoring_nonexistent_returns_404(self, admin_user):
        client = auth_client(admin_user)
        response = client.post(f"/categories/{uuid.uuid4()}/restore/")
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_restore_blocked_by_conflicting_active_category(self, admin_user):
        CategoryFactory(name="Music", is_active=True)
        deleted = CategoryFactory(name="Music", is_active=False)
        client = auth_client(admin_user)
        response = client.post(f"/categories/{deleted.pk}/restore/")
        assert response.status_code == status.HTTP_409_CONFLICT
        deleted.refresh_from_db()
        assert deleted.is_active is False
