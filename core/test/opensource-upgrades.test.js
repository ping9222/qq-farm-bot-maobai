'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { resolveActivityGameplayWithContext } = require('../src/services/activity-gameplay-registry');
const { _test: interactionTest } = require('../src/services/friend-interaction-items');
const { ProtocolGateway } = require('../src/v4/protocol-gateway');

test('动态活动上下文只注册服务端提供的活动 ID', () => {
    assert.equal(
        resolveActivityGameplayWithContext({ weather: { groupId: '2026092900' } }, '2026092900').detailTarget,
        'weather',
    );
    assert.equal(resolveActivityGameplayWithContext({ weather: { groupId: 'invalid' } }, 'invalid').detailTarget, null);
});

test('互动道具校验限制活动白名单和批量土地数量', () => {
    assert.equal(interactionTest.normalizeItemId('5004'), 5004);
    assert.deepEqual(interactionTest.normalizeLandIds(['3', 1, 3]), [1, 3]);
    assert.throws(() => interactionTest.normalizeLandIds(Array.from({ length: 49 }, (_, index) => index + 1)), /最多选择/);
    assert.equal(interactionTest.FRIEND_LAND_ITEM_IDS.has(5004), true);
    assert.equal(interactionTest.SELF_LAND_ITEM_IDS.has(5004), false);
});

test('请求班次保留足够的批量好友队列并记录分类快照', async () => {
    const gateway = new ProtocolGateway({
        sender: async (_service, method) => ({ body: Buffer.from(method) }),
    });
    const results = await Promise.all(Array.from({ length: 80 }, (_, index) => gateway.request(
        'friend', `Op${index}`, Buffer.alloc(0), 1000, { requestClass: 'friend' },
    )));
    assert.equal(results.length, 80);
    assert.equal(gateway.snapshot().requestClasses.friend.queued, 0);
});
