import assert from 'node:assert/strict';
import test from 'node:test';
import { REST, billValues, convertSplit, restShare, splitAmounts, splitPennies, splitStatus, toSplitData } from './splits.js';

const sum = (parts) => Object.values(parts).reduce((a, b) => a + b, 0);

test('shares always add up to the total', () => {
    for (const total of [1, 100, 1001, 9999999999]) {
        for (const [method, values] of [
            ['equal', { a: '1', b: '1', c: '1' }],
            ['percent', { a: '33.33', b: '33.33', c: '33.34' }],
            ['shares', { a: '2', b: '0.5' }],
            ['percent', { a: '10', b: REST, c: REST, d: REST }],
        ]) {
            assert.equal(sum(splitPennies(total, method, values)), total);
        }
    }
});

test('the odd penny goes to the same person as on the server', () => {
    assert.deepEqual(splitPennies(1000, 'equal', { b: 1, a: 1, c: 1 }), { a: 334, b: 333, c: 333 });
    assert.deepEqual(splitAmounts('60', 'percent', { a: '50', b: '30', c: '20', d: '0' }), { a: 30, b: 18, c: 12 });
});

test('people on rest share what is left', () => {
    assert.deepEqual(splitAmounts('100', 'percent', { a: '10', b: '10', c: REST, d: REST, e: '0' }), { a: 10, b: 10, c: 40, d: 40 });
    assert.deepEqual(splitAmounts('10', 'exact', { a: '4', b: REST, c: REST }), { a: 4, b: 3, c: 3 });
    assert.deepEqual(splitAmounts('10', 'percent', { a: '100', b: REST }), { a: 10 });
    assert.equal(restShare('percent', { a: '10', b: REST, c: REST, d: REST }), 30);
});

test('status', () => {
    const status = (...args) => { const s = splitStatus(...args); return [s.ok, s.text]; };
    assert.deepEqual(status('percent', { a: '50', b: '45' }), [false, '5% left. Set someone to Rest to cover it.']);
    assert.deepEqual(status('percent', { a: '10', b: REST, c: REST }), [true, '90% left, shared equally by 2']);
    assert.deepEqual(status('percent', { a: '110', b: REST }), [false, '10% too much']);
    assert.deepEqual(status('percent', { a: '33.33', b: '33.33', c: '33.34' }), [true, '100% of 100%']);
    assert.deepEqual(status('exact', { a: '7', b: '5' }, '10'), [false, '£2.00 too much']);
    assert.ok(splitStatus('exact', { a: '3.33', b: '6.67' }, '10').ok);
    assert.ok(!splitStatus('shares', { a: '0', b: '' }).ok);
    assert.ok(!splitStatus('percent', { a: '0', b: '0' }).ok);
});

test('an empty box is the rest, or zero where there is no rest', () => {
    assert.deepEqual(toSplitData('shares', { a: '2', b: '' }).values, { a: '2', b: '0' });
    assert.deepEqual(toSplitData('percent', { a: '10', b: '' }).values, { a: '10', b: null });
});

test('a saved bill opens as it was entered', () => {
    const splits = [{ member: 'a', weight: 10, is_rest: false }, { member: 'b', weight: 90, is_rest: true }];
    assert.deepEqual(billValues([{ id: 'a' }, { id: 'b' }, { id: 'c' }], splits), { a: '10', b: REST, c: '0' });
});

test('switching method', () => {
    const even = { a: '1', b: '1', d: '0' };
    assert.deepEqual(convertSplit('equal', 'percent', even), { a: REST, b: REST, d: '0' });
    assert.deepEqual(convertSplit('shares', 'percent', { a: '3', b: '1' }), { a: '75', b: '25' });
    assert.deepEqual(convertSplit('percent', 'exact', { a: '10', b: REST }, '50'), { a: '5.00', b: REST });
    assert.deepEqual(convertSplit('percent', 'equal', { a: '70', b: REST, c: '0' }), { a: '1', b: '1', c: '0' });
});
