'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { EventEmitter } = require('node:events');
const { loadWithMocks, flush } = require('./helpers/session-harness');
const { AccountRuntime } = require('../src/v4/account-runtime');
const { types, loadProto } = require('../src/utils/proto');

test.before(loadProto);

function patrol(platform, count, { customize = () => {}, failRecovery = false, mixed = false, startedAt = Date.now(),
    latency = 0, onLeave = () => {}, giantOnly = false, expLimit = false,
    dailyExpLimitReached = false, cleanExpReward = 1, cleanManureReward = 1,
    dailyState = new Map(), gameDate = '2026-11-27', includeManure = true } = {}) {
    let socket = {};
    let now = startedAt;
    let today = gameDate;
    class Clock extends Date { static now() { return now; } }
    const state = { platform, gid: '1', globalSceneId: 1, unlockedSceneIds: [1, 2] };
    let visiting = null;
    const calls = [];
    const rpcInputs = [];
    const visited = [];
    const confirmed = [];
    const detailReads = [];
    let currentCleanExpReward = cleanExpReward;
    const network = {
        getWs: () => socket, getUserState: () => state,
        loginGameScene: async id => {
            now += latency;
            calls.push(`scene${id}`);
            if (failRecovery && visiting && id === 2) throw new Error('recovery failed');
            state.globalSceneId = id;
            return { big_farm_scene_ext_data: Buffer.alloc(0) };
        },
        invalidateGameScene() {},
    };
    const log = { log() {}, logWarn() {} };
    const transport = loadWithMocks('services/ranch/transport.js', {
        '../../utils/network': network, '../../utils/proto': { types }, '../../utils/utils': log,
    });
    const status = { canHelp: true, helpCount: 1 };
    const roster = Array.from({ length: count }, (_, i) => ({ gid: String(20 + i), name: 'test', ranchStatus: status }));
    const pen = { ranch_inst_id: '4', husbandry_type: 1, capacity: 3, animal_count: 0,
        hazards: includeManure ? [{ hazard_id: '9', hazard_type: 2 }] : [] };
    if (expLimit) pen.hazards.push({ hazard_id: '10', owner: '2', hazard_type: 1 });
    if (mixed) {
        Object.assign(status, { canMidwife: true, midwifeCount: 1, canSteal: true, stealLotCount: 1 });
        Object.assign(pen, { animal_count: 1, animals: [{ animal_inst_id: 7, animal_id: 5001, stage: 3, can_deliver: true }],
            shelves: [{ slot_index: 1, can_steal: true, lots: [{ item_id: 9001, remain_num: 2, can_steal: true }] }] });
    }
    if (giantOnly) {
        Object.assign(status, { canSteal: true, stealLotCount: 3 });
        pen.shelves = [
            { slot_index: 1, can_steal: true, lots: [{ item_id: 2065002, remain_num: 2, can_steal: true }] },
            { slot_index: 2, can_steal: true, lots: [{ item_id: 9001, remain_num: 2, can_steal: true }] },
            { slot_index: 3, can_steal: true, lots: [
                { item_id: 2065002, remain_num: 1, can_steal: true },
                { item_id: 9001, remain_num: 1, can_steal: true },
            ] },
        ];
    }
    function wire(type, value) {
        const codec = types[type];
        return codec.decode(codec.encode(codec.fromObject(value)).finish());
    }
    const rpc = async (route, input) => {
        now += latency;
        calls.push(route);
        rpcInputs.push({ route, input: structuredClone(input) });
        assert.equal(state.globalSceneId, 2);
        const host = input.host_gid;
        if (route === 'enterFriend') {
            assert.equal(visiting, null);
            visiting = host;
            visited.push(host);
            const entry = { basic: { gid: host }, homestead_cells: { facilities: [
                { facility_id: 6001001, instance_id: '4', ranch: structuredClone(pen) },
            ] } };
            customize(host, entry);
            return wire('RanchEnterHomesteadReply', entry);
        }
        assert.equal(host, visiting);
        if (route === 'animals') {
            detailReads.push(host);
            return wire('RanchGetRanchDetailReply', { ranches: [pen] });
        }
        if (route === 'leaveFriend') {
            if (failRecovery) throw new Error('leave timeout');
            visiting = null;
            onLeave(host);
            return {};
        }
        if (route === 'produce') {
            assert.equal(input.targets.length, 1);
            return wire('RanchTriggerProduceReply', { op_results: [{ facility_inst_id: '4', target_id: '7', kind: 1 }] });
        }
        if (route === 'steal') {
            const slot = input.targets.length ? input.targets[0].slot_index : 1;
            const item = giantOnly ? 2065002 : 9001;
            return wire('RanchStealProduceReply', { op_results: [{ facility_inst_id: '4', kind: 2,
                target_id: slot, rewards: [{ id: item, count: 1 }] }] });
        }
        if (route === 'cleanHazards') {
            return wire('RanchCleanRanchReply', { op_results: input.hazard_ids.map(hazardId => ({
                facility_inst_id: '4', target_id: hazardId, kind: 3,
                rewards: [
                    ...(currentCleanExpReward ? [{ id: 1102, count: currentCleanExpReward }] : []),
                    ...(cleanManureReward ? [{ id: 7002, count: cleanManureReward }] : []),
                ],
            })) });
        }
        assert.equal(route, 'clean');
        return wire('RanchCleanAllRanchReply', { op_results: [{ facility_inst_id: '4', target_id: '9', kind: 3,
            rewards: [
                ...(currentCleanExpReward ? [{ id: 1102, count: currentCleanExpReward }] : []),
                ...(cleanManureReward ? [{ id: 7002, count: cleanManureReward }] : []),
            ] }] });
    };
    const friends = loadWithMocks('services/ranch/friends.js', {
        './transport': { ...transport, rpc }, '../../utils/network': network, '../../utils/utils': log,
        './operation-state': { forCurrentAccount: () => ({ spend: (_plan, work) => work() }) },
    }, { Date: Clock });
    if (dailyExpLimitReached) dailyState.set('ranch-friend-clean-exp-limit', { dateKey: today, exhausted: true });
    const automation = loadWithMocks('services/ranch/friend-automation.js', {
        './transport': { ...transport, rpc }, './friends': friends, '../../utils/network': network, '../../utils/utils': log,
        '../../utils/date-utils': { getTodayKey: () => today },
        '../../v4/persistent-state-store': { createAccountStateStore: () => ({
            get: key => dailyState.get(key), update: (key, value) => { dailyState.set(key, structuredClone(value)); return value; },
        }) },
        '../../models/store': { getAutomation: () => ({ ranch_friend_clean: true, ranch_friend_produce: mixed,
            ranch_friend_steal: mixed, ranch_stroke: expLimit && mixed, ranch_friend_mosquito: expLimit && mixed,
            ranch_friend_exp_limit_poop: expLimit, ranch_friend_steal_giant_only: giantOnly }), getFriendBlacklist: () => [] },
        '../friend': { getRanchFriendSummary: async () => ({ friends: roster, requested: count, returned: count }),
            isHelpExpLimitReached: () => false },
        './statistics': { record: () => confirmed.push(visiting) }, './daily': { markTasksChanged() {} },
    }, { Date: Clock });
    return { automation, calls, rpcInputs, confirmed, visited, detailReads, dailyState, Clock, network,
        advance: ms => { now += ms; }, advanceDay: date => { today = date; },
        setCleanExpReward: value => { currentCleanExpReward = value; }, reconnect: () => { socket = {}; } };
}

for (const platform of ['qq', 'wx']) {
    test(`${platform} simulated ten actionable friends share one scene and calibrate against detail once`, async () => {
        const h = patrol(platform, 10);
        assert.equal(await h.automation.run('all'), true);
        assert.deepEqual(h.calls.filter(route => route.startsWith('scene')), ['scene2', 'scene1']);
        assert.deepEqual(h.detailReads, ['20']);
        assert.equal(h.calls.filter(route => route === 'leaveFriend').length, 10);
        assert.equal(h.calls.length, 33);
        assert.deepEqual(h.confirmed, h.visited);

        h.advance(20_000);
        assert.equal(await h.automation.run('all'), true);
        assert.equal(h.calls.slice(33).length, 32);
        assert.deepEqual(h.detailReads, ['20']);
        assert.deepEqual(h.confirmed, h.visited);
    });
}

test('a mismatched pair cannot calibrate, and partial, conflicting or tourist entries always read detail', async () => {
    const h = patrol('wx', 7, { customize(host, entry) {
        const facility = entry.homestead_cells.facilities[0];
        if (host === '20') facility.ranch.hazards[0].hazard_id = '10';
        if (host === '23') delete facility.ranch;
        if (host === '24') facility.ranch.hazards = [];
        if (host === '25') entry.is_tourist = true;
        if (host === '26') facility.instance_id = '99';
    } });
    await h.automation.run('all');
    assert.deepEqual(h.detailReads, ['20','21','23','24','25','26']);
    assert.equal(h.confirmed.length, 7);
});

test('queued manual work regains the farm after the current friend, and the next pass resumes', async () => {
    const h = patrol('qq', 3);
    await h.automation.run('all', { yieldReason: () => h.confirmed.length >= 1 ? 'manual' : null });
    assert.equal(h.calls.at(-1), 'scene1');
    assert.deepEqual(h.visited, ['20']);
    assert.equal(h.automation.hasPendingContinuation(), true);
    await h.automation.run('all');
    assert.deepEqual(h.visited, ['20','21','22']);
    assert.deepEqual(h.confirmed, h.visited);
    assert.deepEqual(h.detailReads, ['20']);
});

test('unconfirmed leave and failed recovery stop the batch after preserving the confirmed action', async () => {
    const h = patrol('wx', 3, { failRecovery: true });
    await assert.rejects(h.automation.run('all'), { code: 'RANCH_SCENE_UNKNOWN' });
    assert.deepEqual(h.confirmed, ['20']);
    assert.deepEqual(h.visited, ['20']);
});

test('cleaning, producing and stealing complete in a single visit before yielding to the farm', async () => {
    const h = patrol('qq', 2, { mixed: true, customize(_host, entry) {
        entry.homestead_cells.facilities[0].ranch.grass = { amount: 55 };
    } });
    await h.automation.run('all', { yieldReason: () => h.confirmed.length ? 'farm-grace-expired' : null });
    assert.deepEqual(h.calls, ['scene2','enterFriend','animals','clean','produce','steal','leaveFriend','scene1']);
    await h.automation.run('all');
    assert.deepEqual(h.confirmed, ['20','20','20','21','21','21']);
    assert.deepEqual(h.visited, ['20','21']);
    assert.deepEqual(h.detailReads, ['20']);
});

test('daily cleaning experience limit skips cleaning but leaves other actions independent', async () => {
    const h = patrol('qq', 1, { mixed: true, expLimit: true, dailyExpLimitReached: true });
    await h.automation.run('all');
    assert.equal(h.calls.includes('cleanHazards'), false);
    assert.equal(h.calls.includes('clean'), false);
    assert.ok(h.calls.includes('steal'));
    assert.ok(h.calls.includes('produce'));
    assert.equal(h.calls.includes('bag'), false);
    assert.deepEqual(h.confirmed, ['20', '20']);
});

test('a clean that still rewards daily ranch experience does not stop later friends', async () => {
    const h = patrol('qq', 2, { expLimit: true, cleanExpReward: 1, cleanManureReward: 1 });
    await h.automation.run('all');
    assert.equal(h.calls.filter(route => route === 'clean' || route === 'cleanHazards').length, 2);
    assert.equal(h.automation.isRanchExpLimitReached(), false);
});

test('a cleaned manure result without experience marks the daily limit and stops later cleaning', async () => {
    const h = patrol('wx', 2, { expLimit: true, cleanExpReward: 0, cleanManureReward: 1 });
    await h.automation.run('all');
    assert.deepEqual(h.visited, ['20'], JSON.stringify(h.calls));
    assert.equal(h.calls.filter(route => route === 'clean' || route === 'cleanHazards').length, 1);
    assert.equal(h.automation.isRanchExpLimitReached(), true);
    assert.equal(h.automation.hasPendingContinuation(), false);
});

test('daily cleaning experience limit persists across reconnects and resets on the next game day', async () => {
    const h = patrol('qq', 1, { expLimit: true, cleanExpReward: 0, cleanManureReward: 1 });
    await h.automation.run('all');
    assert.deepEqual(h.visited, ['20']);
    h.reconnect();
    await h.automation.run('all');
    assert.equal(h.calls.filter(route => route === 'clean' || route === 'cleanHazards').length, 1);

    h.advanceDay('2026-11-28');
    h.setCleanExpReward(1);
    h.reconnect();
    await h.automation.run('all');
    assert.equal(h.calls.filter(route => route === 'clean' || route === 'cleanHazards').length, 2);
    assert.equal(h.automation.isRanchExpLimitReached(), false);
});

test('daily cleaning experience limit survives recreating the worker service', async () => {
    const dailyState = new Map();
    const first = patrol('qq', 1, { expLimit: true, cleanExpReward: 0, cleanManureReward: 1, dailyState });
    await first.automation.run('all');
    assert.equal(first.automation.isRanchExpLimitReached(), true);

    const restarted = patrol('qq', 1, { expLimit: true, dailyState });
    await restarted.automation.run('all');
    assert.equal(restarted.calls.includes('clean'), false);
    assert.equal(restarted.automation.isRanchExpLimitReached(), true);
});

test('a clean with no manure does not infer that the daily experience quota is exhausted', async () => {
    const h = patrol('qq', 2, { expLimit: true, cleanExpReward: 0, cleanManureReward: 0, includeManure: false });
    await h.automation.run('all');
    assert.equal(h.calls.filter(route => route === 'clean' || route === 'cleanHazards').length, 2);
    assert.equal(h.automation.isRanchExpLimitReached(), false);
});

test('giant-only stealing sends only shelves containing exclusively giant or cub products', async () => {
    const h = patrol('wx', 1, { mixed: true, giantOnly: true });
    await h.automation.run('all');
    const request = h.rpcInputs.find(call => call.route === 'steal').input;
    assert.deepEqual(request.targets, [{ ranch_inst_id: '4', slot_index: 1 }]);
    assert.equal(h.confirmed.includes('20'), true);
});

test('a new roster reuses verification until it expires or the connection changes', async () => {
    const h = patrol('wx', 1);
    await h.automation.run('all');
    assert.equal(h.detailReads.length, 1);

    h.advance(20_000);
    await h.automation.run('all');
    assert.equal(h.confirmed.length, 2);
    assert.equal(h.detailReads.length, 1);

    h.advance(5 * 60_000);
    await h.automation.run('all');
    assert.equal(h.detailReads.length, 2);

    h.reconnect();
    await h.automation.run('all');
    assert.equal(h.detailReads.length, 3);
    assert.equal(h.confirmed.length, 4);
});

function startWorkerPatrol(t, h, { harvestAt = Infinity, farmDelay = 0, nextFarmRunAt = 0 } = {}) {
    const order = [];
    let nextHarvest = harvestAt;
    const events = new EventEmitter();
    class TestRuntime extends AccountRuntime {
        constructor(options) { super({ ...options, clock: () => h.Clock.now() }); }
        register(spec) {
            if (spec.key === 'ranch-friend' || spec.key === 'own-farm') return super.register(spec);
        }
    }
    const worker = loadWithMocks('core/worker.js', {
        'node:process': { env: {}, on() {} },
        'node:worker_threads': {},
        '../config/config': { CONFIG: {} },
        '../models/store': { getAutomation: () => ({ farm: true }), getConfigSnapshot: () => ({}) },
        '../utils/network': { ...h.network, isConnected: () => true, networkEvents: events, getGatewayLoad: () => ({ connected: true }) },
        '../utils/utils': { setLogHook() {}, getServerTimeMs: () => h.Clock.now() + 20_000 },
        '../services/farm': {
            isOwnFarmHarvestDue: since => nextHarvest + 20_000 > since && nextHarvest <= h.Clock.now(),
            checkFarm: async () => {
                order.push(`farm:${h.visited.length}`);
                if (nextHarvest <= h.Clock.now()) nextHarvest = Infinity;
                h.advance(farmDelay);
                return true;
            },
        },
        '../services/idle-entertainment': {
            isIdleEntertainmentAway: () => false, pauseIdleEntertainment: async () => {}, resumeIdleEntertainment() {},
        },
        '../v4/account-runtime': { AccountRuntime: TestRuntime },
        '../services/ranch/automation': { getFriendTaskIntervalMs: () => h.automation.continuationDelayMs() || 30_000 },
        '../services/ranch/friend-automation': h.automation,
    }, { Date: h.Clock }, `${readFileSync(require.resolve('../src/core/worker'), 'utf8')}
module.exports.start = (next) => { loginReady = true; nextFarmRunAt = next; startV4Runtime(); return accountRuntime; };`);
    const runtime = worker.start(nextFarmRunAt);
    t.after(() => runtime.stop());
    return { runtime, order, events, manual() {
        void runtime.commands.enqueue({ lane: 'automation', key: 'manual', group: 'manual-api', priority: 950,
            execute: () => { order.push(`manual:${h.visited.length}`); } });
    } };
}

test('ten simulated visits fit the grace period and avoid an extra pair of scene switches', async (t) => {
    const old = patrol('qq', 10, { startedAt: 10_000, latency: 100 });
    await old.automation.run('all', { yieldReason: () => old.Clock.now() >= 10_250 ? 'farm-grace-expired' : null });
    old.advance(500);
    await old.automation.run('all');
    const baseline = old.automation.getPatrolMetrics().lastPatrol;

    let worker;
    const h = patrol('qq', 10, { startedAt: 10_000, latency: 100, onLeave(host) {
        if (host === '20') worker.runtime.trigger('own-farm', { reason: 'schedule' });
    } });
    worker = startWorkerPatrol(t, h, { farmDelay: 500 });
    worker.runtime.trigger('ranch-friend');
    await flush();
    const { lastPatrol, lastTen } = h.automation.getPatrolMetrics();
    assert.deepEqual(worker.order, ['farm:10']);
    assert.equal(baseline.sceneSwitches, 4);
    assert.equal(lastPatrol.sceneSwitches, 2);
    assert.equal(baseline.elapsedMs, 4000);
    assert.equal(lastPatrol.elapsedMs, 3300);
    assert.equal(lastTen.confirmedFriends, 10);
    assert.equal(Object.keys(lastTen.yields).length, 0);
});

for (const scenario of ['farm-grace-expired', 'manual', 'urgent-farm', 'harvest-due']) {
    test(`worker yields for ${scenario} after leaving and resumes at the next friend`, async (t) => {
        let worker;
        const h = patrol('wx', 3, { startedAt: 10_000, latency: 50, onLeave(host) {
            if (host !== '20') return;
            if (scenario === 'farm-grace-expired') h.advance(13_250 - h.Clock.now());
            if (scenario === 'manual') {
                h.advance(10_250 - h.Clock.now());
                worker.manual();
            }
            if (scenario === 'urgent-farm') {
                worker.runtime.trigger('own-farm', { reason: 'schedule' });
                worker.events.emit('v4:own-farm-urgent', { source: 'land-push' });
            }
        } });
        const harvest = scenario === 'harvest-due';
        worker = startWorkerPatrol(t, h, harvest ? { harvestAt: 10_250, nextFarmRunAt: 20_000 } : {});
        if (harvest) worker.runtime.jobs.get('own-farm').nextAt = 20_000;
        worker.runtime.trigger('ranch-friend');
        await flush();
        const { lastPatrol } = h.automation.getPatrolMetrics();
        assert.deepEqual(worker.order, scenario === 'manual' ? ['manual:1', 'farm:1'] : ['farm:1']);
        assert.deepEqual(h.visited, ['20', '21', '22']);
        assert.equal(lastPatrol.yields[scenario], 1);
        assert.equal(lastPatrol.sceneSwitches, 4);
        const farmJob = worker.runtime.history.find(item => item.key === 'own-farm');
        assert.equal(farmJob?.reason, harvest ? 'harvest-due' : scenario === 'urgent-farm' ? 'land-push' : 'schedule');
    });
}

test('harvest priority uses a full own-farm snapshot, current server time, and the current socket', async () => {
    const { PlantPhase } = require('../src/config/config');
    const { FarmLocationState } = require('../src/v4/farm-location');
    let serverNow = 27_000;
    const utils = { ...require('../src/utils/utils'), getServerTimeMs: () => serverNow,
        getServerTimeSec: () => Math.floor(serverNow / 1000) };
    const farmLocation = new FarmLocationState();
    farmLocation.setHome();
    const { getCurrentPhase, isOccupiedSlaveLand, buildLandMap } = loadWithMocks('services/farm-land-analyzer.js', {
        '../utils/utils': utils,
    });
    let socket = {};
    let nextLands = [];
    const orchestrator = loadWithMocks('services/farming-orchestrator.js', {
        '../utils/utils': utils,
        '../utils/network': { getWs: () => socket, getUserState: () => ({ globalSceneId: 1 }) },
        '../v4/farm-location': { farmLocation },
        './farm-land-analyzer': { getCurrentPhase, isOccupiedSlaveLand, buildLandMap },
        './farm-api': { getAllLands: async () => ({ lands: nextLands }) },
    }, {}, `${readFileSync(require.resolve('../src/services/farming-orchestrator'), 'utf8')}
module.exports.read = getAllLands;`);
    const { read, isOwnFarmHarvestDue } = orchestrator;
    const plantWithMaturity = (mature, end) => ({ phases: [
        { phase: PlantPhase.SEED, begin_time: 20 },
        { phase: PlantPhase.MATURE, begin_time: mature },
        ...(end ? [{ phase: PlantPhase.DEAD, begin_time: end }] : []),
    ] });
    nextLands = [
        { id: 1, unlocked: true, plant: plantWithMaturity(30, 31) },
        { id: 2, unlocked: false, plant: plantWithMaturity(28) },
    ];
    await read();
    serverNow = 29_999;
    assert.equal(isOwnFarmHarvestDue(27_000), false);
    // A friend's mature crop must never replace the verified own-farm snapshot.
    farmLocation.setFriend(99);
    nextLands = [{ id: 1, unlocked: true, plant: plantWithMaturity(28) }];
    await read();
    assert.equal(isOwnFarmHarvestDue(27_000), false);
    farmLocation.setHome();
    serverNow = 30_000;
    assert.equal(isOwnFarmHarvestDue(27_000), true);
    assert.equal(isOwnFarmHarvestDue(30_000), false);
    const oldSocket = socket;
    socket = {};
    assert.equal(isOwnFarmHarvestDue(27_000), false);
    socket = oldSocket;
    serverNow = 31_000;
    assert.equal(isOwnFarmHarvestDue(27_000), false);
});
