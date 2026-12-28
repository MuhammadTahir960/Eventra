import logging
import shutil

import requests
from celery import shared_task
from django.conf import settings

from .rate_limit import is_rate_limited

logger = logging.getLogger(__name__)

DISK_ALERT_PERCENT = 85


@shared_task
def heartbeat() -> None:
    disk = shutil.disk_usage("/")
    percent = 100 * disk.used / disk.total
    if percent > DISK_ALERT_PERCENT and not is_rate_limited(
        key="alert:disk", limit=1, window_seconds=24 * 60 * 60
    ):
        logger.error("The server's disk is %d%% full", percent)

    if not settings.HEARTBEAT_URL:
        return
    try:
        requests.get(settings.HEARTBEAT_URL, timeout=5).raise_for_status()
    except requests.RequestException as exc:
        logger.warning("Heartbeat ping failed: %s", type(exc).__name__)
