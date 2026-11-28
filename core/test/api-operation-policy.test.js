'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {
    isClassifiedApiMethod,
    isQueuedAccountMutation,
    requiresLiveAccountSession,
    shouldCancelQueuedBusinessCommand,
    createApiOperationKey,
} = require('../src/v4/api-operation-policy');
const { PriorityCommandBus } = require('../src/v4/command-bus');

test('game-changing panel actions share the account operation queue', () => {
    for (const method of [
        'doFarmOp',
        'doFriendOp',
        'buyMallGoods',
        'buyMysteryShopGoods',
        'claimSolarTerm',
        'operateMilkTeaActivity',
        'deployDog',
        'postMsgBoardReply',
        'operateMugeActivity',
        'claimYishuHuanfuSeeds',
        'shareYishuHuanfuShop',
        'sellYishuHuanfuSweetPotato',
        'claimYishuHuanfuCommission',
        'exchangeYishuHuanfuGoods',
    ]) {
        assert.equal(isQueuedAccountMutation(method), true, method);
        assert.equal(requiresLiveAccountSession(method), true, method);
    }
});

test('read-only requests and local settings changes stay out of the write queue', () => {
    for (const method of [
        'getLands',
        'getDogInfo',
        'getMilkTeaActivity',
        'getActivityCenterOverview',
        'getMugeActivity',
        'getYishuHuanfuActivity',
        'queryYishuHuanfuShop',
        'scanYishuHuanfuFriendShops',
        'queryYishuHuanfuCatalog',
        'queryYishuHuanfuRecords',
        'setAutomation',
    ]) {
        assert.equal(isQueuedAccountMutation(method), false, method);
        assert.equal(requiresLiveAccountSession(method), false, method);
    }
});

test('local friend cache edits serialize when possible without requiring a live game session', () => {
    for (const method of ['clearFriendsCache', 'importFriendRecords']) {
        assert.equal(isQueuedAccountMutation(method), true, method);
        assert.equal(requiresLiveAccountSession(method), false, method);
    }
});

test('operation keys are stable and scoped to the account session', () => {
    const first = createApiOperationKey('buyMallGoods', [1, 2], 'account-a', 5);
    assert.equal(first, createApiOperationKey('buyMallGoods', [1, 2], 'account-a', 5));
    assert.notEqual(first, createApiOperationKey('buyMallGoods', [1, 2], 'account-b', 5));
    assert.notEqual(first, createApiOperationKey('buyMallGoods', [1, 2], 'account-a', 6));
    assert.notEqual(first, createApiOperationKey('buyMallGoods', [1, 3], 'account-a', 5));
});

test('every worker API method is explicitly classified for queue policy', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/core/worker.ts'), 'utf8');
    const methods = [...source.matchAll(/case '([^']+)':/g)].map(match => match[1]);
    assert.ok(methods.length > 0);
    for (const method of methods) {
        assert.equal(isClassifiedApiMethod(method), true, `unclassified worker API method: ${method}`);
    }
});

test('connection changes cancel queued business work but preserve control work', async () => {
    const bus = new PriorityCommandBus({ lanes: { automation: 1 } });
    let releaseBlocker;
    const blockerGate = new Promise(resolve => { releaseBlocker = resolve; });
    const blocker = bus.enqueue({
        lane: 'automation', key: 'active', group: 'farm', execute: () => blockerGate,
    });
    const business = bus.enqueue({
        lane: 'automation', key: 'friend-steal', group: 'friend', execute: async () => true,
    });
    const control = bus.enqueue({
        lane: 'automation', key: 'status-sync', group: 'control', execute: async () => true,
    });

    bus.cancelWhere(shouldCancelQueuedBusinessCommand, 'connection changed');
    await assert.rejects(business, /connection changed/);
    assert.equal(bus.snapshot().lanes.automation.queue.length, 1);
    assert.equal(bus.snapshot().lanes.automation.queue[0].group, 'control');

    releaseBlocker();
    await Promise.all([blocker, control]);
});
