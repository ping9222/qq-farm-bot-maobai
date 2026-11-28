'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const { createPetDiaryService, OPERATIONS } = require('../src/services/activity-center/pet-diary');

const PET_ID = '2026090101';
const GROUP_ID = '2026090100';
const SEEDS_ID = '2026090102';
const SHOP_ID = '2026090103';

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '..', 'src', 'proto', 'corepb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'activitypb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'pet-diary.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'solartermspb.proto'),
    ], { keepCase: true });
    return {
        root,
        groupRequest: root.lookupType('gamepb.activitypb.GetGroupRequest'),
        groupReply: root.lookupType('gamepb.activitypb.PetDiaryGetGroupReply'),
        request: root.lookupType('gamepb.activitypb.PetDiaryOperateRequest'),
        reply: root.lookupType('gamepb.activitypb.PetDiaryOperateReply'),
        solarRequest: root.lookupType('gamepb.solartermspb.ClaimSolarTermsRequest'),
        solarReply: root.lookupType('gamepb.solartermspb.ClaimSolarTermsReply'),
    };
}

function int64String(value) {
    return value == null ? '0' : String(value && value.toString ? value.toString() : value);
}

function int64Number(value) {
    return Number(int64String(value)) || 0;
}

function itemDto(item = {}) {
    return {
        id: int64String(item.id ?? item.item_id),
        count: int64String(item.count),
        name: String(item.name || `道具 ${int64String(item.id ?? item.item_id)}`),
        image: '',
        rarity: 0,
    };
}

function makeGroup(accountMarker, types) {
    const now = 1_800_000_000;
    const head = {
        id: GROUP_ID,
        group_id: GROUP_ID,
        name: '萌宠成长日记',
        start_time: now - 3600,
        end_time: now + 3600,
        desc: JSON.stringify({ tips: { txt: ['活动说明'] } }),
    };
    return {
        group: {
            head,
            children: [
                {
                    head: { ...head, id: PET_ID, group_id: GROUP_ID, name: '比熊之家' },
                    pet_treasure_hunt: {
                        nurture: { cg_played: true, growth: accountMarker, stage: 1, dog_granted: false },
                        feed: { feed_count: 2 },
                        hunt: { treasure_count: 0, treasure_total: 0, lucky_star_gained_total: 0, treasure_cost: [{ id: 1028, count: 700 }] },
                        story: { stories: [] },
                        battle: { charm_daily_pool: [101, 102], charm_equipped: [], battle_count: 0 },
                        pool: { treasures: [] },
                        plunder: { plunder_compensation_count: 0 },
                    },
                },
                {
                    head: { ...head, id: SEEDS_ID, group_id: GROUP_ID, name: '每日种子礼包' },
                    mega_event: { rewards: [{ unlock_day: 1, claimable: true, claimed: false, reward: [{ id: 29004, count: 2 }] }] },
                },
                {
                    head: { ...head, id: SHOP_ID, group_id: GROUP_ID, name: '拾物小铺' },
                    shop: { goods: [{ id: 50, name: '幸运星', item: [{ id: 1029, count: 1 }], cost: [{ id: 1028, count: 1 }], purchase_limit: 5, purchased_count: 0, order: 1, category_tag: '活动' }] },
                },
            ],
        },
    };
}

function makeDeps(types, accountMarker, overrides = {}) {
    const groupReply = types.groupReply.encode(types.groupReply.create(makeGroup(accountMarker, types))).finish();
    const shopReply = types.reply.encode(types.reply.create({
        activity_id: SHOP_ID,
        operate_type: 7,
        data: makeGroup(accountMarker, types).group.children[2],
    })).finish();
    const sent = [];
    const sendMsgAsync = async (service, method, body) => {
        sent.push({ service, method, body: Buffer.from(body) });
        if (method === 'GetGroup') return { body: groupReply };
        if (method === 'Operate') {
            const decoded = types.request.decode(body);
            const activityId = String(decoded.activity_id);
            if (activityId === SHOP_ID) return { body: shopReply };
            const operationType = Number(decoded.operate_type);
            const operationKey = Object.keys(OPERATIONS).find(key => OPERATIONS[key][0] === operationType);
            const selector = operationKey ? OPERATIONS[operationKey][1] : null;
            const response = { activity_id: activityId, operate_type: operationType };
            if (selector) response[selector] = {};
            if (selector === 'pet_treasure_hunt_feed') response[selector] = { growth: accountMarker + 700, stage: 1, feed_count: 3, costs: [{ id: 1028, count: 700 }], rewards: [] };
            return { body: types.reply.encode(types.reply.create(response)).finish() };
        }
        throw new Error(`unexpected method ${method}`);
    };
    return {
        types: {
            ...types,
            GetGroupRequest: types.groupRequest,
            PetDiaryOperateRequest: types.request,
            PetDiaryOperateReply: types.reply,
            PetDiaryGetGroupReply: types.groupReply,
            ClaimSolarTermsRequest: types.solarRequest,
            ClaimSolarTermsReply: types.solarReply,
        },
        sendMsgAsync: overrides.sendMsgAsync || sendMsgAsync,
        getBag: async () => ({ items: [{ id: 1028, count: 700 }, { id: 1029, count: 3 }] }),
        getBagItems: bag => bag.items || [],
        getServerTimeSec: () => 1_800_000_000,
        itemDto,
        int64String,
        int64Number,
        textContent: value => ({ title: '', paragraphs: JSON.parse(String(value || '{}')).tips?.txt || [] }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        positiveDecimal: (value, code, label) => {
            const str = String(value || '');
            if (!/^[1-9]\d*$/.test(str)) throw Object.assign(new Error(`${label}无效`), { code });
            return str;
        },
        serializeMutation: operation => operation(),
        getCurrentSolarTerms: overrides.getCurrentSolarTerms || (async () => ({ serverTime: 1_800_000_000, terms: [] })),
        activityStateStore: overrides.activityStateStore,
        sent,
    };
}

test('萌宠成长日记 GetGroup and Operate requests use the independent activity protocol', async () => {
    const types = await loadTypes();
    const request = types.request.create({
        activity_id: PET_ID,
        operate_type: 29,
        pet_treasure_hunt_feed: {},
    });
    const decoded = types.request.decode(types.request.encode(request).finish());
    assert.equal(String(decoded.activity_id), PET_ID);
    assert.equal(Number(decoded.operate_type), 29);
    assert.ok(decoded.pet_treasure_hunt_feed);

    const groupRequest = types.groupRequest.create({ group_id: GROUP_ID });
    const decodedGroup = types.groupRequest.decode(types.groupRequest.encode(groupRequest).finish());
    assert.equal(String(decodedGroup.group_id), GROUP_ID);
    assert.deepEqual(Object.keys(OPERATIONS).sort(), [
        'battle', 'claimDog', 'compensation', 'draw', 'equipCharm', 'exchange', 'feed',
        'initialize', 'markStories', 'openTreasure', 'refreshCharm', 'seeds', 'skipBattle', 'story',
    ].sort());
});

test('萌宠活动快照读取校验 group、shop 和种子礼包回包字段', async () => {
    const types = await loadTypes();
    const deps = makeDeps(types, 1234);
    const service = createPetDiaryService(deps);
    const snapshot = await service.getPetDiary();

    assert.equal(snapshot.groupId, GROUP_ID);
    assert.equal(snapshot.activityId, PET_ID);
    assert.equal(snapshot.nurture.growth, 1234);
    assert.equal(snapshot.nurture.feedCount, 2);
    assert.equal(snapshot.seeds.canClaim, true);
    assert.equal(snapshot.shop.length, 1);
    assert.equal(snapshot.shop[0].name, '幸运星');
    assert.equal(deps.sent[0].method, 'GetGroup');
    assert.equal(deps.sent[1].method, 'Operate');
    assert.equal(String(types.groupRequest.decode(deps.sent[0].body).group_id), GROUP_ID);
});

test('萌宠活动服务按实例隔离账号快照，不共享 pending 状态或成长数据', async () => {
    const types = await loadTypes();
    const accountA = createPetDiaryService(makeDeps(types, 111));
    const accountB = createPetDiaryService(makeDeps(types, 222));
    const [snapshotA, snapshotB] = await Promise.all([accountA.getPetDiary(), accountB.getPetDiary()]);
    assert.equal(snapshotA.nurture.growth, 111);
    assert.equal(snapshotB.nurture.growth, 222);
    assert.notEqual(snapshotA, snapshotB);
});

test('萌宠自动任务只执行已开启且当前可用的动作，并跳过完整页面刷新', async () => {
    const types = await loadTypes();
    const deps = makeDeps(types, 321);
    const service = createPetDiaryService(deps);
    const result = await service.runPetDiaryAutomation({
        pet_diary_seed_auto_claim: true,
        pet_diary_story_auto_claim: true,
    });

    assert.equal(result.active, true);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.completed.map(entry => entry.action), ['seeds']);
    const operations = deps.sent
        .filter(call => call.method === 'Operate')
        .map(call => types.request.decode(call.body));
    assert.equal(operations.some(request => String(request.activity_id) === SEEDS_ID && Number(request.operate_type) === 21), true);
    assert.equal(operations.some(request => String(request.activity_id) === SHOP_ID && Number(request.operate_type) === 7), false);
});

test('投喂操作提交正确的操作号、selector，并校验回包一致性', async () => {
    const types = await loadTypes();
    const deps = makeDeps(types, 444);
    const service = createPetDiaryService(deps);
    const result = await service.operatePetDiary('feed');
    assert.equal(result.action, 'feed');
    assert.equal(result.result.feed_count, 3);
    const operationCall = deps.sent.find(call => call.method === 'Operate' && String(types.request.decode(call.body).activity_id) === PET_ID);
    assert.ok(operationCall);
    const request = types.request.decode(operationCall.body);
    assert.equal(Number(request.operate_type), 29);
    assert.ok(request.pet_treasure_hunt_feed);

    const badDeps = makeDeps(types, 555, {
        sendMsgAsync: async (serviceName, method, body) => {
            if (method === 'GetGroup') return { body: types.groupReply.encode(types.groupReply.create(makeGroup(555, types))).finish() };
            if (method === 'Operate') {
                const decoded = types.request.decode(body);
                return { body: types.reply.encode(types.reply.create({ activity_id: String(decoded.activity_id), operate_type: 28, pet_treasure_hunt_feed: {} })).finish() };
            }
            throw new Error(`unexpected method ${method}`);
        },
    });
    const badService = createPetDiaryService(badDeps);
    await assert.rejects(() => badService.operatePetDiary('feed'), /活动响应不匹配/);
});

test('节令小礼领取回包使用 term.id，并要求领取后状态为 3', async () => {
    const types = await loadTypes();
    const solarRoot = new protobuf.Root();
    await solarRoot.load([
        path.join(__dirname, '..', 'src', 'proto', 'corepb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'solartermspb.proto'),
    ], { keepCase: true });
    const claimReplyType = solarRoot.lookupType('gamepb.solartermspb.ClaimSolarTermsReply');
    const term = { id: 8, status: 3, begin_time: 1_799_999_000, end_time: 1_800_001_000, rewards: [{ id: 1002, count: 200 }] };
    const deps = makeDeps(types, 333, {
        getCurrentSolarTerms: async () => ({ serverTime: 1_800_000_000, terms: [{ id: '8', status: 2, startTime: 1_799_999_000, endTime: 1_800_001_000, canClaim: true, rewards: [] }] }),
    });
    const originalSend = deps.sendMsgAsync;
    deps.sendMsgAsync = async (service, method, body) => {
        if (service === 'gamepb.solartermspb.SolarTermsService') {
            deps.sent.push({ service, method, body: Buffer.from(body) });
            return { body: claimReplyType.encode(claimReplyType.create({ term, rewards: [{ id: 1002, count: 200 }] })).finish() };
        }
        return originalSend(service, method, body);
    };
    const service = createPetDiaryService(deps);
    const result = await service.operatePetDiary('solar', { termId: '8' });
    assert.equal(result.message, '节令好礼领取成功');
    assert.equal(result.rewards[0].id, '1002');
});

test('萌宠操作成功后先持久化领取状态，后续刷新失败也不会丢失成功结果', async () => {
    const types = await loadTypes();
    const marked = [];
    let getGroupCount = 0;
    const stateStore = {
        markClaimed(_descriptor, key) {
            marked.push(key);
        },
        markCompleted() {},
        syncConfirmed() {
            return { claimed: Object.fromEntries(marked.map(key => [key, true])), completed: {} };
        },
    };
    const deps = makeDeps(types, 777, { activityStateStore: stateStore });
    const originalSend = deps.sendMsgAsync;
    deps.sendMsgAsync = async (service, method, body) => {
        if (method === 'GetGroup') {
            getGroupCount += 1;
            if (getGroupCount > 1) throw new Error('刷新暂时失败');
        }
        return originalSend(service, method, body);
    };

    const service = createPetDiaryService(deps);
    const result = await service.operatePetDiary('seeds');

    assert.deepEqual(marked, ['seed:1']);
    assert.match(result.refreshError, /刷新暂时失败/);
    assert.equal(result.action, 'seeds');
});

test('节令小礼领取成功后立即按活动窗口持久化', async () => {
    const types = await loadTypes();
    const marked = [];
    const term = { id: 8, status: 3, begin_time: 1_799_999_000, end_time: 1_800_001_000 };
    const deps = makeDeps(types, 888, {
        activityStateStore: {
            markClaimed(descriptor, key) {
                marked.push({ descriptor, key });
            },
            markCompleted() {},
            syncConfirmed() {
                return { claimed: {}, completed: {} };
            },
        },
        getCurrentSolarTerms: async () => ({
            serverTime: 1_800_000_000,
            terms: [{ id: '8', status: 2, startTime: 1_799_999_000, endTime: 1_800_001_000, canClaim: true }],
        }),
    });
    const originalSend = deps.sendMsgAsync;
    deps.sendMsgAsync = async (service, method, body) => {
        if (service === 'gamepb.solartermspb.SolarTermsService') {
            return {
                body: types.solarReply.encode(types.solarReply.create({ term, rewards: [] })).finish(),
            };
        }
        return originalSend(service, method, body);
    };

    const service = createPetDiaryService(deps);
    await service.operatePetDiary('solar', { termId: '8' });

    assert.equal(marked.length, 1);
    assert.equal(marked[0].key, 'solar:8');
    assert.equal(marked[0].descriptor.activityId, PET_ID);
});
