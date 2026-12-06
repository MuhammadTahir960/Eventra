from django.db import migrations

FORBID = """
CREATE FUNCTION audit_entry_is_permanent() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'Audit entries can''t be edited or deleted.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_entry_is_permanent
BEFORE UPDATE OR DELETE ON audit_auditentry
FOR EACH ROW EXECUTE FUNCTION audit_entry_is_permanent();
"""

ALLOW = """
DROP TRIGGER IF EXISTS audit_entry_is_permanent ON audit_auditentry;
DROP FUNCTION IF EXISTS audit_entry_is_permanent();
"""


class Migration(migrations.Migration):

    dependencies = [("audit", "0001_initial")]

    operations = [migrations.RunSQL(FORBID, reverse_sql=ALLOW)]
