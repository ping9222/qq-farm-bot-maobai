'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function createHarness() {
    const responses = [];
    const operations = [];
    const pending = [];
    const pendingByKey = new Map();
    const noop = () => {};
    const mocks = {
        '../services/automation-lock': require('../src/services/automation-lock'),
        'node:process': { env: { FARM_ACCOUNT_ID: 'account-a' }, on: noop, send: value => responses.push(value) },
        'node:worker_threads': {},
        '../config/config': { CONFIG: {} },
        '../v4/api-operation-policy': require('../src/v4/api-operation-policy'),
        '../services/farm': {
            runFarmOperation: async (...args) => { operations.push(args); return { ok: true }; },
        },
        '../utils/network': {
            isConnected: () => true,
            networkEvents: { on: noop, off: noop },
        },
    };
    const defaults = new Proxy({}, { get: () => noop });
    const context = vm.createContext({ exports: {}, Buffer, console, Date });
    context.require = name => mocks[name] || defaults;
    vm.runInContext(
        fs.readFileSync(path.join(__dirname, '../src/core/worker.js'), 'utf8'),
        context,
        { filename: 'worker.js' },
    );

    const runtime = {
        accountId: 'account-a',
        running: true,
        commands: {
            enqueue(spec) {
                const existing = pendingByKey.get(spec.dedupeKey);
                if (existing) return existing.promise;
                let resolve;
                let reject;
                const promise = new Promise((settle, fail) => {
                    resolve = settle;
                    reject = fail;
                });
                const entry = {
                    spec,
                    promise,
                    async run() {
                        try { resolve(await spec.execute({ signal: { aborted: false } })); }
                        catch (error) { reject(error); }
                        finally { pendingByKey.delete(spec.dedupeKey); }
                    },
                };
                pendingByKey.set(spec.dedupeKey, entry);
                pending.push(entry);
                return promise;
            },
        },
    };
    context.runtimeStub = runtime;
    vm.runInContext(
        'accountRuntime = runtimeStub; isRunning = true; loginReady = true; loginInitializationGeneration = 7;',
        context,
    );

    return { context, pending, responses, operations };
}

test('manual farm writes wait in the account queue while reads stay immediate', async () => {
    const h = createHarness();
    const write = vm.runInContext(
        "handleApiCall({ id: 1, method: 'doFarmOp', args: ['harvest', [1]] })",
        h.context,
    );
    await Promise.resolve();
    assert.equal(h.pending.length, 1);
    assert.equal(h.pending[0].spec.group, 'manual-api');
    assert.equal(h.pending[0].spec.priority, 950);
    assert.equal(h.responses.length, 0);

    await h.pending[0].run();
    await write;
    assert.deepEqual(JSON.parse(JSON.stringify(h.operations)), [['harvest', [1]]]);
    assert.equal(h.responses[0].id, 1);
    assert.equal(h.responses[0].error, null);

    const read = vm.runInContext("handleApiCall({ id: 2, method: 'getLands', args: [] })", h.context);
    await read;
    assert.equal(h.pending.length, 1);
    assert.equal(h.responses[1].id, 2);
});

test('a queued write from an old login generation is rejected before dispatch', async () => {
    const h = createHarness();
    const write = vm.runInContext(
        "handleApiCall({ id: 3, method: 'doFarmOp', args: ['harvest', [2]] })",
        h.context,
    );
    await Promise.resolve();
    vm.runInContext('loginInitializationGeneration += 1;', h.context);
    await h.pending[0].run();
    await write;

    assert.equal(h.operations.length, 0);
    assert.equal(h.responses.length, 1);
    assert.match(h.responses[0].error, /会话已变化/);
});

test('identical concurrent writes share one execution and answer each caller', async () => {
    const h = createHarness();
    const first = vm.runInContext(
        "handleApiCall({ id: 5, method: 'doFarmOp', args: ['harvest', [3]] })",
        h.context,
    );
    const second = vm.runInContext(
        "handleApiCall({ id: 6, method: 'doFarmOp', args: ['harvest', [3]] })",
        h.context,
    );
    await Promise.resolve();
    assert.equal(h.pending.length, 1);

    await h.pending[0].run();
    await Promise.all([first, second]);
    assert.equal(h.operations.length, 1);
    assert.deepEqual(h.responses.map(response => response.id).sort(), [5, 6]);
});

test('session-bound writes are rejected immediately while the account is offline', async () => {
    const h = createHarness();
    vm.runInContext('loginReady = false;', h.context);
    await vm.runInContext(
        "handleApiCall({ id: 4, method: 'buyMallGoods', args: [1, 1] })",
        h.context,
    );

    assert.equal(h.pending.length, 0);
    assert.equal(h.operations.length, 0);
    assert.match(h.responses[0].error, /未就绪/);
});
