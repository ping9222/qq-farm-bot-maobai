const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const cryptoWasm = require('../src/utils/crypto-wasm');
const { sendAntiData, startAceRuntime, stopAceRuntime } = require('../src/services/ace');
const { getSchedulerRegistrySnapshot } = require('../src/services/scheduler');

test('fatal TSDK errors are classified without enabling in-worker runtime recovery', () => {
    assert.equal(cryptoWasm.isFatalRuntimeError(new Error('memory access out of bounds')), true);
    assert.equal(cryptoWasm.isFatalRuntimeError(new Error('TSDK aborted')), true);
    assert.equal(cryptoWasm.isFatalRuntimeError(new Error('request timeout')), false);
    assert.equal('createRuntimeManagerForTests' in cryptoWasm, false);
    assert.equal('replaceRuntimeManagerForTests' in cryptoWasm, false);
});

test('ACE stops every scheduled task after a fatal TSDK runtime error', async (t) => {
    const originalGetDataToServer = cryptoWasm.getDataToServer;
    cryptoWasm.getDataToServer = () => {
        throw new Error('memory access out of bounds');
    };
    t.after(() => {
        stopAceRuntime(false);
        cryptoWasm.getDataToServer = originalGetDataToServer;
    });

    startAceRuntime(async () => ({ body: Buffer.alloc(0) }));
    assert.equal(getSchedulerRegistrySnapshot('ace').schedulers[0].taskCount, 5);
    await sendAntiData();
    assert.equal(getSchedulerRegistrySnapshot('ace').schedulers[0].taskCount, 0);
});

test('WebSocket login catches TSDK initialization errors before they escape the worker', () => {
    const networkSource = fs.readFileSync(path.join(__dirname, '../src/utils/network.js'), 'utf8');
    assert.match(networkSource, /try\s*\{\s*await sendLogin\(onLoginSuccess\)/);
    assert.match(networkSource, /terminateSession\('login_init_failed'/);
    assert.match(networkSource, /登录初始化失败，本次连接已停止/);
});
