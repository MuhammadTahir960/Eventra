from celery import shared_task

from apps.common.constants import RETRY_EMAIL
from apps.notifications.services import send_payout_settled_email

from .models import OrganizerPayout
from .services import settle_payout as _settle_payout


@shared_task
def settle_payout(payout_id) -> None:
    _settle_payout(payout_id)


@shared_task(**RETRY_EMAIL)
def send_payout_settled_notification(payout_id) -> None:
    payout = OrganizerPayout.objects.select_related(
        "event__organizer__payout_account", "event__venue"
    ).get(id=payout_id)
    send_payout_settled_email(payout)
