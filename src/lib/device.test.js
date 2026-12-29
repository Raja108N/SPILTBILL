import assert from 'node:assert/strict';
import test from 'node:test';
import { daysAgo } from './format.js';
import { parseLink } from './link.js';
import { resolveTheme } from './theme.js';

test('theme choice', () => {
    assert.equal(resolveTheme('dark', false), 'dark');
    assert.equal(resolveTheme('light', true), 'light');
    assert.equal(resolveTheme('auto', true), 'dark');
    assert.equal(resolveTheme('auto', false), 'light');
});

test('links into the app', () => {
    assert.deepEqual(parseLink('#settle'), { to: 'settle', value: '' });
    assert.deepEqual(parseLink('#bill=1f-2'), { to: 'bill', value: '1f-2' });
    assert.deepEqual(parseLink('#invite=aB_-9'), { to: 'invite', value: 'aB_-9' });
    ['', '#', '#bill', '#invite=', '#bill=<b>', '#other=1'].forEach(h => assert.equal(parseLink(h), null));
});

test('days ago', () => {
    const now = new Date(2026, 11, 28, 9);
    assert.equal(daysAgo(new Date(2026, 11, 28, 1).toISOString(), now), 0);
    assert.equal(daysAgo(new Date(2026, 11, 27, 23).toISOString(), now), 1);
    assert.equal(daysAgo(new Date(2026, 11, 14, 23).toISOString(), now), 14);
});
