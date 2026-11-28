'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');

function loadWithMocks(relative, mocks, globals = {}, source) {
    const filename = path.resolve(__dirname, '../../src', relative);
    const localRequire = createRequire(filename);
    const module = { exports: {} };
    const context = vm.createContext({
        module, exports: module.exports, Buffer, URL, URLSearchParams, process,
        setTimeout, clearTimeout, setInterval, clearInterval,
        console: { log() {}, warn() {}, error() {} },
        require: name => Object.hasOwn(mocks, name) ? mocks[name] : localRequire(name),
        ...globals,
    });
    vm.runInContext(source || fs.readFileSync(filename, 'utf8'), context, { filename });
    return module.exports;
}

function fakeScheduler() {
    const tasks = new Map();
    return {
        tasks,
        setTimeoutTask(key, ms, fn) { tasks.set(key, { ms, fn, kind: 'timeout' }); },
        setIntervalTask(key, ms, fn) { tasks.set(key, { ms, fn, kind: 'interval' }); },
        clear(key) { tasks.delete(key); },
        clearAll() { tasks.clear(); },
        async fire(key) {
            const task = tasks.get(key);
            if (!task) throw new Error('Missing timer: ' + key);
            if (task.kind === 'timeout') tasks.delete(key);
            return task.fn();
        },
    };
}

async function flush() {
    for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve));
}

async function networkHarness(t, overrides = {}) {
    const { loadProto, types } = require('../../src/utils/proto');
    await loadProto();
    const scheduler = fakeScheduler();
    const sockets = [];
    const terminals = [];
    const logs = [];
    let now = Date.now();
    let aceStarts = 0;
    let aceSender = null;
    class Clock extends Date { static now() { return now; } }
    class Socket extends EventEmitter {
        static OPEN = 1;
        static CONNECTING = 0;
        constructor(url) { super(); this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
        open() { this.readyState = 1; this.emit('open'); }
        send(bytes) { this.sent.push(types.GateMessage.decode(bytes)); }
        terminate() { this.readyState = 3; this.emit('close', 1006, Buffer.alloc(0)); }
        close() { this.terminate(); }
        reply(request, type, body = {}, error = 0) {
            this.emit('message', types.GateMessage.encode({
                meta: { ...request.meta, message_type: 2, server_seq: 9, error_code: error },
                body: type ? types[type].encode(body).finish() : Buffer.alloc(0),
            }).finish());
        }
    }
    const cryptoWasm = {
        encryptBuffer: async bytes => bytes, bindUser: async () => {},
        getEncryptedInitInfo: () => 'A'.repeat(150) + '==', ...overrides.crypto,
    };
    const network = loadWithMocks('utils/network.js', {
        ws: Socket,
        '../config/config': { CONFIG: { serverUrl: 'wss://example.invalid/gate', platform: 'qq', os: 'iOS', heartbeatInterval: 25000, ...overrides.config } },
        './client-profile': overrides.clientProfile || { getClientVersion: () => 'test-version', getLoginDeviceInfo: () => ({}), isWechatPlatform: () => false },
        '../services/scheduler': { createScheduler: () => scheduler },
        '../services/status': { updateStatusFromLogin() {}, updateStatusGold() {}, updateStatusLevel() {} },
        '../services/stats': { recordOperation() {}, recordTongQiGift() {}, getTongQiGiftCount() { return 0; } },
        '../services/warehouse': { getBag: async () => ({}), getBagItems: () => [] },
        '../v4/farm-location': { farmLocation: { setUnknown() {}, setHome() {} } },
        './proto': { types }, './crypto-wasm': cryptoWasm,
        './utils': { toLong: Number, toNum: Number, getServerTimeSec: () => Math.floor(now / 1000), syncServerTime() {}, log: (...x) => logs.push(x), logWarn: (...x) => logs.push(x) },
        '../services/ace': {
            startAceRuntime(sender) { aceStarts++; aceSender = sender; }, stopAceRuntime() {}, getAceDiagnostics: () => ({}),
        },
    }, { Date: Clock }, overrides.source);
    network.networkEvents.on('connectionTerminal', event => terminals.push(event));
    t.after(() => network.cleanup('test cleanup'));
    async function login(callback = () => {}) {
        network.connect('fresh-code', callback);
        const socket = sockets.at(-1);
        socket.open();
        await flush();
        const modern = socket.sent[0]?.meta?.method_name === 'PlayerLogin';
        socket.reply(socket.sent[0], modern ? 'PlayerLoginReply' : 'LoginReply', { basic: { gid: 41, name: 'test', open_id: 'test-open-id' } });
        await flush();
        return socket;
    }
    async function online(callback) {
        const socket = await login(callback);
        socket.reply(socket.sent.at(-1), 'GetUserSettingsReply', {});
        await flush();
        if (socket.sent.at(-1)?.meta?.method_name === 'PlayerSceneLogin') {
            socket.reply(socket.sent.at(-1), 'PlayerSceneLoginReply', {
                global_scene_id: 1,
                farm_scene_ext_data: Buffer.from([1]),
            });
            await flush();
        }
        return socket;
    }
    return { network, sockets, terminals, scheduler, logs, cryptoWasm, types, login, online,
        advance: ms => { now += ms; }, get aceStarts() { return aceStarts; },
        get aceSender() { return aceSender; } };
}

module.exports = { networkHarness, loadWithMocks, fakeScheduler, flush };
