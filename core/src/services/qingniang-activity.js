const path = require('node:path');
const api = require('./season-activity/api');
const { getBag, getBagItems } = require('./warehouse');
const { reportShare } = require('./share');
const { isQingniangEnabled } = require('./feature-flags');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { getTodayKey } = require('../utils/date-utils');
const { getServerTimeSec, log, toLong, toNum } = require('../utils/utils');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');

const ACTIVITY_NAME = '青酿换万金';
const SEED_ID = 21221;
const FRUIT_ID = 41221;
const GOLDEN_FRUIT_ID = 1041221;
const DEFAULT_BREW_LIMIT = 3;
const OPERATE = {
    DAILY_SIGNIN_CLAIM: 4,
    BATCH_BREW: 14,
    BREW: 15,
    SELL: 16,
};

let writeRunning = false;
let lastAutoCheckAt = 0;
let latestBrewState = null;
let latestBrewActivityId = 0;

function ensureFeatureEnabled() {
    if (!isQingniangEnabled()) throw new Error('青酿换万金功能已在后台关闭');
}

function normalizeHead(head) {
    if (!head) return null;
    return {
        id: toNum(head.id),
        groupId: toNum(head.group_id),
        type: toNum(head.type),
        name: String(head.name || ''),
        description: String(head.desc || ''),
        startTime: toNum(head.start_time),
        endTime: toNum(head.end_time),
        status: toNum(head.status),
    };
}

function normalizeReward(item) {
    const itemId = toNum(item && item.id);
    const local = getItemById(itemId) || {};
    return {
        itemId,
        name: String(local.name || `物品 ${itemId}`),
        count: Math.max(0, toNum(item && item.count)),
        image: getItemImageById(itemId) || '',
    };
}

function normalizeDailySignin(raw) {
    if (!raw) return null;
    return {
        claimedToday: !!raw.claimed_today,
        rewards: (Array.isArray(raw.rewards) ? raw.rewards : []).map(reward => ({
            id: toNum(reward && reward.id),
            description: String(reward && reward.desc || ''),
            items: (Array.isArray(reward && reward.item) ? reward.item : []).map(normalizeReward),
        })),
    };
}

function normalizeQingmei(raw) {
    const source = raw || {};
    return {
        brewedGold: Math.max(0, toNum(source.brewed_gold)),
        brewedCount: Math.max(0, toNum(source.brewed_count)),
        brewLimit: Math.max(0, toNum(source.brew_limit)) || DEFAULT_BREW_LIMIT,
        hasCritical: !!source.has_critical,
        minPrice: Math.max(0, toNum(source.min_price)),
        maxPrice: Math.max(0, toNum(source.max_price)),
    };
}

function activityMatches(head) {
    const text = `${head && head.name || ''} ${head && head.desc || ''}`;
    return text.includes('青酿') || text.includes('青梅') || text.includes('万金');
}

function selectActivities(reply) {
    const groups = Array.isArray(reply && reply.groups) ? reply.groups : [];
    const matchingGroups = groups.filter(group => activityMatches(group && group.head)
        || (Array.isArray(group && group.children) && group.children.some(child => activityMatches(child && child.head))));
    const sourceGroups = matchingGroups;
    const children = sourceGroups.flatMap(group => (Array.isArray(group && group.children) ? group.children : []));
    const daily = children.find(child => child && child.daily_signin)
        || children.find(child => toNum(child && child.head && child.head.type) === 4 && activityMatches(child && child.head));
    const brew = children.find(child => child && child.qingmei)
        || children.find(child => toNum(child && child.head && child.head.type) === 12 && activityMatches(child && child.head));
    const group = sourceGroups.find(entry => entry && entry.head && activityMatches(entry.head)) || sourceGroups[0] || null;
    return { group, daily: daily || null, brew: brew || null };
}

async function loadBagState() {
    const items = getBagItems(await getBag(8000));
    const counts = new Map();
    const fruitStacks = [];
    for (const item of (Array.isArray(items) ? items : [])) {
        const itemId = toNum(item && item.id);
        const count = Math.max(0, toNum(item && item.count));
        if (itemId > 0 && count > 0) counts.set(itemId, (counts.get(itemId) || 0) + count);
        if (itemId === FRUIT_ID && count > 0 && toNum(item && item.uid) > 0) {
            fruitStacks.push({ itemUid: toNum(item.uid), count });
        }
    }
    return { counts, fruitStacks };
}

function assertActivityOpen(head, label) {
    if (!head || !toNum(head.id)) throw new Error(`没有找到${label}`);
    const now = getServerTimeSec();
    const start = toNum(head.start_time);
    const end = toNum(head.end_time);
    if (start > 0 && now < start) throw new Error(`${label}尚未开始`);
    if (end > 0 && now > end) throw new Error(`${label}已经结束`);
    if (toNum(head.status) > 0 && toNum(head.status) !== 1) throw new Error(`${label}当前不可操作`);
}

async function loadLiveState(includeBag = true) {
    const reply = await api.getActivityList();
    const selected = selectActivities(reply);
    const bag = includeBag ? await loadBagState() : { counts: new Map(), fruitStacks: [] };
    return { ...selected, ...bag };
}

function buildItem(itemId, count) {
    const local = getItemById(itemId) || {};
    return {
        itemId,
        name: String(local.name || `物品 ${itemId}`),
        count: Math.max(0, count || 0),
        image: getItemImageById(itemId) || '',
    };
}

async function getOverview() {
    ensureFeatureEnabled();
    const state = await loadLiveState(true);
    if (!state.group && !state.daily && !state.brew) throw new Error('当前服务器未检测到青酿换万金活动');
    const handledToday = readAutoState().day === getTodayKey();
    let daily = normalizeDailySignin(state.daily && state.daily.daily_signin);
    if (!daily && toNum(state.daily && state.daily.head && state.daily.head.id) === 2026081201) {
        daily = {
            claimedToday: false,
            rewards: [{ id: 3, description: '', items: [buildItem(SEED_ID, 24)] }],
        };
    }
    if (daily && handledToday) daily.claimedToday = true;
    const brewActivityId = toNum(state.brew && state.brew.head && state.brew.head.id);
    const liveQingmei = normalizeQingmei(state.brew && state.brew.qingmei);
    const qingmei = latestBrewState && latestBrewActivityId === brewActivityId
        && latestBrewState.brewedCount >= liveQingmei.brewedCount
        ? { ...liveQingmei, ...latestBrewState }
        : liveQingmei;
    return {
        name: ACTIVITY_NAME,
        serverTime: getServerTimeSec(),
        fetchedAt: Date.now(),
        activity: normalizeHead(state.group && state.group.head),
        dailyActivity: normalizeHead(state.daily && state.daily.head),
        brewActivity: normalizeHead(state.brew && state.brew.head),
        dailySignin: daily,
        qingmei,
        inventory: {
            seeds: buildItem(SEED_ID, state.counts.get(SEED_ID) || 0),
            fruits: buildItem(FRUIT_ID, state.counts.get(FRUIT_ID) || 0),
            goldenFruits: buildItem(GOLDEN_FRUIT_ID, state.counts.get(GOLDEN_FRUIT_ID) || 0),
        },
        automaticDailySeed: true,
    };
}

async function withWriteLock(action) {
    if (writeRunning) throw new Error('青酿操作正在执行，请稍后再试');
    writeRunning = true;
    try {
        return await action();
    } finally {
        writeRunning = false;
    }
}

async function claimDailySeed() {
    ensureFeatureEnabled();
    return withWriteLock(async () => {
        const state = await loadLiveState(false);
        assertActivityOpen(state.daily && state.daily.head, '每日青梅种子活动');
        const daily = normalizeDailySignin(state.daily && state.daily.daily_signin);
        if (daily && daily.claimedToday) {
            markAutoHandled(getTodayKey(), 'already-claimed');
            return { alreadyClaimed: true, awards: [] };
        }
        const exactActivityId = toNum(state.daily && state.daily.head && state.daily.head.id);
        const rewardId = toNum(daily && daily.rewards && daily.rewards[0] && daily.rewards[0].id)
            || (exactActivityId === 2026081201 ? 3 : 0);
        if (!rewardId) throw new Error('没有找到今日青梅种子奖励');
        try {
            const reply = await api.operateQingniang(exactActivityId, OPERATE.DAILY_SIGNIN_CLAIM, {
                daily_signin_claim: { reward_id: toLong(rewardId) },
            });
            const result = {
                alreadyClaimed: false,
                rewardId,
                awards: (Array.isArray(reply && reply.daily_signin_claim && reply.daily_signin_claim.awards)
                    ? reply.daily_signin_claim.awards : []).map(normalizeReward),
            };
            markAutoHandled(getTodayKey(), 'claimed');
            return result;
        } catch (error) {
            if (!isAlreadyClaimedError(error)) throw error;
            markAutoHandled(getTodayKey(), 'already-claimed');
            return { alreadyClaimed: true, rewardId, awards: [] };
        }
    });
}

function selectFruitItems(stacks, desiredCount) {
    if (desiredCount <= 0) {
        return stacks
            .filter(stack => stack.itemUid > 0 && stack.count > 0)
            .map(stack => ({ item_uid: toLong(stack.itemUid), count: toLong(stack.count) }));
    }
    let remaining = desiredCount;
    const result = [];
    for (const stack of stacks) {
        if (remaining <= 0) break;
        const count = Math.min(stack.count, remaining);
        result.push({ item_uid: toLong(stack.itemUid), count: toLong(count) });
        remaining -= count;
    }
    if (remaining > 0) throw new Error(`青梅数量不足，还差 ${remaining} 个`);
    return result;
}

async function performBrew(options = {}) {
    ensureFeatureEnabled();
    return withWriteLock(async () => {
        const state = await loadLiveState(true);
        assertActivityOpen(state.brew && state.brew.head, '青梅酿造活动');
        const activityId = toNum(state.brew && state.brew.head && state.brew.head.id);
        const liveCurrent = normalizeQingmei(state.brew && state.brew.qingmei);
        const current = latestBrewState && latestBrewActivityId === activityId
            && latestBrewState.brewedCount >= liveCurrent.brewedCount
            ? { ...liveCurrent, ...latestBrewState }
            : liveCurrent;
        const fine = String(options.mode || 'normal') === 'fine';
        const requested = fine ? current.brewLimit : 1;
        const remaining = Math.max(0, current.brewLimit - current.brewedCount);
        const runCount = Math.min(requested, remaining || requested);
        const sessions = [];
        let fruitsConsumed = 0;

        if (current.brewedCount <= 0 && current.brewedGold <= 0) {
            fruitsConsumed = state.fruitStacks.reduce((sum, stack) => sum + Math.max(0, stack.count), 0);
            if (fruitsConsumed <= 0) throw new Error('背包里没有可用于酿造的普通青梅');
            const items = selectFruitItems(state.fruitStacks, 0);
            const batchReply = await api.operateQingniang(activityId, OPERATE.BATCH_BREW, {
                qingmei_batch_brew: { items },
            });
            const batchState = normalizeQingmei(batchReply && batchReply.activity && batchReply.activity.qingmei);
            latestBrewActivityId = activityId;
            latestBrewState = { ...current, ...batchState };
        }

        for (let index = 0; index < runCount; index += 1) {
            const reply = await api.operateQingniang(activityId, OPERATE.BREW, {
                qingmei_brew: {},
            });
            const result = reply && reply.qingmei_brew || {};
            sessions.push({
                brewedCount: Math.max(0, toNum(result.brewed_count)),
                price: Math.max(0, toNum(result.price)),
                totalGold: Math.max(0, toNum(result.total_gold)),
                critical: !!result.critical,
            });
            latestBrewActivityId = activityId;
            latestBrewState = {
                ...current,
                ...normalizeQingmei(reply && reply.activity && reply.activity.qingmei),
                brewedCount: Math.max(0, toNum(result.brewed_count)),
                brewedGold: Math.max(0, toNum(result.total_gold)),
            };
            if (fine && index < runCount - 1) await new Promise(resolve => setTimeout(resolve, 500));
        }

        return {
            mode: fine ? 'fine' : 'normal',
            fruitsConsumed,
            sessions,
            brewedCount: sessions.length ? sessions[sessions.length - 1].brewedCount : current.brewedCount,
            brewedGold: sessions.length ? sessions[sessions.length - 1].totalGold : current.brewedGold,
        };
    });
}

async function sell(options = {}) {
    ensureFeatureEnabled();
    return withWriteLock(async () => {
        const state = await loadLiveState(false);
        assertActivityOpen(state.brew && state.brew.head, '青梅酿造活动');
        const share = !!options.share;
        if (share) {
            try {
                await reportShare();
            } catch (error) {
                log('活动', `分享上报失败，继续尝试分享卖出：${error && error.message || error}`, {
                    module: 'activity', event: '青酿分享卖出', result: 'warning',
                });
            }
        }
        const reply = await api.operateQingniang(toNum(state.brew.head.id), OPERATE.SELL, {
            qingmei_sell: { sell_type: toLong(share ? 2 : 1) },
        });
        const result = reply && reply.qingmei_sell || {};
        const award = result.award ? normalizeReward(result.award) : null;
        latestBrewState = null;
        latestBrewActivityId = 0;
        return {
            share,
            multiplier: share ? 1.5 : 1,
            gold: Math.max(0, toNum(result.gold)),
            awards: award && award.count > 0 ? [award] : [],
        };
    });
}

function getAutoStatePath() {
    const dataDir = process.env.FARM_DATA_DIR || path.join(__dirname, '../../data');
    const account = String(process.env.FARM_ACCOUNT_ID || 'default').replace(/[^\w-]/g, '_');
    return path.join(dataDir, `qingniang-daily-seed-${account}.json`);
}

function readAutoState() {
    try {
        return readJsonFile(getAutoStatePath(), () => ({}));
    } catch (_) {
        return {};
    }
}

function markAutoHandled(day, result) {
    const target = getAutoStatePath();
    writeJsonFileAtomic(target, { day, result, updatedAt: Date.now() });
}

function isAlreadyClaimedError(error) {
    const message = String(error && error.message || error || '');
    return /已领取|已经领取|今日.*领|1034038/.test(message);
}

async function autoClaimDailySeed(force = false) {
    if (!isQingniangEnabled()) return false;
    const now = Date.now();
    const day = getTodayKey();
    if (readAutoState().day === day) return false;
    if (!force && now - lastAutoCheckAt < 5 * 60 * 1000) return false;
    lastAutoCheckAt = now;
    try {
        const result = await claimDailySeed();
        markAutoHandled(day, result.alreadyClaimed ? 'already-claimed' : 'claimed');
        const rewards = result.awards.map(item => `${item.name}x${item.count}`).join('、');
        log('活动', result.alreadyClaimed ? '今日青梅种子已领取' : `自动领取青梅种子成功${rewards ? ` → ${rewards}` : ''}`, {
            module: 'activity', event: '青酿每日种子', result: result.alreadyClaimed ? 'none' : 'ok',
        });
        return !result.alreadyClaimed;
    } catch (error) {
        if (isAlreadyClaimedError(error)) {
            markAutoHandled(day, 'already-claimed');
            return false;
        }
        return false;
    }
}

module.exports = {
    ACTIVITY_NAME,
    getOverview,
    claimDailySeed,
    performBrew,
    sell,
    autoClaimDailySeed,
};
