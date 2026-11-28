'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { networkHarness, flush } = require('./helpers/session-harness');
const { isGatewayHealthyForBusiness } = require('../src/utils/low-priority-gate');
const USER = 'gamepb.userpb.UserService';
const ACE = 'gamepb.acepb.AceService';

test('QQ 1.15 uses PlayerLogin and completes scene login before enabling business traffic', async t => {
    const h = await networkHarness(t, {
        clientProfile: {
            getClientVersion: () => '1.15.0.2_20261001',
            getLoginDeviceInfo: () => ({ client_version: '1.15.0.2_20261001' }),
            isWechatPlatform: () => false,
        },
    });
    let initialized = 0;
    const socket = await h.login(() => initialized++);
    assert.deepEqual(socket.sent.map(frame => frame.meta.method_name), ['PlayerLogin', 'GetUserSettings']);
    assert.equal(socket.sent[1].auth_token, 'A'.repeat(150) + '==');
    assert.equal(h.network.getConnectionDiagnostics().sessionPhase, 'initializing');
    socket.reply(socket.sent[1], 'GetUserSettingsReply', {});
    await flush();
    assert.deepEqual(socket.sent.map(frame => frame.meta.method_name), ['PlayerLogin', 'GetUserSettings', 'PlayerSceneLogin']);
    assert.equal(initialized, 0);
    assert.equal(h.aceStarts, 0);
    await assert.rejects(h.network.sendMsgAsync('activity', 'List', Buffer.alloc(0)), /登录握手/);
    socket.reply(socket.sent[2], 'PlayerSceneLoginReply', {
        global_scene_id: 1,
        farm_scene_ext_data: Buffer.from([1]),
    });
    await flush();
    assert.equal(initialized, 1);
    assert.equal(h.aceStarts, 1);
    assert.equal(h.network.getConnectionDiagnostics().sessionPhase, 'online');
    const metrics = h.network.getConnectionDiagnostics().networkMetrics;
    assert.ok(Number.isFinite(metrics.trafficLastMinute.bytesSent));
    assert.ok(Number.isFinite(metrics.trafficLastMinute.bytesReceived));
    assert.ok(Number.isFinite(metrics.tcp.bytesRead));
    assert.ok(Number.isFinite(metrics.tcp.bytesWritten));
    assert.ok(Number.isFinite(metrics.eventLoopDelayMs.p99));
});

test('connection metrics remain available without periodic diagnostic log noise', async t => {
    const h = await networkHarness(t);
    await h.online();
    assert.equal(h.scheduler.tasks.has('connection_traffic_stats'), false);
    h.advance(60000);
    const metrics = h.network.getConnectionDiagnostics().networkMetrics;
    assert.ok(Number.isFinite(metrics.trafficLastMinute.bytesSent));
    assert.ok(Number.isFinite(metrics.tcp.bytesRead));
    assert.ok(Number.isFinite(metrics.eventLoopDelayMs.p99));
    assert.equal(h.logs.some(([, , extra]) => extra?.event === 'connection_traffic_sample'), false);
});

test('login reserves the initialization token for settings and blocks business until its response', async t => {
    const h = await networkHarness(t);
    let initialized = 0;
    const socket = await h.login(() => initialized++);
    assert.deepEqual(socket.sent.map(x => x.meta.method_name), ['Login', 'GetUserSettings']);
    assert.equal(socket.sent[1].auth_token, 'A'.repeat(150) + '==');
    assert.equal(initialized, 0);
    assert.equal(h.aceStarts, 0);
    assert.equal(h.network.getGatewayLoad().loggedIn, false);
    await assert.rejects(h.network.sendMsgAsync('activity', 'List', Buffer.alloc(0)), /登录握手/);
    socket.reply(socket.sent[1], 'GetUserSettingsReply');
    await flush();
    assert.equal(initialized, 1);
    assert.equal(h.aceStarts, 1);
    assert.equal(h.network.getConnectionDiagnostics().sessionPhase, 'online');
});

test('one slow SyncAll leaves other business requests, AntiData and Heartbeat runnable', async t => {
    const h = await networkHarness(t);
    const socket = await h.online();
    const list = h.network.sendMsgAsync('gamepb.friendpb.FriendService', 'SyncAll', Buffer.alloc(0), 3000);
    const rejected = assert.rejects(list, /请求超时/);
    await flush();
    h.advance(3000);
    const key = [...h.scheduler.tasks.keys()].find(x => x.startsWith('request_timeout_'));
    await h.scheduler.fire(key);
    await rejected;
    const load = h.network.getGatewayLoad();
    assert.equal(load.backoffUntil, 0);
    assert.equal(load.consecutiveRequestTimeouts, 1);
    assert.equal(isGatewayHealthyForBusiness(load), true);
    const mall = h.network.sendMsgAsync('mall', 'GetInfo', Buffer.alloc(0));
    await flush();
    assert.equal(socket.sent.at(-1).meta.method_name, 'GetInfo');
    socket.reply(socket.sent.at(-1));
    await mall;
    assert.equal(h.network.getGatewayLoad().consecutiveRequestTimeouts, 0);
    const anti = h.aceSender(ACE, 'AntiData', Buffer.from([1]), 10000);
    const heart = h.network.sendMsgAsync(USER, 'Heartbeat', Buffer.from([2]));
    await flush();
    const frames = socket.sent.slice(-2);
    assert.deepEqual(frames.map(x => x.meta.method_name), ['AntiData', 'Heartbeat']);
    frames.forEach(frame => socket.reply(frame));
    await Promise.all([anti, heart]);
    assert.equal(h.terminals.length, 0);
});

test('consecutive business timeouts plus sustained silence pause tasks until fresh inbound traffic', async t => {
    const h = await networkHarness(t);
    const socket = await h.online();
    for (let i = 0; i < 2; i++) {
        const rpc = h.network.sendMsgAsync('svc', 'GetSlow' + i, Buffer.alloc(0), 8000);
        const rejected = assert.rejects(rpc, /请求超时/);
        await flush();
        h.advance(8000);
        await h.scheduler.fire([...h.scheduler.tasks.keys()].find(x => x.startsWith('request_timeout_')));
        await rejected;
    }
    const load = h.network.getGatewayLoad();
    assert.equal(load.consecutiveRequestTimeouts, 2);
    assert.equal(load.lastInboundAgeMs, 16000);
    assert.equal(isGatewayHealthyForBusiness(load), false);
    assert.equal(h.network.getConnectionDiagnostics().consecutiveRequestTimeouts, 2);
    // Late replies still show that the connection has recovered.
    socket.reply(socket.sent.at(-1));
    assert.equal(h.network.getGatewayLoad().consecutiveRequestTimeouts, 0);
    assert.equal(isGatewayHealthyForBusiness(h.network.getGatewayLoad()), true);
    assert.equal(h.terminals.length, 0);
});

test('server throttling blocks business but keeps heartbeat and AntiData available', async t => {
    const h = await networkHarness(t);
    const socket = await h.online();
    const rpc = h.network.sendMsgAsync('mall', 'GetInfo', Buffer.alloc(0));
    const rejected = assert.rejects(rpc, /1020012/);
    await flush();
    socket.reply(socket.sent.at(-1), null, {}, 1020012);
    await rejected;
    const until = h.network.getGatewayLoad().backoffUntil;
    assert.ok(until > h.network.getGatewayLoad().lastInboundAt);
    await assert.rejects(h.network.sendMsgAsync('svc', 'GetNext', Buffer.alloc(0)), /网关退避/);
    const anti = h.aceSender(ACE, 'AntiData', Buffer.from([1]), 10000);
    const heartbeat = h.scheduler.fire('heartbeat_interval');
    await flush();
    const frames = socket.sent.slice(-2);
    assert.deepEqual(frames.map(x => x.meta.method_name), ['AntiData', 'Heartbeat']);
    socket.reply(frames[0]);
    socket.reply(frames[1], 'HeartbeatReply');
    await Promise.all([anti, heartbeat]);
    assert.equal(h.network.getGatewayLoad().backoffUntil, until, 'heartbeat must not cancel server throttling');
    h.advance(1500);
    const next = h.network.sendMsgAsync('svc', 'GetNext', Buffer.alloc(0));
    await flush();
    socket.reply(socket.sent.at(-1));
    await next;
    assert.equal(h.terminals.length, 0);
});

test('an empty frame cannot overtake an earlier frame awaiting TSDK encryption', async t => {
    const h = await networkHarness(t);
    const socket = await h.online();
    let release;
    h.cryptoWasm.encryptBuffer = bytes => new Promise(resolve => { release = () => resolve(bytes); });
    const first = h.network.sendMsgAsync('svc', 'GetOne', Buffer.from([1]));
    const second = h.network.sendMsgAsync('svc', 'GetTwo', Buffer.alloc(0));
    await flush();
    assert.equal(socket.sent.length, 2);
    release();
    await flush();
    const frames = socket.sent.slice(2);
    assert.deepEqual(frames.map(x => x.meta.method_name), ['GetOne', 'GetTwo']);
    assert.deepEqual(frames.map(x => Number(x.meta.client_seq)), [3, 4]);
    frames.forEach(frame => socket.reply(frame));
    await Promise.all([first, second]);
});

test('settings timeout terminates once without starting tasks or reusing the old Code', async t => {
    const h = await networkHarness(t);
    let initialized = 0;
    await h.login(() => initialized++);
    await h.scheduler.fire([...h.scheduler.tasks.keys()].find(x => x.startsWith('request_timeout_')));
    await flush();
    assert.equal(initialized, 0);
    assert.equal(h.terminals.length, 1);
    assert.equal(h.network.getWs(), null);
    assert.equal(h.scheduler.tasks.size, 0);
    assert.equal(h.sockets.length, 1);
    assert.throws(() => h.network.reconnect(null), /新的 Code/);
});

test('close during asynchronous binding cannot stage credentials or finish a stale login', async t => {
    let release;
    const h = await networkHarness(t, { crypto: { bindUser: () => new Promise(resolve => { release = resolve; }) } });
    let initialized = 0;
    const socket = await h.login(() => initialized++);
    socket.terminate();
    release();
    await flush();
    assert.equal(initialized, 0);
    assert.equal(h.aceStarts, 0);
    assert.equal(socket.sent.length, 1);
    assert.equal(h.terminals.length, 1);
});

test('HTTP 400 followed by close emits a single terminal event and does not reconnect', async t => {
    const h = await networkHarness(t);
    h.network.connect('bad-code', () => assert.fail('must not log in'));
    const socket = h.sockets[0];
    socket.emit('error', new Error('Unexpected server response: 400'));
    socket.emit('close', 1006, Buffer.alloc(0));
    assert.equal(h.terminals.length, 1);
    assert.equal(h.terminals[0].code, 400);
    assert.equal(h.network.getConnectionDiagnostics().sessionPhase, 'offline');
    assert.equal(h.scheduler.tasks.size, 0);
});

test('manual cleanup closes transport and cancels pending work without an automatic recovery event', async t => {
    const h = await networkHarness(t);
    const socket = await h.online();
    const rpc = h.network.sendMsgAsync('svc', 'List', Buffer.alloc(0));
    const rejection = assert.rejects(rpc, /中断|cancel/);
    await flush();
    h.network.cleanup('manual stop');
    await rejection;
    assert.equal(socket.readyState, 3);
    assert.equal(h.network.getUserState().gid, 0);
    assert.equal(h.terminals.length, 0);
    assert.equal(h.scheduler.tasks.size, 0);
});

test('a new socket resets sequence and ignores old socket events', async t => {
    const h = await networkHarness(t);
    const old = await h.online();
    const slow = h.network.sendMsgAsync('svc', 'GetSlow', Buffer.alloc(0), 3000);
    const rejected = assert.rejects(slow, /请求超时/);
    await flush();
    h.advance(3000);
    await h.scheduler.fire([...h.scheduler.tasks.keys()].find(x => x.startsWith('request_timeout_')));
    await rejected;
    assert.equal(h.network.getGatewayLoad().consecutiveRequestTimeouts, 1);
    h.network.cleanup('end first');
    h.network.connect('new-code', () => {});
    assert.equal(h.network.getGatewayLoad().consecutiveRequestTimeouts, 0);
    const socket = h.sockets.at(-1);
    socket.open();
    await flush();
    old.emit('close', 1006);
    old.reply(old.sent[0], 'LoginReply', { basic: { gid: 999 } });
    assert.equal(Number(socket.sent[0].meta.client_seq), 1);
    assert.equal(Number(socket.sent[0].meta.server_seq), 0);
    assert.equal(h.network.getUserState().gid, 0);
    assert.equal(h.network.getWs(), socket);
    assert.equal(h.terminals.length, 0);
});

test('missing Login response expires without leaving an OPEN idle socket', async t => {
    const h = await networkHarness(t);
    h.network.connect('unused-code', () => assert.fail('must not log in'));
    h.sockets[0].open();
    await flush();
    await h.scheduler.fire('login_timeout');
    await flush();
    assert.equal(h.terminals[0].source, 'login_timeout');
    assert.equal(h.network.getWs(), null);
});

test('TSDK login initialization failure stops the session instead of starting unbound business traffic', async t => {
    const h = await networkHarness(t, { crypto: { bindUser: async () => { throw new Error('memory access out of bounds'); } } });
    await h.login(() => assert.fail('must not start tasks'));
    assert.equal(h.terminals.length, 1);
    assert.match(h.terminals[0].reason, /memory access/);
    assert.equal(h.network.getWs(), null);
});

test('consecutive heartbeat timeouts end a silent session without reusing its Code', async t => {
    const h = await networkHarness(t);
    await h.online();
    for (let i = 0; i < 2; i++) {
        h.advance(25000);
        const heartbeat = h.scheduler.fire('heartbeat_interval');
        await flush();
        h.advance(20000);
        await h.scheduler.fire([...h.scheduler.tasks.keys()].find(x => x.startsWith('request_timeout_')));
        await heartbeat;
    }
    assert.equal(h.terminals.length, 1);
    assert.equal(h.terminals[0].source, 'heartbeat_timeout');
    assert.equal(h.terminals[0].diagnostics.heartbeatFailures, 2);
    assert.equal(h.sockets.length, 1);
    assert.equal(h.scheduler.tasks.size, 0);
});

test('recent inbound traffic prevents heartbeat misses from prematurely ending a live session', async t => {
    const h = await networkHarness(t);
    const socket = await h.online();
    for (let i = 0; i < 2; i++) {
        h.advance(25000);
        const heartbeat = h.scheduler.fire('heartbeat_interval');
        await flush();
        // A late response still establishes that the connection is receiving data.
        socket.reply(socket.sent[0], 'LoginReply', {});
        h.advance(20000);
        await h.scheduler.fire([...h.scheduler.tasks.keys()].find(x => x.startsWith('request_timeout_')));
        await heartbeat;
    }
    assert.equal(h.network.getConnectionDiagnostics().heartbeatFailures, 2);
    assert.equal(h.terminals.length, 0);
    assert.equal(h.network.getWs(), socket);
});

test('late encryption from an ended session cannot send or clear a new request with the same sequence', async t => {
    const h = await networkHarness(t);
    const old = await h.online();
    let release;
    h.cryptoWasm.encryptBuffer = bytes => new Promise(resolve => { release = () => resolve(bytes); });
    const oldRequest = h.network.sendMsgAsync('svc', 'GetOld', Buffer.from([1]));
    const rejected = assert.rejects(oldRequest, /中断|cancel/);
    await flush();
    h.network.cleanup('replace old session');
    await rejected;
    h.cryptoWasm.encryptBuffer = async bytes => bytes;
    const next = await h.online();
    const newRequest = h.network.sendMsgAsync('svc', 'GetNew', Buffer.alloc(0), 20000, { skipGlobalReconnect: true });
    await flush();
    const pending = h.network.getConnectionDiagnostics().pending;
    assert.equal(pending[0].seq, 3);
    assert.equal(pending[0].method, 'GetNew');
    release();
    await flush();
    assert.equal(old.sent.length, 2);
    assert.equal(next.sent.length, 3);
    assert.equal(h.network.getConnectionDiagnostics().pending[0].reconnectExempt, true);
    next.reply(next.sent.at(-1));
    await newRequest;
});
