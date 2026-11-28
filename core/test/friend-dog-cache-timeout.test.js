const test = require('node:test');
const assert = require('node:assert/strict');

const { createFriendDogCache } = require('../src/services/friend-dog-cache');
const { FAST_FARMING_PROFILE } = require('../src/services/fast-farming-profile');

test('rolling dog discovery uses fast enter and leave timeouts', async () => {
    const calls = [];
    const cache = createFriendDogCache({
        friendScheduler: {
            has: () => false,
            setTimeoutTask: () => {},
        },
        guardDogHotGids: new Set(),
        enterFriendFarm: async (gid, options) => {
            calls.push({ method: 'enter', gid, options });
            return {
                _detectedDogInfo: {
                    dogId: 0,
                    dogName: '',
                    dogLevel: 0,
                    dogChecked: true,
                },
            };
        },
        leaveFriendFarm: async (gid, options) => {
            calls.push({ method: 'leave', gid, options });
            return true;
        },
        getFriendsList: async () => [],
        getFriendsListCache: () => [],
        isFastFarmingActive: () => true,
        isTransientNetworkError: () => false,
        discoveryStaleMs: 60_000,
        discoveryIdleBatchSize: 1,
        discoveryErrorCooldownMs: 60_000,
        isConnected: () => true,
    });

    await cache.runRollingDogDiscovery([{ gid: 123, name: 'friend' }], {
        limit: 1,
        enterTimeoutMs: FAST_FARMING_PROFILE.enterTimeoutMs,
        leaveTimeoutMs: FAST_FARMING_PROFILE.leaveTimeoutMs,
    });

    assert.equal(calls[0].method, 'enter');
    assert.equal(calls[0].options.timeoutMs, 1200);
    assert.equal(calls[1].method, 'leave');
    assert.equal(calls[1].options.timeoutMs, 600);
});
