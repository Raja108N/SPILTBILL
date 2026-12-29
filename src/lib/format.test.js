import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_TIME, amountLeft, debtMonths, inPeriod, money, parseISODate, periodLabel, reminderText, shiftMonth, toISODate } from './format.js';

test('dates survive a round trip in the local timezone', () => {
    for (const iso of ['2026-01-01', '2026-05-01', '2026-12-31']) {
        assert.equal(toISODate(parseISODate(iso)), iso);
    }
});

test('just after midnight is still today', () => {
    assert.equal(toISODate(new Date(2026, 6, 1, 0, 5)), '2026-07-01');
});

test('inPeriod uses the calendar date', () => {
    assert.ok(inPeriod('2026-05-01', { month: 5, year: 2026 }));
    assert.ok(!inPeriod('2026-05-01', { month: 4, year: 2026 }));
    assert.ok(inPeriod('2026-05-01', ALL_TIME));
});

test('months roll over the year', () => {
    assert.deepEqual(shiftMonth({ month: 1, year: 2026 }, -1), { month: 12, year: 2025 });
    assert.deepEqual(shiftMonth({ month: 12, year: 2026 }, 1), { month: 1, year: 2027 });
});

test('labels', () => {
    assert.equal(periodLabel(ALL_TIME), 'All time');
    assert.equal(periodLabel({ month: 5, year: 2026 }), 'May 2026');
    assert.equal(money(-1234.5), '£1,234.50');
});

test('reminders ask for what is not already on its way', () => {
    const debt = { left: 30.3, waiting: 10.1, months: [{ month: 10, year: 2026, amount: -5 }, { month: 11, year: 2026, amount: 20 }, { month: 12, year: 2026, amount: 15.3 }] };
    assert.equal(debtMonths(debt), 'Oct 2026 −£5.00 • Nov 2026 £20.00 • Dec 2026 £15.30');
    assert.equal(amountLeft(debt), 20.2);
    assert.equal(amountLeft({ left: 5, waiting: 8 }), 0);
    assert.equal(reminderText('Cat', debt), 'Hi Cat, you owe me £20.20 on SplitBill (Nov 2026, Dec 2026).');
});
