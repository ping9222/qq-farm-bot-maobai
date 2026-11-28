'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeRanchSetting, organicExchangeCount, pineconeExchangeCount, shouldRefillGrass } = require('../src/config/ranch-automation');
const { loadWithMocks } = require('./helpers/session-harness');

test('an unrelated control patch preserves the saved ranch patrol interval', () => {
    const { migrateRanchIntervals, normalizeRanchControls } = require('../src/config/ranch-automation');
    const saved = { ranch_check_interval_seconds: 500 };
    for (const patch of [{ ranch_clean: true }, { farm: false }]) {
        const next = normalizeRanchControls({ ...saved, ...migrateRanchIntervals(patch) });
        assert.equal(next.ranch_check_interval_seconds, 500);
    }
});

test('grass is replenished only below its configured trough percentage', () => {
    assert.equal(shouldRefillGrass(0, 100, 20), true);
    assert.equal(shouldRefillGrass(19, 100, 20), true);
    assert.equal(shouldRefillGrass(20, 100, 20), false);
    assert.equal(shouldRefillGrass(1, 0, 20), false);
    assert.equal(shouldRefillGrass(100, 100, 20), false);
    assert.equal(shouldRefillGrass(49, 100, undefined), true);
    assert.equal(shouldRefillGrass(50, 100, undefined), false);
    assert.equal(normalizeRanchSetting('ranch_grass_threshold_percent', 20), 20);
    assert.throws(() => normalizeRanchSetting('ranch_grass_threshold_percent', 100), { code: 'INVALID_CONFIG' });
});

test('organic fertilizer exchange respects manure reserve, market limit, and fertilizer IDs', () => {
    const fourHour = { available: true, reward: { id: 80012 }, price: { id: 7002, count: '5' }, remaining: '9' };
    const oneHour = { ...fourHour, reward: { id: 80011 }, price: { id: 7002, count: '2' } };
    assert.equal(organicExchangeCount(fourHour, 28n, 3n), 5);
    assert.equal(organicExchangeCount(fourHour, 100n, 0n), 9);
    assert.equal(organicExchangeCount(oneHour, 7n, 4n), 1);
    assert.equal(organicExchangeCount({ ...fourHour, reward: { id: 99999 } }, 100n, 0n), 0);
    assert.equal(organicExchangeCount({ ...fourHour, price: { id: 1007, count: '1' } }, 100n, 0n), 0);
    assert.equal(organicExchangeCount({ ...fourHour, available: false }, 100n, 0n), 0);
});

test('pinecone exchange spends available balance on eligible goods up to the market limit', () => {
    const good = { available: true, reward: { id: 80011 }, price: { id: 1008, count: '7' }, remaining: '8' };
    assert.equal(pineconeExchangeCount(good, 100n), 8);
    assert.equal(pineconeExchangeCount(good, 20n), 2);
    assert.equal(pineconeExchangeCount({ ...good, remaining: '1' }, 100n), 1);
    assert.equal(pineconeExchangeCount({ ...good, remaining: null }, 100n), 14);
    assert.equal(pineconeExchangeCount({ ...good, available: false }, 100n), 0);
    assert.equal(pineconeExchangeCount({ ...good, price: { id: 1007, count: '1' } }, 100n), 0);
    assert.equal(pineconeExchangeCount({ ...good, reward: { id: 80014 } }, 100n), 0);
    assert.equal(pineconeExchangeCount(good, 0n), 0);
});

test('merged ranch controls default on and override conflicting legacy task flags', () => {
    const { RANCH_AUTOMATION_DEFAULTS, normalizeRanchControls } = require('../src/config/ranch-automation');
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_auto_production, true);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_auto_tasks, true);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_daily_benefit, true);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_market_organic, false);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_friend_steal_giant_only, false);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_friend_exp_limit_poop, false);
    for (const key of ['ranch_upgrade', 'ranch_grass', 'ranch_claim_book_normal', 'ranch_claim_book_giant']) {
        assert.equal(RANCH_AUTOMATION_DEFAULTS[key], true, `${key} should default to enabled`);
    }
    const savedOff = normalizeRanchControls({
        ranch_upgrade: false,
        ranch_grass: false,
        ranch_claim_book_normal: false,
        ranch_claim_book_giant: false,
    });
    for (const key of ['ranch_upgrade', 'ranch_grass', 'ranch_claim_book_normal', 'ranch_claim_book_giant']) {
        assert.equal(savedOff[key], false, `${key} should preserve a saved disabled state`);
    }
    const legacy = normalizeRanchControls({ ranch_harvest: false, ranch_produce: true, ranch_buy: false, ranch_task: false, ranch_grass_threshold_percent: 20, ranch_market_organic_reserve: 10 });
    for (const key of ['ranch_harvest', 'ranch_produce', 'ranch_buy', 'ranch_task', 'ranch_share', 'ranch_daily_benefit']) assert.equal(legacy[key], true);
    assert.equal(legacy.ranch_grass_threshold_percent, 50);
    assert.equal(legacy.ranch_market_organic_reserve, 0);
    const off = normalizeRanchControls({ ...legacy, ranch_auto_production: false, ranch_auto_tasks: false });
    for (const key of ['ranch_harvest', 'ranch_produce', 'ranch_buy', 'ranch_task', 'ranch_share', 'ranch_daily_benefit']) assert.equal(off[key], false);
    assert.deepEqual(normalizeRanchControls(off), off);
});

test('ranch priorities are stored per pen and validate bag cub order and interval ranges', () => {
    const { RANCH_AUTOMATION_DEFAULTS, RANCH_CUB_OPTIONS, normalizeRanchSetting, validateRanchIntervalRanges } = require('../src/config/ranch-automation');
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_patrol, true);
    assert.equal(Object.hasOwn(RANCH_AUTOMATION_DEFAULTS, 'ranch_friend_interaction'), false);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_patrol_min_seconds, 120);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_patrol_max_seconds, 180);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_friend_clean_min_seconds, 10);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_friend_clean_max_seconds, 20);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_friend_steal_min_seconds, 10);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_friend_steal_max_seconds, 20);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_coop_first_strategy, 'bag_priority');
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_coop_second_strategy, 'level');
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_shed_first_strategy, 'bag_priority');
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_shed_second_strategy, 'level');
    const coop = RANCH_CUB_OPTIONS.find(item => item.kind === '窝');
    const shed = RANCH_CUB_OPTIONS.find(item => item.kind === '棚');
    assert.ok(coop && shed);
    assert.deepEqual(normalizeRanchSetting('ranch_coop_cub_priority', [coop.value, coop.value, shed.value, 'invalid']), [coop.value]);
    assert.throws(() => normalizeRanchSetting('ranch_coop_first_strategy', 'invalid'), { code: 'INVALID_CONFIG' });
    assert.throws(() => validateRanchIntervalRanges({ ranch_friend_clean_min_seconds: 6, ranch_friend_clean_max_seconds: 5 }), { code: 'INVALID_CONFIG' });
    assert.doesNotThrow(() => validateRanchIntervalRanges({ ranch_friend_clean_min_seconds: 2, ranch_friend_clean_max_seconds: 5 }));
    assert.equal(require('../src/config/ranch-automation').normalizeRanchStrategyFallbacks({ ranch_coop_first_strategy: 'bag_priority', ranch_coop_second_strategy: 'bag_priority' }).ranch_coop_second_strategy, 'level');
});

test('per-pen bag cub order only returns unlocked matching inventory in configured priority order', () => {
    const cubMap = new Map([
        [60001, { id: 60001, husbandry_type: '窝' }],
        [60002, { id: 60002, husbandry_type: '窝' }],
        [60003, { id: 60003, husbandry_type: '棚' }],
    ]);
    const automation = loadWithMocks('services/ranch/automation.js', {
        '../../config/ranch-automation': {}, '../../models/store': {}, './transport': {},
        './state': { inventory: raw => raw.inventory }, './model': { cubMap, quantity: String },
        './actions': {}, '../../utils/utils': { getServerTimeSec: () => 0, log() {} },
        '../../config/gameConfig': { getShopGoodsById: () => null }, './operation-state': {}, './context': {}, './daily': {},
    });
    const raw = { inventory: [
        { id: 60001, animalId: 60001, count: '2', locked: false },
        { id: 60002, animalId: 60002, count: '1', locked: false },
        { id: 60003, animalId: 60003, count: '4', locked: false },
        { id: 60002, animalId: 60002, count: '8', locked: true },
    ] };
    const ordered = automation.orderedBagCubs(raw, 1, { ranch_coop_cub_priority: [60002, 60001] });
    assert.deepEqual(ordered.map(item => item.id), [60002, 60001]);
    assert.deepEqual(automation.orderedBagCubs(raw, 2, { ranch_shed_cub_priority: [] }), []);
    assert.deepEqual(automation.orderedBagCubs(raw, 1, { ranch_coop_cub_priority: [] }), []);
});

test('friend actions including stroking and mosquitoes share the unified patrol', () => {
    const automation = loadWithMocks('services/ranch/friend-automation.js', {
        './transport': { inScene: run => run() },
        '../../models/store': { getAutomation: () => ({}) }, '../friend': {}, './friends': {}, './statistics': {}, './daily': {},
        '../../utils/utils': { log() {} },
    });
    assert.deepEqual([...automation.actionsForTask('clean', { ranch_friend_clean: true })], ['cleanFriend']);
    assert.deepEqual([...automation.actionsForTask('steal', { ranch_friend_steal: true })], ['steal']);
    assert.deepEqual([...automation.actionsForTask('all', { ranch_friend_clean: true, ranch_friend_produce: true, ranch_friend_steal: true, ranch_stroke: true, ranch_friend_mosquito: true })], ['cleanFriend', 'friendProduce', 'steal', 'stroke', 'putMosquito']);
    assert.deepEqual([...automation.actionsForTask('all', { ranch_friend_interaction: false, ranch_friend_clean: false, ranch_friend_produce: false, ranch_friend_steal: false, ranch_stroke: true, ranch_friend_mosquito: true })], ['stroke', 'putMosquito']);
    assert.deepEqual([...automation.actionsForTask('all', {
        ranch_friend_clean: true, ranch_friend_produce: true, ranch_friend_steal: true,
        ranch_stroke: true, ranch_friend_mosquito: true, ranch_friend_exp_limit_poop: true,
    }, true)], ['friendProduce', 'steal', 'stroke', 'putMosquito']);
});

test('friend service exports the SyncAll summary reader used by ranch patrols', () => {
    const friendService = require('../src/services/friend');
    assert.equal(typeof friendService.getRanchFriendSummary, 'function');
});

test('legacy minute intervals migrate exactly once and new second intervals validate', () => {
    const { migrateRanchIntervals, normalizeRanchSetting } = require('../src/config/ranch-automation');
    const legacy = { ranch_patrol_min_minutes: 2, ranch_patrol_max_minutes: 5, ranch_check_minutes: 10 };
    const migrated = migrateRanchIntervals(legacy);
    assert.equal(migrated.ranch_patrol_min_seconds, 120);
    assert.equal(migrated.ranch_patrol_max_seconds, 300);
    assert.deepEqual(migrateRanchIntervals(migrated), migrated);
    assert.equal(migrateRanchIntervals({ ...legacy, ranch_patrol_min_seconds: 3 }).ranch_patrol_min_seconds, 3);
    assert.equal(normalizeRanchSetting('ranch_friend_clean_min_seconds', 1), 1);
    assert.throws(() => normalizeRanchSetting('ranch_friend_steal_max_seconds', 0), { code: 'INVALID_CONFIG' });
    assert.throws(() => normalizeRanchSetting('ranch_friend_steal_max_seconds', 3601), { code: 'INVALID_CONFIG' });
});

test('a yielded patrol keeps its original interval instead of drawing again on resume', async () => {
    let now = 100000;
    let enters = 0;
    let draws = 0;
    const auto = { ranch_patrol: true, ranch_clean: true, ranch_patrol_min_seconds: 100, ranch_patrol_max_seconds: 200 };
    const automation = loadWithMocks('services/ranch/automation.js', {
        '../../config/ranch-automation': {}, '../../models/store': { getAutomation: () => auto },
        './transport': { isUnlocked: () => true, inScene: async work => {
            if (++enters === 1) throw Object.assign(new Error('yield'), { code: 'RANCH_PATROL_YIELD' });
            await work();
        } },
        './state': { loadRaw: async () => ({ cells: { facilities: [] } }), snapshot: () => ({ facilities: [], serverTime: now }) },
        './model': {}, './actions': { prepareAction: async () => ({ skipped: true }) },
        '../../utils/utils': { log() {} }, '../../config/gameConfig': {}, './operation-state': {}, './context': {}, './daily': {},
    }, { Date: class extends Date { static now() { return now; } }, Math: { ...Math, min: Math.min, max: Math.max, floor: Math.floor, random: () => { draws++; return draws === 1 ? 0 : .99; } } });
    await automation.run();
    now = 120000;
    await automation.run();
    assert.equal(draws, 1);
    assert.equal(automation.getRoutineState().nextCheckAt, 200000);
});

test('ranch routine continues past five seconds unless farm work is due', async () => {
    let now = 100000;
    const actions = [];
    const automation = loadWithMocks('services/ranch/automation.js', {
        '../../config/ranch-automation': {},
        '../../models/store': { getAutomation: () => ({
            ranch_patrol: true, ranch_harvest: true, ranch_produce: true,
            ranch_patrol_min_seconds: 100, ranch_patrol_max_seconds: 100,
        }) },
        './transport': { isUnlocked: () => true, inScene: async work => work({}) },
        './state': {
            loadRaw: async () => ({ cells: { facilities: [] }, bag: {} }),
            snapshot: () => ({ facilities: [], serverTime: now }),
        },
        './model': {},
        './actions': {
            prepareAction: async action => {
                actions.push(action);
                if (actions.length === 1) now += 6000;
                return { skipped: true, label: action, costItems: [] };
            },
        },
        '../../utils/utils': { log() {}, getServerTimeSec: () => now / 1000 },
        '../../config/gameConfig': {}, './operation-state': {}, './context': {}, './daily': {},
    }, { Date: class extends Date { static now() { return now; } } });

    await automation.run();
    assert.deepEqual(actions, ['harvest', 'produce']);
});

test('a failed friend operation preserves confirmed counts and continues with other friends', async () => {
    const records = [];
    const visited = [];
    const settings = { ranch_friend_clean: true, ranch_friend_steal: true };
    const socket = { ranchSession: true };
    let failLater = false;
    const automation = loadWithMocks('services/ranch/friend-automation.js', {
        './transport': { inScene: run => run() },
        '../../models/store': { getAutomation: () => settings, getFriendBlacklist: () => [2] },
        '../friend': {
            getRanchFriendSummary: async () => ({ requested: 4, returned: 3, friends: [
                { gid: 1, name: '甲', ranchStatus: { canHelp: true, canSteal: true } },
                { gid: 2, name: '黑名单', ranchStatus: { canHelp: true, canSteal: true } },
                { gid: 3, name: '乙', ranchStatus: { canHelp: true, canSteal: true } },
            ] }),
        },
        '../../utils/network': { getWs: () => socket },
        './friends': { automateFriend: async (gid, enabled, onConfirmed) => {
            visited.push(gid);
            const action = enabled('steal') ? 'steal' : 'cleanFriend';
            const outcome = { action, status: 'confirmed', completed: action === 'steal' ? 2 : 4, notice: '完成' };
            onConfirmed(outcome);
            if (failLater && gid === 1) throw new Error('later request failed');
            return { results: [outcome] };
        } },
        './statistics': { record: (action, outcome) => records.push([action, outcome.completed]) },
        './daily': { markTasksChanged() {} }, '../../utils/utils': { log() {} },
    });
    failLater = true;
    assert.equal(await automation.run('steal'), true);
    assert.deepEqual(records, [['steal', 2], ['steal', 2]]);
    assert.deepEqual(visited, [1, 3]);
});

test('a friend rejected as not-a-friend by ranch detail is blacklisted for later patrols', async () => {
    const visited = [];
    const blacklist = [];
    const messages = [];
    const friends = [1, 2, 3, 4].map(gid => ({ gid, name: `好友${gid}`, ranchStatus: { canHelp: true } }));
    const socket = { ranchSession: true };
    const automation = loadWithMocks('services/ranch/friend-automation.js', {
        './transport': { inScene: run => run() },
        '../../models/store': { getAutomation: () => ({ ranch_friend_clean: true }), getFriendBlacklist: () => blacklist },
        '../friend': {
            getRanchFriendSummary: async () => ({ friends, requested: 4, returned: 4 }),
        },
        '../../utils/network': { getWs: () => socket },
        './friends': { automateFriend: async gid => {
            visited.push(gid);
            if (gid === 1) throw Object.assign(new Error('你们还不是好友'), {
                name: 'GatewayError', methodName: 'GetRanchDetail', code: 1045216,
            });
            return { results: [] };
        } },
        './statistics': { record() {} }, './daily': { markTasksChanged() {} },
        '../../utils/utils': { log() {} },
    }, { process: { send: message => { messages.push(message); blacklist.push(message.gid); } } });
    await automation.run('clean');
    assert.deepEqual(visited, [1, 2, 3, 4]);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].type, 'friend_blacklist_add');
    assert.equal(messages[0].gid, 1);
    assert.equal(messages[0].friendName, '好友1');
    assert.equal(messages[0].reason, '你们还不是好友');
    visited.length = 0;
    automation.reset();
    await automation.run('clean');
    assert.deepEqual(visited, [2, 3, 4]);
});

test('ranch friend patrol reuses one SyncAll summary and visits available targets first', async () => {
    const visited = [];
    let summaryReads = 0;
    const socket = { ranchSession: true };
    const friends = [
        { gid: 1, name: '无产物', ranchStatus: { canSteal: false } },
        { gid: 2, name: '可偷甲', ranchStatus: { canSteal: true, stealLotCount: 1 } },
        { gid: 3, name: '可清理', ranchStatus: { canHelp: true, helpCount: 1 } },
        { gid: 4, name: '摘要缺失', ranchStatus: null },
        { gid: 5, name: '黑名单', ranchStatus: { canSteal: true } },
    ];
    const automation = loadWithMocks('services/ranch/friend-automation.js', {
        './transport': { inScene: run => run() },
        '../../models/store': { getAutomation: () => ({ ranch_friend_clean: true, ranch_friend_steal: true }), getFriendBlacklist: () => [5] },
        '../friend': {
            getRanchFriendSummary: async () => { summaryReads++; return { friends, requested: 7, returned: 5 }; },
            getFriendsList: async () => { throw new Error('Should not use farm-only fallback'); },
        },
        '../../utils/network': { getWs: () => socket },
        './friends': { automateFriend: async gid => { visited.push(gid); return { results: [] }; } },
        './statistics': { record() {} }, './daily': { markTasksChanged() {} },
        '../../utils/utils': { log() {} },
    });

    await automation.run('clean');
    assert.deepEqual(visited, [3]);
    visited.length = 0;
    await automation.run('steal');
    assert.deepEqual(visited, [2]);
    assert.equal(summaryReads, 1);
});

test('ranch friend patrol resumes the same roster after yielding, even after the cache TTL', async () => {
    const visited = [];
    let summaryReads = 0;
    let now = 100000;
    let delayAfterFourth = true;
    class FakeDate extends Date { static now() { return now; } }
    const friends = Array.from({ length: 12 }, (_, index) => ({
        gid: index + 1, name: `好友${index + 1}`, ranchStatus: { canHelp: true, helpCount: 1 },
    }));
    const socket = {};
    const automation = loadWithMocks('services/ranch/friend-automation.js', {
        './transport': { inScene: run => run() },
        '../../models/store': { getAutomation: () => ({ ranch_friend_clean: true }), getFriendBlacklist: () => [] },
        '../friend': { getRanchFriendSummary: async () => { summaryReads++; return { friends, requested: 12, returned: 12 }; } },
        '../../utils/network': { getWs: () => socket },
        './friends': { automateFriend: async gid => {
            visited.push(gid);
            if (gid === 4 && delayAfterFourth) { now += 6000; delayAfterFourth = false; }
            return { results: [] };
        } },
        './statistics': {}, './daily': {}, '../../utils/utils': { log() {} },
    }, { Date: FakeDate });

    await automation.run('all', { yieldReason: () => FakeDate.now() >= 105000 ? 'farm-grace-expired' : null });
    assert.deepEqual(visited, [1, 2, 3, 4]);
    assert.equal(automation.hasPendingContinuation(), true);
    assert.equal(automation.continuationDelayMs(), 1000);
    now += 16000;
    await automation.run('all');
    assert.deepEqual(visited, Array.from({ length: 12 }, (_, index) => index + 1));
    assert.equal(summaryReads, 1);
    assert.equal(automation.hasPendingContinuation(), false);
});

test('daily interaction limits drop only detail-only visits and finish the pass when the last use is confirmed', async () => {
    const roster = [
        { gid: 1, ranchStatus: {} }, { gid: 2, ranchStatus: { canHelp: true } },
        { gid: 3, ranchStatus: { canMidwife: true } }, { gid: 4, ranchStatus: { canSteal: true } },
        { gid: 5, ranchStatus: {} },
    ];
    const settings = { ranch_friend_clean: true, ranch_friend_steal: true, ranch_friend_produce: true, ranch_stroke: true, ranch_friend_mosquito: true };
    const times = { stroke: 0, putMosquito: 1 };
    const visited = [];
    let failRead = false;
    let summaryReads = 0;
    const socket = {};
    const automation = loadWithMocks('services/ranch/friend-automation.js', {
        './transport': { inScene: run => run() },
        '../../models/store': { getAutomation: () => settings, getFriendBlacklist: () => [] },
        '../friend': { getRanchFriendSummary: async () => { summaryReads++; return { friends: roster, requested: 5, returned: 5 }; } },
        '../../utils/network': { getWs: () => socket },
        './friends': { cachedPatrolInteractionTimes: () => times, getPatrolInteractionTimes: async () => { if (failRead) throw new Error('offline'); return times; },
            automateFriend: async (gid, enabled) => {
                visited.push([gid, ...['cleanFriend', 'friendProduce', 'steal', 'stroke', 'putMosquito'].filter(enabled)]);
                if (gid === 1 && enabled('putMosquito')) times.putMosquito = 0;
                return {};
            } },
        './statistics': {}, './daily': {}, '../../utils/utils': { log() {} },
    });
    await automation.run('all');
    assert.deepEqual(visited.map(row => row[0]), [2, 3, 4, 1]);
    assert.ok(visited.every(row => !row.includes('stroke') && row.includes('putMosquito')));
    assert.equal(automation.hasPendingContinuation(), false);
    for (const fail of [false, true]) {
        failRead = fail;
        automation.reset();
        visited.length = 0;
        await automation.run('all');
        assert.deepEqual(visited, [2, 3, 4].map(gid => [gid, 'cleanFriend', 'friendProduce', 'steal']));
    }
    failRead = false;
    settings.ranch_friend_clean = settings.ranch_friend_produce = settings.ranch_friend_steal = false;
    automation.reset();
    await automation.run('all');
    assert.equal(summaryReads, 3);
});

test('partial ranch list rotates beyond rejections; failed refresh never falls back to farm contacts', async () => {
    const visited = [];
    const logs = [];
    let unavailable = false;
    const socket = {};
    const friends = [1, 2, 3, 4, 5, 6].map(gid => ({ gid, name: String(gid), ranchStatus: { canHelp: true } }));
    const automation = loadWithMocks('services/ranch/friend-automation.js', {
        './transport': { inScene: run => run() },
        '../../models/store': { getAutomation: () => ({ ranch_friend_clean: true, ranch_friend_interaction: true, ranch_stroke: true }), getFriendBlacklist: () => [] },
        '../friend': {
            getRanchFriendSummary: async () => {
                if (unavailable) throw new Error('摘要超时');
                return { friends, requested: 7, returned: 6 };
            },
            getFriendsList: () => assert.fail('used a farm roster after a ranch read failed'),
        },
        '../../utils/network': { getWs: () => socket },
        './friends': { automateFriend: async gid => {
            visited.push(gid);
            if (gid === 1) throw Object.assign(new Error('不是好友无法拜访'), {
                name: 'GatewayError', methodName: 'EnterHomestead', code: 1002002,
            });
            return { results: [] };
        } },
        './statistics': {}, './daily': {}, '../../utils/utils': { log: (...args) => logs.push(args) },
    }, { process: { send: () => assert.fail('1002002 must not change the blacklist') } });
    await automation.run('clean');
    await automation.run('clean');
    assert.deepEqual(visited, [1, 2, 3, 4, 5, 6]);
    assert.equal(logs.filter(entry => entry[2].errorCode === 1002002).length, 1);
    automation.reset();
    unavailable = true;
    assert.equal(await automation.run('clean'), false);
    assert.equal(visited.length, 6);
});

test('daily free benefit confirms the server purchase limit and never submits twice', async () => {
    let bought = 0;
    const good = {
        goods_id: '2001', is_free: true, price: { count: '0' }, is_available: true,
        is_owned: false, ad_only: false, purchase_limit: { limit_type: 1, limit_count: '1', bought_count: '0' },
        reward_items: [{ id: 9001, count: '1' }],
    };
    const benefit = loadWithMocks('services/ranch/daily-benefit.js', {
        './transport': {
            inScene: work => work(),
            rpc: async (method) => {
                if (method === 'canShop') return { goods_list: [{ ...good, purchase_limit: { ...good.purchase_limit, bought_count: bought ? '1' : '0' } }] };
                if (method === 'buyCan') {
                    bought++;
                    return { success: true, goods_id: '2001', purchase_limit: { limit_type: 1, bought_count: '1' }, reward_items: good.reward_items };
                }
                throw new Error(`unexpected ranch request: ${method}`);
            },
        },
        './model': {
            quantity: value => String(value ?? 0),
            itemDto: item => ({ id: Number(item.id), count: String(item.count), name: '福利', image: '' }),
            signature: items => JSON.stringify(items.map(item => [Number(item.id), String(item.count)])),
            error: (code, message) => Object.assign(new Error(message), { code }),
        },
        './operation-state': {
            forCurrentAccount: () => ({
                withLock: work => work(),
                spend: async (plan, work) => {
                    assert.equal(plan.target, 'ranch:dailyBenefit:2026-11-18');
                    return work();
                },
            }),
        },
        './daily-share': { getState: () => ({ dateKey: '2026-11-18' }) },
    });

    const first = await benefit.claim();
    const second = await benefit.claim();
    assert.equal(first.claimed, true);
    assert.equal(second.skipped, true);
    assert.equal(second.claimed, true);
    assert.equal(bought, 1);
    assert.equal(benefit.getCachedState().claimed, true);
});

test('unavailable daily free benefit stays scheduled for a later check', async () => {
    const daily = loadWithMocks('services/ranch/daily.js', {
        './transport': { isUnlocked: () => true },
        './actions': {},
        './daily-share': { getState: () => ({ dateKey: '2026-11-18', claimed: false }) },
        './daily-benefit': { claim: async () => ({ skipped: true, claimed: false, rewards: [] }), getCachedState: () => null },
        '../../utils/utils': { log() {} },
        '../../models/store': { getAutomation: () => ({ ranch_check_interval_seconds: 300 }) },
    });
    const before = Date.now();
    await daily.claimBenefit();
    const state = daily.getBenefitRoutineState();
    assert.equal(state.doneToday, false);
    assert.ok(state.nextCheckAt >= before + 5 * 60_000);
});

test('ranch task claims reread newly unlocked growth stages and follow the patrol interval', async () => {
    const claims = [];
    const requests = [];
    const logs = [];
    let stage = 0;
    const daily = loadWithMocks('services/ranch/daily.js', {
        './transport': { isUnlocked: () => true },
        './actions': {
            prepareAction: async (action, input) => {
                assert.equal(action, 'claimTasks');
                requests.push([...input.excludeTaskIds]);
                if (stage >= 2) return { skipped: true, taskIds: [] };
                return { skipped: false, taskIds: [String(90001 + stage)], count: 1, expected: { signature: `task-${stage}` } };
            },
            operate: async (action, input) => {
                assert.equal(action, 'claimTasks');
                claims.push([...input.excludeTaskIds]);
                stage++;
                return { status: 'confirmed', completed: 1, rewards: [{ name: '经验', count: '10' }] };
            },
        },
        './daily-share': { getState: () => ({ dateKey: '2026-11-19', claimed: false }) },
        './daily-benefit': { claim: async () => ({ skipped: true }), getCachedState: () => null },
        '../../utils/utils': { log: (...entry) => logs.push(entry) },
        '../../models/store': { getAutomation: () => ({ ranch_check_interval_seconds: 60 }) },
    });

    await daily.claimTasks();
    assert.equal(claims.length, 2);
    assert.deepEqual(requests, [[], ['90001'], ['90001', '90002']]);
    assert.match(logs[0][1], /领取牧场任务奖励 2 项/);
    assert.ok(daily.getTaskRoutineState().nextCheckAt >= Date.now() + 59_000);
});
