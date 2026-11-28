'use strict';

const fs = require('node:fs');
const { getResourcePath } = require('../config/runtime-paths');
const { getItemById, getItemImageById } = require('../config/gameConfig');

const CATEGORY = 1;
const DISPLAY_SLOT = 1;
const RARITY_NAMES = ['', '普通', '稀有', '珍品', '天工'];
const configCache = new Map();
let mutationTail = Promise.resolve();

function loadConfig(name) {
    if (configCache.has(name)) return configCache.get(name);
    const file = name === 'BuffCfg' || name === 'MutantEffect'
        ? getResourcePath('gameConfig', `${name}.json`)
        : getResourcePath('gameConfig', 'collections', `${name}.json`);
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    configCache.set(name, value);
    return value;
}

function asNumber(value) {
    if (value && typeof value.toNumber === 'function') return value.toNumber();
    return Number(value) || 0;
}

function asText(value) {
    if (value == null) return '0';
    return typeof value.toString === 'function' ? value.toString() : String(value);
}

function parseRewards(value, collectionId = 0) {
    if (!value) return [];
    return String(value).split(';').map((part) => {
        const [rawId, rawCount] = part.split(':');
        const id = rawId === '0' ? collectionId : Number(rawId);
        const item = getItemById(id);
        return {
            itemId: id,
            count: rawCount || '0',
            name: item?.name || `物品${id}`,
            image: getItemImageById(id),
        };
    });
}

function getConditionText(value, seriesConfig, conditionConfig) {
    if (!value) return [];
    return String(value).split(';').map((id) => {
        const condition = conditionConfig.find(row => Number(row.condition_id) === Number(id));
        if (!condition) return '解锁条件待确认';
        const series = seriesConfig.find(row => Number(row.series_id) === Number(condition.target_series_id));
        if (Number(condition.condition_type) === 3) {
            return `${series?.series_name || '指定系列'}中${condition.required_count}款藏品达到${condition.required_star_level}星`;
        }
        return '解锁条件待确认';
    });
}

function conditionsMet(value, owned, itemConfig, conditionConfig) {
    if (!value) return true;
    return String(value).split(';').every((id) => {
        const condition = conditionConfig.find(row => Number(row.condition_id) === Number(id));
        if (!condition || Number(condition.condition_type) !== 3) return false;
        const ids = itemConfig.filter(item => Number(item.series_id) === Number(condition.target_series_id))
            .map(item => String(item.item_id));
        return ids.filter(itemId => asNumber(owned.get(itemId)?.star_level) >= Number(condition.required_star_level))
            .length >= Number(condition.required_count);
    });
}

function getMutationRules(seriesId) {
    return loadConfig('CollectionGroup')
        .filter(row => Number(row.series_id) === Number(seriesId))
        .sort((a, b) => Number(a.display_order) - Number(b.display_order))
        .map(row => ({
            name: row.group_name,
            probability: Number((Number(row.public_probability) / 100).toFixed(1)),
            guarantee: Number(row.display_guarantee) || 0,
        }));
}

function formatBuff(row) {
    const value = Number(row.attr_value) / 100;
    const name = String(row.attr_id || '属性加成');
    return {
        id: Number(row.id) || 0,
        name,
        value,
        description: name === '节省10%肥料'
            ? `${value}%概率节省10%肥料`
            : `${name} +${value}%`,
    };
}

function normalizeCollections(reply) {
    const seriesConfig = loadConfig('CollectionSeries');
    const itemConfig = loadConfig('CollectionItem');
    const starConfig = loadConfig('CollectionStarLevelNeed');
    const scoreConfig = loadConfig('CollectionScore');
    const rewardConfig = loadConfig('CollectionScoreReward');
    const conditionConfig = loadConfig('CollectionCondition');
    const pedestalConfig = loadConfig('CollectionPedestal');
    const detail = (Array.isArray(reply?.details) ? reply.details : [])
        .find(row => asNumber(row.category) === CATEGORY);
    if (!detail) throw new Error('当前账号未返回蓝晶藏品信息');

    const owned = new Map((detail.collections || []).map(item => [asText(item.collection_id), item]));
    const display = (reply.display_slots || [])
        .find(slot => asNumber(slot.slot_type) === DISPLAY_SLOT && asNumber(slot.display?.category) === CATEGORY)?.display || null;
    const score = asNumber(detail.current_score);
    const claimedScore = asNumber(detail.claimed_reward_score);
    const series = seriesConfig
        .filter(row => Number(row.category) === CATEGORY)
        .sort((a, b) => Number(a.display_order) - Number(b.display_order))
        .map((seriesRow) => {
            const items = itemConfig
                .filter(item => Number(item.series_id) === Number(seriesRow.series_id))
                .sort((a, b) => Number(a.display_order) - Number(b.display_order))
                .map((item) => {
                    const state = owned.get(String(item.item_id));
                    const starLevel = asNumber(state?.star_level);
                    const definition = getItemById(item.item_id);
                    const nextStar = starConfig.find(entry =>
                        Number(entry.series_id) === Number(seriesRow.series_id)
                        && Number(entry.star_level) === starLevel + 1);
                    const scoreRow = scoreConfig.find(entry =>
                        Number(entry.star_level) === starLevel && Number(entry.category) === CATEGORY);
                    const scoreParts = String(scoreRow?.score || '').split(';');
                    const wishList = Array.isArray(detail.wished) ? detail.wished : [];
                    const unlocked = conditionsMet(seriesRow.unlock_condition_ids, owned, itemConfig, conditionConfig)
                        && conditionsMet(item.unlock_condition_ids, owned, itemConfig, conditionConfig);
                    const nextStarCosts = parseRewards(nextStar?.items_need, item.item_id);
                    const copiesNeeded = nextStarCosts.find(cost => cost.itemId === Number(item.item_id))?.count;
                    return {
                        id: Number(item.item_id),
                        name: definition?.name || `藏品${item.item_id}`,
                        description: definition?.desc || '',
                        image: getItemImageById(item.item_id),
                        starLevel,
                        maxStarLevel: 5,
                        ownCount: asText(state?.own_count),
                        activated: starLevel > 0,
                        isNew: state?.is_new === true,
                        score: Number(scoreParts[Number(seriesRow.series_rarity) - 1]) || 0,
                        displayed: asText(display?.item_id) === String(item.item_id),
                        wished: wishList.some(wish => asText(wish.collection_id) === String(item.item_id)),
                        requirements: getConditionText(item.unlock_condition_ids, seriesConfig, conditionConfig),
                        nextStarCosts,
                        unlocked,
                        canUpgrade: unlocked && starLevel < 5 && !!copiesNeeded
                            && BigInt(asText(state?.own_count)) >= BigInt(copiesNeeded),
                    };
                });
            return {
                id: Number(seriesRow.series_id),
                name: seriesRow.series_name,
                rarity: Number(seriesRow.series_rarity) || 0,
                rarityName: RARITY_NAMES[Number(seriesRow.series_rarity)] || '未知',
                description: seriesRow.desc || '',
                requirements: getConditionText(seriesRow.unlock_condition_ids, seriesConfig, conditionConfig),
                mutationRules: getMutationRules(seriesRow.series_id),
                items,
                activatedCount: items.filter(item => item.activated).length,
                totalCount: items.length,
            };
        });

    const buffs = loadConfig('BuffCfg');
    const milestones = rewardConfig
        .filter(row => Number(row.category) === CATEGORY)
        .sort((a, b) => Number(a.score) - Number(b.score))
        .map(row => ({
            level: Number(row.level) || 0,
            score: Number(row.score) || 0,
            claimed: Number(row.score) <= claimedScore,
            reached: Number(row.score) <= score,
            rewards: parseRewards(row.rewards),
            buffs: buffs
                .filter(buff => buff.source_type === '藏品属性' && Number(buff.source_param) === Number(row.level))
                .map(formatBuff),
        }));
    const currentBuffs = new Map();
    for (const milestone of milestones.filter(row => row.claimed)) {
        for (const buff of milestone.buffs) currentBuffs.set(buff.name, buff);
    }

    return {
        category: CATEGORY,
        score,
        claimedScore,
        activatedCount: series.reduce((sum, row) => sum + row.activatedCount, 0),
        totalCount: series.reduce((sum, row) => sum + row.totalCount, 0),
        nextRewardScore: milestones.find(row => !row.claimed)?.score ?? null,
        currentBuffs: [...currentBuffs.values()],
        milestones,
        series,
        display: display && asNumber(display.item_id) > 0
            ? { itemId: asText(display.item_id), pedestalId: asText(display.pedestal_id) }
            : null,
        pedestals: pedestalConfig
            .filter(row => Number(row.category) === CATEGORY)
            .map(row => ({
                id: Number(row.pedestal_id),
                name: getItemById(row.pedestal_id)?.name || '展台',
                image: getItemImageById(row.pedestal_id),
                owned: Number(row.is_default) === 1
                    || (detail.pedestals || []).some(item => asText(item.pedestal_id) === String(row.pedestal_id)),
            })),
        updatedAt: Date.now(),
    };
}

let pendingSnapshot = null;
async function readCollectionsReply() {
    const { sendMsgAsync } = require('../utils/network');
    const { types } = require('../utils/proto');
    const body = types.GetCollectionsRequest.encode(
        types.GetCollectionsRequest.create({ categories: [CATEGORY] }),
    ).finish();
    const reply = await sendMsgAsync('gamepb.collectionpb.CollectionService', 'GetCollections', body);
    return types.GetCollectionsReply.decode(reply.body);
}

function getCollectionsSnapshot(options = {}) {
    if (options.fresh) return readCollectionsReply().then(normalizeCollections);
    if (pendingSnapshot) return pendingSnapshot;
    const request = readCollectionsReply().then(normalizeCollections);
    pendingSnapshot = request;
    request.finally(() => {
        if (pendingSnapshot === request) pendingSnapshot = null;
    }).catch(() => {});
    return request;
}

function collectionError(code, message) {
    return Object.assign(new Error(message), { code });
}

function collectionId(value) {
    const id = Number(value);
    const configured = loadConfig('CollectionItem').some(item => Number(item.item_id) === id);
    if (!Number.isSafeInteger(id) || !configured) throw collectionError('INVALID_ARGUMENT', '藏品编号无效');
    return id;
}

function costSignature(costs) {
    return costs.map(cost => `${cost?.itemId}:${cost?.count}`).sort().join('|');
}

async function bagBalance(itemId) {
    const warehouse = require('./warehouse');
    const bag = await warehouse.getBag();
    let total = 0n;
    let locked = 0n;
    for (const item of warehouse.getBagItems(bag).filter(entry => asNumber(entry.id) === itemId)) {
        const count = BigInt(asText(item.count));
        if (count < 0n) throw collectionError('BALANCE_UNKNOWN', '物品余额无法确认');
        total += count;
        if (warehouse.isItemLocked(item)) locked += count;
    }
    return { resourceKey: `item:${itemId}`, total: String(total), locked: String(locked) };
}

async function prepareCollectionUpgrade(input = {}) {
    const id = collectionId(input.collectionId);
    const level = Number(input.expectedStarLevel);
    if (!Number.isInteger(level) || level < 0 || level >= 5)
        throw collectionError('INVALID_ARGUMENT', '请提供当前藏品星级（0–4）');
    const raw = await readCollectionsReply();
    const snapshot = normalizeCollections(raw);
    const item = snapshot.series.flatMap(row => row.items).find(row => row.id === id);
    if (!item) throw collectionError('INVALID_ARGUMENT', '藏品不存在');
    if (item.starLevel !== level) throw collectionError('COLLECTION_STATE_CHANGED', '藏品星级已变化，请刷新后重新确认');
    if (!item.unlocked) throw collectionError('COLLECTION_LOCKED', '尚未满足藏品解锁条件');
    if (!item.nextStarCosts.length) throw collectionError('COLLECTION_COST_UNKNOWN', '激活或升星材料无法确认');
    if (input.expectedCosts !== undefined
        && (!Array.isArray(input.expectedCosts) || costSignature(input.expectedCosts) !== costSignature(item.nextStarCosts))) {
        throw collectionError('PRICE_CHANGED', '激活或升星材料已变化，请重新确认');
    }

    const balances = [];
    for (const cost of item.nextStarCosts) {
        const balance = cost.itemId === id
            ? { resourceKey: `item:${id}`, total: item.ownCount, locked: '0' }
            : await bagBalance(cost.itemId);
        if (BigInt(balance.total) - BigInt(balance.locked) < BigInt(cost.count))
            throw collectionError('INSUFFICIENT_BALANCE', `${cost.name}不足，需要 ${cost.count}`);
        balances.push(balance);
    }
    return { raw, snapshot, item, balances };
}

async function sendCollectionMutation(method, input) {
    const { types } = require('../utils/proto');
    const { sendMsgAsync } = require('../utils/network');
    pendingSnapshot = null;
    const body = types[`${method}Request`].encode(types[`${method}Request`].create(input)).finish();
    try {
        const reply = await sendMsgAsync('gamepb.collectionpb.CollectionService', method, body);
        return types[`${method}Reply`].decode(reply.body);
    } catch (_) {
        throwUnconfirmed();
    }
}

function throwUnconfirmed() {
    throw collectionError('COLLECTION_RESULT_UNKNOWN', '藏品操作结果无法确认，请刷新核对，不要重复提交');
}

function serializeMutation(operation) {
    const result = mutationTail.then(operation, operation);
    mutationTail = result.then(() => undefined, () => undefined);
    return result;
}

function upgradeCollection(input = {}) {
    return serializeMutation(async () => {
        const plan = await prepareCollectionUpgrade(input);
        const item = plan.item;
        const reply = await sendCollectionMutation('UpgradeCollection', { category: CATEGORY, collection_id: item.id });
        const copies = item.nextStarCosts.find(cost => cost.itemId === item.id);
        if (!copies) throwUnconfirmed();
        const expectedCount = BigInt(item.ownCount) - BigInt(copies.count);
        if (asNumber(reply.category) !== CATEGORY || asNumber(reply.collection_id) !== item.id
            || asNumber(reply.star_level) !== item.starLevel + 1 || BigInt(asText(reply.own_count)) !== expectedCount) {
            throwUnconfirmed();
        }
        const series = plan.snapshot.series.find(row => row.items.some(entry => entry.id === item.id));
        const score = loadConfig('CollectionScore').find(row => Number(row.category) === CATEGORY
            && Number(row.star_level) === asNumber(reply.star_level));
        const scoreForRarity = score && series
            ? Number(String(score.score).split(';')[series.rarity - 1])
            : NaN;
        const expectedScore = plan.snapshot.score - item.score + scoreForRarity;
        if (!Number.isFinite(expectedScore) || asNumber(reply.current_score) !== expectedScore) throwUnconfirmed();

        for (const cost of item.nextStarCosts.filter(entry => entry.itemId !== item.id)) {
            const before = plan.balances.find(balance => balance.resourceKey === `item:${cost.itemId}`);
            const after = await bagBalance(cost.itemId);
            if (!before || BigInt(after.total) !== BigInt(before.total) - BigInt(cost.count)) throwUnconfirmed();
        }

        const detail = plan.raw.details.find(row => asNumber(row.category) === CATEGORY);
        detail.collections ||= [];
        let owned = detail.collections.find(row => asNumber(row.collection_id) === item.id);
        if (!owned) {
            owned = { collection_id: item.id };
            detail.collections.push(owned);
        }
        Object.assign(owned, { star_level: asNumber(reply.star_level), own_count: reply.own_count });
        detail.current_score = asNumber(reply.current_score);
        return { snapshot: normalizeCollections(plan.raw), costs: item.nextStarCosts };
    });
}

function claimCollectionRewards(input = {}) {
    return serializeMutation(async () => {
        const raw = await readCollectionsReply();
        const snapshot = normalizeCollections(raw);
        if (input.expectedScore !== undefined && Number(input.expectedScore) !== snapshot.score)
            throw collectionError('COLLECTION_STATE_CHANGED', '藏品评分已变化，请刷新后重新确认');
        if (input.expectedClaimedScore !== undefined && Number(input.expectedClaimedScore) !== snapshot.claimedScore)
            throw collectionError('COLLECTION_STATE_CHANGED', '已领取评分已变化，请刷新后重新确认');
        const eligible = snapshot.milestones.filter(row => row.reached && !row.claimed);
        if (!eligible.length) return { snapshot, skipped: true };
        const reply = await sendCollectionMutation('ClaimCollectionReward', { category: CATEGORY });
        const currentScore = asNumber(reply.current_score);
        const claimedScore = asNumber(reply.claimed_reward_score);
        if (currentScore < snapshot.score || claimedScore < eligible.at(-1).score || claimedScore > currentScore)
            throwUnconfirmed();
        const detail = raw.details.find(row => asNumber(row.category) === CATEGORY);
        Object.assign(detail, { current_score: currentScore, claimed_reward_score: claimedScore });
        return {
            snapshot: normalizeCollections(raw),
            claimedScores: reply.claimed_scores || [],
            rewards: (reply.total_rewards || []).map(item => ({
                id: asNumber(item.id),
                name: getItemById(asNumber(item.id))?.name || `物品${asNumber(item.id)}`,
                count: asText(item.count),
            })),
        };
    });
}

function setCollectionDisplay(input = {}) {
    const id = collectionId(input.collectionId);
    if (typeof input.displayed !== 'boolean') throw collectionError('INVALID_ARGUMENT', '请指定展示或取消展示');
    return serializeMutation(async () => {
        const raw = await readCollectionsReply();
        const snapshot = normalizeCollections(raw);
        const item = snapshot.series.flatMap(row => row.items).find(row => row.id === id);
        if (!item?.activated) throw collectionError('COLLECTION_NOT_ACTIVE', '请先激活藏品');
        const current = snapshot.display?.itemId || '0';
        if (input.expectedDisplayItemId !== undefined && String(input.expectedDisplayItemId) !== current)
            throw collectionError('COLLECTION_STATE_CHANGED', '展示藏品已变化，请刷新后重新确认');
        if ((input.displayed && current === String(id)) || (!input.displayed && current !== String(id)))
            return { snapshot, skipped: true };
        const target = input.displayed ? id : 0;
        const slot = {
            slot_type: DISPLAY_SLOT,
            display: { category: CATEGORY, item_id: target },
        };
        const reply = await sendCollectionMutation('SwitchSceneDisplay', { display_slot: slot });
        const confirmed = reply.display_slot;
        if (asNumber(confirmed?.slot_type) !== DISPLAY_SLOT
            || asNumber(confirmed.display?.category) !== CATEGORY
            || asNumber(confirmed.display?.item_id) !== target) throwUnconfirmed();
        raw.display_slots = [...(raw.display_slots || []).filter(row => asNumber(row.slot_type) !== DISPLAY_SLOT), confirmed];
        return { snapshot: normalizeCollections(raw) };
    });
}

function operateCollections(action, input = {}) {
    if (action === 'upgrade') return upgradeCollection(input);
    if (action === 'claim') return claimCollectionRewards(input);
    if (action === 'display') return setCollectionDisplay(input);
    throw collectionError('INVALID_ARGUMENT', '未知的藏品操作');
}

function getMutationCatalog() {
    const effects = loadConfig('MutantEffect')
        .filter(row => row.hide_ui !== true)
        .sort((a, b) => Number(a.sort) - Number(b.sort))
        .map((row) => {
            const type = Number(row.effect_type) || 0;
            const param = Number(row.param) || 0;
            const effect = type === 2 ? `数量 ×${param}`
                : type === 3 ? `售价 ×${param}`
                  : type === 4 && row.fruit_name ? `产出 ${row.fruit_name}`
                    : type === 6 ? '蓝晶土地藏品变异'
                      : '';
            const odds = loadConfig('MutantPublicity')
                .filter(entry => Number(entry.mutant_id) === Number(row.id))
                .map(entry => ({
                    rarity: entry.rarity == null ? '' : String(entry.rarity),
                    percent: Number((Number(entry.public_probability) / 100).toFixed(1)),
                }));
            return {
                id: Number(row.id),
                name: row.effect_name || row.name || `变异${row.id}`,
                tag: row.tag || '',
                image: `/game-config/seed_images_named/mutant/${Number(row.id)}.png`,
                effect,
                description: row.tips || row.desc || '',
                probabilities: odds,
            };
        });
    const seriesConfig = loadConfig('CollectionSeries');
    const itemConfig = loadConfig('CollectionItem');
    return {
        normal: effects.filter(row => row.tag === '无'),
        decoration: effects.filter(row => row.tag === '装扮'),
        collections: seriesConfig
            .filter(row => Number(row.category) === CATEGORY && !row.display)
            .sort((a, b) => Number(a.display_order) - Number(b.display_order))
            .map(row => ({
                id: Number(row.series_id),
                name: row.series_name,
                rarityName: RARITY_NAMES[Number(row.series_rarity)] || '未知',
                description: row.desc || '',
                mutationRules: getMutationRules(row.series_id),
                items: itemConfig
                    .filter(item => Number(item.series_id) === Number(row.series_id))
                    .sort((a, b) => Number(a.display_order) - Number(b.display_order))
                    .map(item => ({
                        id: Number(item.item_id),
                        name: getItemById(item.item_id)?.name || `藏品${item.item_id}`,
                        image: getItemImageById(item.item_id),
                    })),
            })),
    };
}

module.exports = {
    getCollectionsSnapshot,
    getMutationCatalog,
    normalizeCollections,
    operateCollections,
    prepareCollectionUpgrade,
};
