'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createSummaryBatches,
    findMissingSummaryGids,
} = require('../src/services/friend-summary-batching');

test('friend summary probing creates stable 100-person batches', () => {
    const gids = Array.from({ length: 205 }, (_, index) => index + 1);
    const batches = createSummaryBatches(gids, 100);

    assert.deepEqual(batches.map(batch => batch.batch.length), [100, 100, 5]);
    assert.deepEqual(batches.map(batch => batch.index), [0, 100, 200]);
    assert.deepEqual(batches.map(batch => batch.batchIndex), [0, 1, 2]);
});

test('friend summary fallback identifies only omitted gids', () => {
    const requested = [101, 102, 103, 104];
    const returned = new Set([101, 103]);

    assert.deepEqual(findMissingSummaryGids(requested, returned), [102, 104]);
});
