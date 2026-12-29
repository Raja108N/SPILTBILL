from django.db import migrations
from django.db.models import F
from django.utils import timezone


def classify(apps, schema_editor):
    """Fill in who added each old bill, and which of them had a split chosen by hand.

    A split is custom if the shares were uneven, or it left out someone who had already
    joined. Everything else was simply "everyone", and will follow the group rule.
    """
    Receipt = apps.get_model('api', 'Receipt')
    Member = apps.get_model('api', 'Member')
    # Nobody recorded who added a bill, so the payer is the best guess.
    Receipt.objects.filter(created_by=None).update(created_by=F('payer'))

    joined = {}
    for member in Member.objects.all():
        joined.setdefault(member.group_id, {})[member.pk] = timezone.localtime(member.joined_at).date()
    for receipt in Receipt.objects.filter(is_settlement=False).prefetch_related('splits'):
        weights = {s.member_id: s.weight for s in receipt.splits.all()}
        uneven = len(set(weights.values())) > 1
        left_out = any(day <= receipt.date and member not in weights
                       for member, day in joined[receipt.group_id].items())
        if uneven or left_out:
            Receipt.objects.filter(pk=receipt.pk).update(
                is_custom_split=True, split_method='shares' if uneven else 'equal')


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0007_split_rules'),
    ]

    operations = [
        migrations.RunPython(classify, migrations.RunPython.noop),
    ]
