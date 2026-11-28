'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { createStatusPublisher, persistStatusSnapshot } = require('../src/runtime/status-publisher');
const { AccountRuntime } = require('../src/v4/account-runtime');
const { loadWithMocks } = require('./helpers/session-harness');

function fakeClock() {
    let now = 0;
    let nextId = 0;
    const timers = new Map();
    return {
        clock: () => now,
        timers,
        setTimer(fn, delay) {
            const id = ++nextId;
            timers.set(id, { at: now + delay, fn });
            return id;
        },
        clearTimer: id => timers.delete(id),
        advance(ms) {
            now += ms;
            for (const [id, timer] of [...timers]) {
                if (timer.at <= now) {
                    timers.delete(id);
                    timer.fn();
                }
            }
        },
    };
}

test('status bursts publish the latest value once and suppress recursive state changes', () => {
    const clock = fakeClock();
    let value = 0;
    const snapshots = [];
    const publisher = createStatusPublisher({
        ...clock,
        publish() {
            snapshots.push(value);
            publisher.schedule();
        },
    });
    for (value = 1; value <= 100; value++) publisher.schedule();
    value = 100;
    assert.equal(clock.timers.size, 1);
    clock.advance(50);
    assert.deepEqual(snapshots, [100]);
    assert.equal(clock.timers.size, 0);
    value = 101;
    publisher.schedule();
    clock.advance(999);
    assert.deepEqual(snapshots, [100]);
    value = 102;
    clock.advance(1);
    assert.deepEqual(snapshots, [100, 102]);
});

test('explicit status reads flush immediately and stopping cancels deferred updates', () => {
    const clock = fakeClock();
    let count = 0;
    const publisher = createStatusPublisher({ ...clock, publish: () => ++count });
    publisher.schedule();
    assert.equal(publisher.flush(), 1);
    assert.equal(clock.timers.size, 0);
    publisher.schedule();
    publisher.cancel();
    clock.advance(5000);
    assert.equal(count, 1);
});

test('seven runtimes each build only one snapshot for a status job and its state updates', async () => {
    const clock = fakeClock();
    const counts = [];
    const runtimes = [];
    try {
        for (let index = 0; index < 7; index++) {
            const runtime = new AccountRuntime({ accountId: `synthetic-${index}`, clock: clock.clock });
            counts[index] = 0;
            const publisher = createStatusPublisher({
                ...clock,
                publish() {
                    counts[index]++;
                    runtime.state.update('friends', { total: 200 });
                    runtime.state.update('lands', { total: 24 });
                    runtime.state.update('location', { kind: 'home' });
                },
            });
            runtime.register({ key: 'status-sync', interval: 3000, run: publisher.schedule });
            runtime.on('changed', publisher.schedule);
            runtimes.push({ runtime, publisher });
            runtime.start();
        }
        for (let tick = 0; tick < 3; tick++) await new Promise(resolve => setImmediate(resolve));
        clock.advance(50);
        assert.deepEqual(counts, [1, 1, 1, 1, 1, 1, 1]);
        assert.equal(clock.timers.size, 0);
    } finally {
        for (const { runtime, publisher } of runtimes) {
            runtime.removeAllListeners();
            runtime.stop();
            publisher.cancel();
        }
    }
});

test('worker persistence keeps account identity and revision without mutating the snapshot', () => {
    const writes = [];
    const database = {
        putState(accountId, domain, value, options) {
            writes.push({ accountId, domain, value, options });
            return { revision: 42, updatedAt: 100, observedAt: 99, source: 'worker-status', complete: true };
        },
    };
    const snapshot = { status: { gold: 123 }, connection: { connected: true } };
    const result = persistStatusSnapshot(database, 'qq-account-7', snapshot);
    assert.equal(writes[0].accountId, 'qq-account-7');
    assert.equal(writes[0].domain, 'status');
    assert.equal(writes[0].value, snapshot);
    assert.equal(result._state.revision, 42);
    assert.equal(result._state.stale, false);
    assert.equal(snapshot._state, undefined);
    assert.equal(persistStatusSnapshot({ putState() { throw new Error('busy'); } }, 'qq-account-7', snapshot), snapshot);
});

test('main process forwards worker status without synchronously writing it to SQLite', () => {
    let managerOptions;
    let writes = 0;
    const events = new EventEmitter();
    const { createRuntimeEngine } = loadWithMocks('runtime/runtime-engine.js', {
        '../models/store': {},
        '../config/config': {},
        '../services/push': {},
        '../services/qrlogin': {},
        './data-provider': { createDataProvider: () => ({}) },
        './relogin-reminder': { createReloginReminderService: () => ({}) },
        './runtime-state': { createRuntimeState: () => ({ runtimeEvents: events }) },
        './worker-manager': { createWorkerManager(options) { managerOptions = options; return {}; } },
        '../core/wx-refresher': {},
        '../persistence/sqlite-state': { getStateDatabase: () => ({ putState() { writes++; } }) },
    });
    const engine = createRuntimeEngine({ mainEntryPath: 'synthetic/client.js', workerScriptPath: 'synthetic/worker.js' });
    const observed = [];
    engine.runtimeEvents.on('status', event => observed.push(event));
    const status = { status: { level: 100 }, _state: { revision: 17 } };
    managerOptions.onStatusSync('synthetic-7', status, 'test');
    assert.equal(writes, 0);
    assert.equal(observed[0].status, status);
});
