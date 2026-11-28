'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const coreRoot = path.resolve(__dirname, '..');

test('production worker uses V4 as its only automation runtime', () => {
    const worker = fs.readFileSync(path.join(coreRoot, 'src/core/worker.js'), 'utf8');
    assert.match(worker, /new AccountRuntime/);
    assert.doesNotMatch(worker, /V3Engine|v3Engine|startV3Engine|fullStats\.v3/);
    assert.doesNotMatch(worker, /workerScheduler\.setIntervalTask/);
});

test('multi-account startup is staggered to avoid a SQLite write stampede', () => {
    const runtime = fs.readFileSync(path.join(coreRoot, 'src/runtime/runtime-engine.js'), 'utf8');
    assert.match(runtime, /ACCOUNT_START_STAGGER_MS = 750/);
    assert.match(runtime, /index \* ACCOUNT_START_STAGGER_MS/);
    assert.match(runtime, /pendingAccountStarts\.add\(timer\)/);
    assert.match(runtime, /for \(const timer of pendingAccountStarts\) clearTimeout\(timer\)/);
});

test('V3 runtime implementation is removed from the production tree', () => {
    assert.equal(fs.existsSync(path.join(coreRoot, 'src/v3/engine.js')), false);
    assert.equal(fs.existsSync(path.join(coreRoot, 'src/v3/land-state-store.js')), false);
});

test('task center consumes V4 status only', () => {
    const taskCenter = fs.readFileSync(path.join(coreRoot, '../web/src/views/TaskCenter.vue'), 'utf8');
    assert.match(taskCenter, /status\.value\?\.v4/);
    assert.doesNotMatch(taskCenter, /status\.value\?\.v3/);
});

test('V4 mystery shop detection runs independently from auto-buy and publishes notice state', () => {
    const worker = fs.readFileSync(path.join(coreRoot, 'src/core/worker.js'), 'utf8');
    assert.match(worker, /key: 'mystery-shop-check'/);
    assert.match(worker, /enabled: \(\) => loginReady && !isImmersiveFarmingRunning\(\)/);
    assert.match(worker, /fullStats\.mysteryShop = mysteryShopState/);
    assert.doesNotMatch(worker, /key: 'mystery-shop-auto-buy'/);
});
