'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createFriendDogCache } = require('../src/services/friend-dog-cache');
const { resetStateDatabaseForTests } = require('../src/persistence/sqlite-state');
const { resetJsonDbForTests } = require('../src/services/json-db');

test('removing a friend clears the guard-dog cache in memory and on disk', () => {
    const previousDataDir = process.env.FARM_DATA_DIR;
    const previousAccountId = process.env.FARM_ACCOUNT_ID;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-dog-cache-'));
    const accountId = 'immersive-removal-test';
    const dogDir = path.join(dataDir, 'dogs');
    const cacheFile = path.join(dogDir, `${accountId}.json`);

    try {
        process.env.FARM_DATA_DIR = dataDir;
        process.env.FARM_ACCOUNT_ID = accountId;
        fs.mkdirSync(dogDir, { recursive: true });
        fs.writeFileSync(cacheFile, JSON.stringify({
            123: { dogId: 90021, dogChecked: true, friendName: '测试好友' },
        }));

        const guardDogHotGids = new Set([123]);
        const cache = createFriendDogCache({
            friendScheduler: { has: () => false, setTimeoutTask: () => {} },
            guardDogHotGids,
            enterFriendFarm: async () => ({}),
            leaveFriendFarm: async () => true,
            getFriendsList: async () => [],
            getFriendsListCache: () => [],
            isConnected: () => true,
            isFastFarmingActive: () => false,
            isTransientNetworkError: () => false,
            discoveryStaleMs: 60_000,
            discoveryIdleBatchSize: 1,
            discoveryErrorCooldownMs: 60_000,
        });

        assert.equal(cache.removeDogCacheEntry(123, { flush: true }), true);
        assert.equal(guardDogHotGids.has(123), false);
        assert.equal(cache.loadDogCache()['123'], undefined);
        assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8'))['123'], undefined);
    } finally {
        resetStateDatabaseForTests();
        resetJsonDbForTests();
        if (previousDataDir === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = previousDataDir;
        if (previousAccountId === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = previousAccountId;
        // Windows may release SQLite's native handle a moment after close.
        // Retry the temporary directory cleanup instead of reporting a false
        // product failure when the cache assertions already passed.
        try {
            fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        } catch (error) {
            // Native SQLite handles can outlive the JS close call on Windows.
            // The directory is OS-temporary; leave it for cleanup at reboot.
            if (error?.code !== 'EBUSY') throw error;
        }
    }
});
