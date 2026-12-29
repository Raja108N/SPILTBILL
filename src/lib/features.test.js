import assert from 'node:assert/strict';
import test from 'node:test';
import { allDays, daysThere, monthOf, periodDays, wasThere } from './days.js';
import { budgetLevel, byCategory, paidByMember, sum } from './spending.js';
import { REST, billDays, splitPennies, toSplitData } from './splits.js';

const bob = { id: 'b', moved_in: '2026-12-16', moved_out: null };
const ann = { id: 'a', moved_in: null, moved_out: null };

test('days', () => {
    assert.equal(periodDays('2026-12-01', '2026-12-31'), 31);
    assert.equal(periodDays('2026-03-28', '2026-03-30'), 3); // the clocks change on the 29th
    assert.equal(periodDays('2026-12-02', '2026-12-01'), 0);
    assert.equal(daysThere(bob, '2026-12-01', '2026-12-31'), 16);
    assert.equal(daysThere({ moved_in: null, moved_out: '2026-11-30' }, '2026-12-01', '2026-12-31'), 0);
    assert.deepEqual(monthOf('2028-02-10'), { start: '2028-02-01', end: '2028-02-29' });
    assert.ok(!wasThere(bob, '2026-12-15') && wasThere(bob, '2026-12-16') && wasThere(ann, '2020-01-01'));
    assert.deepEqual(allDays([ann, bob], { start: '2026-12-01', end: '2026-12-31', days: { a: '10' } }), { a: 10, b: 16 });
});

test('splitting by days matches the server', () => {
    // The same cases as DaysTests in backend/api/tests_features.py.
    assert.deepEqual(splitPennies(7800, 'equal', { a: '1', b: '1', c: '1' }, '78', { a: 31, b: 16, c: 31 }), { a: 3100, b: 1600, c: 3100 });
    assert.deepEqual(splitPennies(6100, 'percent', { a: '50', b: REST, c: REST }, '61', { a: 31, b: 31, c: 0 }), { a: 3050, b: 3050 });
    assert.deepEqual(splitPennies(7200, 'shares', { a: '1', b: '1', c: '2' }, '72', { a: 31, b: 31, c: 10 }), { a: 2722, b: 2722, c: 1756 });
});

test('a period is sent with the split, and read back', () => {
    const period = { start: '2026-12-01', end: '2026-12-31', days: { a: '10', b: '' } };
    assert.deepEqual(toSplitData('equal', { a: '1' }, period).period, { ...period, days: { a: 10, b: 0 } });
    assert.equal('period' in toSplitData('equal', { a: '1' }), false);
    assert.deepEqual(billDays([{ member: 'a', days: 10 }]), { a: 10 });
});

const receipts = [
    { date: '2026-12-01', total: '60.00', payer: 'a', category: 1, splits: [{ member: 'a', amount: 20 }, { member: 'b', amount: 40 }] },
    { date: '2026-12-02', total: '10.00', payer: 'b', category: 1, refund_of: 'x', splits: [{ member: 'b', amount: 10 }] },
    { date: '2026-12-02', total: '5.10', payer: 'b', category: null, splits: [{ member: 'a', amount: 5.1 }] },
    { date: '2026-11-02', total: '99.00', payer: 'b', category: null, splits: [] },
    { date: '2026-12-02', total: '7.00', payer: 'b', category: null, is_settlement: true, splits: [{ member: 'a', amount: 7 }] },
];
const december = { month: 12, year: 2026 };

test('spending counts refunds and leaves out settlements', () => {
    assert.deepEqual(byCategory(receipts, december), { 1: 50, null: 5.1 });
    assert.deepEqual(byCategory(receipts, december, 'b'), { 1: 30, null: 0 });
    assert.deepEqual(paidByMember([{ id: 'a' }, { id: 'b' }], receipts, december), { a: 60, b: -4.9 });
    assert.equal(sum({ x: 0.1, y: 0.2 }), 0.3);
});

test('budget levels', () => {
    assert.deepEqual([79.99, 80, 100, 100.01].map(n => budgetLevel(n, 100)), ['ok', 'near', 'near', 'over']);
});
