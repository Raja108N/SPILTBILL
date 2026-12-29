"""Money maths. Pure functions working in whole pennies, so balances always sum to zero."""
from fractions import Fraction


def to_pennies(amount):
    return int((amount * 100).to_integral_value())


def split_pennies(total, weights):
    """Split `total` pennies by {member_id: weight}, handing leftover pennies to the
    largest remainders so the shares add up to exactly `total`."""
    # Weights are stored as floats. This turns 12.857142857142858 back into exactly 90/7.
    fractions = {m: Fraction(w).limit_denominator(100_000) for m, w in weights.items() if w > 0}
    weight_sum = sum(fractions.values())
    if not weight_sum:
        return {}
    exact = {m: total * w / weight_sum for m, w in fractions.items()}
    shares = {m: int(v) for m, v in exact.items()}
    leftover = total - sum(shares.values())
    by_remainder = sorted(exact, key=lambda m: (shares[m] - exact[m], str(m)))
    for m in by_remainder[:leftover]:
        shares[m] += 1
    return shares


def day_weight(weight, days):
    """Half the days means half the usual part. `days` is None if the bill is not shared by days."""
    weight = Fraction(weight).limit_denominator(100_000)
    return weight if days is None else weight * days


def bill_weights(receipt):
    """{member_id: weight} for a receipt, counting days."""
    return {s.member_id: day_weight(s.weight, s.days) for s in receipt.splits.all()}


def net_balances(member_ids, receipts):
    """{member_id: pennies}. Positive means the member is owed money."""
    nets = {m: 0 for m in member_ids}
    for receipt in receipts:
        shares = split_pennies(to_pennies(receipt.total), bill_weights(receipt))
        if not shares:
            continue
        sign = -1 if receipt.refund_of_id else 1
        nets[receipt.payer_id] += sign * sum(shares.values())
        for member_id, share in shares.items():
            nets[member_id] -= sign * share
    return nets


def suggest_payments(nets):
    """Match who owes with who is owed. Returns [(from, to, pennies)].

    Goes in the order of `nets`, not by size, so that paying part of one debt never changes who
    anyone else should pay. By size, paying a little can move a debt behind another and reshuffle
    the rest.
    """
    debtors = [[m, -n] for m, n in nets.items() if n < 0]
    creditors = [[m, n] for m, n in nets.items() if n > 0]
    payments = []
    i = j = 0
    while i < len(debtors) and j < len(creditors):
        amount = min(debtors[i][1], creditors[j][1])
        payments.append((debtors[i][0], creditors[j][0], amount))
        debtors[i][1] -= amount
        creditors[j][1] -= amount
        if debtors[i][1] == 0:
            i += 1
        if creditors[j][1] == 0:
            j += 1
    return payments
