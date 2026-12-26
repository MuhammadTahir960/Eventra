from django.conf import settings
from django.core.serializers.json import DjangoJSONEncoder
from django.db import models

from apps.common.models import UUIDBaseModel


class AuditEntryImmutableError(Exception):
    def __init__(self):
        super().__init__("Audit entries can't be edited or deleted.")


class AuditEntryQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise AuditEntryImmutableError

    def delete(self):
        raise AuditEntryImmutableError


class AuditEntry(UUIDBaseModel):
    class Action(models.TextChoices):
        APPROVED = "approved", "Approved"
        SENT_BACK = "sent_back", "Sent back"
        CREATED_EVENT = "created_event", "Created event"
        CANCELLED_EVENT = "cancelled_event", "Cancelled event"
        VOIDED_EVENT = "voided_event", "Voided event"
        POSTPONED_EVENT = "postponed_event", "Postponed event"
        EXTENDED_EVENT = "extended_event", "Extended event"
        PARTIAL_REFUND = "partial_refund", "Partial refund"
        RETRIED_REFUNDS = "retried_refunds", "Retried refunds"
        REFUND_PAID_BY_HAND = "refund_paid_by_hand", "Refund paid back by hand"
        PRICE_DROP_REFUND = "price_drop_refund", "Price drop refund"
        SENT_PAYOUT = "sent_payout", "Sent payout"
        ADDED_VENUE = "added_venue", "Added venue"
        ADDED_LAYOUT = "added_layout", "Added seat map"
        EDITED_LAYOUT = "edited_layout", "Edited seat map"
        DELETED_LAYOUT = "deleted_layout", "Deleted seat map"
        FULFILLED_VENUE_REQUEST = "fulfilled_venue_request", "Fulfilled venue request"
        TURNED_DOWN_VENUE_REQUEST = (
            "turned_down_venue_request",
            "Turned down venue request",
        )
        CHANGED_ROLE = "changed_role", "Changed role"
        MOVED_TO_TRASH = "moved_to_trash", "Moved to the trash"
        RESTORED = "restored", "Restored"
        DELETED_FOREVER = "deleted_forever", "Deleted forever"

    class TargetType(models.TextChoices):
        EVENT = "event", "Event"
        VENUE = "venue", "Venue"
        VENUE_REQUEST = "venue_request", "Venue request"
        USER = "user", "User"

    objects = AuditEntryQuerySet.as_manager()

    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="audit_entries",
    )
    action = models.CharField(max_length=40, choices=Action.choices, db_index=True)
    target_type = models.CharField(max_length=20, choices=TargetType.choices)
    target_id = models.UUIDField()
    target_label = models.CharField(max_length=200, blank=True, default="")
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    details = models.JSONField(default=dict, blank=True, encoder=DjangoJSONEncoder)

    class Meta:
        ordering = ["-created_at", "-id"]
        verbose_name_plural = "audit entries"
        indexes = [
            models.Index(
                fields=["target_id", "action", "-created_at"],
                name="audit_target_action_idx",
            )
        ]

    def __str__(self) -> str:
        return f"{self.get_action_display()}: {self.target_label or self.target_id}"

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise AuditEntryImmutableError
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise AuditEntryImmutableError
