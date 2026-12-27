from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.common.exceptions import ConflictError

from .models import VenueRequest


class VenueRequestNotPendingError(ConflictError):
    pass


def same_venue(name: str, city: str) -> Q:
    return Q(name__iexact=name, city__iexact=city)


@transaction.atomic
def _review(
    venue_request: VenueRequest, status, verb: str, *, actor, action, **fields
) -> VenueRequest:
    venue_request.refresh_from_db(
        from_queryset=VenueRequest.objects.select_for_update()
    )
    if venue_request.status != VenueRequest.Status.PENDING:
        raise VenueRequestNotPendingError(
            f"Only pending venue requests can be {verb} "
            f"(current status: {venue_request.get_status_display()})."
        )
    for name, value in fields.items():
        setattr(venue_request, name, value)
    venue_request.status = status
    venue_request.reviewed_at = timezone.now()
    venue_request.save(update_fields=["status", "reviewed_at", *fields])
    record(
        actor=actor,
        action=action,
        target=venue_request,
        person=venue_request.requested_by,
        city=venue_request.city,
        note=fields.get("admin_notes", ""),
    )
    return venue_request


def reject_venue_request(
    venue_request: VenueRequest, admin_notes: str, *, actor
) -> VenueRequest:
    return _review(
        venue_request,
        VenueRequest.Status.REJECTED,
        "rejected",
        actor=actor,
        action=AuditEntry.Action.TURNED_DOWN_VENUE_REQUEST,
        admin_notes=admin_notes,
    )


def fulfil_venue_request(venue_request: VenueRequest, *, actor) -> VenueRequest:
    return _review(
        venue_request,
        VenueRequest.Status.FULFILLED,
        "fulfilled",
        actor=actor,
        action=AuditEntry.Action.FULFILLED_VENUE_REQUEST,
    )
