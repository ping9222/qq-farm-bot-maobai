/**
 * 当前赛季活动 - 协议编码、发送和响应解码
 */

const { sendMsgAsync } = require('../../utils/network');
const { types } = require('../../utils/proto');

const ACTIVITY_REQUEST_TIMEOUT_MS = 8000;

async function getActivityList() {
    const body = types.ActivityListRequest.encode(
        types.ActivityListRequest.create({}),
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.activitypb.ActivityService',
        'List',
        body,
        ACTIVITY_REQUEST_TIMEOUT_MS,
    );
    return types.ZongxiangListReply.decode(replyBody);
}

function createSeasonInfoRefreshBody() {
    // proto3 编码器会省略默认值 0，但官方刷新请求明确发送 `08 00`。
    // 抓包中的 `08 01` 只用于首次进入，页面刷新必须使用 query_type=0。
    return Buffer.from([0x08, 0x00]);
}

async function getSeasonInfo() {
    const body = createSeasonInfoRefreshBody();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.seasonpb.SeasonService',
        'GetSeasonInfo',
        body,
        ACTIVITY_REQUEST_TIMEOUT_MS,
    );
    return types.SeasonGetInfoReply.decode(replyBody);
}

async function claimBattlePassRewards() {
    const body = types.SeasonClaimRewardsRequest.encode(
        types.SeasonClaimRewardsRequest.create({}),
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.seasonpb.SeasonService',
        'ClaimBattlePassRewards',
        body,
        ACTIVITY_REQUEST_TIMEOUT_MS,
    );
    return types.SeasonClaimRewardsReply.decode(replyBody);
}

async function claimStargazing(activityId) {
    const body = types.ActivityOperateRequest.encode(
        types.ActivityOperateRequest.create({
            activity_id: activityId,
            operate_type: 21,
            // 官方请求会携带 field 119 的零长度消息，不能省略。
            stargazing_claim: Buffer.alloc(0),
        }),
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.activitypb.ActivityService',
        'Operate',
        body,
        ACTIVITY_REQUEST_TIMEOUT_MS,
    );
    return types.ZongxiangOperateReply.decode(replyBody);
}

async function buyShopGoods(activityId, goodsId, count) {
    const body = types.ActivityOperateRequest.encode(
        types.ActivityOperateRequest.create({
            activity_id: activityId,
            operate_type: 1,
            hefeng_exchange: {
                goods_id: goodsId,
                count,
            },
        }),
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.activitypb.ActivityService',
        'Operate',
        body,
        ACTIVITY_REQUEST_TIMEOUT_MS,
    );
    return types.ZongxiangOperateReply.decode(replyBody);
}

async function operateQingniang(activityId, operateType, payload = {}) {
    const body = types.ActivityOperateRequest.encode(
        types.ActivityOperateRequest.create({
            activity_id: activityId,
            operate_type: operateType,
            ...payload,
        }),
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.activitypb.ActivityService',
        'Operate',
        body,
        ACTIVITY_REQUEST_TIMEOUT_MS,
    );
    return types.ZongxiangOperateReply.decode(replyBody);
}

async function getSolarTerms() {
    const body = types.GetSolarTermsRequest.encode(
        types.GetSolarTermsRequest.create({}),
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.solartermspb.SolarTermsService',
        'GetSolarTerms',
        body,
        ACTIVITY_REQUEST_TIMEOUT_MS,
    );
    return types.GetSolarTermsReply.decode(replyBody);
}

async function claimSolarTerm(termId) {
    const body = types.ClaimSolarTermsRequest.encode(
        types.ClaimSolarTermsRequest.create({ term_id: termId }),
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.solartermspb.SolarTermsService',
        'ClaimSolarTerms',
        body,
        ACTIVITY_REQUEST_TIMEOUT_MS,
    );
    return types.ClaimSolarTermsReply.decode(replyBody);
}

module.exports = {
    getActivityList,
    getSeasonInfo,
    claimBattlePassRewards,
    claimStargazing,
    buyShopGoods,
    operateQingniang,
    getSolarTerms,
    claimSolarTerm,
    createSeasonInfoRefreshBody,
};
