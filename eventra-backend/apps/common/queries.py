from django.db.models import OuterRef, Subquery
from django.db.models.functions import Coalesce


def subtotal(queryset, path: str, aggregate, empty):
    return Coalesce(
        Subquery(
            queryset.filter(**{path: OuterRef("pk")})
            .order_by()
            .values(path)
            .annotate(total=aggregate)
            .values("total")
        ),
        empty,
    )
