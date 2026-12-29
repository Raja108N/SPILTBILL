import { wasThere } from './days.js';
import { money } from './format.js';

export const METHOD_LABELS = { equal: 'Equal', shares: 'Shares', percent: 'Percent', exact: 'Exact £' };
export const RULE_METHODS = ['equal', 'shares', 'percent'];
export const BILL_METHODS = [...RULE_METHODS, 'exact'];

// Values are typed by people, so they arrive as strings. Work in hundredths to stay exact.
const hundredths = (value) => Math.max(0, Math.round((parseFloat(value) || 0) * 100));

// "Rest": pays an equal share of whatever the others leave. Shown as an empty box.
export const REST = '';
export const canHaveRest = (method) => method === 'percent' || method === 'exact';

const toInput = (value) => (value === null ? REST : String(value));

/** The group's rule, ready for the editor. With a date, only people living there then. */
export const ruleValues = (members, date = null) => Object.fromEntries(
    members.filter(m => !date || wasThere(m, date)).map(m => [m.id, toInput(m.split_value)]));

/** A saved bill's split, ready for the editor. */
export const billValues = (members, splits) => Object.fromEntries(members.map(m => {
    const split = splits.find(s => s.member === m.id);
    return [m.id, split ? toInput(split.is_rest ? null : split.weight) : '0'];
}));

/** The days saved with a bill: { memberId: 31 } */
export const billDays = (splits) => Object.fromEntries(splits.map(s => [s.member, s.days]));

/** What the server expects. `period` is { start, end, days } for a bill shared by days. */
export const toSplitData = (method, values, period = null) => ({
    method,
    ...(period && {
        period: { ...period, days: Object.fromEntries(Object.entries(period.days).map(([id, n]) => [id, Number(n) || 0])) },
    }),
    values: Object.fromEntries(Object.entries(values).map(
        ([id, v]) => [id, v === REST ? (canHaveRest(method) ? null : '0') : v]
    )),
});

const summarise = (method, values, total) => {
    const all = Object.values(values);
    return {
        fixed: all.reduce((a, v) => a + hundredths(v), 0),
        restCount: canHaveRest(method) ? all.filter(v => v === REST).length : 0,
        target: method === 'percent' ? 10000 : hundredths(total),
    };
};

/**
 * Split pennies to the penny. Matches split_rows and split_pennies on the server.
 * With `days` ({ memberId: 31 }), half the days means half the usual part.
 */
export const splitPennies = (pennies, method, allValues, total, days = null) => {
    const values = Object.fromEntries(Object.entries(allValues).filter(([id]) => days?.[id] !== 0));
    const { fixed, restCount, target } = summarise(method, values, total);
    // Scaling everyone by the number of people on "rest" keeps all the weights whole.
    const scale = BigInt(restCount || 1);
    const rest = restCount ? BigInt(Math.max(0, target - fixed)) : 0n;
    const weights = Object.entries(values)
        .map(([id, v]) => [id, (v === REST ? rest : BigInt(hundredths(v)) * scale) * BigInt(days?.[id] ?? 1)])
        .filter(([, w]) => w > 0n);
    const sum = weights.reduce((a, [, w]) => a + w, 0n);
    if (!sum) return {};
    const parts = weights.map(([id, w]) => ({
        id,
        share: Number((BigInt(pennies) * w) / sum),
        remainder: (BigInt(pennies) * w) % sum,
    }));
    const leftover = pennies - parts.reduce((a, p) => a + p.share, 0);
    parts.sort((a, b) => {
        if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
        return a.id < b.id ? -1 : 1;
    });
    return Object.fromEntries(parts.map((p, i) => [p.id, p.share + (i < leftover ? 1 : 0)]));
};

/** '3 ways', not counting people who were away. */
export const waysSplit = ({ splits }) => {
    const count = splits.filter(s => s.days !== 0).length;
    return `${count} ${count === 1 ? 'way' : 'ways'}`;
};

/** What each person pays, in pounds: { memberId: 3.33 } */
export const splitAmounts = (total, method, values, days) => Object.fromEntries(
    Object.entries(splitPennies(hundredths(total), method, values, total, days)).map(([id, p]) => [id, p / 100])
);

/** What one person on "rest" pays: a percentage, or pounds. */
export const restShare = (method, values, total) => {
    const { fixed, restCount, target } = summarise(method, values, total);
    return restCount ? Math.round(Math.max(0, target - fixed) / restCount) / 100 : 0;
};

/** Whether a split can be saved, and what to tell the person. */
export const splitStatus = (method, values, total) => {
    const { fixed, restCount, target } = summarise(method, values, total);
    if (!fixed && !restCount) return { ok: false, text: 'Choose at least one person' };
    if (!canHaveRest(method)) return { ok: true, text: '' };
    const show = (n) => (method === 'percent' ? `${n / 100}%` : money(n / 100));
    const left = target - fixed;
    if (left < 0) return { ok: false, text: `${show(-left)} too much` };
    if (restCount) return { ok: true, text: `${show(left)} left, shared equally by ${restCount}` };
    if (left > 0) return { ok: false, text: `${show(left)} left. Set someone to Rest to cover it.` };
    return { ok: true, text: `${show(target)} of ${show(target)}` };
};

/** Carry a split over to another method, keeping it as close as that method allows. */
export const convertSplit = (from, method, values, total) => {
    const parts = splitPennies(10000, from, values, total);
    const ids = Object.keys(values);
    if (!canHaveRest(method)) return Object.fromEntries(ids.map(id => [id, parts[id] ? '1' : '0']));

    // From an even split, start everyone on "rest": typing one person's part adjusts the others.
    const isEven = !canHaveRest(from) && new Set(ids.filter(id => parts[id]).map(id => hundredths(values[id]))).size === 1;
    const target = splitPennies(method === 'percent' ? 10000 : hundredths(total), from, values, total);
    return Object.fromEntries(ids.map(id => {
        if (!parts[id]) return [id, '0'];
        if (isEven || values[id] === REST) return [id, REST];
        return [id, method === 'exact' ? ((target[id] || 0) / 100).toFixed(2) : String((target[id] || 0) / 100)];
    }));
};
