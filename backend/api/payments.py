"""Paying debts back: who owes whom, and what confirming a payment does.

A payment only affects balances once confirmed. Confirming adds one settlement entry (a Receipt)
to each month it covers, so balances never have to know about payments that are still waiting.
"""
import calendar
from collections import defaultdict
from datetime import date
from decimal import Decimal

from django.utils import timezone

from .ledger import net_balances, suggest_payments, to_pennies
from .models import Payment, Receipt


class PaymentError(Exception):
    """The payment no longer fits the debt."""


def pounds(pennies):
    return Decimal(pennies) / 100


def open_debts(group):
    """{(payer_id, receiver_id): {'left', 'paid', 'waiting', 'months'}} in pennies.

    Debts in both directions between two people, from different months, become one: `left` is the
    difference, and months owed the other way are negative in `months` (oldest first). `left` is 0
    when they cancel out exactly. `paid` is what already went towards the months that are still open.
    """
    member_ids = [m.id for m in group.members.all()]
    by_month = defaultdict(list)
    for receipt in group.receipts.prefetch_related('splits'):
        by_month[(receipt.date.year, receipt.date.month)].append(receipt)

    pairs = defaultdict(list)
    for (year, month), receipts in sorted(by_month.items()):
        for payer, receiver, amount in suggest_payments(net_balances(member_ids, receipts)):
            if (receiver, payer) in pairs:
                pairs[receiver, payer].append((year, month, -amount))
            else:
                pairs[payer, receiver].append((year, month, amount))

    debts = {}
    for (payer, receiver), months in pairs.items():
        left = sum(amount for _, _, amount in months)
        if left < 0:
            payer, receiver, left = receiver, payer, -left
            months = [(year, month, -amount) for year, month, amount in months]
        paid = sum(
            to_pennies(r.total) for year, month, amount in months if amount > 0
            for r in by_month[year, month]
            if r.is_settlement and r.payer_id == payer
            and [s.member_id for s in r.splits.all()] == [receiver])
        debts[payer, receiver] = {'left': left, 'paid': paid, 'waiting': 0, 'months': months}

    for payment in group.payments.filter(status=Payment.Status.WAITING):
        debt = debts.get((payment.payer_id, payment.receiver_id))
        if debt:
            debt['waiting'] += to_pennies(payment.amount)
    return debts


def check_new_payment(payment):
    """Refuse to record more than is owed, counting payments still waiting."""
    debt = open_debts(payment.group).get((payment.payer_id, payment.receiver_id))
    available = debt['left'] - debt['waiting'] if debt else 0
    if to_pennies(payment.amount) > available:
        if available > 0:
            raise PaymentError(f'You can record up to £{pounds(available):.2f}.')
        raise PaymentError('Nothing is left to pay here.' if not debt
                           else 'Payments already waiting cover everything owed.')


def confirm(payment, by):
    """Apply a payment to what is owed."""
    debt = open_debts(payment.group).get((payment.payer_id, payment.receiver_id))
    left = to_pennies(payment.amount)
    if left > (debt['left'] if debt else 0):
        raise PaymentError(
            f"Only £{pounds(debt['left'] if debt else 0):.2f} is owed now. "
            'Mark this as not received and record the right amount.')

    _add_entries(payment, debt['months'], left, by)
    _decide(payment, Payment.Status.CONFIRMED, by)


def clear(group, payer, receiver, by):
    """Close debts that cancel out exactly. No money moves, so nobody has to confirm."""
    debts = open_debts(group)
    debt = debts.get((payer.pk, receiver.pk)) or debts.get((receiver.pk, payer.pk))
    if not debt or debt['left']:
        raise PaymentError('These debts do not cancel out exactly any more.')
    if (payer.pk, receiver.pk) not in debts:
        payer, receiver = receiver, payer
    payment = Payment.objects.create(
        group=group, payer=payer, receiver=receiver, amount=0, method=Payment.Method.OFFSET, created_by=by)
    _add_entries(payment, debt['months'], 0, by)
    _decide(payment, Payment.Status.CONFIRMED, by)
    return payment


def _add_entries(payment, months, money, by):
    """Cancel what is owed the other way first, then put the money towards the oldest months."""
    credit = 0
    for year, month, owed in months:
        if owed < 0:
            credit -= owed
            _add_entry(payment, payment.receiver, payment.payer, year, month, -owed, 'Cancelled out', by)
    for year, month, owed in months:
        if owed <= 0:
            continue
        cancelled = min(credit, owed)
        paid = min(money, owed - cancelled)
        credit -= cancelled
        money -= paid
        _add_entry(payment, payment.payer, payment.receiver, year, month, cancelled, 'Cancelled out', by)
        _add_entry(payment, payment.payer, payment.receiver, year, month, paid, 'Settlement', by)


def _add_entry(payment, payer, receiver, year, month, pennies, description, by):
    if not pennies:
        return
    # Dated inside the month it pays for. Dated today, it would leave the old month unpaid
    # and create a false debt in this one. The real date is payment.paid_on.
    last_day = date(year, month, calendar.monthrange(year, month)[1])
    entry = Receipt.objects.create(
        group=payment.group, payment=payment, payer=payer, total=pounds(pennies),
        description=description, date=min(timezone.localdate(), last_day),
        is_settlement=True, created_by=by)
    entry.splits.create(member=receiver)


def reject(payment, by, reason):
    payment.reason = reason
    _decide(payment, Payment.Status.REJECTED, by)


def undo(payment):
    """Bring the debt back. The payment waits for a decision again."""
    payment.entries.all().delete()
    payment.status = Payment.Status.WAITING
    payment.decided_by = None
    payment.decided_at = None
    payment.save()


def _decide(payment, status, by):
    payment.status = status
    payment.decided_by = by
    payment.decided_at = timezone.now()
    payment.save()
