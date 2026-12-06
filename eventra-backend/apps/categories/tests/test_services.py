import pytest

from ..factories import CategoryFactory
from ..models import Category
from ..services import (
    DuplicateCategoryError,
    ensure_can_restore_category,
    same_name,
)

pytestmark = pytest.mark.django_db


# ==================================================
# same_name
# ==================================================


def _clashes(name):
    return Category.all_objects.filter(same_name(name))


def test_same_name_matches_any_case():
    existing = CategoryFactory(name="Music")
    assert list(_clashes("MUSIC")) == [existing]


def test_same_name_matches_the_derived_slug_even_with_a_different_name():
    existing = CategoryFactory(name="Something Else", slug="rock-roll")
    assert list(_clashes("Rock & Roll")) == [existing]


def test_same_name_matches_nothing_for_a_new_name():
    CategoryFactory(name="Music")
    assert not _clashes("Theatre").exists()


# ==================================================
# ensure_can_restore_category
# ==================================================


def test_restore_allowed_when_no_active_conflict():
    deleted = CategoryFactory(name="Music", is_active=False)
    ensure_can_restore_category(deleted)


def test_restore_blocked_when_active_conflict_exists():
    CategoryFactory(name="Music", is_active=True)
    deleted = CategoryFactory(name="Music", is_active=False)
    with pytest.raises(DuplicateCategoryError):
        ensure_can_restore_category(deleted)


def test_restore_allowed_when_conflict_is_also_soft_deleted():
    CategoryFactory(name="Music", is_active=False)
    deleted = CategoryFactory(name="Music", is_active=False)
    ensure_can_restore_category(deleted)
