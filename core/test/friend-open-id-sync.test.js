'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    createFriendOpenIdSync,
    getUnambiguousMappingsForGids,
    needsInitialMappingBootstrap,
} = require('../src/services/friend-open-id-sync');

function createFakeTypes(replyFactory) {
    const requestType = {
        create: value => value,
        encode: value => ({ finish: () => Buffer.from(JSON.stringify(value)) }),
    };
    return {
        SyncAllFriendsRequest: requestType,
        RanchSyncAllRequest: requestType,
        SyncAllFriendsReply: {
            decode: body => replyFactory(JSON.parse(Buffer.from(body).toString('utf8'))),
        },
    };
}

function makeCacheFile(t, name) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-open-id-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return path.join(dir, `${name}.json`);
}

test('GID import reuses only unambiguous open-id mappings from other accounts', (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-open-id-mapping-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const writeCache = (accountId, friends) => fs.writeFileSync(
        path.join(directory, `${accountId}.json`),
        JSON.stringify({ accountId, friends }),
    );

    writeCache('current', [
        { gid: 1001, open_id: 'CURRENT-ONLY' },
        { gid: 1004, open_id: 'CONFLICT-A' },
    ]);
    writeCache('account-a', [
        { gid: 1001, open_id: 'OPEN-A' },
        { gid: 1002, open_id: 'OPEN-B' },
        { gid: 1003, open_id: 'OPEN-C' },
        { gid: 1004, open_id: 'CONFLICT-A' },
        { gid: 1005, open_id: 'DUPLICATE-OPEN' },
    ]);
    writeCache('account-b', [
        { gid: 1002, open_id: 'OPEN-B' },
        { gid: 1003, open_id: 'DIFFERENT-C' },
        { gid: 1004, open_id: 'CONFLICT-B' },
        { gid: 1006, open_id: 'DUPLICATE-OPEN' },
    ]);

    assert.deepEqual(getUnambiguousMappingsForGids(
        [1001, 1002, 1003, 1004, 1005, 1006],
        { directory, accountId: 'current' },
    ), [
        { gid: 1001, open_id: 'OPEN-A' },
        { gid: 1002, open_id: 'OPEN-B' },
    ]);
});

test('friend open-id mappings persist per account without rewriting settings', (t) => {
    const cacheFile = makeCacheFile(t, 'account-a');
    const first = createFriendOpenIdSync({ accountId: 'account-a', cacheFile });

    const result = first.recordFriends([
        { gid: 1001, open_id: 'OPEN-A' },
        { gid: 1002, openId: 'OPEN-B' },
        { gid: 0, open_id: 'INVALID' },
    ]);
    assert.deepEqual(result, { added: 2, updated: 0, total: 2, changed: true });

    const restored = createFriendOpenIdSync({ accountId: 'account-a', cacheFile });
    assert.deepEqual(restored.getMappings([1002, 1001, 9999]), [
        { gid: 1002, openId: 'OPEN-B' },
        { gid: 1001, openId: 'OPEN-A' },
    ]);
});

test('immersive SyncAll hydrates only missing visitor gids and sends one full request', async (t) => {
    const cacheFile = makeCacheFile(t, 'visitor-hydration');
    const sentRequests = [];
    const hydratedGids = [];
    const types = createFakeTypes(request => ({
        game_friends: request.open_ids.map((openId, index) => ({
            gid: index + 1001,
            open_id: openId,
            plant: {},
        })),
    }));
    const sync = createFriendOpenIdSync({
        accountId: 'visitor-hydration',
        cacheFile,
        types,
        sendMsgAsync: async (service, method, body, timeoutMs, requestOptions) => {
            sentRequests.push({
                service,
                method,
                timeoutMs,
                requestOptions,
                request: JSON.parse(Buffer.from(body).toString('utf8')),
            });
            return { body };
        },
    });
    sync.recordFriends([{ gid: 1001, open_id: 'OPEN-A' }]);

    const result = await sync.fetchSummaries({
        knownGids: [1001, 1002],
        hydrateMissing: async (gids) => {
            hydratedGids.push(...gids);
            return [{ gid: 1002, open_id: 'OPEN-B' }];
        },
    });

    assert.equal(result.status, 'success');
    assert.deepEqual(hydratedGids, [1002]);
    assert.equal(sentRequests.length, 1);
    assert.deepEqual(sentRequests[0].request.open_ids, ['OPEN-A', 'OPEN-B']);
    assert.equal(sentRequests[0].service, 'gamepb.friendpb.FriendService');
    assert.equal(sentRequests[0].method, 'SyncAll');
    assert.equal(sentRequests[0].timeoutMs, 3000);
    assert.deepEqual(sentRequests[0].requestOptions, { skipGlobalReconnect: true });
});

test('SyncAll supports a longer per-request timeout without changing other callers', async (t) => {
    const cacheFile = makeCacheFile(t, 'wx-ranch-timeout');
    let timeoutMs = 0;
    let sentRequest;
    const sync = createFriendOpenIdSync({
        accountId: 'wx-ranch-timeout',
        cacheFile,
        types: createFakeTypes(request => ({
            game_friends: [{ gid: 1001, open_id: request.open_ids[0] }],
        })),
        sendMsgAsync: async (_service, _method, body, timeout) => {
            timeoutMs = timeout;
            sentRequest = JSON.parse(Buffer.from(body).toString('utf8'));
            return { body };
        },
    });
    sync.recordFriends([{ gid: 1001, open_id: 'WX-A' }]);

    const result = await sync.fetchSummaries({
        knownGids: [1001],
        globalSceneId: 2,
        requestTimeoutMs: 10000,
    });

    assert.equal(result.status, 'success');
    assert.equal(timeoutMs, 10000);
    assert.equal(sentRequest.sync_flag, undefined);
    assert.equal(sentRequest.global_scene_id, 2);
});

test('ranch-scoped SyncAll splits more than 450 friends and merges every confirmed reply', async (t) => {
    const cacheFile = makeCacheFile(t, 'wx-ranch-batched-sync');
    const knownGids = Array.from({ length: 511 }, (_, index) => 1001 + index);
    const requestSizes = [];
    const sync = createFriendOpenIdSync({
        accountId: 'wx-ranch-batched-sync',
        cacheFile,
        now: () => 0,
        delay: async () => {},
        minRequestIntervalMs: 1000,
        types: createFakeTypes(request => ({
            game_friends: request.open_ids.map(openId => {
                const gid = Number(openId.slice(3));
                return { gid, open_id: openId, big_farm_status: { can_help: true } };
            }),
        })),
        sendMsgAsync: async (_service, _method, body, timeoutMs) => {
            const request = JSON.parse(Buffer.from(body).toString('utf8'));
            requestSizes.push({ count: request.open_ids.length, timeoutMs, globalSceneId: request.global_scene_id });
            return { body };
        },
    });
    sync.recordFriends(knownGids.map(gid => ({ gid, open_id: `WX-${gid}` })));

    const result = await sync.fetchSummaries({
        knownGids,
        globalSceneId: 2,
        requestTimeoutMs: 10000,
        maxOpenIdsPerRequest: 450,
        requireComplete: true,
        allowPartialMappings: true,
    });

    assert.equal(result.status, 'success');
    assert.equal(result.requested, 511);
    assert.equal(result.returned, 511);
    assert.equal(result.completedRequests, 2);
    assert.deepEqual(requestSizes, [
        { count: 450, timeoutMs: 10000, globalSceneId: 2 },
        { count: 61, timeoutMs: 10000, globalSceneId: 2 },
    ]);
});

test('SyncAll adaptively splits parameter-rejected batches and merges confirmed replies', async t => {
    const cacheFile = makeCacheFile(t, 'adaptive-syncall-split');
    const requests = [];
    const sync = createFriendOpenIdSync({
        accountId: 'adaptive-syncall-split',
        cacheFile,
        now: () => 0,
        delay: async () => {},
        types: createFakeTypes(request => ({
            game_friends: request.open_ids.map(openId => ({
                gid: Number(openId.slice(5)),
                open_id: openId,
                big_farm_status: { can_help: true },
            })),
        })),
        sendMsgAsync: async (_service, _method, body) => {
            const request = JSON.parse(Buffer.from(body).toString('utf8'));
            requests.push(request.open_ids);
            if (request.open_ids.length > 2) {
                throw Object.assign(new Error('SyncAll 错误: code=1000020 请求参数错误'), { code: 1000020 });
            }
            return { body };
        },
    });
    const knownGids = [1001, 1002, 1003, 1004];
    sync.recordFriends(knownGids.map(gid => ({ gid, open_id: `OPEN-${gid}` })));

    const result = await sync.fetchSummaries({
        knownGids,
        globalSceneId: 2,
        maxOpenIdsPerRequest: 100,
        requireComplete: true,
        allowPartialMappings: true,
    });

    assert.equal(result.status, 'success');
    assert.equal(result.returned, 4);
    assert.equal(result.completedRequests, 3);
    assert.deepEqual(requests.map(batch => batch.length), [4, 2, 2]);
});

test('SyncAll isolates a single rejected open id and retries remaining friends without it', async t => {
    const cacheFile = makeCacheFile(t, 'adaptive-syncall-rejected-open-id');
    const requests = [];
    const sync = createFriendOpenIdSync({
        accountId: 'adaptive-syncall-rejected-open-id',
        cacheFile,
        now: () => 10_000,
        delay: async () => {},
        types: createFakeTypes(request => ({
            game_friends: request.open_ids.map(openId => ({
                gid: Number(openId.slice(5)),
                open_id: openId,
                big_farm_status: { can_steal: true },
            })),
        })),
        sendMsgAsync: async (_service, _method, body) => {
            const request = JSON.parse(Buffer.from(body).toString('utf8'));
            requests.push(request.open_ids);
            if (request.open_ids.includes('OPEN-BAD')) {
                throw Object.assign(new Error('SyncAll 错误: code=1000020 请求参数错误'), { code: 1000020 });
            }
            return { body };
        },
    });
    const friends = [
        { gid: 1001, open_id: 'OPEN-1001' },
        { gid: 1002, open_id: 'OPEN-BAD' },
        { gid: 1003, open_id: 'OPEN-1003' },
        { gid: 1004, open_id: 'OPEN-1004' },
    ];
    sync.recordFriends(friends);

    const partial = await sync.fetchSummaries({
        knownGids: friends.map(friend => friend.gid),
        globalSceneId: 2,
        maxOpenIdsPerRequest: 100,
        requireComplete: true,
        allowPartialMappings: true,
    });

    assert.equal(partial.status, 'incomplete');
    assert.deepEqual(partial.rejectedGids, [1002]);
    assert.equal(partial.returned, 3);
    const requestCountBeforeRetry = requests.length;

    sync.recordFriends(friends);
    const recovered = await sync.fetchSummaries({
        knownGids: friends.map(friend => friend.gid),
        globalSceneId: 2,
        maxOpenIdsPerRequest: 100,
        requireComplete: true,
        allowPartialMappings: true,
    });

    assert.equal(recovered.status, 'success');
    assert.equal(recovered.requested, 3);
    assert.equal(recovered.returned, 3);
    assert.ok(requests.slice(requestCountBeforeRetry).every(batch => !batch.includes('OPEN-BAD')));
});

test('SyncAll stops probing when parameter errors look systemic', async t => {
    const cacheFile = makeCacheFile(t, 'syncall-systemic-parameter-error');
    const requests = [];
    const sync = createFriendOpenIdSync({
        accountId: 'syncall-systemic-parameter-error',
        cacheFile,
        now: () => 10_000,
        delay: async () => {},
        types: createFakeTypes(() => ({ game_friends: [] })),
        sendMsgAsync: async (_service, _method, body) => {
            requests.push(JSON.parse(Buffer.from(body).toString('utf8')).open_ids);
            throw Object.assign(new Error('SyncAll 错误: code=1000020 请求参数错误'), { code: 1000020 });
        },
    });
    const knownGids = Array.from({ length: 20 }, (_, index) => 1001 + index);
    sync.recordFriends(knownGids.map(gid => ({ gid, open_id: `OPEN-${gid}` })));

    const result = await sync.fetchSummaries({
        knownGids,
        globalSceneId: 2,
        maxOpenIdsPerRequest: 100,
        requireComplete: true,
        allowPartialMappings: true,
    });

    assert.equal(result.status, 'failed');
    assert.equal(result.error.code, 1000020);
    assert.ok(requests.length < 10);
    assert.equal(sync.snapshot().unresolved, 0);
});

test('ranch SyncAll excludes GID-only hydration rows from patrol and backs off another lookup', async t => {
    const sent = [];
    let hydrationCalls = 0;
    const cacheFile = makeCacheFile(t, 'ranch-scene-sync');
    const sync = createFriendOpenIdSync({
        accountId: 'ranch-scene-sync',
        cacheFile,
        types: createFakeTypes(request => ({
            game_friends: request.open_ids.map((openId, index) => ({
                gid: 1001 + index,
                open_id: openId,
                big_farm_status: { can_steal: index === 1, steal_lot_count: index === 1 ? 2 : 0 },
            })),
        })),
        sendMsgAsync: async (_service, method, body) => {
            sent.push({ method, request: JSON.parse(Buffer.from(body).toString('utf8')) });
            return { body };
        },
        delay: async () => {},
    });
    sync.recordFriends(Array.from({ length: 9 }, (_, index) => ({
        gid: 1001 + index,
        open_id: `OPEN-${index + 1}`,
    })));

    const result = await sync.fetchSummaries({
        knownGids: Array.from({ length: 10 }, (_, index) => 1001 + index),
        globalSceneId: 2,
        requireComplete: true,
        allowPartialMappings: true,
        hydrateMissing: async gids => {
            hydrationCalls++;
            assert.deepEqual(gids, [1010]);
            return [{ gid: 1010, name: 'GID-only friend' }];
        },
    });
    assert.equal(result.status, 'success');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].method, 'SyncAll');
    assert.deepEqual(sent[0].request, {
        open_ids: Array.from({ length: 9 }, (_, index) => `OPEN-${index + 1}`),
        global_scene_id: 2,
    });
    assert.equal(result.friends[0].big_farm_status.can_steal, false);
    assert.equal(result.friends.some(friend => friend.gid === 1010), false);
    assert.equal(hydrationCalls, 1);

    const retry = await sync.fetchSummaries({
        knownGids: Array.from({ length: 10 }, (_, index) => 1001 + index),
        globalSceneId: 2,
        requireComplete: true,
        allowPartialMappings: true,
        hydrateMissing: async () => { hydrationCalls++; return []; },
    });
    assert.equal(retry.status, 'success');
    assert.equal(retry.friends.some(friend => friend.gid === 1010), false);
    assert.equal(hydrationCalls, 1);
});

test('ranch SyncAll rejects a partial response instead of treating it as a complete friend snapshot', async t => {
    const cacheFile = makeCacheFile(t, 'ranch-partial-sync');
    const sync = createFriendOpenIdSync({
        accountId: 'ranch-partial-sync',
        cacheFile,
        types: createFakeTypes(request => ({
            game_friends: [{ gid: 1001, open_id: request.open_ids[0], big_farm_status: { can_help: true } }],
        })),
        sendMsgAsync: async (_service, _method, body) => ({ body }),
    });
    sync.recordFriends([{ gid: 1001, open_id: 'OPEN-A' }, { gid: 1002, open_id: 'OPEN-B' }]);

    const result = await sync.fetchSummaries({
        knownGids: [1001, 1002],
        globalSceneId: 2,
        requireComplete: true,
    });
    assert.equal(result.status, 'incomplete');
    assert.equal(result.requested, 2);
    assert.equal(result.returned, 1);
});

test('large ranch list sends one SyncAll and retains only matched, unambiguous rows in a partial reply', async t => {
    const cacheFile = makeCacheFile(t, 'ranch-large-batched-sync');
    const sent = [];
    const count = 479;
    const gidsByOpenId = new Map(Array.from({ length: count }, (_, index) => [
        `OPEN-${index + 1}`,
        1001 + index,
    ]));
    const sync = createFriendOpenIdSync({
        accountId: 'ranch-large-batched-sync',
        cacheFile,
        delay: async () => {},
        types: createFakeTypes(request => ({
            game_friends: [...request.open_ids.slice(0, 447).map(openId => ({
                gid: gidsByOpenId.get(openId),
                open_id: openId,
                big_farm_status: { can_help: true },
            })), { gid: 1002, open_id: 'CONFLICT' }, { gid: 1003, open_id: 'OTHER-OPEN-ID' },
            { gid: 1001, open_id: 'OPEN-1' },
            { gid: 9999, open_id: 'OUTSIDE' }, { gid: 0 }],
        })),
        sendMsgAsync: async (_service, method, body) => {
            const request = JSON.parse(Buffer.from(body).toString('utf8'));
            sent.push({ method, request });
            return { body };
        },
    });
    sync.recordFriends(Array.from({ length: count }, (_, index) => ({
        gid: 1001 + index,
        open_id: `OPEN-${index + 1}`,
    })));

    const result = await sync.fetchSummaries({
        knownGids: Array.from({ length: count }, (_, index) => 1001 + index),
        globalSceneId: 2,
        requireComplete: true,
    });

    assert.equal(result.status, 'incomplete');
    assert.equal(result.requested, count);
    assert.equal(result.returned, 445);
    assert.equal(result.friends.length, 445);
    assert.equal(result.friends.some(row => [1002, 1003, 9999, 0].includes(row.gid)), false);
    assert.deepEqual(sync.getMappings([1002, 9999]), [{ gid: 1002, openId: 'OPEN-2' }]);
    assert.deepEqual(sent.map(item => item.request.open_ids.length), [479]);
    assert.ok(sent.every(item => item.method === 'SyncAll' && item.request.global_scene_id === 2));
});

test('ranch-scoped SyncAll cooldown does not suppress the farm friend summary', async t => {
    const cacheFile = makeCacheFile(t, 'scene-scoped-sync-cooldown');
    let calls = 0;
    const sync = createFriendOpenIdSync({
        accountId: 'scene-scoped-sync-cooldown',
        cacheFile,
        delay: async () => {},
        types: createFakeTypes(request => ({
            game_friends: calls === 1
                ? [{ gid: 1001, open_id: request.open_ids[0], big_farm_status: { can_help: true } }]
                : request.open_ids.map((openId, index) => ({ gid: 1001 + index, open_id: openId, plant: {} })),
        })),
        sendMsgAsync: async (_service, _method, body) => {
            calls++;
            return { body };
        },
    });
    sync.recordFriends([
        { gid: 1001, open_id: 'OPEN-A' },
        { gid: 1002, open_id: 'OPEN-B' },
    ]);

    const ranchResult = await sync.fetchSummaries({
        knownGids: [1001, 1002],
        globalSceneId: 2,
        requireComplete: true,
    });
    assert.equal(ranchResult.status, 'incomplete');

    const farmResult = await sync.fetchSummaries({ knownGids: [1001, 1002] });
    assert.equal(farmResult.status, 'success');
    assert.equal(farmResult.returned, 2);
    assert.equal(calls, 2);
});

test('loaded friend protobuf supports ranch-scoped SyncAll and ranch summary flags', async () => {
    const { loadProto, types } = require('../src/utils/proto');
    await loadProto();
    const farmRequest = types.SyncAllFriendsRequest.decode(types.SyncAllFriendsRequest.encode({
        open_ids: ['OPEN-A'],
        sync_flag: 1,
    }).finish());
    assert.equal(farmRequest.sync_flag, 1);
    const ranchBytes = types.RanchSyncAllRequest.encode({
        open_ids: ['OPEN-A'],
        global_scene_id: 2,
    }).finish();
    assert.equal(Buffer.from(ranchBytes).toString('hex'), '12064f50454e2d411802');
    const ranchRequest = types.RanchSyncAllRequest.decode(ranchBytes);
    assert.equal(ranchRequest.global_scene_id, 2);
    const reply = types.SyncAllFriendsReply.decode(types.SyncAllFriendsReply.encode({
        game_friends: [{
            gid: '1001',
            big_farm_status: { can_steal: true, can_midwife: false, can_help: true, steal_lot_count: 2, help_count: 1 },
        }],
    }).finish());
    assert.equal(reply.game_friends[0].big_farm_status.can_steal, true);
    assert.equal(reply.game_friends[0].big_farm_status.steal_lot_count, 2);
    assert.equal(reply.game_friends[0].big_farm_status.help_count, 1);
});

test('immersive SyncAll starts at least one second apart', async (t) => {
    const cacheFile = makeCacheFile(t, 'request-spacing');
    let clock = 10_000;
    const delays = [];
    const requestTimes = [];
    const types = createFakeTypes(request => ({
        game_friends: [{ gid: 1001, open_id: request.open_ids[0], plant: {} }],
    }));
    const sync = createFriendOpenIdSync({
        accountId: 'request-spacing',
        cacheFile,
        types,
        now: () => clock,
        delay: async (ms) => {
            delays.push(ms);
            clock += ms;
        },
        sendMsgAsync: async (_service, _method, body) => {
            requestTimes.push(clock);
            return { body };
        },
    });
    sync.recordFriends([{ gid: 1001, open_id: 'OPEN-A' }]);

    assert.equal((await sync.fetchSummaries({ knownGids: [1001] })).status, 'success');
    clock += 250;
    assert.equal((await sync.fetchSummaries({ knownGids: [1001] })).status, 'success');

    assert.deepEqual(requestTimes, [10_000, 11_000]);
    assert.deepEqual(delays, [750]);
});

test('incomplete SyncAll response is rejected instead of being used for farming', async (t) => {
    const cacheFile = makeCacheFile(t, 'incomplete');
    const types = createFakeTypes(() => ({
        game_friends: [{ gid: 1001, open_id: 'OPEN-1', plant: {} }],
    }));
    const sync = createFriendOpenIdSync({
        accountId: 'incomplete',
        cacheFile,
        types,
        sendMsgAsync: async (_service, _method, body) => ({ body }),
    });
    sync.recordFriends(Array.from({ length: 10 }, (_, index) => ({
        gid: 1001 + index,
        open_id: `OPEN-${index + 1}`,
    })));

    const result = await sync.fetchSummaries({
        knownGids: Array.from({ length: 10 }, (_, index) => 1001 + index),
    });

    assert.equal(result.status, 'incomplete');
    assert.equal(result.requested, 10);
    assert.equal(result.returned, 1);
    assert.equal(result.cooldownMs, 2000);
});

test('only missing initial mappings may use the legacy bootstrap scan', () => {
    assert.equal(needsInitialMappingBootstrap({ status: 'not_ready', reason: 'mapping_incomplete' }), true);
    assert.equal(needsInitialMappingBootstrap({ status: 'not_ready', reason: 'mapping_coverage_low' }), true);
    assert.equal(needsInitialMappingBootstrap({ status: 'failed', reason: 'request_failed' }), false);
    assert.equal(needsInitialMappingBootstrap({ status: 'incomplete', reason: 'response_incomplete' }), false);
    assert.equal(needsInitialMappingBootstrap({ status: 'cooldown', reason: 'failure_cooldown' }), false);
    assert.equal(needsInitialMappingBootstrap({ status: 'not_ready', reason: 'mapping_hydration_failed' }), false);
});

test('failed SyncAll cools down locally without repeated sends and recovers on a complete reply', async t => {
    let clock = 10_000;
    let fail = true;
    let calls = 0;
    const sync = createFriendOpenIdSync({
        accountId: 'timeout-recovery',
        cacheFile: makeCacheFile(t, 'timeout-recovery'),
        now: () => clock,
        types: createFakeTypes(request => ({
            game_friends: [{ gid: 1001, open_id: request.open_ids[0], plant: {} }],
        })),
        sendMsgAsync: async (_service, _method, body) => {
            calls++;
            if (fail) throw new Error('请求超时: SyncAll');
            return { body };
        },
    });
    sync.recordFriends([{ gid: 1001, open_id: 'OPEN-A' }]);
    const failed = await sync.fetchSummaries({ knownGids: [1001] });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.reason, 'request_failed');
    assert.equal((await sync.fetchSummaries({ knownGids: [1001] })).status, 'cooldown');
    assert.equal(calls, 1);
    clock += failed.cooldownMs;
    fail = false;
    assert.equal((await sync.fetchSummaries({ knownGids: [1001] })).status, 'success');
    clock += 1000;
    assert.equal((await sync.fetchSummaries({ knownGids: [1001] })).status, 'success');
    assert.equal(calls, 3);
});

test('legacy default cache migrates only mappings belonging to the current account', async (t) => {
    const accountFile = makeCacheFile(t, 'account-5');
    const legacyFile = path.join(path.dirname(accountFile), 'default.json');
    const legacy = createFriendOpenIdSync({ accountId: '', cacheFile: legacyFile });
    legacy.recordFriends([
        { gid: 1001, open_id: 'OPEN-A' },
        { gid: 1002, open_id: 'OPEN-B' },
        { gid: 9001, open_id: 'OTHER-ACCOUNT' },
    ]);

    const types = createFakeTypes(request => ({
        game_friends: request.open_ids.map((openId, index) => ({
            gid: 1001 + index,
            open_id: openId,
            plant: {},
        })),
    }));
    const account = createFriendOpenIdSync({
        accountId: '5',
        cacheFile: accountFile,
        legacyCacheFile: legacyFile,
        types,
        sendMsgAsync: async (_service, _method, body) => ({ body }),
    });

    const result = await account.fetchSummaries({ knownGids: [1001, 1002] });
    assert.equal(result.status, 'success');
    assert.equal(fs.existsSync(accountFile), true);

    const restored = createFriendOpenIdSync({ accountId: '5', cacheFile: accountFile });
    assert.deepEqual(restored.getMappings([1001, 1002, 9001]), [
        { gid: 1001, openId: 'OPEN-A' },
        { gid: 1002, openId: 'OPEN-B' },
    ]);
});

test('worker account id is initialized before account-scoped services load', () => {
    const workerSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'worker.js'), 'utf8');
    const accountInitAt = workerSource.indexOf('process.env.FARM_ACCOUNT_ID = String(workerData.accountId)');
    const friendServiceLoadAt = workerSource.indexOf("require('../services/friend')");

    assert.ok(accountInitAt >= 0);
    assert.ok(friendServiceLoadAt >= 0);
    assert.ok(accountInitAt < friendServiceLoadAt);
});
