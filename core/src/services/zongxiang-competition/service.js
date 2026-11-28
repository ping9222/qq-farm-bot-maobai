/**
 * 粽香大比拼 - 业务校验、状态管理、写操作
 */

const api = require('./api');
const { getBag, getBagItems } = require('../warehouse');
const { getItemById, getItemImageById } = require('../../config/gameConfig');
const { getUserState } = require('../../utils/network');
const { CONFIG } = require('../../config/config');
const { getServerTimeSec, toNum, log } = require('../../utils/utils');

const ACTIVITY_NAME = '粽香大比拼';
const ACTIVITY_ID = 2026061901;
const ACTIVITY_GROUP_ID = 2026061900;
const CALAMUS_SEED_ID = 21134;
const CHEER_ITEM_ID = 1021;
let writeRunning = false;

const ITEM_NAME_FALLBACKS = {
    2153: '甜粽子头像框',
    2154: '咸粽子头像框',
};

const ITEM_IMAGE_FALLBACKS = {
    2153: '/game-config/seed_images_named/seed_images/2153.png',
    2154: '/game-config/seed_images_named/seed_images/2154.png',
};

function normalizeActivity(item) {
    if (!item) return null;
    return {
        id: toNum(item.activity_id || item.id),
        groupId: toNum(item.group_id || item.groupId),
        name: String(item.name || ACTIVITY_NAME),
        status: toNum(item.status),
        beginTime: toNum(item.begin_time || item.start_time || item.startTime),
        endTime: toNum(item.end_time),
        type: toNum(item.type || item.activity_type),
        iconUrl: String(item.icon_url || ''),
        sortOrder: toNum(item.sort_order || item.splash_order),
    };
}

function normalizeReward(item) {
    const itemId = toNum(item && (item.id || item.itemId));
    const local = getItemById(itemId) || {};
    return {
        itemId,
        count: Math.max(0, toNum(item && item.count)),
        name: String(local.name || ITEM_NAME_FALLBACKS[itemId] || ''),
        image: getItemImageById(itemId) || ITEM_IMAGE_FALLBACKS[itemId] || '',
    };
}

function normalizeRewardMap(value) {
    return Object.entries(value || {}).map(([campId, entry]) => ({
        campId: toNum(campId),
        rewards: (Array.isArray(entry && entry.items) ? entry.items : []).map(normalizeReward),
    }));
}

function normalizeRewardTier(tier) {
    return {
        tierIndex: toNum(tier && tier.tier_index),
        score: toNum(tier && (tier.need_score || tier.score)),
        claimed: !!(tier && tier.claimed),
        rewards: (Array.isArray(tier && tier.rewards) ? tier.rewards : []).map(normalizeReward),
        campRewards: normalizeRewardMap(tier && (tier.camp_rewards || tier.campRewards)),
    };
}

async function getBagCounts(required = false) {
    const counts = new Map();
    try {
        const bag = await getBag();
        for (const item of getBagItems(bag)) {
            const id = toNum(item && item.id);
            if (id) counts.set(id, Math.max(0, toNum(item && item.count)));
        }
    } catch (e) {
        if (required) throw e;
    }
    return counts;
}

function getActivityModule(listReply) {
    for (const group of (Array.isArray(listReply && listReply.groups) ? listReply.groups : [])) {
        for (const child of (Array.isArray(group && group.children) ? group.children : [])) {
            if (toNum(child && child.head && child.head.id) === ACTIVITY_ID) return child;
        }
    }
    return null;
}

async function loadState(requireBag = false) {
    const [listReply, bagCounts] = await Promise.all([
        api.getActivityList(),
        getBagCounts(requireBag),
    ]);
    const module = getActivityModule(listReply);
    if (!module || !module.head || !module.camp_cheer) {
        throw new Error('粽香大比拼当前不可用');
    }
    return { module, head: module.head, cheer: module.camp_cheer, bagCounts };
}

function ensureActivityOpen(head) {
    const now = getServerTimeSec();
    const startTime = toNum(head && head.start_time);
    const endTime = toNum(head && head.end_time);
    if (startTime && now < startTime) throw new Error('粽香大比拼尚未开始');
    if (endTime && now > endTime) throw new Error('粽香大比拼已经结束');
    if (toNum(head && head.status) !== 1) throw new Error('粽香大比拼当前不可操作');
}

async function buildOverview(state) {
    const current = state || await loadState(false);
    const localSeed = getItemById(CALAMUS_SEED_ID) || {};
    const { head, cheer, bagCounts } = current;
    const user = getUserState() || {};
    const tiers = (Array.isArray(cheer.tier_info) ? cheer.tier_info : []).map(normalizeRewardTier);
    const winnerRewards = Object.entries(cheer.final_reward || {}).map(([campId, entry]) => ({
        campId: toNum(campId),
        minimumPersonalCheer: toNum(entry && entry.threshold),
        rewards: (Array.isArray(entry && entry.rewards) ? entry.rewards : []).map(normalizeReward),
    }));
    const campProgress = Object.entries(cheer.camp_progress || {}).map(([campId, score]) => ({
        campId: toNum(campId),
        score: toNum(score),
    }));
    const activity = normalizeActivity(head);
    const campId = toNum(cheer.camp_id);
    const personalCheer = toNum(cheer.personal_cheer);
    const leafCount = bagCounts.get(CHEER_ITEM_ID) || 0;

    return {
        readOnly: false,
        activity,
        confirmedActivity: {
            id: activity.id,
            groupId: activity.groupId,
            type: activity.type,
            name: activity.name,
            beginTime: activity.beginTime,
            endTime: activity.endTime,
            settlementTime: toNum(cheer.settlement_time),
        },
        state: {
            campId,
            personalCheer,
            campProgress,
            settled: !!cheer.settled,
            winnerCamp: toNum(cheer.winner_camp),
        },
        seed: {
            itemId: CALAMUS_SEED_ID,
            name: String(localSeed.name || '菖蒲种子'),
            image: getItemImageById(CALAMUS_SEED_ID) || '',
            count: bagCounts.get(CALAMUS_SEED_ID) || 0,
        },
        cheerItem: {
            itemId: CHEER_ITEM_ID,
            name: '助威粽叶',
            count: leafCount,
        },
        rules: {
            dailySeedSource: '完成每日任务可额外获得菖蒲种子奖励，每日 0 点刷新。',
            harvestDrop: '活动期间收获菖蒲会掉落助威粽叶；活动结束后不再掉落。',
            mutationDrops: [
                { type: 'base', label: '基础获得', count: 2 },
                { type: 'golden', label: '黄金变异', count: 4 },
                { type: 'frozen', label: '冰冻变异', count: 3 },
                { type: 'love', label: '爱心变异', count: 3 },
                { type: 'dark', label: '暗化变异', count: 2 },
                { type: 'moist', label: '湿润变异', count: 2 },
            ],
            personalRewardThresholds: tiers.map((item) => item.score),
            personalRewardTiers: tiers,
            teamRewardMinimum: 10,
            teamRewardDelivery: '活动结束后 24 小时内通过邮件自动发放。',
            winnerRewards,
        },
        safety: {
            teamSelectionEnabled: campId === 0,
            cheerSubmissionEnabled: campId > 0 && leafCount > 0,
            rewardClaimEnabled: tiers.some((tier) =>
                !tier.claimed && personalCheer >= tier.score,
            ),
            reason: '所有写操作均会在提交前重新同步活动与背包状态，并阻止重复请求。',
        },
        source: {
            accountId: String(process.env.FARM_ACCOUNT_ID || ''),
            platform: String(CONFIG.platform || ''),
            gid: toNum(user.gid),
            name: String(user.name || ''),
            fetchedAt: Date.now(),
            serverTime: getServerTimeSec(),
        },
    };
}

async function getOverview() {
    return buildOverview();
}

async function runWrite(action, fn) {
    if (writeRunning) throw new Error('粽香大比拼操作正在执行，请勿重复提交');
    writeRunning = true;
    try {
        return await fn();
    } catch (e) {
        log('活动', `粽香大比拼${action}失败: ${e.message}`, {
            module: 'system',
            event: 'zongxiang_write',
            action,
            result: 'error',
        });
        throw e;
    } finally {
        writeRunning = false;
    }
}

async function selectCamp(campIdInput) {
    return runWrite('选择阵营', async () => {
        const campId = toNum(campIdInput);
        if (campId !== 1 && campId !== 2) throw new Error('阵营参数无效');
        const before = await loadState(true);
        ensureActivityOpen(before.head);
        const currentCamp = toNum(before.cheer.camp_id);
        if (currentCamp === campId) return buildOverview(before);
        if (currentCamp !== 0) throw new Error('阵营已经选择且不可更改');

        await api.operateActivity(11, { camp_id: campId });
        const after = await loadState(true);
        if (toNum(after.cheer.camp_id) !== campId) throw new Error('服务端未确认阵营选择');
        log('活动', `粽香大比拼选择${campId === 1 ? '甜粽' : '咸粽'}阵营成功`, {
            module: 'system',
            event: 'zongxiang_select_camp',
            result: 'success',
            campId,
        });
        return buildOverview(after);
    });
}

async function submitAllCheer(expectedLeafCountInput) {
    return runWrite('助威', async () => {
        const expectedLeafCount = Math.max(0, toNum(expectedLeafCountInput));
        const before = await loadState(true);
        ensureActivityOpen(before.head);
        const campId = toNum(before.cheer.camp_id);
        if (!campId) throw new Error('请先选择助威阵营');
        const leafCount = before.bagCounts.get(CHEER_ITEM_ID) || 0;
        if (leafCount <= 0) throw new Error('没有可提交的助威粽叶');
        if (leafCount !== expectedLeafCount) {
            throw new Error(`助威粽叶数量已变化，当前为 ${leafCount}，请刷新后重试`);
        }
        const personalBefore = toNum(before.cheer.personal_cheer);

        await api.operateActivity(12, { count: 0 });
        const after = await loadState(true);
        const personalAfter = toNum(after.cheer.personal_cheer);
        const leafAfter = after.bagCounts.get(CHEER_ITEM_ID) || 0;
        if (personalAfter <= personalBefore && leafAfter >= leafCount) {
            throw new Error('服务端状态未显示助威成功');
        }
        log('活动', `粽香大比拼提交助威粽叶 ${leafCount} 个，个人助威 ${personalBefore} → ${personalAfter}`, {
            module: 'system',
            event: 'zongxiang_cheer',
            result: 'success',
            personalCheerBefore: personalBefore,
            personalCheerAfter: personalAfter,
        });
        return buildOverview(after);
    });
}

async function claimReward(tierIndexInput) {
    return runWrite('领取个人奖励', async () => {
        const tierIndex = Math.max(0, Math.floor(Number(tierIndexInput) || 0));
        const before = await loadState(true);
        ensureActivityOpen(before.head);
        if (!toNum(before.cheer.camp_id)) throw new Error('请先选择助威阵营');
        const tier = (Array.isArray(before.cheer.tier_info) ? before.cheer.tier_info : [])
            .find((item) => toNum(item && item.tier_index) === tierIndex);
        if (!tier) throw new Error('奖励档位不存在');
        if (tier.claimed) throw new Error('该奖励已经领取');
        const personalCheer = toNum(before.cheer.personal_cheer);
        if (personalCheer < toNum(tier.need_score)) throw new Error('个人助威值尚未达到领取条件');

        await api.operateActivity(13, { tier_index: tierIndex });
        const after = await loadState(true);
        const afterTier = (Array.isArray(after.cheer.tier_info) ? after.cheer.tier_info : [])
            .find((item) => toNum(item && item.tier_index) === tierIndex);
        if (!afterTier || !afterTier.claimed) throw new Error('服务端未确认奖励领取');
        log('活动', `粽香大比拼领取 ${toNum(tier.need_score)} 助威档奖励成功`, {
            module: 'system',
            event: 'zongxiang_claim',
            result: 'success',
            tierIndex,
        });
        return buildOverview(after);
    });
}

module.exports = {
    ACTIVITY_NAME,
    ACTIVITY_ID,
    ACTIVITY_GROUP_ID,
    CALAMUS_SEED_ID,
    CHEER_ITEM_ID,
    getOverview,
    selectCamp,
    submitAllCheer,
    claimReward,
};
