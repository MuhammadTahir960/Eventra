import pytest
from django.db import DatabaseError, connection, transaction

from apps.events.factories import EventFactory
from apps.users.factories import UserFactory

from ..models import AuditEntry, AuditEntryImmutableError
from ..services import record

pytestmark = pytest.mark.django_db


@pytest.fixture
def entry():
    return record(
        actor=UserFactory(), action=AuditEntry.Action.APPROVED, target=EventFactory()
    )


class TestAuditEntriesArePermanent:
    def test_saving_an_existing_entry_is_refused(self, entry):
        entry.target_label = "Rewritten"
        with pytest.raises(AuditEntryImmutableError):
            entry.save()

    def test_deleting_through_the_model_or_a_queryset_is_refused(self, entry):
        with pytest.raises(AuditEntryImmutableError):
            entry.delete()
        with pytest.raises(AuditEntryImmutableError):
            AuditEntry.objects.all().delete()
        with pytest.raises(AuditEntryImmutableError):
            AuditEntry.objects.update(target_label="Rewritten")

    @pytest.mark.parametrize(
        "sql",
        [
            "UPDATE audit_auditentry SET target_label = 'Rewritten'",
            "DELETE FROM audit_auditentry",
        ],
    )
    def test_the_database_refuses_raw_sql_too(self, entry, sql):
        with (
            pytest.raises(DatabaseError, match="can't be edited or deleted"),
            transaction.atomic(),
            connection.cursor() as cursor,
        ):
            cursor.execute(sql)
        assert AuditEntry.objects.get().target_label == entry.target_label
