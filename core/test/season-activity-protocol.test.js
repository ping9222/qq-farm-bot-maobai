const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { createSeasonInfoRefreshBody } = require('../src/services/season-activity/api');
const { _test: seasonActivityTest } = require('../src/services/season-activity/service');
const { getDefaultAccountConfig } = require('../src/models/store');

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '..', 'src', 'proto', 'corepb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'activitypb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'seasonpb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'solartermspb.proto'),
    ], { keepCase: true });
    return {
        activityRequest: root.lookupType('gamepb.activitypb.OperateRequest'),
        activityModule: root.lookupType('gamepb.activitypb.ZongxiangActivityModule'),
        solarTermsReply: root.lookupType('gamepb.solartermspb.GetSolarTermsReply'),
    };
}

test('season activity requests match the confirmed live wire format', async () => {
    const { activityRequest } = await loadTypes();
    const encodeHex = (type, value) => Buffer.from(
        type.encode(type.create(value)).finish(),
    ).toString('hex');

    assert.equal(
        createSeasonInfoRefreshBody().toString('hex'),
        '0800',
    );
    assert.equal(
        encodeHex(activityRequest, {
            activity_id: 2026072701,
            operate_type: 21,
            stargazing_claim: Buffer.alloc(0),
        }),
        '08fdd48dc6071015ba0700',
    );
    assert.equal(
        encodeHex(activityRequest, {
            activity_id: 2026072702,
            operate_type: 1,
            hefeng_exchange: { goods_id: 35, count: 1 },
        }),
        '08fed48dc6071001aa060408231001',
    );
});

test('season and stargazing auto claim are disabled by default', () => {
    const automation = getDefaultAccountConfig().automation;
    assert.equal(automation.season_activity_auto_claim, false);
    assert.equal(automation.season_activity_stargazing_auto_claim, false);
    assert.equal(automation.solar_calendar_claim_events, false);
    assert.equal(automation.solar_calendar_claim_seasons, false);
    assert.equal(automation.solar_calendar_answer_quiz, false);
    assert.equal(automation.muge_auto_claim_rewards, false);
    assert.deepEqual(automation.mystery_shop_auto_buy_currencies, [1001, 1002, 1005]);
    assert.equal(automation.pet_diary_story_auto_claim, true);
    for (const key of [
        'pet_diary_seed_auto_claim',
        'pet_diary_dog_auto_claim',
        'pet_diary_escort_auto_claim',
        'pet_diary_compensation_auto_claim',
        'pet_diary_feed_auto',
        'pet_diary_treasure_auto',
    ]) assert.equal(automation[key], false, `${key} should be opt-in`);
});

test('activity buff 2002 matches the current event configuration', () => {
    const buffs = require('../src/gameConfig/BuffCfg.json');
    assert.deepEqual(buffs.find(buff => buff.id === 2002), {
        id: 2002,
        source_type: '活动加成',
        source_param: 2026111801,
        attr_id: '活动收获经验加成',
        attr_value: 2000,
    });
});

test('stargazing reward details survive protobuf decoding', async () => {
    const { activityModule } = await loadTypes();
    const encoded = activityModule.encode(activityModule.create({
        stargazing: {
            current_day: 3,
            cycle_days: 28,
            daily_rewards: [{
                day: 3,
                available: true,
                claimed: false,
                rewards: [{ id: 1023, count: 300 }],
            }],
            constellations: [{
                day: 3,
                name: '氐宿',
                star_map: 'star-map',
                detail_json: '{"category":"东方苍龙","explain":"苍龙之胸"}',
            }],
        },
    })).finish();
    const decoded = activityModule.decode(encoded);

    assert.equal(decoded.stargazing.current_day, 3);
    assert.equal(Number(decoded.stargazing.daily_rewards[0].rewards[0].id), 1023);
    assert.equal(decoded.stargazing.constellations[0].name, '氐宿');
});

test('stargazing auto claim recognizes an already handled game day', () => {
    assert.equal(seasonActivityTest.isNoClaimableStargazingError(
        new Error('ActivityService.Operate 错误: code=1034038 当前无可领取的奖励节点'),
    ), true);
    assert.equal(seasonActivityTest.isNoClaimableStargazingError(
        new Error('ActivityService.Operate 错误: code=1000034 网络繁忙'),
    ), false);

    assert.equal(seasonActivityTest.getStargazingClaimability({
        stargazing: {
            daily_rewards: [
                { day: 1, available: true, claimed: true },
                { day: 2, available: false, claimed: false },
            ],
        },
    }), false);
    assert.equal(seasonActivityTest.getStargazingClaimability({
        stargazing: {
            daily_rewards: [
                { day: 1, available: true, claimed: false },
            ],
        },
    }), true);
    assert.equal(seasonActivityTest.getStargazingClaimability({
        stargazing: { daily_rewards: [] },
    }), null);
});

test('solar terms protocol exposes term schedule and rewards', async () => {
    const { solarTermsReply } = await loadTypes();
    const encoded = solarTermsReply.encode(solarTermsReply.create({
        server_time: 1785430800,
        config: { status: 1, activity_id: 2026073101 },
        terms: [{
            id: 8,
            name: '大暑',
            status: 2,
            begin_time: 1784822400,
            end_time: 1785513599,
            rewards: [{ id: 1002, count: 200 }],
        }],
    })).finish();
    const decoded = solarTermsReply.decode(encoded);

    assert.equal(decoded.terms[0].name, '大暑');
    assert.equal(Number(decoded.terms[0].rewards[0].count), 200);
});
