'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { loadWithMocks } = require('./helpers/session-harness');

const GROUP_ID = 2026111700;
const IDS = { celebration: 2026111702, friends: 2026111703, handbook: 2026111704, personality: 2026111705 };
const SERVER_TIME = 1_800_000_000;

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '..', 'src', 'proto', 'corepb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'activitypb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'muge.proto'),
    ], { keepCase: true });
    return Object.fromEntries([
        'ActivityListRequest', 'MugeListReply', 'MugeOperateRequest', 'MugeOperateReply',
    ].map(name => [name, root.lookupType(`gamepb.activitypb.${name}`)]));
}

function createHarness(types, { active = true, failOperate = false } = {}) {
    const sections = {
        celebration: { total: 12, tiers: [{ tier_id: 1, threshold: 10, status: 2, reward: [] }] },
        friends: { counted_friends: [], tiers: [{ tier_id: 2, threshold: 1, status: 2, reward: [] }] },
        handbook: {
            tier_points: 0,
            tasks: [{ task_id: 31, progress: 1, target: 1, status: 2, desc: '完成任务', unlock_day: 1, reward: [] }],
            tiers: [{ tier_id: 3, threshold: 10, status: 2, reward: [] }],
        },
    };
    const sent = [];
    const encode = (type, value) => type.encode(type.create(value)).finish();
    const listReply = () => ({ groups: [{
        head: {
            id: GROUP_ID,
            start_time: SERVER_TIME - 100,
            end_time: SERVER_TIME + 100,
            status: active ? 1 : 0,
            desc: '',
        },
        children: [
            { head: { id: IDS.celebration }, global_count: sections.celebration },
            { head: { id: IDS.friends }, invite_friend: sections.friends },
            { head: { id: IDS.handbook }, task: sections.handbook },
            { head: { id: IDS.personality }, survey: { answers: {}, personality_id: 0 } },
        ],
    }] });
    const fieldByCommand = {
        82: 'task_claim',
        83: 'task_tier_claim',
        84: 'invite_friend_tier_claim',
        85: 'global_count_claim_tier',
    };
    const sendMsgAsync = async (_service, method, body) => {
        sent.push({ method, body: Buffer.from(body) });
        if (method === 'List')
            return { body: encode(types.MugeListReply, listReply()) };
        if (method !== 'Operate')
            throw new Error(`unexpected method ${method}`);
        if (failOperate)
            throw new Error('gateway timeout');

        const request = types.MugeOperateRequest.decode(body);
        const command = Number(request.cmd);
        const field = fieldByCommand[command];
        if (!field)
            throw new Error(`unexpected command ${command}`);
        if (command === 82)
            sections.handbook.tasks = sections.handbook.tasks.map(task => ({ ...task, status: task.status === 2 ? 3 : task.status }));
        if (command === 83)
            sections.handbook.tiers = sections.handbook.tiers.map(tier => ({ ...tier, status: tier.status === 2 ? 3 : tier.status }));
        if (command === 84)
            sections.friends.tiers = sections.friends.tiers.map(tier => ({ ...tier, status: tier.status === 2 ? 3 : tier.status }));
        if (command === 85)
            sections.celebration.tiers = sections.celebration.tiers.map(tier => ({ ...tier, status: tier.status === 2 ? 3 : tier.status }));
        return { body: encode(types.MugeOperateReply, {
            id: request.id,
            cmd: request.cmd,
            activity: { head: { id: request.id } },
            [field]: { claimed_ids: [1], awards: [] },
        }) };
    };
    const service = loadWithMocks('services/muge-activity.js', {
        '../activity-data/muge-20261117.json': require('../src/activity-data/muge-20261117.json'),
        '../utils/network': { sendMsgAsync },
        '../utils/proto': { types },
        '../utils/utils': { getServerTimeSec: () => SERVER_TIME, toNum: value => Number(value) || 0 },
        '../config/gameConfig': { getItemById: () => null, getItemImageById: () => '' },
    });
    return { service, sent };
}

test('Muge automation claims only server-ready reward groups and never touches personality actions', async () => {
    const types = await loadTypes();
    const { service, sent } = createHarness(types);
    assert.equal(await service.autoClaimMugeRewards(), true);
    const operations = sent.filter(item => item.method === 'Operate').map(item => types.MugeOperateRequest.decode(item.body));
    assert.deepEqual(operations.map(request => Number(request.cmd)), [82, 85, 84, 83]);
    assert.equal(operations.some(request => [86, 87, 89].includes(Number(request.cmd))), false);
});

test('Muge automation skips inactive events and stops after an uncertain operation', async () => {
    const types = await loadTypes();
    const inactive = createHarness(types, { active: false });
    assert.equal(await inactive.service.autoClaimMugeRewards(), false);
    assert.equal(inactive.sent.some(item => item.method === 'Operate'), false);

    const failed = createHarness(types, { failOperate: true });
    await assert.rejects(failed.service.autoClaimMugeRewards(), /gateway timeout/);
    assert.equal(failed.sent.filter(item => item.method === 'Operate').length, 1);
});
