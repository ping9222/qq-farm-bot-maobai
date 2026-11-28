'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { getDefaultAccountConfig } = require('../src/models/store');
const { resolveActivityGameplay } = require('../src/services/activity-gameplay-registry');

const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/autumn-activities.proto'), { keepCase: true });
const types = Object.fromEntries(['AutumnGetGroupRequest', 'AutumnGetGroupReply', 'AutumnOperateRequest', 'AutumnActivityOperateReply']
    .map(name => [name, root.lookupType(`gamepb.activitypb.${name}`)]));
const encode = (type, value) => Buffer.from(type.encode(type.fromObject(value)).finish());
const vectors = {
    share: [70, 'share_reward_share', '0898f98fc6071046ca0900'],
    milestones: [71, 'share_reward_claim_milestones', '0898f98fc6071047d20900'],
    logs: [72, 'share_reward_get_logs', '0898f98fc6071048da090f08ffffffffffffffffff0110641801'],
    daily: [74, 'share_reward_claim_daily', '0898f98fc607104aea0900'],
};

function harness() {
    const calls = [];
    const entry = {
        activity: { activity_id: '2026110104', begin_time: 100, end_time: 2000 },
        share_reward: { summary: {
            score_item_id: 1043, current_score: 0, daily_reward: 5, first_share_reward: 5,
            daily: { claim_limit: 5 }, my_pool: { claim_limit: 10 },
            milestones: [{ tier_id: 1, threshold: 10, state: 1, rewards: [{ id: 1042, count: 2 }] }],
        } },
    };
    const group = {
        activity: { activity_id: '2026110100' },
        children: [
            { activity: { activity_id: '2026110101', name: '奶茶热销中' } },
            { activity: { activity_id: '2026092501' }, share_reward: { summary: { current_score: 999, daily: {} } } },
            entry,
        ],
    };
    const options = { wrongId: false, wrongOp: false, missingResult: false, failRefresh: false };
    let writes = 0;
    const mocks = {
        '../src/utils/proto': { types },
        '../src/utils/utils': { toNum: value => Number(value) || 0, getServerTimeSec: () => 1000 },
        '../src/config/gameConfig': { getItemById: id => ({ name: `物品${id}` }), getItemImageById: () => '' },
        '../src/utils/network': { sendMsgAsync: async (service, method, body) => {
            assert.equal(service, 'gamepb.activitypb.ActivityService');
            calls.push({ method, body: Buffer.from(body) });
            if (method === 'GetGroup') {
                assert.equal(String(types.AutumnGetGroupRequest.decode(body).group_id), '2026110100');
                if (options.failRefresh && writes) throw new Error('offline');
                return { body: encode(types.AutumnGetGroupReply, { group }) };
            }
            assert.equal(method, 'Operate');
            const request = types.AutumnOperateRequest.toObject(types.AutumnOperateRequest.decode(body), { longs: String });
            assert.equal(request.activity_id, '2026110104');
            const vector = Object.values(vectors).find(([op]) => op === Number(request.operate_type));
            assert.ok(vector, 'unsupported operation number');
            const [, field] = vector;
            assert.ok(Object.hasOwn(request, field));
            let result = {};
            const summary = entry.share_reward.summary;
            if (field === 'share_reward_claim_daily') {
                summary.daily.daily_reward_claimed = true;
                summary.current_score += 5;
                result = { granted_score: 5 };
            } else if (field === 'share_reward_share') {
                summary.daily.first_share_awarded = true;
                summary.current_score += 5;
                result = { granted_score: 5 };
            } else if (field === 'share_reward_claim_milestones') {
                summary.milestones[0].state = 3;
                result = { claimed_tier_ids: [1], rewards: [{ id: 1042, count: 2 }] };
            } else if (field === 'share_reward_get_logs') {
                result = { logs: [{ seq: 1, kind: 4, score: 5, created_at: 999 }], total: 1 };
            }
            if (summary.current_score >= 10 && summary.milestones[0].state === 1) summary.milestones[0].state = 2;
            writes++;
            return { body: encode(types.AutumnActivityOperateReply, {
                activity_id: options.wrongId ? '2026092501' : request.activity_id,
                operate_type: options.wrongOp ? 69 : request.operate_type,
                ...(!options.missingResult && { [field]: result }),
            }) };
        } },
    };
    const saved = new Map();
    const serviceId = require.resolve('../src/services/autumn-activities');
    saved.set(serviceId, require.cache[serviceId]);
    for (const [name, exports] of Object.entries(mocks)) {
        const id = require.resolve(name);
        saved.set(id, require.cache[id]);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    }
    let service;
    try {
        delete require.cache[serviceId];
        service = require(serviceId);
    } finally {
        for (const [id, original] of saved) {
            if (original) require.cache[id] = original;
            else delete require.cache[id];
        }
    }
    return { service, entry, group, calls, options, mutations: () => calls.filter(v => v.method === 'Operate') };
}

test('milk-tea happy reads its current group and rewards rather than the expired namesake', async () => {
    const h = harness();
    const state = await h.service.getAutumnActivity('happy');
    assert.equal(state.id, '2026110104');
    assert.equal(state.score, 0);
    assert.equal(state.active, true);
    assert.equal(state.milestones[0].rewards[0].id, 1042);
    assert.equal(resolveActivityGameplay('2026110104').detailTarget, 'milk');
});

test('missing current state or a mismatched group never falls back to the old happy activity', async () => {
    for (const change of [h => h.group.children.pop(), h => { h.group.activity.activity_id = '2026092500'; }]) {
        const h = harness();
        change(h);
        await assert.rejects(h.service.getAutumnActivity('happy'), /动态状态未返回/);
        await assert.rejects(h.service.operateAutumnActivity('happy', 'share'));
        assert.equal(h.mutations().length, 0);
    }
});

test('current happy operations use the milk-tea activity and current protocol numbers', async () => {
    for (const [action, [, , hex]] of Object.entries(vectors)) {
        const h = harness();
        h.entry.share_reward.summary.milestones[0].state = 2;
        const response = await h.service.operateAutumnActivity('happy', action);
        assert.equal(h.mutations()[0].body.toString('hex'), hex);
        if (action === 'share') assert.deepEqual(response.result, { granted_score: '5' });
        if (action === 'milestones') assert.equal(response.rewards[0].id, 1042);
        if (action === 'logs') assert.equal(response.result.logs[0].score, '5');
    }
});

test('expired and missing activity periods cannot trigger shares or reward claims', async () => {
    for (const head of [{ begin_time: 100, end_time: 999 }, { begin_time: 1001, end_time: 2000 }, { begin_time: 0, end_time: 0 }]) {
        const h = harness();
        Object.assign(h.entry.activity, head);
        assert.equal((await h.service.getAutumnActivity('happy')).active, false);
        await assert.rejects(h.service.operateAutumnActivity('happy', 'share'), /结束/);
        assert.equal(h.mutations().length, 0);
    }
});

test('a different activity, operation or absent result is not accepted as successful', async () => {
    for (const option of ['wrongId', 'wrongOp', 'missingResult']) {
        const h = harness();
        h.options[option] = true;
        await assert.rejects(h.service.operateAutumnActivity('happy', 'share'), /回包不完整/);
        assert.equal(h.mutations().length, 1);
    }
});

test('fresh serialized checks prevent double sharing and confirmed success survives refresh failure', async () => {
    const h = harness();
    const results = await Promise.allSettled([1, 2].map(() => h.service.operateAutumnActivity('happy', 'share')));
    assert.deepEqual(results.map(v => v.status), ['fulfilled', 'rejected']);
    assert.equal(h.mutations().length, 1);
    const offline = harness();
    offline.options.failRefresh = true;
    const response = await offline.service.operateAutumnActivity('happy', 'daily');
    assert.equal(response.refreshRequired, true);
    assert.equal(response.activity, null);
    assert.equal(response.result.granted_score, '5');
    assert.equal(offline.mutations().length, 1);
});

test('one automation switch claims daily, shares once, then claims newly unlocked milestones', async () => {
    const h = harness();
    assert.equal(getDefaultAccountConfig().automation.autumn_happy_auto_analyze_claim, undefined);
    await h.service.runAutumnAutomation({ happy: false });
    assert.equal(h.calls.length, 0);
    const result = await h.service.runAutumnAutomation({ happy: true });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.happy, { analyzed: true, dailyClaims: 1, shares: 1, milestoneClaims: 1 });
    assert.deepEqual(h.mutations().map(v => Number(types.AutumnOperateRequest.decode(v.body).operate_type)), [74, 70, 71]);
    const repeated = await h.service.runAutumnAutomation({ happy: true });
    assert.deepEqual(repeated.happy, { analyzed: true, dailyClaims: 0, shares: 0, milestoneClaims: 0 });
    assert.equal(h.mutations().length, 3);
    const other = harness();
    await other.service.runAutumnAutomation({ happy: true });
    assert.equal(other.mutations().length, 3);
});

test('automation skips already shared and claimed daily awards while still taking ready milestones', async () => {
    const h = harness();
    Object.assign(h.entry.share_reward.summary.daily, { daily_reward_claimed: true, first_share_awarded: true });
    h.entry.share_reward.summary.milestones[0].state = 2;
    const result = await h.service.runAutumnAutomation({ happy: true });
    assert.equal(result.happy.shares, 0);
    assert.equal(result.happy.dailyClaims, 0);
    assert.equal(result.happy.milestoneClaims, 1);
    assert.equal(h.mutations().length, 1);
});
