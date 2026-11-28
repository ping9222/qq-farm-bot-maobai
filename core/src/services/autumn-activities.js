'use strict';

const config = require('../activity-data/autumn-20260924.json');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getServerTimeSec, toNum } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');

const EVENTS = {
    wish: { groupId: 2026092400, id: 2026092401, field: 'wish_sign', title: '秋祈良愿' },
    happy: { groupId: 2026110100, id: 2026110104, field: 'share_reward', title: '快乐不独享' },
};
let mutationTail = Promise.resolve();

function eventFor(key) {
    if (Object.prototype.hasOwnProperty.call(EVENTS, key)) return EVENTS[key];
    throw Object.assign(new Error('未知活动'), { code: 'INVALID_AUTUMN_ACTIVITY' });
}

function reward(item) {
    const id = toNum(item && item.id);
    return { id, count: toNum(item && item.count), name: getItemById(id)?.name || `物品 #${id}`, image: getItemImageById(id) };
}

function findEntry(entry, id) {
    if (!entry) return null;
    if (toNum(entry.activity?.activity_id) === id) return entry;
    for (const child of entry.children || []) {
        const found = findEntry(child, id);
        if (found) return found;
    }
    return null;
}

async function query(key) {
    const event = eventFor(key);
    const body = types.AutumnGetGroupRequest.encode(types.AutumnGetGroupRequest.create({ group_id: event.groupId })).finish();
    const reply = await sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', body);
    const group = types.AutumnGetGroupReply.decode(reply.body).group;
    const entry = toNum(group?.activity?.activity_id) === event.groupId ? findEntry(group, event.id) : null;
    if (!entry || !entry[event.field]) throw Object.assign(new Error('活动动态状态未返回，请稍后刷新'), { code: 'AUTUMN_STATE_UNAVAILABLE' });
    return entry;
}

function normalize(key, entry) {
    const event = eventFor(key);
    const head = entry.activity || {};
    const now = getServerTimeSec();
    const startTime = toNum(head.begin_time);
    const endTime = toNum(head.end_time);
    const active = startTime > 0 && startTime <= now && endTime > now;
    const base = { key, id: String(event.id), title: event.title, serverTime: now * 1000, startTime: startTime * 1000, endTime: endTime * 1000, active, rules: [] };
    if (key === 'wish') {
        const state = entry.wish_sign || {};
        const pending = state.pending && toNum(state.pending.text_id) > 0 ? state.pending : null;
        return {
            ...base,
            remaining: toNum(state.remaining_count), day: toNum(state.activity_day),
            choices: config.choices.map(v => ({ id: v.choose_id, name: v.desc })),
            rewardDays: config.rewards.map(v => { const [id, count] = String(v.reward).split(':').map(Number); return { day: v.day_id, reward: reward({ id, count }) }; }),
            pending: pending ? { chooseId: toNum(pending.choose_id), textId: toNum(pending.text_id), day: toNum(pending.day_id), text: '', rewards: (pending.rewards || []).map(reward) } : null,
            canDraw: active && !pending && toNum(state.remaining_count) > 0,
            canClaim: active && !!pending,
        };
    }
    const summary = entry.share_reward?.summary;
    if (!summary || !summary.daily) throw Object.assign(new Error('快乐值进度未返回，请稍后刷新'), { code: 'AUTUMN_STATE_UNAVAILABLE' });
    return {
        ...base,
        score: toNum(summary.current_score), scoreItemId: toNum(summary.score_item_id),
        dailyReward: toNum(summary.daily_reward), firstShareReward: toNum(summary.first_share_reward),
        claimedCount: toNum(summary.daily.claimed_count), claimLimit: toNum(summary.daily.claim_limit),
        poolClaimedCount: toNum(summary.my_pool?.claimed_count), poolClaimLimit: toNum(summary.my_pool?.claim_limit),
        canClaimDaily: active && !summary.daily.daily_reward_claimed,
        canShare: active && !summary.daily.first_share_awarded,
        firstShareAwarded: !!summary.daily.first_share_awarded,
        canClaimMilestones: active && (summary.milestones || []).some(v => toNum(v.state) === 2),
        milestones: (summary.milestones || []).map(v => ({ id: String(v.tier_id), threshold: toNum(v.threshold), state: toNum(v.state), rewards: (v.rewards || []).map(reward) })),
    };
}

async function getAutumnActivity(key) { return normalize(key, await query(key)); }

const OPERATIONS = {
    draw: { key: 'wish', cmd: 51, field: 'wish_sign_draw' },
    claim: { key: 'wish', cmd: 52, field: 'wish_sign_claim' },
    // The milk-tea edition uses the current protocol operation numbers.
    daily: { key: 'happy', cmd: 74, field: 'share_reward_claim_daily' },
    milestones: { key: 'happy', cmd: 71, field: 'share_reward_claim_milestones' },
    share: { key: 'happy', cmd: 70, field: 'share_reward_share' },
    logs: { key: 'happy', cmd: 72, field: 'share_reward_get_logs' },
};

function parameters(action, state, input = {}) {
    if (!state.active) throw Object.assign(new Error('活动尚未开放或已经结束'), { code: 'AUTUMN_ACTIVITY_ENDED' });
    if (action === 'draw') {
        const chooseId = Number(input.chooseId);
        if (!state.canDraw || !Number.isInteger(chooseId) || !state.choices.some(v => v.id === chooseId)) throw new Error('当前不能抽签或祈愿方向无效');
        return { choose_id: chooseId };
    }
    if (action === 'claim') {
        if (!state.canClaim) throw new Error('当前没有待领取的祈愿奖励');
        return { choose_id: state.pending.chooseId };
    }
    if (action === 'daily' && !state.canClaimDaily) throw new Error('今日快乐值已领取');
    if (action === 'share' && !state.canShare) throw new Error('今日分享奖励已领取');
    if (action === 'milestones' && !state.canClaimMilestones) throw new Error('当前没有可领取的档位奖励');
    if (action === 'logs') return { page: -1, page_size: 100, tab: input.tab === 0 ? 0 : 1 };
    return {};
}

async function performOperation(key, action, input) {
    const event = eventFor(key);
    const operation = OPERATIONS[action];
    if (!operation || operation.key !== key) throw new Error('活动操作不匹配');
    const state = await getAutumnActivity(key);
    const params = parameters(action, state, input);
    const body = types.AutumnOperateRequest.encode(types.AutumnOperateRequest.create({ activity_id: event.id, operate_type: operation.cmd, [operation.field]: params })).finish();
    const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', body);
    const reply = types.AutumnActivityOperateReply.decode(response.body);
    if (toNum(reply.activity_id) !== event.id || toNum(reply.operate_type) !== operation.cmd || !reply[operation.field]) throw new Error('操作回包不完整，请刷新确认结果，勿重复提交');
    let result = types.AutumnActivityOperateReply.toObject(reply, { longs: String, bytes: String })[operation.field];
    if (action === 'share') result = { granted_score: result.granted_score || '0' };
    if (action === 'logs') result = { total: result.total || 0, logs: (result.logs || []).map(entry => ({ seq: entry.seq, kind: entry.kind, score: entry.score, created_at: entry.created_at })) };
    const raw = reply[operation.field];
    const rewards = (raw.awards || raw.rewards || []).map(reward);
    try { return { activity: await getAutumnActivity(key), result, rewards }; }
    catch { return { activity: null, result, rewards, refreshRequired: true }; }
}

function operateAutumnActivity(key, action, input = {}) {
    const result = mutationTail.then(() => performOperation(key, action, input));
    mutationTail = result.catch(() => {});
    return result;
}

async function autoWishActivity() {
    const summary = { draws: 0, claims: 0 };
    let state = await getAutumnActivity('wish');
    if (!state.active) return summary;

    // A previous run may have left a sign waiting for confirmation. Always
    // consume it before drawing again so the next TSDK request is not blocked.
    if (state.canClaim) {
        await operateAutumnActivity('wish', 'claim');
        summary.claims += 1;
        state = await getAutumnActivity('wish');
    }

    // The game normally exposes one draw per day. Process at most one draw per
    // scheduler pass so a temporarily stale read can never consume a backlog.
    for (let attempt = 0; attempt < 1 && state.active && state.canDraw; attempt += 1) {
        const chooseId = Number(state.choices?.[0]?.id) || 1;
        await operateAutumnActivity('wish', 'draw', { chooseId });
        summary.draws += 1;
        state = await getAutumnActivity('wish');
        if (state.canClaim) {
            await operateAutumnActivity('wish', 'claim');
            summary.claims += 1;
            state = await getAutumnActivity('wish');
        }
    }
    return summary;
}

async function autoHappyActivity() {
    const summary = { analyzed: false, dailyClaims: 0, shares: 0, milestoneClaims: 0 };
    let state = await getAutumnActivity('happy');
    if (!state.active) return summary;
    summary.analyzed = true;
    if (state.canClaimDaily) {
        await operateAutumnActivity('happy', 'daily');
        summary.dailyClaims += 1;
        state = await getAutumnActivity('happy');
    }
    if (state.canShare) {
        await operateAutumnActivity('happy', 'share');
        summary.shares += 1;
        state = await getAutumnActivity('happy');
    }
    for (let attempt = 0; attempt < 10 && state.active && state.canClaimMilestones; attempt += 1) {
        await operateAutumnActivity('happy', 'milestones');
        summary.milestoneClaims += 1;
        state = await getAutumnActivity('happy');
    }
    return summary;
}

async function runAutumnAutomation(options = {}) {
    const result = { wish: null, happy: null, errors: [] };
    if (options.wish) {
        try { result.wish = await autoWishActivity(); }
        catch (error) { result.errors.push({ activity: 'wish', message: String(error?.message || error) }); }
    }
    if (options.happy) {
        try { result.happy = await autoHappyActivity(); }
        catch (error) { result.errors.push({ activity: 'happy', message: String(error?.message || error) }); }
    }
    return result;
}

module.exports = { getAutumnActivity, operateAutumnActivity, runAutumnAutomation };
