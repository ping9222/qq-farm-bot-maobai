'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { resolveOperationMode, planFriendVisits } = require('../src/services/friend-visit-planner');
const { createFriendProtocolClient } = require('../src/services/friend-protocol');
const { createFriendScanScheduler } = require('../src/services/friend-scan-scheduler');

test('friend visit planner keeps help, stealing and disturbance independent', () => {
    assert.deepEqual(resolveOperationMode({
        onlyHelp: true, helpEnabled: false, stealEnabled: true, badEnabled: true,
    }), { helpEnabled: true, stealEnabled: false, badEnabled: false });

    const workState = { shouldVisit: () => ({ allowed: true }) };
    const plan = planFriendVisits([
        { gid: 1, level: 10, plant: { steal_plant_num: 2, dry_num: 0, weed_num: 0, insect_num: 0 } },
        { gid: 2, level: 20, dogId: 90021, plant: { steal_plant_num: 0, dry_num: 1, weed_num: 2, insect_num: 0 } },
        { gid: 3, level: 30, plant: { steal_plant_num: 0, dry_num: 0, weed_num: 0, insect_num: 0 } },
    ], {
        ownGid: 99,
        helpEnabled: true,
        stealEnabled: false,
        badEnabled: false,
        workState,
        makeSignal: kind => kind,
    });
    assert.equal(plan.steal.length, 0);
    assert.deepEqual(plan.help.map(item => item.gid), [2]);
    assert.equal(plan.bad.length, 0);
});

test('guard-dog filtering is decided by the planner without changing pet cache shape', () => {
    const plan = planFriendVisits([
        { gid: 10, dogId: 90021, plant: { dry_num: 1 } },
        { gid: 11, dogId: 90003, plant: { dry_num: 1 } },
    ], {
        ownGid: 99,
        helpEnabled: true,
        onlyGuardDog: true,
        guardDogGids: new Set([10]),
    });
    assert.deepEqual(plan.help.map(item => item.gid), [10]);
    assert.equal(require('../src/services/friend-dog-cache').createFriendDogCache,
        require('../src/services/friend-pet-cache').createFriendDogCache);

    const immersive = planFriendVisits([
        { gid: 12, plant: { dry_num: 1 } },
        { gid: 13, plant: { dry_num: 1 } },
    ], {
        ownGid: 99,
        helpEnabled: true,
        onlyGuardDog: true,
        immersiveActive: true,
        dogCache: {
            12: { dogId: 90021, dogChecked: true },
            13: { dogId: 90021, dogChecked: false },
        },
    });
    assert.deepEqual(immersive.help.map(item => item.gid), [12]);
});

test('friend protocol client owns protobuf and transport details', async () => {
    const codecs = {};
    for (const name of [
        'VisitEnterRequest', 'VisitEnterReply', 'VisitLeaveRequest', 'VisitLeaveReply',
        'WaterLandRequest', 'WaterLandReply',
    ]) {
        codecs[name] = {
            create: value => value,
            encode: value => ({ finish: () => Buffer.from(JSON.stringify(value)) }),
            decode: value => JSON.parse(Buffer.from(value).toString('utf8')),
        };
    }
    const calls = [];
    const client = createFriendProtocolClient({
        types: codecs,
        toLong: value => Number(value),
        sendMsgAsync: async (service, method, body, timeoutMs, options) => {
            calls.push({ service, method, request: JSON.parse(Buffer.from(body).toString('utf8')), timeoutMs, options });
            return { body: Buffer.from(JSON.stringify({ ok: true })) };
        },
    });
    await client.enter(42, { timeoutMs: 900 });
    await client.plantAction('WaterLand', 'WaterLandRequest', 'WaterLandReply', 42, [1, 2]);
    assert.deepEqual(calls[0].request, { host_gid: 42, reason: 2 });
    assert.deepEqual(calls[1].request, { land_ids: [1, 2], host_gid: 42 });
});

test('friend scan scheduler owns patrol timer names', () => {
    const calls = [];
    const scheduler = createFriendScanScheduler({
        setTimeoutTask(name, delay) { calls.push({ name, delay }); return 1; },
        clear() { return true; },
        clearAll() { calls.push({ name: 'clear-all' }); },
        has() { return false; },
        getSnapshot() { return { taskCount: calls.length }; },
    });
    scheduler.schedulePatrol(250, () => null);
    scheduler.scheduleApplicationBootstrap(3000, () => null);
    assert.deepEqual(calls.slice(0, 2), [
        { name: 'friend_check_loop', delay: 250 },
        { name: 'friend_check_bootstrap_applications', delay: 3000 },
    ]);
});
