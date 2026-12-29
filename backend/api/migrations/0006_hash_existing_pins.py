from django.contrib.auth.hashers import make_password
from django.db import migrations


def hash_pins(apps, schema_editor):
    """Replace plain-text PINs with hashes.

    Non-admins on '0000' were given it silently when somebody else added them, so
    anyone could log in as them. They get no PIN and choose one at next login.
    """
    Group = apps.get_model('api', 'Group')
    Member = apps.get_model('api', 'Member')
    Member.objects.filter(is_admin=False, pin='0000').update(pin='')
    for model in (Group, Member):
        for row in model.objects.exclude(pin='').only('pk', 'pin'):
            model.objects.filter(pk=row.pk).update(pin=make_password(row.pin))


class Migration(migrations.Migration):
    # No reverse: hashes cannot be turned back into PINs. Back up the database first.

    dependencies = [
        ('api', '0005_pins_sessions_settlements'),
    ]

    operations = [
        migrations.RunPython(hash_pins),
    ]
