'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { AccountRuntime } = require('../src/v4/account-runtime');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('V4 runtime serializes jobs and exposes the single account runtime', async () => {
    const runtime = new AccountRuntime({ accountId: '12' });
    const order = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    runtime.register({ key: 'low', priority: 10, initialDelay: 60000, interval: 60000, run: async () => { order.push('low'); await gate; } });
    runtime.register({ key: 'high', priority: 100, initialDelay: 60000, interval: 60000, run: async () => { order.push('high'); } });
    runtime.start();
    runtime.trigger('low');
    runtime.trigger('high');
    assert.equal(runtime.snapshot().active.key, 'low');
    assert.equal(runtime.snapshot().queue[0].key, 'high');
    release();
    await wait(25);
    assert.deepEqual(order, ['low', 'high']);
    assert.equal(runtime.snapshot().version, 4);
    assert.equal(runtime.snapshot().accountId, '12');
    runtime.stop();
});

test('V4 runtime coalesces active triggers into one follow-up pass', async () => {
    const runtime = new AccountRuntime();
    let calls = 0;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    runtime.register({
        key: 'farm', priority: 100, initialDelay: 60000, interval: 60000,
        run: async () => { calls++; if (calls === 1) await gate; },
    });
    runtime.start();
    runtime.trigger('farm');
    runtime.trigger('farm');
    runtime.trigger('farm');
    assert.equal(runtime.snapshot().active.rerunPending, true);
    release();
    await wait(35);
    assert.equal(calls, 2);
    runtime.stop();
});

test('V4 runtime promotes an already queued command', async () => {
    const runtime = new AccountRuntime();
    const order = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    runtime.register({ key: 'blocker', priority: 1000, initialDelay: 60000, interval: 60000, run: async () => gate });
    runtime.register({ key: 'leisure', priority: 100, initialDelay: 60000, interval: 60000, run: async () => { order.push('leisure'); } });
    runtime.register({ key: 'help', priority: 600, initialDelay: 60000, interval: 60000, run: async () => { order.push('help'); } });
    runtime.start();
    runtime.trigger('blocker');
    runtime.trigger('leisure');
    runtime.trigger('help');
    runtime.trigger('leisure', { priority: 650, reason: 'restore-position' });
    release();
    await wait(35);
    assert.deepEqual(order, ['leisure', 'help']);
    runtime.stop();
});

test('V4 mode switch cancels queued jobs that are not valid in the new mode', async () => {
    let mode = 'normal';
    const runtime = new AccountRuntime({ getMode: () => mode });
    let release;
    let normalCalls = 0;
    const gate = new Promise(resolve => { release = resolve; });
    runtime.register({ key: 'blocker', modes: ['normal', 'immersive'], priority: 1000, initialDelay: 60000, interval: 60000, run: async () => gate });
    runtime.register({ key: 'normal-only', modes: ['normal'], priority: 100, initialDelay: 60000, interval: 60000, run: async () => { normalCalls++; } });
    runtime.start();
    runtime.trigger('blocker');
    runtime.trigger('normal-only');
    mode = 'immersive';
    runtime.setMode(mode);
    release();
    await wait(25);
    assert.equal(normalCalls, 0);
    assert.equal(runtime.snapshot().mode, 'immersive');
    runtime.stop();
});

test('disabled and silent V4 jobs stay out of visible history', async () => {
    const runtime = new AccountRuntime();
    let calls = 0;
    runtime.register({ key: 'disabled', enabled: false, initialDelay: 0, interval: 10, run: async () => { calls++; } });
    runtime.register({ key: 'maintenance', showActive: false, showSchedule: false, recordHistory: false, initialDelay: 60000, interval: 60000, run: async () => { calls++; } });
    runtime.start();
    runtime.trigger('maintenance');
    await wait(25);
    assert.equal(calls, 1);
    assert.equal(runtime.snapshot().history.length, 0);
    assert.equal(runtime.snapshot().jobs.find(job => job.key === 'disabled').enabled, false);
    runtime.stop();
});

test('failed V4 jobs use their retry interval', async () => {
    const runtime = new AccountRuntime();
    runtime.register({
        key: 'retry', initialDelay: 60000, interval: 60000, retryInterval: 1000,
        run: async () => { throw new Error('busy'); },
    });
    runtime.start();
    runtime.trigger('retry');
    await wait(25);
    const job = runtime.snapshot().jobs[0];
    assert.equal(job.lastResult, 'busy');
    assert.ok(job.remainMs > 0 && job.remainMs <= 1000);
    runtime.stop();
});

test('command bus metrics report queue wait, execution time, outcomes, and coalescing', async () => {
    const { PriorityCommandBus } = require('../src/v4/command-bus');
    let now = 1000;
    const bus = new PriorityCommandBus({ clock: () => now, lanes: { writes: 1 } });
    let releaseBlocker;
    const blockerGate = new Promise(resolve => { releaseBlocker = resolve; });
    const blocker = bus.enqueue({
        lane: 'writes', key: 'blocker', group: 'test', execute: () => blockerGate,
    });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const first = bus.enqueue({
        lane: 'writes', key: 'buyMallGoods', group: 'manual-api', dedupeKey: 'same-buy',
        execute: async () => { await gate; return { ok: true }; },
    });
    const duplicate = bus.enqueue({
        lane: 'writes', key: 'buyMallGoods', group: 'manual-api', dedupeKey: 'same-buy',
        execute: async () => { throw new Error('duplicate operation must not run'); },
    });
    now += 25;
    releaseBlocker();
    await blocker;
    await Promise.resolve();
    now += 40;
    release();
    assert.deepEqual(await Promise.all([first, duplicate]), [{ ok: true }, { ok: true }]);

    const metric = bus.snapshot().metrics.find(value => value.key === 'buyMallGoods');
    assert.equal(metric.submitted, 1);
    assert.equal(metric.coalesced, 1);
    assert.equal(metric.started, 1);
    assert.equal(metric.completed, 1);
    assert.equal(metric.queueWaitMsTotal, 25);
    assert.equal(metric.executionMsTotal, 40);
    assert.equal(metric.lastResult, 'completed');
});
