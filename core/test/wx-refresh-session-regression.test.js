'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadWithMocks, flush } = require('./helpers/session-harness');

function harness(t) {
    let now = Date.now();
    let manuallyStopped = false;
    let fetches = 0;
    let pendingFetch = null;
    const restarts = [];
    const timers = [];
    const account = { id: 'wx-test', platform: 'wx', openid: 'id', code: 'old', username: '' };
    const workers = {};
    class Clock extends Date { static now() { return now; } }
    const config = { enabled: true, offlineRefreshDelaySec: 10, retryMaxCount: 3, retryIntervalSec: 60 };
    const { createWxRefresher } = loadWithMocks('core/wx-refresher.js', {
        '../services/logger': { createModuleLogger: () => ({ info() {}, error() {}, warn() {}, debug() {} }) },
        '../models/user-store': {},
    }, { Date: Clock, setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {} });
    const refresher = createWxRefresher({
        workerManager: { isManuallyStopped: () => manuallyStopped, restartWorker: acc => restarts.push({ ...acc }) },
        store: {
            getAccounts: () => ({ accounts: [account] }), getWxRefreshConfig: () => config,
            addOrUpdateAccount: update => Object.assign(account, update), setWxRefreshConfig() {},
        },
        getRuntimeState: () => ({ workers }),
        fetch: async () => {
            fetches++;
            if (pendingFetch) await pendingFetch;
            return { ok: true, json: async () => ({ code: 0, data: { result: { code: 'new' } } }) };
        }, log() {},
    });
    t.after(() => refresher.stop());
    return { refresher, workers, account, restarts, timers, get fetches() { return fetches; },
        advance: ms => { now += ms; }, now: () => now,
        stopManually: () => { manuallyStopped = true; },
        hold: () => { let release; pendingFetch = new Promise(resolve => { release = resolve; }); return release; },
    };
}

test('a just-started worker without status is not offline and cannot trigger a new login Code', async t => {
    const h = harness(t);
    h.workers[h.account.id] = { process: {}, startedAt: h.now(), status: null };
    h.refresher.start();
    await h.timers.shift()();
    assert.equal(h.fetches, 0);
    assert.equal(h.restarts.length, 0);
});

test('an authenticated session loading business data is not treated as an offline account', async t => {
    const h = harness(t);
    h.workers[h.account.id] = {
        process: {}, startedAt: h.now() - 120000,
        status: { connection: { connected: false } },
        connectionDiagnostics: { connected: true, loggedIn: true, sessionPhase: 'online' },
    };
    h.refresher.start();
    await h.timers.shift()();
    h.advance(15000);
    await h.timers.shift()();
    assert.equal(h.fetches, 0);
    assert.equal(h.restarts.length, 0);
});

test('offline polling observes the configured delay before obtaining a new Code', async t => {
    const h = harness(t);
    h.refresher.start();
    await h.timers.shift()();
    assert.equal(h.fetches, 0);
    h.advance(10001);
    await h.timers.shift()();
    assert.equal(h.fetches, 1);
    assert.equal(h.restarts[0].code, 'new');
});

test('manual and background refresh share a single request for the same account', async t => {
    const h = harness(t);
    const release = h.hold();
    const first = h.refresher.refreshNow(h.account.id);
    const second = h.refresher.refreshNow(h.account.id);
    await flush();
    assert.equal(h.fetches, 1);
    release();
    await Promise.all([first, second]);
    assert.equal(h.restarts.length, 1);
});

test('a delayed refresh cannot restart an account after the user stops it', async t => {
    const h = harness(t);
    const release = h.hold();
    const request = h.refresher.refreshNow(h.account.id);
    h.stopManually();
    release();
    const result = await request;
    assert.equal(result.ok, false);
    assert.equal(h.restarts.length, 0);
    assert.equal(h.account.code, 'old');
});

test('a delayed refresh cannot overwrite a newly supplied Code on the same stored object', async t => {
    const h = harness(t);
    const release = h.hold();
    const request = h.refresher.refreshNow(h.account.id);
    h.account.code = 'newer-manual-code';
    release();
    const result = await request;
    assert.equal(result.ok, false);
    assert.equal(h.restarts.length, 0);
    assert.equal(h.account.code, 'newer-manual-code');
});

test('a delayed refresh cannot replace a newer worker even if the saved Code is unchanged', async t => {
    const h = harness(t);
    h.workers[h.account.id] = { process: {} };
    const release = h.hold();
    const request = h.refresher.refreshNow(h.account.id);
    h.workers[h.account.id] = { process: {} };
    release();
    const result = await request;
    assert.equal(result.ok, false);
    assert.equal(h.restarts.length, 0);
    assert.equal(h.account.code, 'old');
});
