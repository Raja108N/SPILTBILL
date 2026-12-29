import { inPeriod } from './format.js';

/** Bills and refunds in a period. Settlements are repayments, not spending. */
const spendingIn = (receipts, period) => receipts.filter(r => !r.is_settlement && inPeriod(r.date, period));

const sign = (receipt) => (receipt.refund_of ? -1 : 1);
const round = (n) => Math.round(n * 100) / 100;

/** What each person paid out, less refunds they received: { memberId: 12.5 } */
export const paidByMember = (members, receipts, period) => {
    const totals = Object.fromEntries(members.map(m => [m.id, 0]));
    spendingIn(receipts, period).forEach(r => { totals[r.payer] = round(totals[r.payer] + sign(r) * r.total); });
    return totals;
};

/** Spending by category id ('null' is uncategorised). With a member, only their share of each bill. */
export const byCategory = (receipts, period, memberId = null) => {
    const totals = {};
    spendingIn(receipts, period).forEach(r => {
        const amount = memberId ? r.splits.find(s => s.member === memberId)?.amount || 0 : Number(r.total);
        totals[r.category] = round((totals[r.category] || 0) + sign(r) * amount);
    });
    return totals;
};

export const sum = (totals) => round(Object.values(totals).reduce((a, b) => a + b, 0));

/** How a budget is going: ok, near (from 80%) or over. */
export const budgetLevel = (spent, limit) => {
    if (spent > limit) return 'over';
    return spent >= limit * 0.8 ? 'near' : 'ok';
};
