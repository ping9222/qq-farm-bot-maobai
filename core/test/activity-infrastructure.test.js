'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const Long = require('long');

const {
    readField,
    asArray,
    normalizeActivityHead,
    normalizeActivityListEnvelope,
    normalizeActivityGroup,
    normalizeOperateEnvelope,
    normalizeSolarTermsEnvelope,
} = require('../src/services/activity-protocol-adapter');
const {
    createActivityGameplayRegistry,
    resolveActivityGameplay,
} = require('../src/services/activity-gameplay-registry');
const {
    createActivityStateStore,
} = require('../src/services/activity-state-store');
const {
    _test: seasonActivityTest,
} = require('../src/services/season-activity/service');

test('活动状态按账号和活动时间窗口隔离，领取状态只前进不回退', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-activity-state-'));
    try {
        const accountA = createActivityStateStore({ accountId: '10001', baseDir, now: () => 100 });
        const accountB = createActivityStateStore({ accountId: '10002', baseDir, now: () => 100 });
        const firstWindow = { activityId: '2026090101', startTime: 10, endTime: 20, version: 'v1' };
        const nextWindow = { activityId: '2026090101', startTime: 30, endTime: 40, version: 'v1' };

        accountA.markClaimed(firstWindow, 'seed:1');
        accountA.markCompleted(firstWindow, 'initialized');
        accountA.syncConfirmed(firstWindow, { claimed: {}, completed: {} });

        assert.notEqual(accountA.filePath, accountB.filePath);
        assert.equal(accountB.readActivity(firstWindow), null);
        assert.equal(accountA.readActivity(nextWindow), null);
        assert.equal(accountA.readActivity(firstWindow).claimed['seed:1'], true);
        assert.equal(accountA.readActivity(firstWindow).completed.initialized, true);
    } finally {
        fs.rmSync(baseDir, { recursive: true, force: true });
    }
});

test('活动协议适配器兼容 snake_case、camelCase、Long 和缺失数组', () => {
    const camelHead = normalizeActivityHead({
        activityId: Long.fromString('2026090101'),
        groupId: '2026090100',
        startTime: Long.fromNumber(100),
        endTime: 200,
        hasRedDot: true,
    });
    assert.deepEqual(camelHead, {
        id: '2026090101',
        groupId: '2026090100',
        type: 0,
        name: '',
        desc: '',
        startTime: 100,
        endTime: 200,
        status: 0,
        hasRedDot: true,
    });
    assert.equal(readField({ snake_case: 1 }, 'snake_case', 'snakeCase'), 1);
    assert.deepEqual(asArray(undefined), []);
    assert.deepEqual(normalizeActivityListEnvelope({ allActivities: null }).allActivities, []);
    assert.deepEqual(normalizeActivityGroup({ children: null }).children, []);
    assert.equal(normalizeOperateEnvelope({ activityId: '2026090101', operateType: '29' }).operateType, 29);
    assert.deepEqual(normalizeSolarTermsEnvelope({ serverTime: '123', terms: null }).terms, []);
});

test('活动玩法注册表按主活动或子活动 ID 路由，未知活动安全回退', () => {
    const pet = resolveActivityGameplay('2026090100');
    assert.equal(pet.gameplayKey, 'pet');
    assert.equal(pet.detailTarget, 'pet');

    const custom = createActivityGameplayRegistry([{
        gameplayKey: 'demo',
        detailTarget: 'demo-page',
        priority: 1,
        activityIds: ['9001'],
    }]);
    assert.equal(custom.resolve('9001').detailTarget, 'demo-page');
    assert.equal(custom.resolve('9999').detailTarget, null);
});

test('活动列表兼容 camelCase 回包并附加玩法路由', () => {
    const result = seasonActivityTest.normalizeActivityList({
        allActivities: [{
            id: Long.fromString('2026090101'),
            groupId: '2026090100',
            name: '比熊之家',
            startTime: 1,
            endTime: 4_102_444_800,
        }],
        groups: [{
            head: {
                id: '2026090100',
                name: '萌宠成长日记',
                startTime: 1,
                endTime: 4_102_444_800,
            },
            children: null,
        }],
    });
    const parent = result.activities.find(item => item.id === '2026090100');
    const child = result.activities.find(item => item.id === '2026090101');

    assert.equal(parent.gameplayKey, 'pet');
    assert.equal(parent.detailTarget, 'pet');
    assert.equal(child.parentId, '2026090100');
    assert.equal(child.gameplayKey, 'pet');
    assert.equal(child.detailTarget, 'pet');
});
