const test = require('node:test');
const assert = require('node:assert/strict');

const store = require('../src/models/store');

test('fast farming uses no extra delay and a continuous 250ms scan interval', () => {
    const config = store.getDefaultAccountConfig().fastFarming;
    assert.equal(config.mode, 'fast');
    assert.equal(config.friendDelayMinMs, 0);
    assert.equal(config.friendDelayMaxMs, 0);
    assert.equal(config.idleScanMinSec, 0.25);
    assert.equal(config.idleScanMaxSec, 0.25);
});

test('custom fast-farming speed fields are ignored', () => {
    store.applyConfigSnapshot({
        fastFarming: {
            enabled: true,
            periods: [],
            friendDelayMinMs: 80,
            friendDelayMaxMs: 20,
            idleScanMinSec: 8,
            idleScanMaxSec: 15,
        },
    }, { persist: false, accountId: 'test-fast-config-order' });

    const config = store.getConfigSnapshot('test-fast-config-order').fastFarming;
    assert.equal(config.friendDelayMinMs, 0);
    assert.equal(config.friendDelayMaxMs, 0);
    assert.equal(config.idleScanMinSec, 0.25);
    assert.equal(config.idleScanMaxSec, 0.25);
});
