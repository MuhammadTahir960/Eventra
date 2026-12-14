import pytest
from django.core.exceptions import ValidationError
from django.db import IntegrityError

from ..factories import VenueFactory, VenueLayoutFactory
from ..models import Venue, VenueLayout

pytestmark = pytest.mark.django_db


# ==================================================
# Venue — uniqueness constraint (name+city, active only)
# ==================================================


def test_duplicate_name_and_city_case_insensitive_rejected_at_db_level():
    VenueFactory(name="Arena One", city="Nairobi")
    with pytest.raises(IntegrityError):
        VenueFactory(name="ARENA one", city="NAIROBI")


def test_same_name_different_city_allowed():
    VenueFactory(name="Arena One", city="Nairobi")
    VenueFactory(name="Arena One", city="Mombasa")


def test_same_name_and_city_allowed_when_original_is_soft_deleted():
    original = VenueFactory(name="Arena One", city="Nairobi", is_active=False)
    VenueFactory(name="Arena One", city="Nairobi")
    original.refresh_from_db()
    assert original.is_active is False


# ==================================================
# Venue — field validators
# ==================================================


@pytest.mark.parametrize(
    "name, capacity, valid",
    [
        ("A", 10, False),
        ("Ab", 10, True),
        ("Valid Name", 0, False),
        ("Valid Name", -5, False),
        ("Valid Name", 1, True),
    ],
)
def test_name_needs_two_characters_and_capacity_at_least_one(name, capacity, valid):
    venue = Venue(
        name=name,
        address="1 St",
        city="Nairobi",
        country="KE",
        time_zone="Africa/Nairobi",
        capacity=capacity,
    )
    if valid:
        venue.full_clean()
    else:
        with pytest.raises(ValidationError):
            venue.full_clean()


# ==================================================
# Venue — soft delete manager behavior
# ==================================================


def test_default_manager_excludes_inactive_venues():
    VenueFactory(is_active=True)
    VenueFactory(is_active=False)
    assert Venue.objects.count() == 1


def test_all_objects_manager_includes_inactive_venues():
    VenueFactory(is_active=True)
    VenueFactory(is_active=False)
    assert Venue.all_objects.count() == 2


# ==================================================
# Venue — misc
# ==================================================


def test_str_includes_name_city_and_country():
    venue = VenueFactory(name="Kasarani Stadium", city="Nairobi", country="KE")
    text = str(venue)
    assert "Kasarani Stadium" in text
    assert "Nairobi" in text
    assert "KE" in text


def test_default_ordering_is_by_name():
    VenueFactory(name="Zebra Arena")
    VenueFactory(name="Alpha Arena")
    names = list(Venue.objects.values_list("name", flat=True))
    assert names == sorted(names)


# ==================================================
# VenueLayout
# ==================================================


def test_layout_names_are_unique_per_venue_ignoring_case():
    layout = VenueLayoutFactory(name="Concert")
    VenueLayoutFactory(name="Concert")
    with pytest.raises(IntegrityError):
        VenueLayoutFactory(venue=layout.venue, name="CONCERT")


def test_layouts_go_with_their_venue_on_hard_delete():
    layout = VenueLayoutFactory()
    layout.venue.delete()
    assert not VenueLayout.objects.filter(pk=layout.pk).exists()
