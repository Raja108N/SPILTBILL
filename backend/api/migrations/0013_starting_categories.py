from django.db import migrations

NAMES = ['Rent', 'Food', 'Bills', 'Travel', 'Home', 'Fun', 'Other']


def add_categories(apps, schema_editor):
    Category = apps.get_model('api', 'Category')
    Category.objects.bulk_create(
        Category(group=group, name=name)
        for group in apps.get_model('api', 'Group').objects.filter(categories=None) for name in NAMES)


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0012_features'),
    ]

    operations = [
        migrations.RunPython(add_categories, migrations.RunPython.noop),
    ]
