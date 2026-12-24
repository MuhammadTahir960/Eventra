from django.db import migrations
from django.db.models import Q
from django.utils.text import slugify

OLD = "Combat Sports"
NEW = "Boxing & Martial Arts"


def rename(apps, old, new):
    active = apps.get_model("categories", "Category")._base_manager.filter(
        is_active=True
    )
    if not active.filter(Q(name=new) | Q(slug=slugify(new))).exists():
        active.filter(name=old).update(name=new, slug=slugify(new))


def forwards(apps, schema_editor):
    rename(apps, OLD, NEW)


def backwards(apps, schema_editor):
    rename(apps, NEW, OLD)


class Migration(migrations.Migration):

    dependencies = [
        ("categories", "0005_category_icons"),
    ]

    operations = [
        migrations.RunPython(forwards, backwards),
    ]
