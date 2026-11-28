'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const gate = require('../src/utils/low-priority-gate');

function harness() {
    let now = Date.now();
    let load = { connected: true, loggedIn: true, lastInboundAgeMs: 1000 };
    const logs = [];
    const noop = () => {};
    const defaults = new Proxy({}, { get: () => noop });
    const mocks = {
        'node:process': { env: {}, on: noop },
        'node:worker_threads': {},
        '../config/config': { CONFIG: {} },
        '../utils/network': { getGatewayLoad: () => load, networkEvents: { on: noop } },
        '../utils/low-priority-gate': gate,
        '../utils/utils': { setLogHook: noop, log: (...args) => logs.push(args), logWarn: (...args) => logs.push(args) },
    };
    class Clock extends Date { static now() { return now; } }
    const filename = path.join(__dirname, '../src/core/worker.js');
    const context = vm.createContext({
        exports: {}, Buffer, console, Date: Clock,
        require: name => mocks[name] || defaults,
    });
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    return {
        logs,
        setLoad(value) { load = { ...load, ...value }; },
        advance(ms) { now += ms; },
        guard(kind, key) {
            context.guardKind = kind;
            context.guardKey = key;
            return vm.runInContext('guardBusinessGateway(guardKind, guardKey, guardKind)', context);
        },
    };
}

test('one slow friend summary does not pause either farm or friend tasks', () => {
    const h = harness();
    h.setLoad({ consecutiveRequestTimeouts: 1, lastInboundAgeMs: 3000, oldestPendingAgeMs: 6000 });
    assert.equal(h.guard('farm', 'farm'), true);
    assert.equal(h.guard('friend', 'steal'), true);
    assert.equal(h.logs.length, 0);
});

test('a silent failing connection backs off once per deadline and resumes after recovery', () => {
    const h = harness();
    h.setLoad({ consecutiveRequestTimeouts: 2, lastInboundAgeMs: 16000 });
    assert.equal(h.guard('farm', 'farm'), false);
    assert.equal(h.guard('farm', 'farm'), false);
    assert.equal(h.logs.length, 1);
    assert.match(h.logs[0][1], /30s.*连续 2 次请求超时且 16s/);
    assert.equal(h.logs[0][2].consecutiveRequestTimeouts, 2);
    h.advance(30000);
    assert.equal(h.guard('farm', 'farm'), false);
    assert.match(h.logs[1][1], /60s/);
    h.setLoad({ consecutiveRequestTimeouts: 0, lastInboundAgeMs: 0 });
    h.advance(60000);
    assert.equal(h.guard('farm', 'farm'), true);
    assert.equal(h.logs[2][2].event, 'gateway_recovered');
    assert.equal(h.guard('farm', 'farm'), true);
    assert.equal(h.logs.length, 3);
});
