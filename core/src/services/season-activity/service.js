/**
 * 当前赛季活动 - 动态识别、展示和手动写操作
 *
 * 活动 ID 从 SeasonService + ActivityService 实时结果中关联，
 * 不把 2026-07 的 ID 写死到业务代码，下一期同结构活动可以继续识别。
 */

const path = require('node:path');
const api = require('./api');
const { getBag, getBagItems } = require('../warehouse');
const { getItemById, getItemImageById } = require('../../config/gameConfig');
const { CONFIG } = require('../../config/config');
const { getResourcePath } = require('../../config/runtime-paths');
const { getAutomation } = require('../../models/store');
const { resolveSkinImage } = require('../../utils/appearance-assets');
const { getUserState } = require('../../utils/network');
const { getServerTimeSec, toNum, log } = require('../../utils/utils');
const { getTodayKey } = require('../../utils/date-utils');
const {
    normalizeActivityHead,
    normalizeActivityListEnvelope,
    normalizeActivityGroup,
    normalizeSolarTermsEnvelope,
    readField,
    asArray,
} = require('../activity-protocol-adapter');
const { resolveActivityGameplay } = require('../activity-gameplay-registry');

const STAR_SAND_ID = 1023;
const APPEARANCE_DETAIL_DIR = path.join(
    getResourcePath('gameConfig'),
    'seed_images_named',
    'seed_images',
);
let writeRunning = false;
let lastStargazingAutoClaimDay = '';

// These activities have been retired from the UI. Keep the protocol
// normalizers available for compatibility, but do not surface their live rows
// in the activity list returned to the admin client.
const RETIRED_ACTIVITY_IDS = new Set([
    '2026090100', '2026090101', '2026090102', '2026090103',
    '2026092400', '2026092401',
    '2026110100', '2026110101', '2026110102', '2026110103', '2026110104',
]);
const RETIRED_ACTIVITY_NAMES = new Set([
    '比熊之家', '萌宠成长日记', '爪印手记', '拾物小铺', '节令小礼', '节气小礼',
    '秋祈良愿',
    '奶茶热销中', '我的工作',
]);

function filterRetiredActivities(result) {
    const activities = Array.isArray(result?.activities) ? result.activities : [];
    const isRetired = (activity) => RETIRED_ACTIVITY_IDS.has(String(activity?.id || ''))
        || RETIRED_ACTIVITY_NAMES.has(String(activity?.name || '').trim())
        || RETIRED_ACTIVITY_IDS.has(String(activity?.parentId || ''));
    const kept = activities.filter(activity => !isRetired(activity));
    const keptIds = new Set(kept.map(activity => String(activity.id)));
    return {
        ...result,
        activities: kept.filter(activity => !activity.parentId || keptIds.has(String(activity.parentId))),
    };
}

function getGameDayKey() {
    return getTodayKey();
}

function isNoClaimableStargazingError(error) {
    const message = String((error && error.message) || '');
    return message.includes('code=1034038')
        || message.includes('当前无可领取的奖励节点')
        || message.includes('当前没有可领取的奖励节点');
}

function getStargazingClaimability(stargazing) {
    const state = stargazing && stargazing.stargazing;
    const dailyRewards = Array.isArray(state && state.daily_rewards)
        ? state.daily_rewards
        : [];
    if (dailyRewards.length === 0) return null;
    return dailyRewards.some(entry => !!(entry && entry.available) && !(entry && entry.claimed));
}

function markStargazingHandledToday(day = getGameDayKey()) {
    lastStargazingAutoClaimDay = day;
}

function isStargazingAutoClaimDoneToday() {
    return lastStargazingAutoClaimDay === getGameDayKey();
}

function normalizeReward(item) {
    const itemId = toNum(item && item.id);
    const local = getItemById(itemId) || {};
    return {
        itemId,
        count: Math.max(0, toNum(item && item.count)),
        name: String(local.name || `物品 ${itemId}`),
        image: getItemImageById(itemId)
            || resolveSkinImage(local, APPEARANCE_DETAIL_DIR)
            || '',
    };
}

function parseJsonObject(value) {
    if (!value) return {};
    try {
        const parsed = JSON.parse(String(value));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
        return {};
    }
}

function normalizeHead(head) {
    if (!head) return null;
    const normalized = normalizeActivityHead(head);
    return {
        id: toNum(normalized.id),
        groupId: toNum(normalized.groupId),
        type: normalized.type,
        name: normalized.name,
        desc: normalized.desc,
        startTime: normalized.startTime,
        endTime: normalized.endTime,
        status: normalized.status,
        hasRedDot: normalized.hasRedDot,
    };
}

function getActivityTemporalStatus(startTime, endTime, now) {
    if (startTime <= 0 && endTime <= 0) return 'permanent';
    if (startTime > 0 && now < startTime) return 'upcoming';
    if (endTime > 0 && now > endTime) return 'ended';
    return 'active';
}

function inferMainActivityId(activityId) {
    const id = String(activityId || '');
    return /^\d{4,}$/.test(id) ? `${id.slice(0, -2)}00` : '';
}

function normalizeActivityList(listReply) {
    const now = getServerTimeSec();
    const activities = new Map();
    const envelope = normalizeActivityListEnvelope(listReply);

    function upsert(raw, category, parentId = '') {
        if (!raw) return;
        const head = normalizeActivityHead(raw);
        const id = head.id;
        if (!id) return;
        const previous = activities.get(id) || {};
        const startTime = head.startTime || toNum(previous.startTs);
        const endTime = head.endTime || toNum(previous.endTs);
        const resolvedParentId = category === 'sub'
            ? String(parentId || head.groupId || previous.parentId || inferMainActivityId(id))
            : '';
        const route = resolveActivityGameplay(id, resolvedParentId);
        activities.set(id, {
            ...previous,
            id,
            parentId: resolvedParentId,
            name: head.name || previous.name || `活动 ${id}`,
            category,
            startTs: startTime,
            endTs: endTime,
            status: getActivityTemporalStatus(startTime, endTime, now),
            gameplayKey: route.gameplayKey,
            detailTarget: route.detailTarget,
        });
    }

    for (const summary of envelope.allActivities) {
        const id = normalizeActivityHead(summary).id;
        const mainId = inferMainActivityId(id);
        upsert(summary, id === mainId ? 'main' : 'sub', mainId);
    }

    for (const rawGroup of envelope.groups) {
        const group = normalizeActivityGroup(rawGroup);
        const groupHead = group.head;
        const groupId = normalizeActivityHead(groupHead).id;
        upsert(groupHead, 'main');
        for (const child of group.children) {
            upsert(readField(child, 'head'), 'sub', groupId);
        }
    }

    const orphanGroups = new Map();
    for (const activity of activities.values()) {
        if (activity.category !== 'sub' || !activity.parentId || activities.has(activity.parentId)) continue;
        const group = orphanGroups.get(activity.parentId) || [];
        group.push(activity);
        orphanGroups.set(activity.parentId, group);
    }
    for (const [id, children] of orphanGroups) {
        const names = [...new Set(children.map(entry => entry.name).filter(Boolean))];
        const starts = children.map(entry => entry.startTs).filter(value => value > 0);
        const ends = children.map(entry => entry.endTs).filter(value => value > 0);
        const startTime = starts.length ? Math.min(...starts) : 0;
        const endTime = ends.length ? Math.max(...ends) : 0;
        const route = resolveActivityGameplay(id, children.map(entry => entry.id));
        activities.set(id, {
            id,
            parentId: '',
            name: names.join(' / ') || `活动 ${id}`,
            category: 'main',
            startTs: startTime,
            endTs: endTime,
            status: getActivityTemporalStatus(startTime, endTime, now),
            gameplayKey: route.gameplayKey,
            detailTarget: route.detailTarget,
        });
    }

    return {
        activities: Array.from(activities.values()),
        fetchedAt: Date.now(),
    };
}

async function getActivityListOverview() {
    return filterRetiredActivities(normalizeActivityList(await api.getActivityList()));
}

async function getBagCounts(required = false) {
    const counts = new Map();
    try {
        const bag = await getBag(6000);
        for (const item of getBagItems(bag)) {
            const itemId = toNum(item && item.id);
            if (itemId > 0) counts.set(itemId, Math.max(0, toNum(item && item.count)));
        }
    } catch (e) {
        if (required) throw e;
    }
    return counts;
}

function findActivityContext(seasonReply, listReply) {
    const season = readField(seasonReply, 'current_season', 'currentSeason');
    const battlepass = readField(season, 'battlepass', 'battlePass');
    if (!season || !battlepass) throw new Error('当前没有可用的赛季游记');

    const seasonId = toNum(readField(season, 'season_id', 'seasonId'));
    const battlepassId = toNum(readField(battlepass, 'battlepass_id', 'battlepassId'));
    const groups = normalizeActivityListEnvelope(listReply).groups;
    const rawGroup = groups.find((entry) => {
        const id = toNum(normalizeActivityHead(normalizeActivityGroup(entry).head).id);
        return id > 0 && (id === seasonId || id === battlepassId);
    });
    const groupInfo = normalizeActivityGroup(rawGroup);
    if (!rawGroup || !normalizeActivityHead(groupInfo.head).id) throw new Error('活动列表中未找到当前赛季活动');
    const group = { ...rawGroup, head: groupInfo.head, children: groupInfo.children };

    const children = groupInfo.children;
    const stargazing = children.find((entry) => normalizeActivityHead(readField(entry, 'head')).type === 13);
    const shop = children.find((entry) =>
        normalizeActivityHead(readField(entry, 'head')).type === 3
        && readField(entry, 'shop')
        && Array.isArray(readField(readField(entry, 'shop'), 'goods')),
    );

    return { season, battlepass, group, stargazing, shop };
}

async function loadState(requireBag = false) {
    // 与官方客户端顺序一致，避免在后台任务繁忙时再并发塞入三条请求。
    const listReply = await api.getActivityList();
    const seasonReply = await api.getSeasonInfo();
    const bagCounts = await getBagCounts(requireBag);
    return {
        ...findActivityContext(seasonReply, listReply),
        bagCounts,
    };
}

async function loadSeasonState() {
    const reply = await api.getSeasonInfo();
    const season = reply && reply.current_season;
    const battlepass = season && season.battlepass;
    if (!season || !battlepass) throw new Error('当前没有可用的赛季游记');
    return { season, battlepass };
}

function ensureActivityOpen(head, label = '活动') {
    if (!head) throw new Error(`${label}当前不可用`);
    const now = getServerTimeSec();
    const startTime = toNum(head.start_time);
    const endTime = toNum(head.end_time);
    if (startTime && now < startTime) throw new Error(`${label}尚未开始`);
    if (endTime && now > endTime) throw new Error(`${label}已经结束`);
    if (toNum(head.status) !== 1) throw new Error(`${label}当前不可操作`);
}

function ensureSeasonOpen(season) {
    if (!season) throw new Error('当前没有可用的赛季活动');
    const now = getServerTimeSec();
    const startTime = toNum(season.active_start_time);
    const endTime = toNum(season.active_end_time);
    if (startTime && now < startTime) throw new Error('当前赛季活动尚未开始');
    if (endTime && now > endTime) throw new Error('当前赛季活动已经结束');
}

function normalizeRewardLevel(level) {
    return {
        level: toNum(level && level.level),
        freeRewards: (Array.isArray(level && level.free_rewards) ? level.free_rewards : []).map(normalizeReward),
        premiumRewards: (Array.isArray(level && level.premium_rewards) ? level.premium_rewards : []).map(normalizeReward),
        keyLevel: !!(level && level.is_key_level),
    };
}

function normalizeShopGoods(goods, bagCounts) {
    const item = (Array.isArray(goods && goods.item) ? goods.item : []).map(normalizeReward);
    const cost = (Array.isArray(goods && goods.cost) ? goods.cost : []).map(normalizeReward);
    const purchaseLimit = Math.max(0, toNum(goods && goods.purchase_limit));
    const purchasedCount = Math.max(0, toNum(goods && goods.purchased_count));
    const remaining = purchaseLimit > 0
        ? Math.max(0, purchaseLimit - purchasedCount)
        : Number.MAX_SAFE_INTEGER;
    const affordable = cost.length > 0 && cost.every((entry) =>
        (bagCounts.get(entry.itemId) || 0) >= entry.count,
    );

    return {
        goodsId: toNum(goods && goods.id),
        name: String((goods && goods.name) || (item[0] && item[0].name) || ''),
        groupName: String((goods && goods.group_name) || '其他'),
        desc: String((goods && goods.desc) || ''),
        order: toNum(goods && goods.order),
        purchaseLimit,
        purchasedCount,
        remaining: remaining === Number.MAX_SAFE_INTEGER ? 0 : remaining,
        unlimited: remaining === Number.MAX_SAFE_INTEGER,
        item,
        cost,
        canBuy: remaining > 0 && affordable,
    };
}

function buildOverview(state) {
    const {
        season,
        battlepass,
        group,
        stargazing,
        shop,
        bagCounts,
    } = state;
    const level = Math.max(0, toNum(battlepass.level));
    const freeClaimedLevel = Math.max(0, toNum(battlepass.free_claimed_level));
    const levels = (Array.isArray(battlepass.levels) ? battlepass.levels : [])
        .map(normalizeRewardLevel);
    const goods = (Array.isArray(shop && shop.shop && shop.shop.goods) ? shop.shop.goods : [])
        .map((entry) => normalizeShopGoods(entry, bagCounts))
        .sort((a, b) => a.order - b.order);
    const starSandLocal = getItemById(STAR_SAND_ID) || {};
    const user = getUserState() || {};
    const stargazingState = (stargazing && stargazing.stargazing) || {};
    const constellationMap = new Map(
        (Array.isArray(stargazingState.constellations) ? stargazingState.constellations : [])
            .map((entry) => [toNum(entry && entry.day), entry]),
    );
    const stargazingDays = (
        Array.isArray(stargazingState.daily_rewards) ? stargazingState.daily_rewards : []
    ).map((entry) => {
        const day = toNum(entry && entry.day);
        const constellation = constellationMap.get(day) || {};
        const detail = parseJsonObject(constellation.detail_json);
        return {
            day,
            name: String(constellation.name || `第 ${day} 日`),
            category: String(detail.category || ''),
            explanation: String(detail.explain || ''),
            starMap: String(constellation.star_map || ''),
            available: !!(entry && entry.available),
            claimed: !!(entry && entry.claimed),
            rewards: (Array.isArray(entry && entry.rewards) ? entry.rewards : [])
                .map(normalizeReward),
        };
    });
    const stargazingClaimedCount = stargazingDays.filter(entry => entry.claimed).length;

    return {
        activity: normalizeHead(group.head),
        season: {
            id: toNum(season.season_id),
            name: String(season.season_name || group.head.name || ''),
            phase: toNum(season.phase),
            startTime: toNum(season.active_start_time || group.head.start_time),
            endTime: toNum(season.active_end_time || group.head.end_time),
            serverTime: toNum(season.server_time) || getServerTimeSec(),
        },
        battlepass: {
            id: toNum(battlepass.battlepass_id),
            name: String(battlepass.name || '赛季游记'),
            level,
            maxLevel: Math.max(0, toNum(battlepass.max_level)),
            totalExp: Math.max(0, toNum(battlepass.total_exp)),
            currentLevelExp: Math.max(0, toNum(battlepass.current_level_exp)),
            nextLevelNeedExp: Math.max(0, toNum(battlepass.next_level_need_exp)),
            freeClaimedLevel,
            canClaim: freeClaimedLevel < level,
            levels,
        },
        stargazing: {
            activity: normalizeHead(stargazing && stargazing.head),
            available: !!(stargazing && stargazing.head),
            canClaim: stargazingDays.length > 0
                ? stargazingDays.some(entry => entry.available && !entry.claimed)
                : !!(stargazing && stargazing.head && toNum(stargazing.head.status) === 1),
            currentDay: Math.max(0, toNum(stargazingState.current_day)),
            totalDays: stargazingDays.length,
            claimedCount: stargazingClaimedCount,
            days: stargazingDays,
        },
        starSand: {
            itemId: STAR_SAND_ID,
            name: String(starSandLocal.name || '星砂'),
            count: bagCounts.get(STAR_SAND_ID) || 0,
            image: getItemImageById(STAR_SAND_ID) || '',
        },
        shop: {
            activity: normalizeHead(shop && shop.head),
            available: !!shop,
            goods,
        },
        safety: {
            automaticClaim: !!getAutomation().season_activity_auto_claim,
            automaticStargazingClaim: !!getAutomation().season_activity_stargazing_auto_claim,
            automaticPurchase: false,
            note: '游记奖励和观星礼录可分别自动领取；星砂兑换始终只会在手动确认后执行；提交前会重新同步活动、限购和背包余额。',
        },
        source: {
            accountId: String(process.env.FARM_ACCOUNT_ID || ''),
            platform: String(CONFIG.platform || ''),
            gid: toNum(user.gid),
            name: String(user.name || ''),
            fetchedAt: Date.now(),
        },
    };
}

async function getOverview() {
    return buildOverview(await loadState(false));
}

async function getSolarTermsOverview() {
    const reply = await api.getSolarTerms();
    const envelope = normalizeSolarTermsEnvelope(reply);
    const now = envelope.serverTime || getServerTimeSec();
    const terms = envelope.terms.map((entry) => {
        const status = toNum(readField(entry, 'status'));
        const beginTime = toNum(readField(entry, 'begin_time', 'beginTime', 'start_time', 'startTime'));
        const endTime = toNum(readField(entry, 'end_time', 'endTime'));
        let state = 'locked';
        if (status === 3) state = 'claimed';
        else if (beginTime && now < beginTime) state = 'locked';
        else if (endTime && now > endTime) state = 'ended';
        else if (status === 2) state = 'available';
        else state = 'active';
        return {
            id: toNum(readField(entry, 'id', 'term_id', 'termId')),
            name: String(readField(entry, 'name') || ''),
            status,
            state,
            beginTime,
            endTime,
            rewards: asArray(readField(entry, 'rewards'))
                .map(normalizeReward),
            canClaim: status === 2 && (!beginTime || now >= beginTime) && (!endTime || now <= endTime),
        };
    });
    return {
        serverTime: now,
        activityId: toNum(envelope.activityId),
        status: envelope.status,
        terms,
    };
}

async function claimSolarTerm(termIdInput) {
    return runWrite('领取节气小礼', async () => {
        const termId = toNum(termIdInput);
        if (!Number.isSafeInteger(termId) || termId <= 0) throw new Error('节气编号无效');
        const before = await getSolarTermsOverview();
        const term = before.terms.find(item => item.id === termId);
        if (!term || !term.canClaim) throw new Error('该节气当前不可领取');
        const reply = await api.claimSolarTerm(termId);
        const claimed = reply && reply.term && toNum(reply.term.status) === 3;
        if (!claimed) throw new Error('节气领取回包未确认成功，请刷新后重试');
        const rewards = (Array.isArray(reply.rewards) ? reply.rewards : []).map(normalizeReward);
        log('活动', `节气小礼领取成功${rewards.length ? `：${rewards.map(item => `${item.name} ×${item.count}`).join('、')}` : ''}`, {
            module: 'system', event: 'solar_term_claim', result: 'success', termId,
        });
        let overview = null; let refreshError = '';
        try { overview = await getSolarTermsOverview(); } catch (error) { refreshError = `领取已成功，刷新失败：${error.message}`; }
        return { termId, rewards, overview, refreshError };
    });
}

async function autoClaimSolarTerms() {
    const overview = await getSolarTermsOverview();
    const claimable = overview.terms.filter(term => term.canClaim);
    if (!claimable.length) return false;
    let claimed = 0;
    for (const term of claimable) {
        try { await claimSolarTerm(term.id); claimed += 1; } catch (error) {
            log('活动', `节气小礼领取失败：${error.message}`, { module: 'system', event: 'solar_term_auto_claim', result: 'error', termId: term.id });
        }
    }
    return claimed > 0;
}

async function runWrite(action, fn) {
    if (writeRunning) throw new Error('活动操作正在执行，请勿重复提交');
    writeRunning = true;
    try {
        return await fn();
    } catch (e) {
        log('活动', `${action}失败: ${e.message}`, {
            module: 'system',
            event: 'season_activity_write',
            action,
            result: 'error',
        });
        throw e;
    } finally {
        writeRunning = false;
    }
}

async function claimSeasonRewards() {
    return runWrite('领取赛季奖励', async () => {
        const before = await loadSeasonState();
        ensureSeasonOpen(before.season);
        // 手动按钮始终把领取请求交给服务器判断，避免本地领取进度滞后时把按钮误锁死。
        // 没有可领奖励时服务器会返回空领取结果，不会产生额外消耗。
        const reply = await api.claimBattlePassRewards();
        const claimedLevels = Array.isArray(reply && reply.claimed_levels)
            ? reply.claimed_levels.map(toNum).filter(value => value > 0)
            : [];
        log('活动', claimedLevels.length
            ? `已领取${before.battlepass.name || '赛季游记'}奖励：等级 ${claimedLevels.join('、')}`
            : `${before.battlepass.name || '赛季游记'}当前没有新的可领取奖励`, {
            module: 'system',
            event: 'season_reward_claim',
            result: claimedLevels.length ? 'success' : 'skip',
            claimedLevels,
        });
        return buildOverview(await loadState(false));
    });
}

async function autoClaimSeasonRewards() {
    return runWrite('自动领取赛季奖励', async () => {
        const before = await loadSeasonState();
        ensureSeasonOpen(before.season);
        const level = toNum(before.battlepass.level);
        const claimed = toNum(before.battlepass.free_claimed_level);
        if (claimed >= level) return false;

        const reply = await api.claimBattlePassRewards();
        const claimedLevels = Array.isArray(reply && reply.claimed_levels)
            ? reply.claimed_levels.map(toNum).filter(value => value > 0)
            : [];
        log('活动', `千星游记自动领取成功${claimedLevels.length ? `：等级 ${claimedLevels.join('、')}` : ''}`, {
            module: 'system',
            event: 'season_reward_auto_claim',
            result: 'success',
            claimedLevels,
        });
        return true;
    });
}

async function autoClaimStargazingRewards() {
    const today = getGameDayKey();
    if (isStargazingAutoClaimDoneToday()) return false;

    return runWrite('自动领取观星礼录奖励', async () => {
        const state = await loadState(false);
        const { season, stargazing } = state;
        ensureSeasonOpen(season);
        if (!stargazing || !stargazing.head) throw new Error('当前没有观星礼录活动');
        ensureActivityOpen(stargazing.head, '观星礼录');

        if (getStargazingClaimability(stargazing) === false) {
            markStargazingHandledToday(today);
            log('活动', `观星礼录今日奖励已领取，今天不再重复领取（${today}）`, {
                module: 'system',
                event: 'stargazing_reward_auto_claim',
                result: 'skip',
                day: today,
            });
            return false;
        }

        try {
            await api.claimStargazing(toNum(stargazing.head.id));
        } catch (error) {
            if (!isNoClaimableStargazingError(error)) throw error;
            markStargazingHandledToday(today);
            log('活动', `观星礼录今日没有可领取奖励，今天不再重复领取（${today}）`, {
                module: 'system',
                event: 'stargazing_reward_auto_claim',
                result: 'skip',
                day: today,
            });
            return false;
        }

        markStargazingHandledToday(today);
        log('活动', `观星礼录自动领取完成（${today}）`, {
            module: 'system',
            event: 'stargazing_reward_auto_claim',
            result: 'success',
            day: today,
        });
        return true;
    });
}

async function claimStargazingRewards() {
    return runWrite('领取观星礼录奖励', async () => {
        const before = await loadState(false);
        if (!before.stargazing || !before.stargazing.head) throw new Error('当前没有观星礼录活动');
        ensureActivityOpen(before.stargazing.head, '观星礼录');

        if (getStargazingClaimability(before.stargazing) === false) {
            markStargazingHandledToday();
            log('活动', '观星礼录今日奖励已经领取', {
                module: 'system',
                event: 'stargazing_reward_claim',
                result: 'skip',
            });
            return buildOverview(before);
        }

        try {
            await api.claimStargazing(toNum(before.stargazing.head.id));
        } catch (error) {
            if (!isNoClaimableStargazingError(error)) throw error;
            markStargazingHandledToday();
            log('活动', '观星礼录今日没有可领取奖励', {
                module: 'system',
                event: 'stargazing_reward_claim',
                result: 'skip',
            });
            return buildOverview(before);
        }
        markStargazingHandledToday();
        log('活动', '已执行观星礼录一键领取', {
            module: 'system',
            event: 'stargazing_reward_claim',
            result: 'success',
        });
        return buildOverview(await loadState(false));
    });
}

async function buyActivityShopGoods(goodsIdInput, countInput, expectedUnitCostInput) {
    return runWrite('星砂商店兑换', async () => {
        const goodsId = toNum(goodsIdInput);
        const count = toNum(countInput);
        const expectedUnitCost = Math.max(0, toNum(expectedUnitCostInput));
        if (!Number.isInteger(goodsId) || goodsId <= 0) throw new Error('商品参数无效');
        if (!Number.isInteger(count) || count <= 0 || count > 999) throw new Error('兑换数量无效');

        const before = await loadState(true);
        if (!before.shop || !before.shop.head) throw new Error('当前没有星砂商店活动');
        ensureActivityOpen(before.shop.head, '星砂商店');
        const rawGoods = (Array.isArray(before.shop.shop && before.shop.shop.goods)
            ? before.shop.shop.goods
            : []).find((entry) => toNum(entry && entry.id) === goodsId);
        if (!rawGoods) throw new Error('商品已下架，请刷新后重试');

        const goods = normalizeShopGoods(rawGoods, before.bagCounts);
        const unitStarSandCost = goods.cost
            .filter((entry) => entry.itemId === STAR_SAND_ID)
            .reduce((sum, entry) => sum + entry.count, 0);
        if (expectedUnitCost > 0 && expectedUnitCost !== unitStarSandCost) {
            throw new Error('商品价格已变化，请刷新后重新确认');
        }
        if (!goods.unlimited && count > goods.remaining) {
            throw new Error(`超过剩余限购数量，当前最多可兑换 ${goods.remaining} 个`);
        }
        for (const cost of goods.cost) {
            const required = cost.count * count;
            const owned = before.bagCounts.get(cost.itemId) || 0;
            if (owned < required) {
                throw new Error(`${cost.name}不足，需要 ${required}，当前 ${owned}`);
            }
        }

        await api.buyShopGoods(toNum(before.shop.head.id), goodsId, count);
        log('活动', `星砂商店兑换 ${goods.name} × ${count} 成功`, {
            module: 'system',
            event: 'activity_shop_buy',
            result: 'success',
            goodsId,
            count,
        });
        return buildOverview(await loadState(false));
    });
}

module.exports = {
    getOverview,
    getActivityListOverview,
    getSolarTermsOverview,
    claimSolarTerm,
    autoClaimSolarTerms,
    claimSeasonRewards,
    autoClaimSeasonRewards,
    autoClaimStargazingRewards,
    isStargazingAutoClaimDoneToday,
    claimStargazingRewards,
    buyActivityShopGoods,
    _test: {
        filterRetiredActivities,
        normalizeActivityList,
        getGameDayKey,
        getStargazingClaimability,
        isNoClaimableStargazingError,
        resetStargazingAutoClaimDay() {
            lastStargazingAutoClaimDay = '';
        },
    },
};
