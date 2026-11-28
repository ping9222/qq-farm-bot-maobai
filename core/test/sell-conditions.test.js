'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { parseSellConditions, isSellConditionSatisfied } = require('../src/config/sell-conditions');

test('sell condition parser supports multiple server conditions', () => {
    assert.deepEqual(parseSellConditions('活动结束后:123;道具过期后:1'), [
        { type: '活动结束后', value: '123' },
        { type: '道具过期后', value: '1' },
    ]);
});

test('activity sale conditions fail closed until server windows are loaded', () => {
    assert.equal(isSellConditionSatisfied('活动结束后:123', {
        nowSec: 200,
        activityWindows: new Map(),
        activityWindowsLoaded: false,
    }), false);
});

test('activity sale conditions follow the server activity time window', () => {
    const activityWindows = new Map([['123', { id: '123', beginTime: 100, endTime: 200 }]]);
    assert.equal(isSellConditionSatisfied('活动结束后:123', {
        nowSec: 150,
        activityWindows,
        activityWindowsLoaded: true,
    }), false);
    assert.equal(isSellConditionSatisfied('活动结束后:123', {
        nowSec: 201,
        activityWindows,
        activityWindowsLoaded: true,
    }), true);
});

test('item expiry conditions require the concrete bag stack to be expired', () => {
    assert.equal(isSellConditionSatisfied('道具过期后:1', { nowSec: 200, expireTime: 201 }), false);
    assert.equal(isSellConditionSatisfied('道具过期后:1', { nowSec: 200, expireTime: 200 }), true);
});
