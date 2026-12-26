from .models import Event


def _locking():
    return Event.all_objects.select_for_update(of=("self",))


def lock_event(event: Event) -> None:
    event.refresh_from_db(from_queryset=_locking())


def locked_event(event_id) -> Event:
    return _locking().get(pk=event_id)


def has_payout(event: Event) -> bool:
    return Event.all_objects.filter(pk=event.pk, payout__isnull=False).exists()
