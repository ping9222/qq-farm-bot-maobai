'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { fakeScheduler, loadWithMocks } = require('./helpers/session-harness');
const { formatWallClockDateTime24 } = require('../src/utils/date-utils');

function harness(t, enabled = true, qqEnabled = false) {
    const scheduler = fakeScheduler();
    const workers = {};
    const children = [];
    const refreshes = [];
    const qqRefreshes = [];
    let autoEnabled = enabled;
    let qqAutoEnabled = qqEnabled;
    class Child extends EventEmitter {
        constructor() { super(); this.sent = []; children.push(this); }
        postMessage(msg) { this.sent.push(msg); }
        terminate() { this.emit('exit', 0); }
    }
    const { createWorkerManager } = loadWithMocks('runtime/worker-manager.js', {
        '../services/scheduler': { createScheduler: () => scheduler },
        '../models/store': {
            getWxRefreshConfig: () => ({ enabled: autoEnabled, offlineRefreshDelaySec: 10 }),
            getQqRefreshConfig: () => ({ enabled: qqAutoEnabled, offlineRefreshDelaySec: 10, retryMaxCount: 3, retryIntervalSec: 60 }),
        },
    });
    const manager = createWorkerManager({
        workers, WorkerThread: Child, processRef: {}, globalLogs: [],
        log() {}, addAccountLog() {}, normalizeStatusForPanel: x => x,
        getRuntimeConfig: () => ({}), buildConfigSnapshotForAccount: () => ({}),
        triggerOfflineReminder() {}, addOrUpdateAccount() {}, getOfflineAutoDeleteMs: () => Infinity,
        wxRefreshNow: async id => { refreshes.push(id); },
        qqRefreshNow: (id, options) => {
            qqRefreshes.push([id, options]);
            return { completion: Promise.resolve({ status: 'success' }) };
        },
    });
    t.after(() => scheduler.clearAll());
    return {
        manager, workers, children, scheduler, refreshes, qqRefreshes,
        disable: () => { autoEnabled = false; },
        disableQq: () => { qqAutoEnabled = false; },
    };
}
const wx = { id: 'wx-test', name: 'test', platform: 'wx', openid: 'wx-id', code: 'one-time' };

test('QQ disconnect stops its worker and never schedules a WeChat refresh', async t => {
    const h = harness(t);
    h.manager.startWorker({ ...wx, platform: 'qq' });
    h.children[0].emit('message', { type: 'account_disconnected', source: 'heartbeat_timeout' });
    assert.equal(h.workers[wx.id].stopping, true);
    assert.equal(h.scheduler.tasks.has('wx_refresh_' + wx.id), false);
    await assert.rejects(h.manager.callWorkerApi(wx.id, 'getLands'), /离线/);
});

test('HTTP 400 and subsequent close schedule just one configured WeChat refresh', async t => {
    const h = harness(t);
    h.manager.startWorker(wx);
    const child = h.children[0];
    child.emit('message', { type: 'ws_error', code: 400 });
    child.emit('message', { type: 'account_disconnected', source: 'ws_close' });
    await h.scheduler.fire('force_kill_' + wx.id);
    await h.scheduler.fire('wx_refresh_' + wx.id);
    assert.deepEqual(h.refreshes, [wx.id]);
    assert.equal(h.children.length, 1);
});

test('disabled automatic refresh and manual stop both prevent scheduled recovery', async t => {
    const disabled = harness(t, false);
    disabled.manager.startWorker(wx);
    disabled.children[0].emit('message', { type: 'account_disconnected' });
    assert.equal(disabled.scheduler.tasks.has('wx_refresh_' + wx.id), false);
    const h = harness(t);
    h.manager.startWorker(wx);
    h.children[0].emit('message', { type: 'account_disconnected' });
    h.manager.stopWorker(wx.id, { manual: true });
    assert.equal(h.scheduler.tasks.has('wx_refresh_' + wx.id), false);
    assert.equal(h.manager.isManuallyStopped(wx.id), true);
});

test('QQ disconnect waits for its configured delay, then submits one automatic refresh job', async t => {
    const h = harness(t, true, true);
    const account = { id: 'qq-test', name: 'QQ test', platform: 'qq', qq: '123456789' };
    h.manager.startWorker(account);
    h.children[0].emit('message', { type: 'account_disconnected', source: 'heartbeat_timeout' });
    assert.equal(h.scheduler.tasks.get('qq_refresh_' + account.id).ms, 10_000);

    await h.scheduler.fire('force_kill_' + account.id);
    await h.scheduler.fire('qq_refresh_' + account.id);
    assert.equal(h.qqRefreshes.length, 1);
    assert.equal(h.qqRefreshes[0][0], account.id);
    assert.equal(h.qqRefreshes[0][1].autoReconnect, true);
});

test('QQ auto reconnect is canceled when disabled or manually stopped during its delay', async t => {
    const disabled = harness(t, true, true);
    const account = { id: 'qq-disabled', name: 'QQ disabled', platform: 'qq', qq: '123456789' };
    disabled.manager.startWorker(account);
    disabled.children[0].emit('message', { type: 'account_disconnected' });
    disabled.disableQq();
    await disabled.scheduler.fire('qq_refresh_' + account.id);
    assert.equal(disabled.qqRefreshes.length, 0);

    const stopped = harness(t, true, true);
    const stoppedAccount = { ...account, id: 'qq-stopped' };
    stopped.manager.startWorker(stoppedAccount);
    stopped.children[0].emit('message', { type: 'account_disconnected' });
    stopped.manager.stopWorker(stoppedAccount.id, { manual: true });
    assert.equal(stopped.scheduler.tasks.has('qq_refresh_' + stoppedAccount.id), false);
    assert.equal(stopped.qqRefreshes.length, 0);
});

test('old worker messages and exit cannot alter or stop a replacement worker', async t => {
    const h = harness(t);
    h.manager.startWorker(wx);
    const old = h.children[0];
    old.emit('exit', 0);
    h.manager.startWorker({ ...wx, code: 'new-code' });
    const next = h.children[1];
    h.workers[wx.id].status = { connection: { connected: true } };
    old.emit('message', { type: 'account_disconnected' });
    old.emit('message', { type: 'status_sync', data: { connection: { connected: false } } });
    old.emit('exit', 0);
    assert.equal(h.workers[wx.id].process, next);
    assert.equal(h.workers[wx.id].stopping, false);
    assert.equal(h.workers[wx.id].status.connection.connected, true);
    assert.equal(h.scheduler.tasks.has('wx_refresh_' + wx.id), false);
});

test('worker log display time follows the parent receive timestamp, not the worker clock', t => {
    const h = harness(t);
    h.manager.startWorker(wx);
    const before = Date.now();
    h.children[0].emit('message', {
        type: 'log',
        data: { time: '2026-11-21 15:32:59', tag: '系统', msg: '登录成功', meta: {} },
    });
    const after = Date.now();
    const entry = h.workers[wx.id].logs[0];

    assert.ok(entry.ts >= before && entry.ts <= after);
    assert.equal(entry.time, formatWallClockDateTime24(entry.ts));
    assert.notEqual(entry.time, '2026-11-21 15:32:59');
});

test('fatal TSDK errors terminate QQ without restarting with its consumed Code', async t => {
    const h = harness(t);
    h.manager.startWorker({ ...wx, platform: 'qq' });
    h.children[0].emit('message', { type: 'error', code: 'TSDK_FATAL_RUNTIME', error: 'memory access out of bounds' });
    assert.equal(h.workers[wx.id].stopping, true);
    await h.scheduler.fire('force_kill_' + wx.id);
    assert.equal(h.children.length, 1);
    assert.equal(h.refreshes.length, 0);
    assert.equal([...h.scheduler.tasks.keys()].some(key => /restart|refresh/.test(key)), false);
});

test('disabling automatic refresh during the countdown cancels its action', async t => {
    const h = harness(t);
    h.manager.startWorker(wx);
    h.children[0].emit('message', { type: 'account_disconnected' });
    h.disable();
    await h.scheduler.fire('force_kill_' + wx.id);
    await h.scheduler.fire('wx_refresh_' + wx.id);
    assert.equal(h.refreshes.length, 0);
});

test('overlapping page reads share one status refresh per account', async t => {
    const h = harness(t);
    h.manager.startWorker(wx);
    const child = h.children[0];
    const pending = Array.from({ length: 20 }, () => h.manager.requestSync(wx.id));
    const messages = child.sent.filter(message => message.type === 'force_sync');
    assert.equal(messages.length, 1);
    assert.equal(h.workers[wx.id].pendingSyncs.size, 1);
    child.emit('message', { type: 'force_sync_done', id: messages[0].id });
    assert.deepEqual(await Promise.all(pending), Array(20).fill(true));
    const next = h.manager.requestSync(wx.id);
    const nextMessage = child.sent.at(-1);
    assert.equal(nextMessage.type, 'force_sync');
    assert.notEqual(nextMessage.id, messages[0].id);
    child.emit('message', { type: 'force_sync_done', id: nextMessage.id });
    assert.equal(await next, true);
});

test('seven status refreshes remain isolated and stopped workers release pending page reads', async t => {
    const h = harness(t);
    const reads = [];
    for (let index = 0; index < 7; index++) {
        const id = `synthetic-${index}`;
        h.manager.startWorker({ ...wx, id });
        reads.push(h.manager.requestSync(id));
    }
    h.manager.stopWorker('synthetic-0', { manual: true });
    h.children[1].emit('exit', 0);
    for (const child of h.children.slice(2)) {
        const message = child.sent.find(value => value.type === 'force_sync');
        child.emit('message', { type: 'force_sync_done', id: message.id });
    }
    assert.deepEqual(await Promise.all(reads), [false, false, true, true, true, true, true]);
    assert.equal([...h.scheduler.tasks.keys()].filter(key => key.startsWith('force_sync_')).length, 0);
});

test('timed out status refreshes can be retried without accepting an old acknowledgement', async t => {
    const h = harness(t);
    h.manager.startWorker(wx);
    const child = h.children[0];
    const old = h.manager.requestSync(wx.id);
    const oldId = child.sent.at(-1).id;
    await h.scheduler.fire(`force_sync_${wx.id}_${oldId}`);
    assert.equal(await old, false);
    const next = h.manager.requestSync(wx.id);
    const nextId = child.sent.at(-1).id;
    child.emit('message', { type: 'force_sync_done', id: oldId });
    assert.equal(h.workers[wx.id].pendingSyncs.size, 1);
    child.emit('message', { type: 'force_sync_done', id: nextId });
    assert.equal(await next, true);
});
