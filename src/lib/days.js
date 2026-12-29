// Dates are ISO strings (2026-12-01), which compare correctly as text.
const toDay = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
};

/** Days in a period, counting both ends. */
export const periodDays = (start, end) => (start && end ? Math.max(0, toDay(end) - toDay(start) + 1) : 0);

export const wasThere = (member, date) => (
    (!member.moved_in || member.moved_in <= date) && (!member.moved_out || date <= member.moved_out)
);

export const daysThere = (member, start, end) => {
    const first = member.moved_in > start ? member.moved_in : start;
    const last = member.moved_out && member.moved_out < end ? member.moved_out : end;
    return periodDays(first, last);
};

/** First and last day of the month a date is in. */
export const monthOf = (date) => {
    const [y, m] = date.split('-').map(Number);
    return { start: `${date.slice(0, 7)}-01`, end: `${date.slice(0, 7)}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}` };
};

/** Everyone's days for a bill: { memberId: 31 }. `period.days` holds the ones changed by hand. */
export const allDays = (members, period) => Object.fromEntries(members.map(m => {
    const typed = period.days[m.id];
    return [m.id, typed === undefined ? daysThere(m, period.start, period.end) : Number(typed) || 0];
}));
