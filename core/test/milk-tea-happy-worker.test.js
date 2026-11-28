'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { isGatewayHealthyForBusiness } = require('../src/utils/low-priority-gate');

function workerHarness() {
    let config = { automation: {} };
    let connected = true;
    let load = { connected: true, loggedIn: true, oldestPendingAgeMs: 0 };
    const jobs = new Map();
    const triggers = [];
    const calls = [];
    const milkCalls = [];
    let socket = {};
    const noop = () => {};
    const defaults = new Proxy({}, { get: () => noop });
    const mocks = {
        'node:process': { env: {}, on: noop },
        'node:worker_threads': {},
        '../runtime/status-publisher': require('../src/runtime/status-publisher'),
        '../config/config': { CONFIG: {} },
        '../models/store': {
            getAutomation: () => config.automation,
            getConfigSnapshot: () => config,
            applyConfigSnapshot: snapshot => { config = { ...config, ...snapshot }; },
        },
        '../utils/network': {
            getWs: () => socket,
            isConnected: () => connected,
            getGatewayLoad: () => load,
            networkEvents: { on: noop },
        },
        '../utils/low-priority-gate': { isGatewayHealthyForBusiness },
        '../services/autumn-activities': {
            runAutumnAutomation: async options => {
                calls.push(options);
                return { happy: { dailyClaims: 1, shares: 1, milestoneClaims: 1 }, errors: [] };
            },
        },
        '../services/milk-tea': {
            runMilkTeaAutomation: async options => {
                milkCalls.push(options);
                return { actions: [], errors: [] };
            },
        },
        '../v4/account-runtime': { AccountRuntime: class {
            register(spec) { jobs.set(spec.key, spec); }
            on() {}
            start() {}
            setMode() {}
            trigger(key) { triggers.push(key); }
        } },
    };
    const filename = path.join(__dirname, '../src/core/worker.js');
    const context = vm.createContext({
        exports: {}, Buffer, console, Date,
        require: name => mocks[name] || defaults,
    });
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    vm.runInContext('loginReady = true; startV4Runtime();', context);
    return {
        jobs, triggers, calls, milkCalls,
        async apply(enabled) {
            context.snapshot = { automation: { autumn_happy_auto_analyze_claim: enabled } };
            vm.runInContext('applyRuntimeConfig(snapshot);', context);
        },
        applyMilk(value) {
            context.snapshot = { automation: { milk_tea_automation: value } };
            vm.runInContext('applyRuntimeConfig(snapshot);', context);
        },
        reconnect() { socket = {}; },
        immersive() { vm.runInContext('isImmersiveFarmingRunning = () => true;', context); },
        disconnect() { connected = false; },
        stall() { load = { ...load, oldestPendingAgeMs: 6000, lastInboundAgeMs: 40000 }; },
    };
}

test('retired milk-tea activity never registers or triggers automatic jobs, including with legacy switches', async () => {
    const h = workerHarness();
    await h.apply(true);
    h.applyMilk({ manage: true, work: true, craft: { enabled: true }, exchange: { enabled: true } });
    assert.equal(h.jobs.has('milk-tea-auto'), false);
    assert.equal(h.jobs.has('milk-tea-happy-auto'), false);
    assert.equal(h.triggers.some(key => key.startsWith('milk-tea')), false);
    assert.equal(h.calls.length, 0);
    assert.equal(h.milkCalls.length, 0);
    assert.ok(h.jobs.has('own-farm'));
    assert.ok(h.jobs.has('ranch-routine'));
});