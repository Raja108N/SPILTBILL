const pad = (n) => String(n).padStart(2, '0');

// toISOString() is UTC, which gives yesterday's date just after midnight in British summer.
export const toISODate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const todayISO = () => toISODate(new Date());

// new Date('2026-05-01') is midnight UTC, which is 30 April west of London.
export const parseISODate = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
};

export const currentMonth = () => {
    const now = new Date();
    return { month: now.getMonth() + 1, year: now.getFullYear() };
};

export const ALL_TIME = { month: null, year: null };

export const inPeriod = (iso, { month, year }) => {
    if (!month) return true;
    const [y, m] = iso.split('-').map(Number);
    return y === year && m === month;
};

export const shiftMonth = ({ month, year }, by) => {
    const d = new Date(year, month - 1 + by);
    return { month: d.getMonth() + 1, year: d.getFullYear() };
};

export const isCurrentOrLater = ({ month, year }) => {
    const now = currentMonth();
    return year > now.year || (year === now.year && month >= now.month);
};

export const periodLabel = ({ month, year }, style = 'long') => (month
    ? new Date(year, month - 1).toLocaleString('en-GB', { month: style, year: 'numeric' })
    : 'All time');

export const money = (n) => `£${Math.abs(Number(n)).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** 12 Dec, with the year only when it is not this one. */
export const shortDate = (iso) => {
    const date = parseISODate(iso);
    const isThisYear = date.getFullYear() === new Date().getFullYear();
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(!isThisYear && { year: 'numeric' }) });
};

/** 'Moved in 16 Dec • Moved out 3 Jan', or '' */
export const moveText = (member) => [
    member.moved_in && `Moved in ${shortDate(member.moved_in)}`,
    member.moved_out && `Moved out ${shortDate(member.moved_out)}`,
].filter(Boolean).join(' • ');

/** 28 Dec, 14:05 */
export const timeStamp = (iso) => {
    const time = new Date(iso);
    return `${shortDate(toISODate(time))}, ${time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

/** Whole calendar days since a time. */
export const daysAgo = (iso, now = new Date()) => {
    const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.round((midnight(now) - midnight(new Date(iso))) / 86400000);
};

export const PAYMENT_METHODS = { bank: 'Bank transfer', cash: 'Cash', card: 'Card', other: 'Other' };

export const methodLabel = (method) => PAYMENT_METHODS[method] || 'Cancelled out';

/** The months behind a debt. Months owed the other way are negative. */
export const debtMonths = (debt) => debt.months.map(m => `${periodLabel(m, 'short')} ${m.amount < 0 ? '−' : ''}${money(m.amount)}`).join(' • ');

/** What can still be paid towards a debt, leaving out payments waiting to be confirmed. */
export const amountLeft = (debt) => Math.max(0, Math.round((debt.left - debt.waiting) * 100) / 100);

/** A message to send to someone who owes you. */
export const reminderText = (name, debt) => (
    `Hi ${name}, you owe me ${money(amountLeft(debt))} on SplitBill (${debt.months.filter(m => m.amount > 0).map(m => periodLabel(m, 'short')).join(', ')}).`
);
