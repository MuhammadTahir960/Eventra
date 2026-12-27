from django.db.models import Q
from django.utils.text import slugify

from apps.common.exceptions import ConflictError
from apps.events.constants import UNFINISHED_STATUSES

from .models import Category


class DuplicateCategoryError(ConflictError):
    pass


def same_name(name: str, slug: str | None = None) -> Q:
    slug = slug or slugify(name, allow_unicode=True)
    return Q(name__iexact=name) | Q(slug__iexact=slug)


def ensure_can_restore_category(instance: Category) -> None:
    if Category.objects.filter(same_name(instance.name, instance.slug)).exists():
        raise DuplicateCategoryError(
            "Cannot restore: an active category with this name or slug already exists."
        )


def ensure_category_hard_deletable(category: Category) -> None:
    if category.events.filter(status__in=UNFINISHED_STATUSES).exists():
        raise ConflictError(
            "Cannot hard-delete: this category is used by "
            "one or more events that haven't finished."
        )
