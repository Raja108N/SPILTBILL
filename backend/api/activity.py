"""The activity log: who added, changed or deleted what."""
from .models import Activity


def money(amount):
    return f'£{amount:,.2f}'


def day(date):
    return f'{date.day} {date:%b %Y}' if date else 'none'


def title(receipt):
    return f'“{receipt.description or "Expense"}”'


def log(member, text):
    """`text` follows the member's name. Keep PINs, bank details and personal budgets out of it:
    the whole group can read this."""
    Activity.objects.create(group_id=member.group_id, member=member, member_name=member.name, text=text)


def snapshot(receipt):
    """What describe_changes compares."""
    return {
        'name': title(receipt),
        'amount': money(receipt.total),
        'paid by': receipt.payer.name,
        'date': day(receipt.date),
        'category': receipt.category.name if receipt.category else 'none',
        'photo': receipt.image.name if receipt.image else '',
        'split': (receipt.split_method, receipt.is_custom_split, receipt.period_start, receipt.period_end,
                  sorted((str(s.member_id), s.weight, s.days) for s in receipt.splits.all())),
    }


def describe_changes(before, after):
    """'amount £80.00 to £85.00, split', or '' if nothing changed."""
    return ', '.join(
        key if key in ('split', 'photo') else f'{key} {before[key]} to {after[key]}'
        for key in before if before[key] != after[key])
