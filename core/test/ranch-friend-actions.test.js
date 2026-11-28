'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWithMocks } = require('./helpers/session-harness');
const model = require('../src/services/ranch/model');
const context = require('../src/services/ranch/context');

function harness({ counts = [0, 0], quota = 30, failAt = 0, invalidAt = 0, leaveFailAt = 0 } = {}) {
    const pens = counts.map((count, index) => ({
        ranch_inst_id: String(index + 1), husbandry_type: index + 1, animals: [], shelves: [],
        hazards: Array.from({ length: count }, (_, i) => ({ hazard_id: `${index + 1}${i}`, hazard_type: 1, owner: '999' })),
    }));
    const writes = [];
    const calls = [];
    const pending = new Set();
    const sceneRecoveries = [];
    const invalidations = [];
    let remaining = quota;
    let socket = {};
    let day = '2026-11-20';
    let gid = '1';
    const friends = loadWithMocks('services/ranch/friends.js', {
        '../../gameConfig/ranch/MCRanchFacilityConfig.json': [
            { id: 6001001, mosquito_max_count: 3 }, { id: 6002001, mosquito_max_count: 3 },
        ],
        './model': model, './context': context, './state': { animalDto: animal => animal },
        '../../utils/date-utils': { getTodayKey: () => day },
        '../../utils/utils': { logWarn() {} },
        '../../utils/network': {
            getUserState: () => ({ gid }), getWs: () => socket,
            loginGameScene: async id => { sceneRecoveries.push(id); return { big_farm_scene_ext_data: Buffer.from([1]) }; },
            invalidateGameScene: reason => invalidations.push(reason),
        },
        './operation-state': { forCurrentAccount: () => ({
            spend: async (plan, run) => {
                if (pending.has(plan.target)) throw new Error('上次结果未知');
                pending.add(plan.target);
                const result = await run();
                pending.delete(plan.target);
                return result;
            },
        }) },
        './transport': {
            inScene: run => run(),
            rpc: async (route, input) => {
                calls.push(route);
                if (route === 'enterFriend') return { basic: { gid: '20' }, homestead_cells: {} };
                if (route === 'leaveFriend') {
                    if (leaveFailAt && calls.filter(item => item === 'leaveFriend').length === leaveFailAt) throw new Error('模拟离场回包超时');
                    return {};
                }
                if (route === 'animals') return { ranches: structuredClone(pens) };
                if (route === 'opTimes') return { ops: [11003, 11009, 11008].map(id => ({ op_id: id, remaining_times: id === 11003 ? remaining : 10 })) };
                assert.equal(route, 'putMosquito');
                writes.push({ ...input });
                if (failAt && writes.length === failAt) throw new Error('模拟回包超时');
                const pen = pens.find(p => p.ranch_inst_id === input.ranch_inst_id);
                assert.equal(input.host_gid, '20');
                assert.equal(input.count, 1);
                assert.ok(remaining > 0);
                assert.ok(pen.hazards.length < 3);
                remaining--;
                pen.hazards.push({ hazard_id: `new-${writes.length}`, hazard_type: 1, owner: '1' });
                return { remaining_times: remaining, actual_count: invalidAt === writes.length ? 0 : 1,
                    hazards: structuredClone(pen.hazards), rewards: [] };
            },
        },
    });
    async function fill() {
        const input = { hostGid: '20', all: true };
        const quote = await friends.prepareInteraction('putMosquito', input);
        const result = await friends.interact('putMosquito', { ...input, expected: quote.expected });
        return { quote, result };
    }
    return { friends, fill, pens, writes, calls, pending, sceneRecoveries, invalidations, setQuota: value => { remaining = value; },
        setDay: value => { day = value; }, setGid: value => { gid = value; }, reconnect: () => { socket = {}; } };
}

test('one friend action fills both pens to their individual limits within one visit', async () => {
    const h = harness();
    const { quote, result } = await h.fill();
    assert.equal(quote.count, 6);
    assert.equal(quote.message, '窝 3 只、棚 3 只');
    assert.equal(result.completed, 6);
    assert.deepEqual(h.pens.map(p => p.hazards.length), [3, 3]);
    assert.equal(h.writes.filter(w => w.ranch_inst_id === '1').length, 3);
    assert.equal(h.writes.filter(w => w.ranch_inst_id === '2').length, 3);
    assert.equal(h.calls.filter(c => c === 'enterFriend').length, 2);
    assert.equal(h.calls.filter(c => c === 'leaveFriend').length, 2);
});

test('full pens are skipped and daily quota caps total placement', async () => {
    const h = harness({ counts: [3, 2], quota: 1 });
    const { quote, result } = await h.fill();
    assert.equal(quote.message, '棚 1 只');
    assert.equal(result.completed, 1);
    assert.deepEqual(h.pens.map(p => p.hazards.length), [3, 3]);
    const full = harness({ counts: [3, 3] });
    assert.equal((await full.fill()).result.completed, 0);
    assert.equal(full.writes.length, 0);
    await assert.rejects(harness({ quota: 0 }).fill(), /今日互动次数已用完/);
});

test('changed capacity or daily quota invalidates the quote before any write', async () => {
    for (const change of ['capacity', 'quota']) {
        const h = harness();
        const input = { hostGid: '20', all: true };
        const quote = await h.friends.prepareInteraction('putMosquito', input);
        if (change === 'quota') h.setQuota(1);
        else h.pens[0].hazards.push({ hazard_id: 'added', hazard_type: 1, owner: '999' });
        await assert.rejects(h.friends.interact('putMosquito', { ...input, expected: quote.expected }), e => e.code === 'RANCH_OFFER_CHANGED');
        assert.equal(h.writes.length, 0);
    }
});

test('uncertain or malformed reply stops further placement and preserves target protection', async () => {
    for (const config of [{ failAt: 2 }, { invalidAt: 2 }]) {
        const h = harness(config);
        const { result } = await h.fill();
        assert.equal(result.completed, 1);
        assert.match(result.notice, /后续投放已停止/);
        assert.equal(h.writes.length, 2);
        assert.equal(h.pending.size, 1);
        assert.equal(h.calls.at(-1), 'leaveFriend');
        await assert.rejects(h.fill(), /上次结果未知/);
        assert.equal(h.writes.length, 2);
    }
    const h = harness({ failAt: 1 });
    await assert.rejects(h.fill(), /模拟回包超时/);
    assert.equal(h.writes.length, 1);
    assert.equal(h.calls.at(-1), 'leaveFriend');
});

test('explicit single-pen action retains its original one-mosquito behavior', async () => {
    const h = harness();
    const input = { hostGid: '20', ranchId: '2' };
    const quote = await h.friends.prepareInteraction('putMosquito', input);
    const result = await h.friends.interact('putMosquito', { ...input, expected: quote.expected });
    assert.equal(result.completed, 1);
    assert.deepEqual(h.pens.map(p => p.hazards.length), [0, 1]);
});

test('failed friend leave reloads the ranch scene and keeps the session available', async () => {
    const h = harness({ leaveFailAt: 1 });
    const friend = await h.friends.getFriend('20');
    assert.equal(friend.gid, '20');
    assert.deepEqual(h.sceneRecoveries, [2]);
    assert.deepEqual(h.invalidations, []);
});

test('confirmed manual depletion is reused until game midnight, account switch or reconnect', async () => {
    const h = harness({ quota: 1 });
    const enabled = new Set(['stroke', 'putMosquito']);
    const times = await h.friends.getPatrolInteractionTimes(enabled);
    assert.equal(times.putMosquito, 1);
    assert.equal(h.calls.includes('enterFriend'), false);
    await h.fill();
    const afterWrite = h.calls.length;
    assert.equal((await h.friends.getPatrolInteractionTimes(enabled)).putMosquito, 0);
    assert.equal(times.stroke, 10);
    assert.equal(h.calls.length, afterWrite);
    h.setDay('2026-11-21'); h.setQuota(3);
    assert.equal((await h.friends.getPatrolInteractionTimes(enabled)).putMosquito, 3);
    h.setGid('2'); h.setQuota(0);
    assert.equal((await h.friends.getPatrolInteractionTimes(enabled)).putMosquito, 0);
    h.reconnect(); h.setQuota(4);
    assert.equal((await h.friends.getPatrolInteractionTimes(enabled)).putMosquito, 4);
});

test('an unconfirmed last mosquito makes the old balance unknown until the next read', async () => {
    const h = harness({ quota: 1, invalidAt: 1 });
    await assert.rejects(h.fill(), /结果未能确认/);
    assert.equal(h.friends.cachedPatrolInteractionTimes().putMosquito, undefined);
    const before = h.calls.length;
    assert.equal((await h.friends.getPatrolInteractionTimes(new Set(['putMosquito']))).putMosquito, 0);
    assert.deepEqual(h.calls.slice(before), ['opTimes']);
});

test('automatic interactions read quotas only for actionable targets and reuse confirmed balances', async () => {
    const h = harness({ counts: [3, 3], quota: 2 });
    const enabled = action => ['stroke', 'putMosquito'].includes(action);
    await h.friends.automateFriend('20', enabled);
    assert.equal(h.calls.includes('opTimes'), false);
    for (let i = 0; i < 2; i++) {
        h.pens[0].hazards.pop();
        await h.friends.automateFriend('20', enabled);
    }
    assert.equal(h.writes.length, 2);
    assert.equal(h.calls.filter(method => method === 'opTimes').length, 1);
    assert.equal(h.friends.cachedPatrolInteractionTimes().putMosquito, 0);
});

test('failed, incomplete and stale quota reads never become a daily zero', async () => {
    let day = '2026-11-20';
    let reads = 0;
    let mode = 'timeout';
    const socket = {};
    const friends = loadWithMocks('services/ranch/friends.js', {
        './model': model, './context': context, './state': {},
        '../../utils/utils': { logWarn() {} },
        '../../utils/date-utils': { getTodayKey: () => day },
        '../../utils/network': { getUserState: () => ({ gid: '1' }), getWs: () => socket },
        './transport': { inScene: run => run(), rpc: async () => {
            reads++;
            if (mode === 'timeout') throw new Error('timeout');
            if (mode === 'midnight') day = '2026-11-21';
            return { ops: mode === 'missing' ? [] : [
                { op_id: 11009, remaining_times: mode === 'success' ? 3 : 0 },
                { op_id: 11003, remaining_times: mode === 'success' ? 2 : 0 },
            ] };
        } },
    });
    const enabled = new Set(['stroke', 'putMosquito']);
    for (const failure of ['timeout', 'missing', 'midnight']) {
        mode = failure;
        await assert.rejects(friends.getPatrolInteractionTimes(enabled));
    }
    mode = 'success';
    const times = await friends.getPatrolInteractionTimes(enabled);
    assert.equal(times.stroke, 3);
    assert.equal(times.putMosquito, 2);
    assert.equal(reads, 4);
});
