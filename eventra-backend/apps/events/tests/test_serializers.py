from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework import serializers

from apps.categories.factories import CategoryFactory
from apps.common.constants import Roles
from apps.payouts.factories import PartnerFactory
from apps.seating.factories import EventSeatFactory
from apps.users.factories import UserFactory
from apps.venues.factories import VenueFactory, VenueLayoutFactory
from tests.helpers import event_payload, fake_request, wall_clock

from ..factories import EventFactory, TicketTierFactory
from ..models import Event
from ..serializers import (
    EventSerializer,
    TicketTierSerializer,
    read_in_time_zone,
)

pytestmark = pytest.mark.django_db


# ==================================================
# EventSerializer — create
# ==================================================


def test_create_by_organizer_lands_pending_approval():
    organizer = UserFactory(role=Roles.ORGANIZER)
    serializer = EventSerializer(
        data=event_payload(), context={"request": fake_request(organizer)}
    )
    assert serializer.is_valid(), serializer.errors
    event = serializer.save()
    assert event.status == Event.Status.PENDING_APPROVAL
    assert event.organizer_id == organizer.id


def test_create_by_admin_lands_approved_immediately():
    admin = UserFactory(role=Roles.ADMIN)
    serializer = EventSerializer(
        data=event_payload(), context={"request": fake_request(admin)}
    )
    assert serializer.is_valid(), serializer.errors
    event = serializer.save()
    assert event.status == Event.Status.APPROVED


def test_client_supplied_organizer_is_refused():
    organizer = UserFactory(role=Roles.ORGANIZER)
    other = UserFactory(role=Roles.ORGANIZER)
    serializer = EventSerializer(
        data=event_payload(organizer=str(other.id)),
        context={"request": fake_request(organizer)},
    )
    assert not serializer.is_valid()
    assert set(serializer.errors) == {"organizer"}


def test_client_supplied_status_is_refused_on_create():
    organizer = UserFactory(role=Roles.ORGANIZER)
    serializer = EventSerializer(
        data=event_payload(status=Event.Status.APPROVED),
        context={"request": fake_request(organizer)},
    )
    assert not serializer.is_valid()
    assert set(serializer.errors) == {"status"}


# ==================================================
# EventSerializer — validation
# ==================================================


def test_end_datetime_before_start_datetime_rejected():
    organizer = UserFactory(role=Roles.ORGANIZER)
    start = timezone.now() + timedelta(days=5)
    serializer = EventSerializer(
        data=event_payload(
            start_datetime=wall_clock(start),
            end_datetime=wall_clock(start - timedelta(hours=1)),
        ),
        context={"request": fake_request(organizer)},
    )
    assert serializer.is_valid() is False
    assert "end_datetime" in serializer.errors


def test_missing_required_fields_rejected():
    organizer = UserFactory(role=Roles.ORGANIZER)
    serializer = EventSerializer(
        data={"title": "Only A Title"}, context={"request": fake_request(organizer)}
    )
    assert serializer.is_valid() is False
    assert "description" in serializer.errors
    assert "event_type" in serializer.errors
    assert "start_datetime" in serializer.errors
    assert "end_datetime" in serializer.errors


def test_duplicate_slug_becomes_clean_validation_error_not_500(monkeypatch):
    monkeypatch.setattr(Event, "_generate_unique_slug", lambda self: "same-title-event")
    EventFactory(title="Same Title Event", slug="same-title-event")
    organizer = UserFactory(role=Roles.ORGANIZER)
    start = timezone.now() + timedelta(days=10)
    serializer = EventSerializer(context={"request": fake_request(organizer)})
    with pytest.raises(serializers.ValidationError):
        serializer.create(
            {
                "venue": VenueFactory(),
                "category": CategoryFactory(),
                "title": "Same Title Event",
                "description": "Details here.",
                "event_type": Event.EventType.GENERAL,
                "start_datetime": start,
                "end_datetime": start + timedelta(hours=3),
            }
        )


# ==================================================
# EventSerializer — update / re-approval
# ==================================================


def test_sensitive_field_update_retriggers_approval_for_organizer_owned_event():
    organizer = UserFactory(role=Roles.ORGANIZER)
    event = EventFactory(organizer=organizer, status=Event.Status.APPROVED)
    new_layout = VenueLayoutFactory()
    serializer = EventSerializer(
        event,
        data={"venue": new_layout.venue_id, "layout": new_layout.id},
        partial=True,
        context={"request": fake_request(organizer)},
    )
    assert serializer.is_valid(), serializer.errors
    updated = serializer.save()
    assert updated.status == Event.Status.PENDING_APPROVAL


def test_cosmetic_field_update_does_not_retrigger_approval():
    organizer = UserFactory(role=Roles.ORGANIZER)
    event = EventFactory(organizer=organizer, status=Event.Status.APPROVED)
    serializer = EventSerializer(
        event,
        data={"description": "Updated description."},
        partial=True,
        context={"request": fake_request(organizer)},
    )
    assert serializer.is_valid(), serializer.errors
    updated = serializer.save()
    assert updated.status == Event.Status.APPROVED


def test_renaming_a_live_event_sends_it_back_to_review():
    organizer = UserFactory(role=Roles.ORGANIZER)
    event = EventFactory(organizer=organizer, status=Event.Status.APPROVED)
    serializer = EventSerializer(
        event,
        data={"title": "Updated Title"},
        partial=True,
        context={"request": fake_request(organizer)},
    )
    assert serializer.is_valid(), serializer.errors
    assert serializer.save().status == Event.Status.PENDING_APPROVAL


def test_title_with_a_web_address_is_rejected():
    organizer = UserFactory(role=Roles.ORGANIZER)
    event = EventFactory(organizer=organizer, status=Event.Status.APPROVED)
    serializer = EventSerializer(
        event,
        data={"title": "Reset your password at www.evil-login.example"},
        partial=True,
        context={"request": fake_request(organizer)},
    )
    assert not serializer.is_valid()
    assert "title" in serializer.errors


def test_sensitive_field_update_does_not_retrigger_approval_for_admin_owned_event():
    admin = UserFactory(role=Roles.ADMIN)
    event = EventFactory(organizer=admin, status=Event.Status.APPROVED)
    new_layout = VenueLayoutFactory()
    serializer = EventSerializer(
        event,
        data={"venue": new_layout.venue_id, "layout": new_layout.id},
        partial=True,
        context={"request": fake_request(admin)},
    )
    assert serializer.is_valid(), serializer.errors
    updated = serializer.save()
    assert updated.status == Event.Status.APPROVED


def test_setting_same_venue_value_does_not_retrigger_approval():
    organizer = UserFactory(role=Roles.ORGANIZER)
    venue = VenueFactory()
    event = EventFactory(organizer=organizer, venue=venue, status=Event.Status.APPROVED)
    serializer = EventSerializer(
        event,
        data={"venue": venue.id},
        partial=True,
        context={"request": fake_request(organizer)},
    )
    assert serializer.is_valid(), serializer.errors
    updated = serializer.save()
    assert updated.status == Event.Status.APPROVED


# ==================================================
# TicketTierSerializer
# ==================================================


def test_create_ticket_tier_assigns_event_from_context():
    event = EventFactory()
    serializer = TicketTierSerializer(
        data={"name": "VIP", "price": "100.00"}, context={"event": event}
    )
    assert serializer.is_valid(), serializer.errors
    tier = serializer.save()
    assert tier.event_id == event.id


@pytest.mark.parametrize(
    "country, time_zone, price, valid",
    [
        ("EC", "America/Guayaquil", "0.00", True),
        ("EC", "America/Guayaquil", "0.49", False),
        ("EC", "America/Guayaquil", "0.50", True),
        ("EC", "America/Guayaquil", "10000.00", True),
        ("EC", "America/Guayaquil", "10000.01", False),
        ("PK", "Asia/Karachi", "299.99", False),
        ("PK", "Asia/Karachi", "300.00", True),
        ("PK", "Asia/Karachi", "3000000.00", True),
        ("PK", "Asia/Karachi", "3000000.01", False),
        ("ID", "Asia/Jakarta", "200000000.00", True),
        ("ID", "Asia/Jakarta", "200000000.01", False),
    ],
)
def test_a_tier_is_free_or_within_its_currencys_limits(
    country, time_zone, price, valid
):
    event = EventFactory(venue=VenueFactory(country=country, time_zone=time_zone))
    serializer = TicketTierSerializer(
        data={"name": "VIP", "price": price}, context={"event": event}
    )
    assert serializer.is_valid() is valid
    if not valid:
        assert "A ticket is free (0.00) or costs from" in serializer.errors["price"][0]
    else:
        assert serializer.save().price == Decimal(price)


def test_a_negative_zero_price_is_free_and_comes_back_as_zero():
    serializer = TicketTierSerializer(
        data={"name": "VIP", "price": "-0.00"}, context={"event": EventFactory()}
    )
    assert serializer.is_valid(), serializer.errors
    serializer.save()
    assert serializer.data["price"] == "0.00"


@pytest.mark.parametrize("price", ["-0.01", "-5.00"])
def test_a_negative_tier_price_is_refused(price):
    serializer = TicketTierSerializer(
        data={"name": "VIP", "price": price}, context={"event": EventFactory()}
    )
    assert serializer.is_valid() is False and "price" in serializer.errors


def test_events_report_their_venues_currency_and_cant_move_to_another():
    event = EventFactory(status=Event.Status.PENDING_APPROVAL)
    context = {"request": fake_request(event.organizer)}
    assert EventSerializer(event, context=context).data["currency"] == "usd"

    rupees = VenueFactory(country="PK", time_zone="Asia/Karachi")
    start = event.start_datetime + timedelta(days=1)
    moved = EventSerializer(
        event,
        data={
            "venue": rupees.id,
            "start_datetime": wall_clock(start, "Asia/Karachi"),
            "end_datetime": wall_clock(start + timedelta(hours=2), "Asia/Karachi"),
        },
        partial=True,
        context=context,
    )
    assert moved.is_valid() is False
    assert moved.errors["venue"] == ["This venue uses another currency."]


def test_client_supplied_event_field_is_refused_on_create():
    event = EventFactory()
    other_event = EventFactory()
    serializer = TicketTierSerializer(
        data={"name": "VIP", "price": "50.00", "event": str(other_event.id)},
        context={"event": event},
    )
    assert not serializer.is_valid()
    assert set(serializer.errors) == {"event"}


def test_price_update_allowed_when_no_seats_exist():
    tier = TicketTierFactory(price="10.00")
    serializer = TicketTierSerializer(
        tier, data={"price": "20.00"}, partial=True, context={"event": tier.event}
    )
    assert serializer.is_valid(), serializer.errors
    updated = serializer.save()
    assert str(updated.price) == "20.00"


def test_price_can_change_after_seats_exist():
    tier = TicketTierFactory(price="10.00")
    EventSeatFactory(event=tier.event, ticket_tier=tier)

    serializer = TicketTierSerializer(
        tier, data={"price": "20.00"}, partial=True, context={"event": tier.event}
    )
    assert serializer.is_valid(), serializer.errors
    serializer.save()
    tier.refresh_from_db()
    assert str(tier.price) == "20.00"


def test_price_update_retriggers_approval_for_organizer_owned_event():
    organizer = UserFactory(role=Roles.ORGANIZER)
    event = EventFactory(organizer=organizer, status=Event.Status.APPROVED)
    tier = TicketTierFactory(event=event, price="10.00")
    serializer = TicketTierSerializer(
        tier, data={"price": "20.00"}, partial=True, context={"event": event}
    )
    assert serializer.is_valid(), serializer.errors
    serializer.save()
    event.refresh_from_db()
    assert event.status == Event.Status.PENDING_APPROVAL


def test_price_update_does_not_retrigger_approval_for_admin_owned_event():
    admin = UserFactory(role=Roles.ADMIN)
    event = EventFactory(organizer=admin, status=Event.Status.APPROVED)
    tier = TicketTierFactory(event=event, price="10.00")
    serializer = TicketTierSerializer(
        tier,
        data={"price": "20.00"},
        partial=True,
        context={"event": event, "request": fake_request(admin)},
    )
    assert serializer.is_valid(), serializer.errors
    serializer.save()
    event.refresh_from_db()
    assert event.status == Event.Status.APPROVED


def test_a_tier_can_be_renamed_until_seats_exist():
    tier = TicketTierFactory()
    rename = TicketTierSerializer(
        tier, data={"name": "Renamed"}, partial=True, context={"event": tier.event}
    )
    assert rename.is_valid(), rename.errors

    EventSeatFactory(event=tier.event, ticket_tier=tier)
    rename = TicketTierSerializer(
        tier, data={"name": "Renamed"}, partial=True, context={"event": tier.event}
    )
    assert not rename.is_valid()
    assert "can't change once seats" in str(rename.errors["name"])


def test_a_free_tier_stays_free_once_seats_exist():
    tier = TicketTierFactory(price="0.00")
    EventSeatFactory(event=tier.event, ticket_tier=tier)
    tier.refresh_from_db()

    serializer = TicketTierSerializer(
        tier, data={"price": "500.00"}, partial=True, context={"event": tier.event}
    )

    assert not serializer.is_valid()
    assert "stays free" in str(serializer.errors["price"])


@pytest.mark.parametrize(
    "name, valid",
    [
        ("VIP", True),
        ("Stalls (front rows) & Circle", True),
        ("Family / Kids 50% off", True),
        ("گیلری", True),
        ("<script>alert(1)</script>", False),
        ("<img src=x onerror=alert(1)>", False),
        ("VIP!!!", False),
        ("Seat $5", False),
        ("--", False),
    ],
)
def test_tier_names_follow_the_event_title_rule(name, valid):
    serializer = TicketTierSerializer(
        data={"name": name, "price": "10.00"}, context={"event": EventFactory()}
    )
    assert serializer.is_valid() is valid


# ==================================================
# Event times are the venue's wall-clock time
# ==================================================


def test_times_are_read_in_the_venues_zone_and_returned_with_it():
    organizer = UserFactory(role=Roles.ORGANIZER)
    venue = VenueFactory(country="PK", time_zone="Asia/Karachi")
    day = (timezone.now() + timedelta(days=10)).date().isoformat()
    serializer = EventSerializer(
        data=event_payload(
            venue=venue.id,
            start_datetime=f"{day}T18:30",
            end_datetime=f"{day}T21:30",
        ),
        context={"request": fake_request(organizer)},
    )
    assert serializer.is_valid(), serializer.errors
    event = serializer.save()
    assert event.start_datetime.astimezone(UTC).strftime("%H:%M") == "13:30"
    assert serializer.data["time_zone"] == "Asia/Karachi"


@pytest.mark.parametrize("suffix", ["Z", "+00:00", "+05:00"])
def test_a_time_with_a_utc_offset_is_refused(suffix):
    start = wall_clock(timezone.now() + timedelta(days=10))
    serializer = EventSerializer(
        data=event_payload(start_datetime=start + suffix),
        context={"request": fake_request(UserFactory(role=Roles.ORGANIZER))},
    )
    assert serializer.is_valid() is False
    assert "without a UTC offset" in serializer.errors["start_datetime"][0]


def test_a_time_the_clocks_skip_is_refused_and_a_repeated_one_means_the_first():
    skipped = {"start_datetime": datetime(2027, 3, 14, 2, 30, tzinfo=UTC)}
    with pytest.raises(serializers.ValidationError) as error:
        read_in_time_zone(skipped, ("start_datetime",), "America/New_York")
    assert "clocks go forward" in error.value.detail["start_datetime"]

    repeated = {"start_datetime": datetime(2027, 11, 7, 1, 30, tzinfo=UTC)}
    read_in_time_zone(repeated, ("start_datetime",), "America/New_York")
    assert repeated["start_datetime"].astimezone(UTC).hour == 5


@pytest.mark.parametrize(
    "edge, time_zone",
    [
        (datetime(9999, 12, 31, 23, 59, tzinfo=UTC), "America/New_York"),
        (datetime(1, 1, 1, 0, 0, tzinfo=UTC), "Asia/Karachi"),
    ],
)
def test_a_time_at_the_edge_of_the_calendar_is_refused_not_a_crash(edge, time_zone):
    with pytest.raises(serializers.ValidationError) as error:
        read_in_time_zone({"start_datetime": edge}, ("start_datetime",), time_zone)
    assert "valid time" in error.value.detail["start_datetime"]


def test_moving_to_a_venue_in_another_zone_needs_the_new_times():
    event = EventFactory(status=Event.Status.PENDING_APPROVAL)
    elsewhere = VenueFactory(country="US", time_zone="America/Chicago")
    context = {"request": fake_request(event.organizer)}

    venue_only = EventSerializer(
        event, data={"venue": elsewhere.id}, partial=True, context=context
    )
    assert venue_only.is_valid() is False and "venue" in venue_only.errors

    start = event.start_datetime + timedelta(days=1)
    with_times = EventSerializer(
        event,
        data={
            "venue": elsewhere.id,
            "layout": VenueLayoutFactory(venue=elsewhere).id,
            "start_datetime": wall_clock(start, "America/Chicago"),
            "end_datetime": wall_clock(start + timedelta(hours=2), "America/Chicago"),
        },
        partial=True,
        context=context,
    )
    assert with_times.is_valid(), with_times.errors
    assert with_times.validated_data["start_datetime"] == start.replace(microsecond=0)


def test_a_venue_trashed_while_the_event_is_checked_is_refused():
    event = EventFactory(status=Event.Status.PENDING_APPROVAL)
    trashed = VenueFactory(is_active=False)
    serializer = EventSerializer(
        event, partial=True, context={"request": fake_request(event.organizer)}
    )

    with pytest.raises(serializers.ValidationError) as error:
        serializer._read_times_at_venue({"venue": trashed})

    assert "just removed" in str(error.value.detail["venue"])


def test_only_admin_events_can_pay_a_partner():
    partner = PartnerFactory()
    for role, valid in ((Roles.ORGANIZER, False), (Roles.ADMIN, True)):
        owner = UserFactory(role=role)
        event = EventFactory(organizer=owner, status=Event.Status.APPROVED)
        serializer = EventSerializer(
            event,
            data={"payee_partner": str(partner.id)},
            partial=True,
            context={"request": fake_request(owner)},
        )
        assert serializer.is_valid() is valid, serializer.errors


# ==================================================
# EventSerializer — the event's copy of a venue layout
# ==================================================


def _create(organizer, **overrides):
    serializer = EventSerializer(
        data=event_payload(**overrides),
        context={"request": fake_request(organizer)},
    )
    return serializer


def test_an_event_keeps_its_own_copy_of_the_layout():
    organizer = UserFactory(role=Roles.ORGANIZER)
    layout = VenueLayoutFactory(name="Concert")
    serializer = _create(organizer, venue=layout.venue_id, layout=layout.id)
    assert serializer.is_valid(), serializer.errors
    event = serializer.save()

    layout.layout["elements"][0]["name"] = "Renamed later"
    layout.save()
    event.refresh_from_db()
    assert event.layout_snapshot["name"] == "Concert"
    assert event.layout_snapshot["elements"][0]["name"] == "Main"
    assert serializer.data["layout_name"] == "Concert"


def test_an_event_needs_a_layout_of_its_own_venue():
    organizer = UserFactory(role=Roles.ORGANIZER)
    payload = event_payload()
    del payload["layout"]
    missing = EventSerializer(
        data=payload, context={"request": fake_request(organizer)}
    )
    elsewhere = _create(organizer, layout=VenueLayoutFactory().id)
    assert not missing.is_valid() and "layout" in missing.errors
    assert not elsewhere.is_valid() and "layout" in elsewhere.errors
