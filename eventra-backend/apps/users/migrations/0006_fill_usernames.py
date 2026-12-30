import re
import unicodedata

from django.db import migrations

STEM_LENGTH = 24
RESERVED = {"admin", "demo", "eventra", "help", "null", "root", "staff", "support"}


def _plain(name):
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", ascii_name.lower())


def fill_usernames(apps, schema_editor):
    User = apps.get_model("users", "User")
    users = User.objects.using(schema_editor.connection.alias)
    taken = set(users.exclude(username="").values_list("username", flat=True))
    for user in users.filter(username="").order_by("created_at", "id"):
        if user.deleted_at:
            username = f"deleted.{user.id.hex[:22]}"
        else:
            parts = filter(None, (_plain(user.first_name), _plain(user.last_name)))
            stem = ".".join(parts)[:STEM_LENGTH].strip(".")
            username, number = stem, 0
            if len(stem) < 3:
                stem = "user."
            while len(username) < 3 or username in taken | RESERVED:
                number += 1
                username = f"{stem}{number}"
        taken.add(username)
        users.filter(pk=user.pk).update(username=username)


class Migration(migrations.Migration):

    dependencies = [
        ("users", "0005_user_username"),
    ]

    operations = [
        migrations.RunPython(fill_usernames, migrations.RunPython.noop),
    ]
