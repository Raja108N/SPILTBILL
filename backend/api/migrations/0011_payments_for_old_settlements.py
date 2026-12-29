from django.db import migrations
from django.utils import timezone


def add_payments(apps, schema_editor):
    """Settlements recorded before payments existed each become a confirmed payment."""
    Receipt = apps.get_model('api', 'Receipt')
    Payment = apps.get_model('api', 'Payment')
    for entry in Receipt.objects.filter(is_settlement=True, payment=None).prefetch_related('splits'):
        payment = Payment.objects.create(
            group_id=entry.group_id, payer_id=entry.payer_id, receiver_id=entry.splits.all()[0].member_id,
            amount=entry.total, status='confirmed', method='other',
            paid_on=timezone.localtime(entry.created_at).date(),
            created_by_id=entry.created_by_id, decided_by_id=entry.created_by_id, decided_at=entry.created_at)
        Payment.objects.filter(pk=payment.pk).update(created_at=entry.created_at)
        Receipt.objects.filter(pk=entry.pk).update(payment=payment)


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0010_payments'),
    ]

    operations = [
        migrations.RunPython(add_payments, migrations.RunPython.noop),
    ]
