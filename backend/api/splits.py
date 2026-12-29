"""How bills are divided: checking a split, and applying the group's rule to bills."""
from collections import defaultdict
from decimal import Decimal, InvalidOperation
from fractions import Fraction

from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from .ledger import bill_weights, day_weight, net_balances, split_pennies, to_pennies
from .models import ReceiptSplit, SplitMethod

PENNY = Decimal('0.01')
MAX_VALUE = Decimal('99999999')
MAX_PERIOD_DAYS = 366


def _to_decimal(value):
    try:
        number = Decimal(str(value))
        if number.is_finite() and 0 <= number <= MAX_VALUE and number == number.quantize(PENNY):
            return number
    except InvalidOperation:
        pass
    raise ValidationError('Split values must be positive numbers with at most 2 decimal places.')


def clean_split(method, values, member_ids, total=None):
    """Check a split and return {member_id: value}, leaving out anyone on zero.

    With percentages and exact amounts a value can be None: that person shares whatever is
    left equally with everyone else on None.

    `total` is the bill's amount. Without one, as for a group rule, exact amounts make no sense.
    """
    allowed = [m for m in SplitMethod.values if m != SplitMethod.EXACT or total is not None]
    if method not in allowed or not isinstance(values, dict):
        raise ValidationError('Choose how to split.')
    if not set(values) <= set(member_ids):
        raise ValidationError('Everyone in the split must be in this group.')

    target = _target(method, total)
    raw = {m: None if v is None and target else _to_decimal(v) for m, v in values.items()}
    raw = {m: v for m, v in raw.items() if v is None or v > 0}
    if not raw:
        raise ValidationError('Choose at least one person to split with.')
    if method == SplitMethod.EQUAL:
        return dict.fromkeys(raw, Decimal(1))
    if target:
        fixed = sum(v for v in raw.values() if v is not None)
        has_rest = None in raw.values()
        if fixed > target or (fixed < target and not has_rest):
            raise ValidationError('Percentages must add up to 100%.' if method == SplitMethod.PERCENT
                                  else 'The amounts must add up to the total of the bill.')
    return raw


def _target(method, total=None):
    """What the values add up to, for the methods where that is fixed."""
    return {SplitMethod.PERCENT: 100, SplitMethod.EXACT: total}.get(method)


def resolve_split(method, raw, total=None):
    """Turn a cleaned split into {member_id: weight}, working out what "the rest" comes to."""
    rest = [m for m, v in raw.items() if v is None]
    weights = {m: v for m, v in raw.items() if v is not None}
    if rest:
        left = Fraction(_target(method, total)) - sum(Fraction(v) for v in weights.values())
        if left > 0:
            weights.update(dict.fromkeys(rest, left / len(rest)))
    return weights


def member_rule(members, date=None):
    """The group rule as {member_id: value}, in the form clean_split returns.

    With a date, only people living there then.
    """
    return {m.id: m.split_value for m in members
            if (m.split_value is None or m.split_value > 0) and (date is None or m.was_there(date))}


def clean_period(period, members):
    """Check the dates of a bill shared by days. Returns (start, end, {member_id: days})."""
    if not isinstance(period, dict):
        raise ValidationError('Choose the dates this bill covers.')
    to_date = serializers.DateField().run_validation
    start, end = to_date(period.get('start')), to_date(period.get('end'))
    length = (end - start).days + 1
    if not 1 <= length <= MAX_PERIOD_DAYS:
        raise ValidationError('The end date must be after the start, and within a year of it.')
    chosen = period.get('days') or {}
    if not isinstance(chosen, dict):
        raise ValidationError('Choose how many days each person was there.')
    days = {}
    for member in members:
        value = chosen.get(str(member.id))
        if value is None:
            value = member.days_there(start, end)
        if type(value) is not int or not 0 <= value <= length:
            raise ValidationError(f'Days must be whole numbers from 0 to {length}.')
        days[str(member.id)] = value
    return start, end, days


def saved_split(receipt):
    """A bill's split in the form it was entered."""
    return {str(s.member_id): None if s.is_rest else s.weight for s in receipt.splits.all()}


def split_rows(method, raw, total=None, days=None):
    """The rows to store for a split. People there for 0 days pay nothing, but keep their row so
    the bill can be edited later."""
    days = days or {}
    absent = [m for m in raw if days.get(str(m)) == 0]
    weights = resolve_split(method, {m: v for m, v in raw.items() if m not in absent}, total)
    return [
        ReceiptSplit(member_id=m, weight=float(w), is_rest=raw[m] is None, days=days.get(str(m)))
        for m, w in weights.items()
    ] + [
        ReceiptSplit(member_id=m, weight=float(raw[m] or 0), is_rest=raw[m] is None, days=0)
        for m in absent
    ]


def pays_someone(rows):
    return any(row.weight and row.days != 0 for row in rows)


def _replace_rows(receipt, rows):
    for row in rows:
        row.receipt = receipt
    receipt.splits.all().delete()
    ReceiptSplit.objects.bulk_create(rows)


def save_splits(receipt, raw, days=None):
    rows = split_rows(receipt.split_method, raw, receipt.total, days)
    if not pays_someone(rows):
        raise ValidationError('Choose at least one person to split with.')
    _replace_rows(receipt, rows)


def copy_to_refund(bill, refund):
    """A refund is shared exactly like its bill."""
    for field in ('split_method', 'is_custom_split', 'period_start', 'period_end'):
        setattr(refund, field, getattr(bill, field))
    refund.save()
    _replace_rows(refund, [
        ReceiptSplit(member_id=s.member_id, weight=s.weight, is_rest=s.is_rest, days=s.days)
        for s in ReceiptSplit.objects.filter(receipt=bill)])


def sync_refunds(bill):
    """Keep refunds in line after their bill changes, but do not reopen another, settled month."""
    refunds = list(bill.refunds.all())
    if not refunds:
        return
    bill.refunds.update(category=bill.category)
    member_ids = [m.id for m in bill.group.members.all()]
    for refund in refunds:
        month = (refund.date.year, refund.date.month)
        if month != (bill.date.year, bill.date.month):
            others = bill.group.receipts.filter(date__year=month[0], date__month=month[1])
            if _is_settled(member_ids, others.prefetch_related('splits')):
                continue
        refund.category = bill.category
        copy_to_refund(bill, refund)


def _is_settled(member_ids, receipts):
    """Money has changed hands for this month, or nobody owes anything."""
    return (any(r.is_settlement for r in receipts)
            or not any(net_balances(member_ids, receipts).values()))


def apply_group_rule(group, method, values, save):
    """Bring existing bills in line with a rule, except custom ones and settled months.

    Returns how many bills change and how many are left alone, and writes only if `save`.
    """
    members = list(group.members.all())
    joined = {m.id: m.moved_in or timezone.localtime(m.joined_at).date() for m in members}
    rule = {m.id: values[str(m.id)] for m in members if str(m.id) in values}

    by_month = defaultdict(list)
    for receipt in group.receipts.prefetch_related('splits'):
        by_month[(receipt.date.year, receipt.date.month)].append(receipt)

    counts = {'changed': 0, 'custom': 0, 'settled': 0}
    for receipts in by_month.values():
        settled = _is_settled(joined, receipts)
        for receipt in receipts:
            if receipt.is_settlement or receipt.refund_of_id:  # refunds follow their bill
                continue
            if receipt.is_custom_split:
                counts['custom'] += 1
                continue
            if settled:
                counts['settled'] += 1
                continue
            old = {s.member_id: s.days for s in receipt.splits.all()}
            start, end = receipt.period_start, receipt.period_end
            # Nobody starts owing for a bill from before they joined or after they left.
            raw = {m.id: rule[m.id] for m in members if m.id in rule and (
                m.id in old or (joined[m.id] <= (end or receipt.date)
                                and (m.days_there(start, end) if start else m.was_there(receipt.date))))}
            days = {str(m.id): old[m.id] if m.id in old else m.days_there(start, end)
                    for m in members} if start else None
            rows = split_rows(method, raw, days=days)
            if not pays_someone(rows):
                continue
            total = to_pennies(receipt.total)
            new = {row.member_id: day_weight(row.weight, row.days) for row in rows}
            counts['changed'] += split_pennies(total, bill_weights(receipt)) != split_pennies(total, new)
            if save:
                receipt.split_method = method
                receipt.save(update_fields=['split_method'])
                _replace_rows(receipt, rows)
                sync_refunds(receipt)
    return counts
