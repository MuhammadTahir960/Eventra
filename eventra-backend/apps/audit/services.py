from .models import AuditEntry

Target = AuditEntry.TargetType

_TARGETS = {
    "events.Event": (Target.EVENT, "title"),
    "venues.Venue": (Target.VENUE, "name"),
    "venues.VenueRequest": (Target.VENUE_REQUEST, "venue_name"),
    "users.User": (Target.USER, None),
}


def record(*, actor, action, target, person=None, **details) -> AuditEntry:
    target_type, label_field = _TARGETS[target._meta.label]
    return AuditEntry.objects.create(
        actor=actor,
        action=action,
        target_type=target_type,
        target_id=target.pk,
        target_label=getattr(target, label_field) if label_field else "",
        person=person,
        details=details,
    )
