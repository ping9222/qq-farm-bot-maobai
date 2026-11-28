const assert = require('node:assert/strict');
const test = require('node:test');

const {
    getServerTimeMs,
    getServerTimeSec,
    normalizeServerTimeMs,
    resetServerTime,
    syncServerTime,
} = require('../src/utils/utils');
const {
    formatLocalDateTime24,
    getGameClockMinutes,
    getTodayKey,
    isGameTimeInRange,
} = require('../src/utils/date-utils');
const { isFastFarmingActive } = require('../src/services/fast-farming-mode');

test.afterEach(() => resetServerTime());

test('server time accepts seconds and milliseconds and advances from the sync point', () => {
    const realDateNow = Date.now;
    let localNow = 2_000_000_000_000;
    Date.now = () => localNow;
    try {
        const serverSeconds = 1_786_204_800;
        assert.equal(normalizeServerTimeMs(serverSeconds), serverSeconds * 1000);
        assert.equal(normalizeServerTimeMs(serverSeconds * 1000), serverSeconds * 1000);

        assert.equal(syncServerTime(serverSeconds), true);
        assert.equal(getServerTimeMs(), serverSeconds * 1000);
        assert.equal(getServerTimeSec(), serverSeconds);

        localNow += 2_500;
        assert.equal(getServerTimeMs(), serverSeconds * 1000 + 2_500);
        assert.equal(getServerTimeSec(), serverSeconds + 2);

        assert.equal(syncServerTime(serverSeconds * 1000 + 9_000), true);
        assert.equal(getServerTimeMs(), serverSeconds * 1000 + 9_000);
    } finally {
        Date.now = realDateNow;
    }
});

test('UTC+8 date and display do not depend on the computer timezone', () => {
    const beforeMidnightUtc = Date.parse('2026-08-08T15:59:59Z');
    const afterMidnightUtc = Date.parse('2026-08-08T16:00:00Z');

    assert.equal(getTodayKey(beforeMidnightUtc), '2026-08-08');
    assert.equal(getTodayKey(afterMidnightUtc), '2026-08-09');
    assert.equal(formatLocalDateTime24(afterMidnightUtc), '2026-08-09 00:00:00');
    assert.equal(getGameClockMinutes(afterMidnightUtc), 0);
});

test('cross-midnight ranges use UTC+8 server time and preserve equal-time all-day semantics', () => {
    const late = Date.parse('2026-08-08T15:30:00Z'); // UTC+8 23:30
    const early = Date.parse('2026-08-08T21:30:00Z'); // UTC+8 05:30
    const daytime = Date.parse('2026-08-08T04:00:00Z'); // UTC+8 12:00

    assert.equal(isGameTimeInRange('22:00', '06:00', late), true);
    assert.equal(isGameTimeInRange('22:00', '06:00', early), true);
    assert.equal(isGameTimeInRange('22:00', '06:00', daytime), false);
    assert.equal(isGameTimeInRange('03:00', '03:00', daytime), true);

    const config = { enabled: true, periods: [{ start: '22:00', end: '06:00' }] };
    assert.equal(isFastFarmingActive(config, late), true);
    assert.equal(isFastFarmingActive(config, early), true);
    assert.equal(isFastFarmingActive(config, daytime), false);
});
