from celery import shared_task
from django.db import OperationalError

from .sample_data import sell_tickets
from .services import delete_unused_uploads as _delete_unused_uploads
from .services import reset_demo as _reset_demo


@shared_task(autoretry_for=(OperationalError,), default_retry_delay=60, max_retries=5)
def reset_demo() -> None:
    _reset_demo()


@shared_task
def sell_sample_tickets(event_id: str, sales: list, days_back: int) -> None:
    sell_tickets(event_id, sales, days_back)


@shared_task
def delete_unused_uploads() -> int:
    return _delete_unused_uploads()
