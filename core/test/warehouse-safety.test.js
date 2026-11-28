'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { getEffectiveSellInfo, getItemById } = require('../src/config/gameConfig');
const { isItemLocked, _test } = require('../src/services/warehouse');

test('automatic sell metadata blocks unconfirmed activity-only items', () => {
    const activityCurrency = getItemById(1040);
    assert.equal(activityCurrency.sell_cond, '活动结束后:2026090902');
    assert.equal(getEffectiveSellInfo(activityCurrency).sellable, false);
});

test('automatic fruit selling preserves ranch grass and still sells regular fruit', () => {
    const grass = getItemById(7001);
    const radish = getItemById(40002);

    assert.equal(getEffectiveSellInfo(grass).sellable, true);
    assert.equal(_test.shouldAutoSellFruit({ id: 7001, count: 20 }, getEffectiveSellInfo(grass)), false);
    assert.equal(_test.shouldAutoSellFruit({ id: 40002, count: 5 }, getEffectiveSellInfo(radish)), true);
});

test('expired activity items become sellable only after the server activity window ends', () => {
    const activityCurrency = getItemById(1040);
    const activeWindows = new Map([['2026090902', {
        id: '2026090902',
        beginTime: 900,
        endTime: 1100,
    }]]);
    assert.equal(getEffectiveSellInfo(activityCurrency, {
        nowSec: 1000,
        activityWindows: activeWindows,
        activityWindowsLoaded: true,
    }).sellable, false);
    assert.deepEqual(getEffectiveSellInfo(activityCurrency, {
        nowSec: 1200,
        activityWindows: activeWindows,
        activityWindowsLoaded: true,
    }).sells, [{ currencyId: 1001, price: 100 }]);
});

test('fertilizer fill recognizes fertilizer items but never uses the containers themselves', () => {
    assert.equal(_test.isFertilizerRelatedItemId(80001), true);
    assert.equal(_test.isFertilizerRelatedItemId(80014), true);
    assert.equal(_test.isFertilizerRelatedItemId(1011), false);
    assert.equal(_test.isFertilizerRelatedItemId(1012), false);
    assert.deepEqual(_test.collectFertilizerUsePayload([
        { id: 80001, count: 2 },
        { id: 80001, count: 3 },
        { id: 1011, count: 3600 },
    ]), [{ id: 80001, count: 5 }]);
});

test('locked inventory aliases are all recognized', () => {
    assert.equal(isItemLocked({ is_locked: true }), true);
    assert.equal(isItemLocked({ isLocked: 1 }), true);
    assert.equal(isItemLocked({ locked: '1' }), true);
    assert.equal(isItemLocked({ is_locked: false }), false);
});
