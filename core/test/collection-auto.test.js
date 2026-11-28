'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { runCollectionAutoStep, selectCollectionCandidates } = require('../src/services/collection-auto');

function makeItem(id, starLevel, overrides = {}) {
    return {
        id,
        name: `藏品${id}`,
        starLevel,
        maxStarLevel: 5,
        unlocked: true,
        canUpgrade: true,
        nextStarCosts: [{ itemId: id, count: '1' }],
        ...overrides,
    };
}

test('collection auto candidates activate first, then balance from the lowest star level', () => {
    const snapshot = { series: [{ items: [
        makeItem(10, 2),
        makeItem(11, 1),
        makeItem(12, 0),
        makeItem(13, 1),
        makeItem(14, 0, { unlocked: false }),
        makeItem(15, 4, { canUpgrade: false }),
    ] }] };

    assert.deepEqual(selectCollectionCandidates(snapshot).map(item => item.id), [12, 11, 13, 10]);
});

test('collection auto skips candidates without enough unlocked bag materials', async () => {
    const calls = [];
    const result = await runCollectionAutoStep({
        getSnapshot: async () => ({ series: [{ items: [makeItem(1, 0), makeItem(2, 0)] }] }),
        upgrade: async input => {
            calls.push(input.collectionId);
            if (input.collectionId === 1) throw Object.assign(new Error('材料不足'), { code: 'INSUFFICIENT_BALANCE' });
            return { snapshot: { ok: true } };
        },
    });

    assert.deepEqual(calls, [1, 2]);
    assert.equal(result.changed, true);
    assert.equal(result.item.id, 2);
});

test('collection auto stops after an unconfirmed operation without trying another item', async () => {
    const calls = [];
    const result = await runCollectionAutoStep({
        getSnapshot: async () => ({ series: [{ items: [makeItem(1, 0), makeItem(2, 0)] }] }),
        upgrade: async input => {
            calls.push(input.collectionId);
            throw Object.assign(new Error('回包无法确认'), { code: 'COLLECTION_RESULT_UNKNOWN' });
        },
    });

    assert.deepEqual(calls, [1]);
    assert.equal(result.stopped, true);
    assert.equal(result.code, 'COLLECTION_RESULT_UNKNOWN');
});

test('collection auto yields before mutation when a higher-priority task is waiting', async () => {
    let calls = 0;
    const result = await runCollectionAutoStep({
        getSnapshot: async () => ({ series: [{ items: [makeItem(1, 0)] }] }),
        upgrade: async () => { calls++; },
        shouldYield: () => true,
    });

    assert.equal(calls, 0);
    assert.equal(result.yielded, true);
});
