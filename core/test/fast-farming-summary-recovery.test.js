'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWithMocks } = require('./helpers/session-harness');

for (const mode of ['fast', 'immersive']) {
    test(`${mode}: an empty targeted guard-dog read recovers through a current farm summary`, async () => {
        let now = 1_800_000_000_000;
        let available = true;
        const calls = [], visits = [], farmed = [], messages = [];
        const dogs = { 2: { dogId: 90021, dogChecked: true } };
        const service = loadWithMocks('services/friend.js', {
            '../config/config': { CONFIG: { platform: 'qq' } },
            '../models/store': {
                getConfigSnapshot: () => ({ fastFarming: { enabled: true, mode } }),
                isAutomationOn: key => key === 'friend_help_exp_limit',
                getFriendQuietHours: () => ({}), getFriendBlacklist: () => [],
                getKnownFriendGids: () => [2, 3], getKnownFriendGidSyncCooldownSec: () => 600,
            },
            '../utils/utils': {
                toNum: value => Number(value) || 0, toLong: Number, log: (_, msg) => messages.push(msg),
                logWarn: (_, msg) => messages.push(msg),
            },
            '../utils/network': {
                getUserState: () => ({ gid: 1 }), isConnected: () => true,
                sendMsgAsync: async (_, method) => { calls.push(method); return { body: Buffer.alloc(0) }; },
            },
            '../utils/proto': { types: {
                GetGameFriendsRequest: { create: arg => arg, encode: () => ({ finish: () => Buffer.alloc(0) }) },
                GetAllFriendsReply: { decode: () => ({ game_friends: [] }) },
            } },
            './interact': { getInteractRecords: async () => [] },
            './friend-open-id-sync': {
                needsInitialMappingBootstrap: () => false,
                createFriendOpenIdSync: () => ({
                    recordFriends() {},
                    fetchSummaries: async () => {
                        calls.push('SyncAll');
                        if (!available) return { status: 'failed' };
                        const dry = calls.length === 1 ? 0 : 1;
                        return { status: 'success', friends: [2, 3].map(gid => ({ gid, plant: { dry_num: dry } })) };
                    },
                }),
            },
            './friend-pet-cache': { createFriendDogCache: () => ({
                loadDogCache: () => dogs, runRollingDogDiscovery: async () => ({}),
                updateDogCacheFromEnterReply: () => null,
            }) },
            './friend-protocol': { createFriendProtocolClient: () => ({
                enter: async gid => { visits.push(gid); return { lands: [] }; }, leave: async () => ({}),
            }) },
            './farm': { farming: async (_, gid) => { farmed.push(gid); return {}; } },
            './stats': { recordOperation() {} },
            '../v4/farm-location': { farmLocation: { snapshot: () => ({}), setFriend() {}, setHome() {} } },
        }, { Date: class extends Date { static now() { return now; } }, Set, process: { env: {} } });

        const scan = () => service.checkFriends({ onlyHelp: true, reportActivity: true });
        await scan();
        assert.deepEqual(calls, ['SyncAll']);
        now += 2000;
        await scan();
        assert.deepEqual(calls, ['SyncAll', 'GetGameFriends', 'SyncAll']);
        assert.deepEqual(visits, mode === 'fast' ? [2] : []);
        assert.deepEqual(farmed, mode === 'immersive' ? [2] : []);

        // Even when the fallback fails, stale work must not be executed again.
        available = false;
        now += 2000;
        await scan();
        assert.deepEqual(calls.slice(3), ['SyncAll']);
        assert.equal(visits.length + farmed.length, 1);
        assert.ok(!messages.includes('没有好友'));
        assert.ok(messages.some(msg => msg.includes('本轮跳过')));
    });
}
