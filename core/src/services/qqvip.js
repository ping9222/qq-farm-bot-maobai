/**
 * QQ 会员每日礼包 / 特权奖励
 *
 * 实现说明：
 *   早期服务端只有 GetDailyGiftStatus / ClaimDailyGift 两个旧版 RPC，
 *   现已被 GetQQVipRewardsStatus / ClaimQQVipRewards 取代。
 *   新版服务端会把当前可领的所有档位（active_configs）一次性下发，
 *   客户端把这些档位的 id 收集起来一次性 ClaimQQVipRewards 即可，
 *   服务端会做幂等过滤（已领档位不会重复发放）。
 *
 *   领取回包三类内容要合并展示：
 *     - rewards                (金币、经验、点券等普通物品)
 *     - granted_skin_item_ids  (皮肤 itemId)
 *     - granted_avatar_frame_item_ids (头像框 itemId)
 *
 * 触发：
 *   worker 每日任务调用 performDailyVipGift(force)。
 *   NTF DailyGiftStatusChangedNTF / VipInfoUpdatedNTF 由 network.js 接收，
 *   会重置 lastCheckAt 让下次循环重新拉取状态。
 */

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { log, toNum } = require('../utils/utils');
const { getTodayKey } = require('../utils/date-utils');

const DAILY_KEY = 'vip_daily_gift';
const CHECK_COOLDOWN_MS = 10 * 60 * 1000;

let doneDateKey = '';
let skippedDateKey = '';
let lastCheckAt = 0;
let lastClaimAt = 0;
let lastResult = '';
let lastQqSvip = null;
let lastCanClaim = null;
let lastHasRedpoint = null;
let lastRewardCount = 0;
let lastRewardSummary = '';
let lastGrantedSkins = 0;
let lastGrantedFrames = 0;

function getDateKey() {
    return getTodayKey();
}

function markDoneToday() {
    doneDateKey = getDateKey();
}

function isDoneToday() {
    return doneDateKey === getDateKey();
}

/** 把 Item 列表解析为可读字符串 */
function summarizeItems(items) {
    const { getItemById } = require('../config/gameConfig');
    const list = Array.isArray(items) ? items : [];
    const out = [];
    for (const it of list) {
        const id = toNum(it && it.id);
        const count = toNum(it && it.count);
        if (count <= 0) continue;
        if (id === 1 || id === 1001) out.push(`金币${count}`);
        else if (id === 2 || id === 1101) out.push(`经验${count}`);
        else if (id === 1002) out.push(`点券${count}`);
        else if (id === 1003) out.push(`钻石${count}`);
        else {
            const info = getItemById(id);
            const name = info && info.name ? info.name : `物品#${id}`;
            out.push(`${name}x${count}`);
        }
    }
    return out.join('/');
}

/** 把皮肤/头像框 itemId 数组合并到展示里 */
function summarizeGrantedIds(ids, prefix) {
    const { getItemById } = require('../config/gameConfig');
    const list = Array.isArray(ids) ? ids : [];
    const out = [];
    for (const v of list) {
        const id = toNum(v);
        if (id <= 0) continue;
        const info = getItemById(id);
        const name = info && info.name ? info.name : `${prefix}#${id}`;
        out.push(`${name}x1`);
    }
    return out;
}

function isAlreadyClaimedError(err) {
    const msg = String((err && err.message) || '');
    if (msg.includes('code=1021001') || msg.includes('code=1021002')) return true;
    return msg.includes('code=1021002') || msg.includes('今日已领取') || msg.includes('已领取');
}

// ====================== RPC ======================

async function getQQVipRewardsStatus() {
    const body = types.GetQQVipRewardsStatusRequest.encode(
        types.GetQQVipRewardsStatusRequest.create({})
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.qqvippb.QQVipService',
        'GetQQVipRewardsStatus',
        body
    );
    return types.GetQQVipRewardsStatusReply.decode(replyBody);
}

async function claimQQVipRewards(configIds) {
    const req = types.ClaimQQVipRewardsRequest.create({
        config_ids: (configIds || []).map((v) => {
            if (v && v.toNumber) return v.toNumber();
            return Number(v);
        }),
    });
    const body = types.ClaimQQVipRewardsRequest.encode(req).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.qqvippb.QQVipService',
        'ClaimQQVipRewards',
        body
    );
    return types.ClaimQQVipRewardsReply.decode(replyBody);
}

async function markQQVipRedpointViewed() {
    try {
        const body = types.MarkQQVipRedpointViewedRequest.encode(
            types.MarkQQVipRedpointViewedRequest.create({})
        ).finish();
        await sendMsgAsync('gamepb.qqvippb.QQVipService', 'MarkQQVipRedpointViewed', body);
    } catch (e) {
        // 清红点失败不影响主流程
        log('会员', `清红点失败(忽略): ${e.message}`, {
            module: 'task', event: DAILY_KEY, result: 'warn',
        });
    }
}

// ====================== 主流程 ======================

/**
 * 主动领取 QQ 会员每日礼包 / 特权奖励
 * 1. 拉 GetQQVipRewardsStatus
 * 2. 若不是会员 → 跳过 (没法领)
 * 3. 若 can_claim || rewards_can_claim → 收集所有 active_configs[].id
 * 4. 调 ClaimQQVipRewards 一次性领取
 * 5. 合并 rewards + granted_skin_item_ids + granted_avatar_frame_item_ids 展示
 * 6. 清红点
 */
async function performDailyVipGift(force = false) {
    const now = Date.now();
    if (skippedDateKey === getDateKey()) return false;
    if (!force && isDoneToday()) return false;
    if (!force && now - lastCheckAt < CHECK_COOLDOWN_MS) return false;
    lastCheckAt = now;

    // 1. 拉状态
    let status;
    try {
        status = await getQQVipRewardsStatus();
    } catch (e) {
        if (isAlreadyClaimedError(e)) {
            markDoneToday();
            skippedDateKey = getDateKey();
            lastResult = 'daily_skipped';
            lastCanClaim = false;
            return false;
        }
        lastResult = 'error';
        log('会员', `查询QQVip状态失败: ${e.message}`, {
            module: 'task', event: DAILY_KEY, result: 'error',
        });
        return false;
    }

    const isVip = !!(status && status.is_qq_vip);
    const canClaim = !!(status && status.can_claim);
    const rewardsCanClaim = !!(status && status.rewards_can_claim);
    const hasRedpoint = !!(status && status.has_redpoint);
    lastQqSvip = isVip;
    lastCanClaim = canClaim || rewardsCanClaim;
    lastHasRedpoint = hasRedpoint;

    // 非会员没得领
    if (!isVip) {
        markDoneToday();
        lastResult = 'not_vip';
        log('会员', '当前非QQ会员，无可领取礼包', {
            module: 'task', event: DAILY_KEY, result: 'not_vip',
        });
        return false;
    }

    // 会员但今天没得领
    if (!canClaim && !rewardsCanClaim) {
        markDoneToday();
        lastResult = 'none';
        log('会员', '今日暂无可领取会员礼包', {
            module: 'task', event: DAILY_KEY, result: 'none',
        });
        return false;
    }

    // 2. 收集所有档位 id
    const configs = Array.isArray(status.active_configs) ? status.active_configs : [];
    const configIds = [];
    for (const c of configs) {
        const id = c && toNum(c.id);
        if (id > 0) configIds.push(id);
    }

    if (configIds.length === 0) {
        // 状态显示可领但服务端没下发档位 → 兜底回退到旧版 ClaimDailyGift
        log('会员', 'active_configs 为空，回退旧版 ClaimDailyGift', {
            module: 'task', event: DAILY_KEY, result: 'fallback',
        });
        try {
            const body = types.ClaimDailyGiftRequest.encode(
                types.ClaimDailyGiftRequest.create({})
            ).finish();
            const { body: replyBody } = await sendMsgAsync(
                'gamepb.qqvippb.QQVipService',
                'ClaimDailyGift',
                body
            );
            const rep = types.ClaimDailyGiftReply.decode(replyBody);
            const rewards = Array.isArray(rep && rep.rewards) ? rep.rewards : [];
            const summary = summarizeItems(rewards);
            lastRewardCount = rewards.length;
            lastRewardSummary = summary;
            lastResult = 'ok';
            lastClaimAt = Date.now();
            markDoneToday();
            log('会员', summary ? `领取成功(旧版) → ${summary}` : '领取成功(旧版)', {
                module: 'task', event: DAILY_KEY, result: 'ok', count: rewards.length,
            });
            return true;
        } catch (e) {
            if (isAlreadyClaimedError(e)) {
                markDoneToday();
                skippedDateKey = getDateKey();
                lastClaimAt = Date.now();
                lastResult = 'ok';
                log('会员', '今日会员礼包已领取(旧版回退检测)', {
                    module: 'task', event: DAILY_KEY, result: 'ok',
                });
                return false;
            }
            lastResult = 'error';
            log('会员', `旧版领取失败: ${e.message}`, {
                module: 'task', event: DAILY_KEY, result: 'error',
            });
            return false;
        }
    }

    // 3. 一次性领取
    let rep;
    try {
        rep = await claimQQVipRewards(configIds);
    } catch (e) {
        if (isAlreadyClaimedError(e)) {
            markDoneToday();
            skippedDateKey = getDateKey();
            lastClaimAt = Date.now();
            lastResult = 'ok';
            log('会员', '今日会员礼包已领取(回包检测)', {
                module: 'task', event: DAILY_KEY, result: 'ok',
            });
            return false;
        }
        lastResult = 'error';
        log('会员', `领取会员礼包失败: ${e.message}`, {
            module: 'task', event: DAILY_KEY, result: 'error',
        });
        return false;
    }

    // 4. 合并三类奖励展示
    const rewards = Array.isArray(rep && rep.rewards) ? rep.rewards : [];
    const skinIds = Array.isArray(rep && rep.granted_skin_item_ids) ? rep.granted_skin_item_ids : [];
    const frameIds = Array.isArray(rep && rep.granted_avatar_frame_item_ids) ? rep.granted_avatar_frame_item_ids : [];

    const parts = [];
    const rewardSummary = summarizeItems(rewards);
    if (rewardSummary) parts.push(rewardSummary);
    const skinSummary = summarizeGrantedIds(skinIds, '皮肤');
    if (skinSummary.length) parts.push(skinSummary.join('/'));
    const frameSummary = summarizeGrantedIds(frameIds, '头像框');
    if (frameSummary.length) parts.push(frameSummary.join('/'));
    const allSummary = parts.join(' | ');

    lastRewardCount = rewards.length;
    lastRewardSummary = allSummary;
    lastGrantedSkins = skinIds.length;
    lastGrantedFrames = frameIds.length;
    lastClaimAt = Date.now();
    lastResult = 'ok';
    markDoneToday();

    log('会员', allSummary ? `领取成功 → ${allSummary}` : '领取成功', {
        module: 'task',
        event: DAILY_KEY,
        result: 'ok',
        count: rewards.length,
        skins: skinIds.length,
        frames: frameIds.length,
    });

    // 5. 清红点 (异步，失败不影响主流程)
    if (hasRedpoint) {
        markQQVipRedpointViewed().catch(() => {});
    }

    return true;
}

// ====================== NTF 处理 ======================

/** 收到 DailyGiftStatusChangedNTF 时调用 */
function onDailyGiftStatusChangedNTF(canClaim) {
    if (skippedDateKey === getDateKey()) return;
    log('会员', `收到推送 DailyGiftStatusChangedNTF can_claim=${canClaim}`, {
        module: 'task', event: DAILY_KEY, result: 'ntf',
    });
    // 状态变化 → 让下次循环重新检查
    lastCheckAt = 0;
    if (canClaim) {
        // 状态变可领 → 标记今天还没领
        doneDateKey = '';
    } else {
        // 不可领 → 直接标记今天已领
        markDoneToday();
    }
}

/** 收到 VipInfoUpdatedNTF 时调用 */
function onVipInfoUpdatedNTF() {
    log('会员', '收到推送 VipInfoUpdatedNTF，重置检查', {
        module: 'task', event: DAILY_KEY, result: 'ntf',
    });
    lastCheckAt = 0;
}

// ====================== 状态查询 ======================

function getVipDailyState() {
    return {
        key: DAILY_KEY,
        doneToday: isDoneToday(),
        lastCheckAt,
        lastClaimAt,
        result: lastResult,
        skippedToday: skippedDateKey === getDateKey(),
        isQqVip: lastQqSvip,
        canClaim: lastCanClaim,
        hasRedpoint: lastHasRedpoint,
        rewardCount: lastRewardCount,
        rewardSummary: lastRewardSummary,
        grantedSkins: lastGrantedSkins,
        grantedFrames: lastGrantedFrames,
    };
}

module.exports = {
    getQQVipRewardsStatus,
    performDailyVipGift,
    onDailyGiftStatusChangedNTF,
    onVipInfoUpdatedNTF,
    getVipDailyState,
};
