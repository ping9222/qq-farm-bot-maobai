const test = require('node:test');
const assert = require('node:assert/strict');

const {
    isFastFarmingActive,
    isImmersiveFarmingActive,
    getServerClockMinutes,
} = require('../src/services/fast-farming-mode');
const store = require('../src/models/store');

test('fast farming defaults to no extra friend delay and continuous 250ms scanning', () => {
    const cfg = store.getDefaultAccountConfig().fastFarming;
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.mode, 'fast');
    assert.equal(cfg.friendDelayMinMs, 0);
    assert.equal(cfg.friendDelayMaxMs, 0);
    assert.equal(cfg.idleScanMinSec, 0.25);
    assert.equal(cfg.idleScanMaxSec, 0.25);
});

test('immersive farming shares the fast-farming switch and periods', () => {
    const active = { enabled: true, mode: 'immersive', periods: [] };
    assert.equal(isFastFarmingActive(active), true);
    assert.equal(isImmersiveFarmingActive(active), true);
    assert.equal(isImmersiveFarmingActive({ ...active, mode: 'fast' }), false);
    assert.equal(isImmersiveFarmingActive({ ...active, enabled: false }), false);
});

test('enabled fast farming without periods runs all day', () => {
    assert.equal(isFastFarmingActive({ enabled: true, periods: [] }), true);
});

test('fast farming periods use the UTC+8 game server clock', () => {
    const serverTimestamp = Date.parse('2026-08-08T18:22:00Z');
    const config = {
        enabled: true,
        periods: [{ start: '02:21', end: '02:24' }],
    };

    assert.equal(getServerClockMinutes(serverTimestamp), 2 * 60 + 22);
    assert.equal(isFastFarmingActive(config, serverTimestamp), true);
    assert.equal(isFastFarmingActive(config, Date.parse('2026-08-08T18:24:00Z')), false);
});

test('legacy custom speed values are replaced by fixed fast-farming settings', () => {
    store.applyConfigSnapshot({
        fastFarming: {
            enabled: true,
            periods: [],
            friendDelayMinMs: 80,
            friendDelayMaxMs: 40,
            idleScanMinSec: 20,
            idleScanMaxSec: 30,
        },
    }, { persist: false, accountId: 'test-fast-farming' });
    const cfg = store.getConfigSnapshot('test-fast-farming');
    assert.equal(cfg.fastFarming.mode, 'fast');
    assert.equal(cfg.fastFarming.friendDelayMinMs, 0);
    assert.equal(cfg.fastFarming.friendDelayMaxMs, 0);
    assert.equal(cfg.fastFarming.idleScanMinSec, 0.25);
    assert.equal(cfg.fastFarming.idleScanMaxSec, 0.25);
});

test('fast-farming mode accepts immersive and falls back to fast', () => {
    store.applyConfigSnapshot({
        fastFarming: { enabled: true, mode: 'immersive', periods: [] },
    }, { persist: false, accountId: 'test-immersive-farming' });
    assert.equal(store.getConfigSnapshot('test-immersive-farming').fastFarming.mode, 'immersive');

    store.applyConfigSnapshot({
        fastFarming: { enabled: true, mode: 'unknown', periods: [] },
    }, { persist: false, accountId: 'test-invalid-fast-mode' });
    assert.equal(store.getConfigSnapshot('test-invalid-fast-mode').fastFarming.mode, 'fast');
});

test('random friend idling no longer requires a specified friend', () => {
    store.applyConfigSnapshot({ idleEntertainment: { enabled: true, friendGid: 12345, friendName: 'legacy' } }, { persist: false, accountId: 'test-idle-enabled' });
    const enabled = store.getConfigSnapshot('test-idle-enabled');
    assert.equal(enabled.idleEntertainment.enabled, true);
    assert.equal('friendGid' in enabled.idleEntertainment, false);
    assert.equal('friendName' in enabled.idleEntertainment, false);
});

test('new farm timing and friend automation schedule defaults are normalized', () => {
    const defaults = store.getDefaultAccountConfig();
    assert.equal(defaults.intervals.farmMin, 2);
    assert.equal(defaults.intervals.farmMax, 5);
    assert.equal(defaults.intervals.helpMin, 1);
    assert.equal(defaults.intervals.helpMax, 2);
    assert.equal(defaults.intervals.stealMin, 2);
    assert.equal(defaults.intervals.stealMax, 5);
    assert.equal(defaults.stealDelaySeconds, 1);
    assert.equal(defaults.plantOrderRandom, true);
    assert.equal(defaults.plantDelaySeconds, 20);
    assert.deepEqual(defaults.friendQuietHours, { enabled: false, start: '01:00', end: '07:30' });
    assert.equal(defaults.scheduledBad.retrySeconds, 10);
    assert.equal(defaults.scheduledBad.start, '03:00');
    assert.equal(defaults.scheduledBad.end, '03:00');
    assert.equal(defaults.automation.fertilizer, 'none');
    assert.equal(defaults.automation.sell, true);
    assert.equal(defaults.automation.farm, true);
    assert.equal(defaults.automation.task, true);
    assert.equal(defaults.automation.friend, true);
    assert.equal(defaults.automation.farm_push, true);
    assert.equal(defaults.automation.friend_steal, true);
    assert.equal(defaults.automation.friend_help, true);
    assert.equal(defaults.automation.friend_help_exp_limit, true);
    assert.equal(defaults.automation.skip_own_weed_bug, true);
    assert.equal(defaults.automation.fertilizer_multi_season, true);
    assert.equal(defaults.automation.land_upgrade, true);
    assert.deepEqual(defaults.friendAutomationSchedule, {
        steal: { enabled: false, start: '00:00', end: '00:00' },
        help: { enabled: false, start: '00:00', end: '00:00' },
    });

    store.applyConfigSnapshot({
        friendAutomationSchedule: {
            steal: { enabled: true, start: '22:00', end: '06:00' },
            help: { enabled: true, start: 'bad', end: '23:00' },
        },
    }, { persist: false, accountId: 'test-friend-schedule' });
    const cfg = store.getConfigSnapshot('test-friend-schedule').friendAutomationSchedule;
    assert.deepEqual(cfg.steal, { enabled: true, start: '22:00', end: '06:00' });
    assert.deepEqual(cfg.help, { enabled: true, start: '00:00', end: '23:00' });

    store.applyConfigSnapshot({
        scheduledBad: { enabled: false, friendGid: 0, start: '08:00', end: '09:00' },
    }, { persist: false, accountId: 'test-scheduled-bad-legacy-default' });
    const migratedScheduledBad = store.getConfigSnapshot('test-scheduled-bad-legacy-default').scheduledBad;
    assert.equal(migratedScheduledBad.start, '03:00');
    assert.equal(migratedScheduledBad.end, '03:00');
});
