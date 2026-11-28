/**
 * 每日分享奖励。
 *
 * 新版协议的 ReportShare 不再返回 success 布尔值，ClaimShareReward
 * 的奖励列表位于字段 1。旧代码按字段 3 读取会触发 protobuf 越界：
 * "index out of range: 34 + 10 > 34"。
 */

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { log, toNum } = require('../utils/utils');
const { getTodayKey } = require('../utils/date-utils');
const { getItemById } = require('../config/gameConfig');

const DAILY_KEY = 'daily_share';
const CHECK_COOLDOWN_MS = 10 * 60 * 1000;

let checkedDateKey = '';
let claimedDateKey = '';
let lastCheckAt = 0;
let lastClaimAt = 0;
let lastStatus = 'unchecked';
let lastCanShare = null;

function getDateKey() {
    return getTodayKey();
}

function isAlreadyClaimedError(err) {
    const code = Number(err && err.code) || 0;
    const msg = String((err && err.message) || err || '');
    return code === 1009001 || msg.includes('code=1009001') || msg.includes('已经领取') || msg.includes('已领取');
}

function markCheckedToday() {
    checkedDateKey = getDateKey();
}

function markClaimedToday() {
    claimedDateKey = getDateKey();
    checkedDateKey = claimedDateKey;
}

function isClaimedToday() {
    return claimedDateKey === getDateKey();
}

function getRewardSummary(items) {
    const list = Array.isArray(items) ? items : [];
    const summary = [];
    for (const item of list) {
        const id = toNum(item && item.id);
        const count = toNum(item && item.count);
        if (count <= 0) continue;
        if (id === 1 || id === 1001) summary.push(`金币${count}`);
        else if (id === 2 || id === 1101) summary.push(`经验${count}`);
        else if (id === 1002) summary.push(`点券${count}`);
        else {
            const item = getItemById(id);
            const name = String(item && (item.name || item.item_name || item.title) || '').trim();
            summary.push(`${name || `物品#${id}`}x${count}`);
        }
    }
    return summary.join('/');
}

async function checkCanShare() {
    const body = types.CheckCanShareRequest.encode(types.CheckCanShareRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.sharepb.ShareService', 'CheckCanShare', body,
    );
    return types.CheckCanShareReply.decode(replyBody);
}

async function reportShare() {
    // 抓包确认：field_1=1、field_4=42 才是每日分享入口。
    const body = types.ReportShareRequest.encode(types.ReportShareRequest.create({
        field_1: 1,
        field_4: 42,
    })).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.sharepb.ShareService', 'ReportShare', body,
    );
    return types.ReportShareReply.decode(replyBody);
}

async function claimShareReward() {
    const body = types.ClaimShareRewardRequest.encode(types.ClaimShareRewardRequest.create({
        field_1: true,
    })).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.sharepb.ShareService', 'ClaimShareReward', body,
    );
    return types.ClaimShareRewardReply.decode(replyBody);
}

/** 检查并领取当天分享奖励；force 只用于手动重试，不改变协议。 */
async function performDailyShare(force = false) {
    const now = Date.now();
    if (!force && isClaimedToday()) return false;
    if (!force && now - lastCheckAt < CHECK_COOLDOWN_MS) return false;
    lastCheckAt = now;

    try {
        const status = await checkCanShare();
        const canShare = !!(status && status.can_share);
        lastCanShare = canShare;
        markCheckedToday();
        if (!canShare) {
            lastStatus = 'unavailable';
            log('分享', '今日暂无可领取分享奖励', { module: 'task', event: DAILY_KEY, result: 'none' });
            return false;
        }

        // ReportShare 成功只代表上报已接受，不检查不存在的 success 字段。
        await reportShare();
        const reply = await claimShareReward();
        const items = Array.isArray(reply && reply.items) ? reply.items : [];
        const reward = getRewardSummary(items);
        lastStatus = 'ok';
        lastClaimAt = Date.now();
        markClaimedToday();
        log('分享', reward ? `领取成功 → ${reward}` : '领取成功', {
            module: 'task', event: DAILY_KEY, result: 'ok', count: items.length,
        });
        return true;
    } catch (err) {
        if (isAlreadyClaimedError(err)) {
            lastStatus = 'already_claimed';
            lastClaimAt = Date.now();
            markClaimedToday();
            log('分享', '今日分享奖励已领取', { module: 'task', event: DAILY_KEY, result: 'already_claimed' });
            return false;
        }
        lastStatus = 'error';
        log('分享', `领取失败: ${err && err.message ? err.message : String(err)}`, {
            module: 'task', event: DAILY_KEY, result: 'error',
        });
        return false;
    }
}

module.exports = {
    reportShare,
    performDailyShare,
    getShareDailyState: () => ({
        key: DAILY_KEY,
        checkedToday: checkedDateKey === getDateKey(),
        doneToday: isClaimedToday(),
        status: lastStatus,
        canShare: lastCanShare,
        lastCheckAt,
        lastClaimAt,
    }),
};
