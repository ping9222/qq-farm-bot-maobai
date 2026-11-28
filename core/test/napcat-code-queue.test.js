'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createNapcatCodeQueue } = require('../src/services/napcat-code-queue');

test('NapCat Code jobs use FIFO order and never exceed the configured concurrency', async () => {
    const queue = createNapcatCodeQueue(2);
    const started = [];
    const releases = new Map();
    const makeJob = accountId => ({ accountId, status: '', message: '', error: '', finishedAt: 0 });
    const run = job => new Promise(resolve => {
        started.push(job.accountId);
        releases.set(job.accountId, resolve);
    });

    const first = makeJob('a');
    const second = makeJob('b');
    const third = makeJob('c');
    const firstDone = queue.enqueue(first, run);
    const secondDone = queue.enqueue(second, run);
    const thirdDone = queue.enqueue(third, run);

    assert.deepEqual(started, []);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(started, ['a', 'b']);
    assert.equal(queue.activeCount, 2);
    assert.equal(third.status, 'pending');

    releases.get('a')();
    await firstDone;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(started, ['a', 'b', 'c']);
    assert.equal(queue.activeCount, 2);

    releases.get('b')();
    releases.get('c')();
    const completed = await Promise.all([secondDone, thirdDone]);
    assert.deepEqual(completed.map(job => job.status), ['success', 'success']);
    assert.equal(queue.activeCount, 0);
});

test('a failed queued task preserves its failure stage and releases its slot', async () => {
    const queue = createNapcatCodeQueue(1);
    const failed = { accountId: 'a' };
    const next = { accountId: 'b' };
    const firstDone = queue.enqueue(failed, async () => {
        const error = new Error('quick login rejected');
        error.stage = 'quick_login';
        throw error;
    });
    const nextDone = queue.enqueue(next, async () => {});

    const [firstResult, nextResult] = await Promise.all([firstDone, nextDone]);
    assert.equal(firstResult.status, 'failed');
    assert.match(firstResult.error, /quick login rejected/);
    assert.equal(firstResult.errorStage, 'quick_login');
    assert.equal(nextResult.status, 'success');
    assert.equal(queue.pendingCount, 0);
});
