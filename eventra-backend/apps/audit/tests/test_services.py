from decimal import Decimal
from unittest.mock import MagicMock

import pytest
from django.contrib.admin.sites import AdminSite
from django.test import RequestFactory

from apps.common.constants import Roles
from apps.events.factories import EventFactory, TicketTierFactory
from apps.events.models import Event
from apps.events.services import approve_event, cancel_event, reject_event
from apps.payments.services import refund_part_of_event
from apps.users.admin import CustomUserAdmin
from apps.users.factories import UserFactory
from apps.users.models import User
from apps.venues.factories import VenueRequestFactory
from apps.venues.services import fulfil_venue_request, reject_venue_request
from tests.helpers import paid_booking, with_a_seat

from ..models import AuditEntry
from ..services import record

pytestmark = pytest.mark.django_db

Action = AuditEntry.Action


class TestRecord:
    def test_freezes_an_events_title_but_never_a_persons_name(self, admin_user):
        event = EventFactory(title="Harbour Night")
        person = UserFactory()

        on_event = record(actor=admin_user, action=Action.APPROVED, target=event)
        on_person = record(
            actor=admin_user, action=Action.CHANGED_ROLE, target=person, person=person
        )

        assert (on_event.target_type, on_event.target_label) == (
            "event",
            "Harbour Night",
        )
        assert (on_person.target_type, on_person.target_label) == ("user", "")


class TestEveryActionIsRecorded:
    def test_approving_and_sending_back(self, admin_user):
        approved = with_a_seat(EventFactory(status=Event.Status.PENDING_APPROVAL))
        sent_back = EventFactory(status=Event.Status.PENDING_APPROVAL)

        approve_event(approved, actor=admin_user)
        reject_event(sent_back, "Add the start time.", actor=admin_user)

        entries = {e.action: e for e in AuditEntry.objects.all()}
        assert entries[Action.APPROVED].target_id == approved.id
        assert entries[Action.SENT_BACK].details == {"note": "Add the start time."}
        assert entries[Action.SENT_BACK].person == sent_back.organizer

    def test_a_cancel_and_a_void_are_told_apart(self, admin_user):
        upcoming = EventFactory()
        completed = EventFactory(status=Event.Status.COMPLETED)
        paid_booking(upcoming, (TicketTierFactory(event=upcoming), "10.00"))

        cancel_event(upcoming, actor=upcoming.organizer)
        cancel_event(completed, actor=admin_user, allow_completed=True)

        cancelled = AuditEntry.objects.get(action=Action.CANCELLED_EVENT)
        voided = AuditEntry.objects.get(action=Action.VOIDED_EVENT)
        assert (cancelled.actor, cancelled.details) == (
            upcoming.organizer,
            {"tickets_refunded": 1},
        )
        assert (voided.actor, voided.target_id) == (admin_user, completed.id)

    def test_free_tickets_are_not_counted_as_refunded(self, admin_user):
        event = EventFactory()
        paid_booking(
            event,
            (TicketTierFactory(event=event), "10.00"),
            (TicketTierFactory(event=event), "0.00"),
        )
        paid_booking(event, (TicketTierFactory(event=event), "0.00"))

        cancel_event(event, actor=admin_user)

        entry = AuditEntry.objects.get(action=Action.CANCELLED_EVENT)
        assert entry.details == {"tickets_refunded": 1}

    def test_a_partial_refund_records_its_amount(self, admin_user, monkeypatch):
        monkeypatch.setattr(
            "apps.payments.services.stripe.Refund.create",
            MagicMock(return_value=MagicMock(id="re_test", status="succeeded")),
        )
        event = EventFactory(status=Event.Status.COMPLETED)
        paid_booking(event, (TicketTierFactory(event=event), "40.00"))

        refund_part_of_event(event, 25, actor=admin_user)

        entry = AuditEntry.objects.get()
        assert entry.action == Action.PARTIAL_REFUND
        assert (entry.details["percent"], Decimal(entry.details["amount"])) == (
            25,
            Decimal("10.00"),
        )

    def test_a_refused_action_leaves_no_entry(self, admin_user):
        event = EventFactory(status=Event.Status.APPROVED)

        with pytest.raises(Exception, match="awaiting approval"):
            approve_event(event, actor=admin_user)

        assert not AuditEntry.objects.exists()

    def test_venue_requests_turned_down_and_fulfilled(self, admin_user):
        turned_down, fulfilled = VenueRequestFactory(), VenueRequestFactory()

        reject_venue_request(turned_down, "Not a public venue.", actor=admin_user)
        fulfil_venue_request(fulfilled, actor=admin_user)

        assert set(AuditEntry.objects.values_list("action", "target_id")) == {
            (Action.TURNED_DOWN_VENUE_REQUEST, turned_down.id),
            (Action.FULFILLED_VENUE_REQUEST, fulfilled.id),
        }

    def test_a_role_change_in_django_admin_records_old_and_new(self, admin_user):
        user = UserFactory(role=Roles.ORGANIZER)
        model_admin = CustomUserAdmin(User, AdminSite())
        request = RequestFactory().post("/")
        request.user = admin_user

        user.role = Roles.ADMIN
        model_admin.save_model(request, user, form=None, change=True)
        model_admin.save_model(request, user, form=None, change=True)

        entry = AuditEntry.objects.get()
        assert (entry.action, entry.person) == (Action.CHANGED_ROLE, user)
        assert entry.details == {"old_role": "organizer", "new_role": "admin"}
