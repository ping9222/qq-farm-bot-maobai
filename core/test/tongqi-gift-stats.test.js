'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-gift-stats-'));
process.env.FARM_DATA_DIR = dataDir;

const stats = require('../src/services/stats');
const { getTongQiGiftIncrement } = require('../src/utils/network');
const { resetStateDatabaseForTests } = require('../src/persistence/sqlite-state');

function writeStats(accountId, date, tongQiGift) {
    const dir = path.join(dataDir, 'stats');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${accountId}.json`), JSON.stringify({
        date,
        operations: { tongQiGift },
        savedAt: Date.now(),
    }));
}

function readGiftCount(accountId) {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'stats', `${accountId}.json`), 'utf8'))
        .operations.tongQiGift;
}

test.after(() => {
    stats.saveStats();
    resetStateDatabaseForTests();
    fs.rmSync(dataDir, { recursive: true, force: true });
    delete process.env.FARM_DATA_DIR;
});

test('gift notifications count only authoritative positive deltas', () => {
    assert.equal(getTongQiGiftIncrement(3), 3);
    assert.equal(getTongQiGiftIncrement(0), 0);
    assert.equal(getTongQiGiftIncrement(-1), 0);
    assert.equal(getTongQiGiftIncrement(Number.NaN), 0);
});

test('gift statistics ignore invalid increments', () => {
    stats.initStatsWithPersistence('invalid-increments', 0, 0, 0);
    stats.recordTongQiGift(5);
    stats.recordTongQiGift(0);
    stats.recordTongQiGift(-2);
    stats.recordTongQiGift(Number.NaN);
    stats.saveStats();

    assert.equal(readGiftCount('invalid-increments'), 5);
});

test('a previous-day gift total cannot overwrite today count', () => {
    writeStats('cross-day', '2000-01-01', 316);
    stats.initStatsWithPersistence('cross-day', 0, 0, 0);
    stats.recordTongQiGift(204);
    stats.saveStats();

    assert.equal(readGiftCount('cross-day'), 204);
});

test('a larger same-day persisted count is preserved', () => {
    const today = stats.getTodayKey();
    stats.initStatsWithPersistence('same-day', 0, 0, 0);
    stats.recordTongQiGift(204);
    stats.saveStats();
    writeStats('same-day', today, 316);
    stats.saveStats();

    assert.equal(readGiftCount('same-day'), 316);
});
