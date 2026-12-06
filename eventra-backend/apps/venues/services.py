from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.audit.models import AuditEntry
from apps.audit.services import record
from apps.common.exceptions import ConflictError
from apps.seating.models import EventSeat

from .models import Seat, Venue, VenueRequest


class DuplicateSeatError(ConflictError):
    pass


class SeatTemplateExistsError(ConflictError):
    pass


class CapacityExceededError(ConflictError):
    pass


class SeatTemplateInUseError(ConflictError):
    pass


@transaction.atomic
def bulk_create_seat_template(
    venue: Venue, sections: list[dict], *, allow_reseed: bool = False
) -> list[Seat]:

    venue = Venue.all_objects.select_for_update().get(pk=venue.pk)

    existing_seat_count = venue.seats.count()

    if existing_seat_count > 0 and not allow_reseed:
        raise SeatTemplateExistsError(
            "This venue already has a seat template. Contact an admin to modify it."
        )

    if existing_seat_count > 0 and EventSeat.objects.filter(seat__venue=venue).exists():
        raise SeatTemplateInUseError(
            "This venue's seats are already instantiated for one or more events — the "
            "template can't be replaced while that event history exists."
        )

    new_seat_count = sum(
        row["seat_count"] for section in sections for row in section["rows"]
    )

    if new_seat_count > venue.capacity:
        raise CapacityExceededError(
            f"This would create {new_seat_count} seats, "
            f"over the venue's declared capacity of {venue.capacity}."
        )

    if existing_seat_count > 0:
        venue.seats.all().delete()

    seat_objects = [
        Seat(
            venue=venue,
            section=section["name"],
            row_label=row["row_label"],
            seat_number=seat_number,
        )
        for section in sections
        for row in section["rows"]
        for seat_number in range(1, row["seat_count"] + 1)
    ]

    try:
        return Seat.objects.bulk_create(seat_objects)
    except IntegrityError as exc:
        raise DuplicateSeatError(
            "One or more seats in this template already exist for this venue."
        ) from exc


class VenueRequestNotPendingError(ConflictError):
    pass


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
