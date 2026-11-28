export {};
/**
 * 种植引擎 - 种植策略、种子选择、自动种植、按配置施肥
 */

const { getPlantNameBySeedId, getPlantName, formatGrowTime, getPlantGrowTime, resolvePlantPhaseName, getAllSeeds, getPlantById, getPlantBySeedId, getSeedImageBySeedId, getMutantEffectById } = require('../../config/gameConfig');
const { isAutomationOn, getPreferredSeed, getAutomation, getPlantingStrategy, getBagSeedPriority, getBagSeedFallbackStrategy, getUseBagSeedsFirst, getLandTypePlantingEnabled, getLandTypeSeedConfig, getDailyQuotaPlantingEnabled, getDailyQuotaConfig, getDailyQuotaState, setDailyQuotaState, getPlantDelaySeconds } = require('../../models/store');
const { getUserState, getWsErrorState, sendMsgAsync } = require('../../utils/network');
const { toNum, toLong, toTimeSec, getServerTimeSec, log, logWarn, sleep } = require('../../utils/utils');
const { types } = require('../../utils/proto');
const { PHASE_NAMES, PlantPhase } = require('../../config/config');
const { getPlantRankings } = require('../analytics');
const { recordOperation } = require('../stats');
const { getBagSeeds } = require('../warehouse');
const { getAllLands, buyGoods, removePlant, encodePlantRequest } = require('./api');
const {
    getCurrentPhase,
    analyzeLands,
    buildLandMap,
    getDisplayLandContext,
    summarizeLandDetails,
    getOrganicFertilizerTargetsFromLands,
    getFastMatureLands,
    normalizeFertilizerLandTypes,
    formatFertilizerLandTypes,
    filterLandIdsByTypes,
    getLandTypeByLevel,
    resolveRemovableHarvestedLands,
    getPlantSizeFromLand,
    getLandFootprintIds,
} = require('./land-analysis');
const { buildGridPlantingGroups, createPlantRequestSelection } = require('./plant-layout');

// 仅用于 2x2 master/slave 占用块：把左上角在前的 footprint 重排为
// 后端要求的「下排在前、上排在后」（4 列宽，size=2）。
// 例如 [1,2,5,6] -> [5,6,1,2]。仅在 size===2 时应用，其它情况原样返回。
function reorder2x2GroupForRequest(group: number[], plantSize: number): number[] {
    if (plantSize !== 2) return group;
    const ids = (Array.isArray(group) ? group : []).map((id: any) => Number(id)).filter((id: number) => id > 0);
    if (ids.length !== 4) return group;
    const width = 4;
    const sorted = [...ids].sort((a: number, b: number) => a - b);
    const topLeft = sorted[0];
    return [
        topLeft + width,
        topLeft + width + 1,
        topLeft,
        topLeft + 1,
    ];
}


// ============ 种植 ============

function getPlantSizeBySeedId(seedId: number | string): number {
    // 优先从 Plant.json 的 size 字段读取（琉璃宝荷/荷花等 2x2 作物 size=2）。
    // 此前调用过一个未在 gameConfig 中导出的 getSeedPlantSize，导致 size 永远兜成 1，
    // 2x2 作物被当成 1x1 单点种植后服务端报 code=1001052 选择错误的地块格子。
    const plant = getPlantBySeedId(toNum(seedId));
    return Math.max(1, toNum(plant && plant.size) || 1);
}

function isEmptyPlantingLand(land: any): boolean {
    if (!land || !land.unlocked) return false;
    const plant = land && land.plant;
    return !(plant && Array.isArray(plant.phases) && plant.phases.length > 0);
}

function getConfiguredPlantDelayMs(): number {
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    return Math.max(0, Math.min(60, Number(getPlantDelaySeconds ? getPlantDelaySeconds(accountId) : 0) || 0)) * 1000;
}

async function buildPlantingLandGroups(landIds: number[], plantSize: number): Promise<number[][]> {
    const ids = [...new Set((Array.isArray(landIds) ? landIds : [])
        .map((id: any) => toNum(id))
        .filter(Boolean))]
        .sort((a: number, b: number) => a - b);
    const size = Math.max(1, toNum(plantSize) || 1);
    if (size <= 1) return ids.map((id: number) => [id]);

    const requested = new Set<number>(ids);
    if (requested.size === 0) return [];

    try {
        const landsReply = await getAllLands();
        const lands: any[] = Array.isArray(landsReply && landsReply.lands) ? landsReply.lands : [];
        const landsMap = buildLandMap(lands);
        const available = new Set<number>();
        for (const land of lands) {
            const id = toNum(land && land.id);
            if (id > 0 && isEmptyPlantingLand(land)) available.add(id);
        }

        const groups: number[][] = [];
        const occupied = new Set<number>();
        for (const land of lands) {
            const landId = toNum(land && land.id);
            if (!landId || occupied.has(landId)) continue;
            const masterLandId = toNum(land && land.master_land_id);
            if (masterLandId && masterLandId !== landId) continue;
            if (!requested.has(landId)) continue;
            const slaveIds = Array.isArray(land && land.slave_land_ids)
                ? land.slave_land_ids.map((id: any) => toNum(id)).filter(Boolean)
                : [];
            if (slaveIds.length === 0) continue;
            const footprint = getLandFootprintIds(land).map((id: any) => toNum(id)).filter(Boolean);
            if (footprint.length < size * size) continue;
            const rawGroup = footprint.slice(0, size * size);
            const group = size === 2 ? reorder2x2GroupForRequest(rawGroup, size) : rawGroup;
            if (!group.every((id: number) => available.has(id) && !occupied.has(id))) continue;
            if (!group.every((id: number) => {
                const item = landsMap.get(id);
                return item ? isEmptyPlantingLand(item) : true;
            })) continue;
            groups.push(group);
            for (const id of group) occupied.add(id);
        }

        const fallbackIds = ids.filter((id: number) => available.has(id) && !occupied.has(id));
        groups.push(...buildGridPlantingGroups(fallbackIds, size));
        return groups;
    } catch (e: any) {
        logWarn('种植', `读取2x2土地规格失败: ${e.message}`, {
            module: 'farm',
            event: '种植种子',
            result: 'land_group_error',
            plantSize: size,
        });
        return buildGridPlantingGroups(ids, size);
    }
}

/**
 * 种植 - 多地块连续种植时按账号配置控制操作间隔
 */
async function plantSeeds(seedId: number | string, landIds: number[], options: { maxPlantCount?: number } = {}): Promise<{
    planted: number;
    plantedLandIds: number[];
    occupiedLandIds: number[];
}> {
    let successCount: number = 0;
    const plantedLandIds: number[] = [];
    const occupiedLandIds = new Set<number>();
    const maxPlantCount: number = Math.max(0, toNum(options.maxPlantCount) || 0) || Number.POSITIVE_INFINITY;
    const pendingLandIds = new Set<number>((Array.isArray(landIds) ? landIds : []).map((id: any) => toNum(id)).filter(Boolean));
    const plantSize = getPlantSizeBySeedId(seedId);
    const plantingGroups = await buildPlantingLandGroups(landIds, plantSize);

    if (plantSize > 1 && plantingGroups.length === 0) {
        log('种植', `${getPlantNameBySeedId(seedId)} 需要 ${plantSize}x${plantSize} 连续空地，当前没有可用位置，已跳过`, {
            module: 'farm',
            event: '种植种子',
            result: 'skip',
            seedId: toNum(seedId),
            plantSize,
            emptyLandIds: [...pendingLandIds],
        });
    }

    for (const group of plantingGroups) {
        const landId = toNum(group[0]);
        if (!landId || !pendingLandIds.has(landId)) continue;
        if (successCount >= maxPlantCount) break;
        try {
            const selection = createPlantRequestSelection(group, plantSize);
            const body = encodePlantRequest(seedId, selection.landIds);
            const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Plant', body);
            const reply = types.PlantReply.decode(replyBody);
            const changedLands = Array.isArray(reply && reply.land) ? reply.land : [];
            const changedMap = buildLandMap(changedLands);
            const selfLand = changedMap.get(landId);
            const displayContext = getDisplayLandContext(selfLand || { id: landId }, changedMap);
            const occupiedIds = displayContext.occupiedLandIds.length > 0
                ? displayContext.occupiedLandIds
                : group;
            successCount++;
            plantedLandIds.push(displayContext.masterLandId || landId);
            for (const occupiedId of occupiedIds) {
                occupiedLandIds.add(occupiedId);
                pendingLandIds.delete(occupiedId);
            }
        } catch (e: any) {
            logWarn('种植', `土地#${landId} 失败: ${e.message}`);
        }
        const delayMs = getConfiguredPlantDelayMs();
        if (landIds.length > 1 && delayMs > 0) await sleep(delayMs);
    }
    return {
        planted: successCount,
        plantedLandIds,
        occupiedLandIds: [...occupiedLandIds],
    };
}

const PLANTING_STRATEGY_LABELS: Record<string, string> = {
    preferred: '优先种植种子',
    level: '最高等级作物',
    max_exp: '最大经验/时',
    max_fert_exp: '最大普通肥经验/时',
    max_profit: '最大净利润/时',
    max_fert_profit: '最大普通肥净利润/时',
    bag_priority: '背包种子优先',
};

function getPlantingStrategyLabel(strategy: string): string {
    return PLANTING_STRATEGY_LABELS[strategy] || strategy;
}

function sortBagSeedsForPlanting(bagSeeds: any[], priorityList: any[] | undefined | null, preferredSeedId?: number): any[] {
    const indexMap = new Map<number, number>();
    const preferred = Number(preferredSeedId) || 0;
    const priority: any[] = Array.isArray(priorityList) ? priorityList : [];
    priority.forEach((seedId: any, index: number) => {
        const id = Number(seedId);
        if (id > 0) indexMap.set(id, index);
    });

    return [...(Array.isArray(bagSeeds) ? bagSeeds : [])].sort((a: any, b: any) => {
        const aSeedId = Number(a.seedId || 0);
        const bSeedId = Number(b.seedId || 0);
        if (preferred > 0 && aSeedId !== bSeedId) {
            if (aSeedId === preferred) return -1;
            if (bSeedId === preferred) return 1;
        }

        const aIndex = indexMap.has(a.seedId) ? indexMap.get(a.seedId)! : Number.MAX_SAFE_INTEGER;
        const bIndex = indexMap.has(b.seedId) ? indexMap.get(b.seedId)! : Number.MAX_SAFE_INTEGER;
        if (aIndex !== bIndex) return aIndex - bIndex;

        const aPlantSize = Math.max(1, Number(a.plantSize || getPlantSizeBySeedId(aSeedId)) || 1);
        const bPlantSize = Math.max(1, Number(b.plantSize || getPlantSizeBySeedId(bSeedId)) || 1);
        if (aPlantSize !== bPlantSize) return bPlantSize - aPlantSize;

        const aLevel = Number(a.requiredLevel || 0);
        const bLevel = Number(b.requiredLevel || 0);
        if (aLevel !== bLevel) return bLevel - aLevel;

        return aSeedId - bSeedId;
    });
}

async function plantFromBagSeeds(landsToPlant: any[], options: { seedIds?: number[], maxPlantCount?: number, preferredSeedId?: number, excludedSeedIds?: Iterable<number> } = {}): Promise<{
    remainingLandIds: number[];
    fallbackAllowed: boolean;
    plantedLandIds: number[];
    totalPlanted: number;
    occupiedCount: number;
    plantedBySeed: Record<string, number>;
}> {
    const targetLandIds: number[] = (Array.isArray(landsToPlant) ? landsToPlant : []).map((id: any) => Number(id)).filter((id: number) => id > 0);
    const maxTotalPlantCount = Math.max(0, toNum(options.maxPlantCount) || 0) || Number.POSITIVE_INFINITY;
    const allowedSeedIds = new Set((Array.isArray(options.seedIds) ? options.seedIds : []).map(Number).filter((id: number) => id > 0));
    const excludedSeedIds = new Set(Array.from(options.excludedSeedIds || []).map(Number).filter((id: number) => id > 0));
    if (targetLandIds.length === 0) {
        return { remainingLandIds: [], fallbackAllowed: false, plantedLandIds: [], totalPlanted: 0, occupiedCount: 0, plantedBySeed: {} };
    }

    const bagSeeds = await getBagSeeds();
    const allBagSeeds: any[] = Array.isArray(bagSeeds) ? bagSeeds : [];
    const usableSeeds = sortBagSeedsForPlanting(
        allBagSeeds.filter((seed: any) => {
            const seedId = Number(seed && seed.seedId);
            return Number(seed && seed.count) > 0
                && Math.max(1, Number(seed && seed.plantSize) || 1) >= 1
                && !excludedSeedIds.has(seedId)
                && (allowedSeedIds.size === 0 || allowedSeedIds.has(seedId));
        }),
        getBagSeedPriority(),
        toNum(options.preferredSeedId),
    );

    if (usableSeeds.length === 0) {
        const hasAnyBagSeed = allBagSeeds.some((seed: any) => Number(seed && seed.count) > 0);
        log('种植', hasAnyBagSeed
            ? '背包中没有可用种子，准备按第二优先策略补种'
            : '背包种子已用完，准备按第二优先策略补种', {
            module: 'farm',
            event: '种植种子',
            result: 'fallback_ready',
            strategy: 'bag_priority',
        });
        return { remainingLandIds: targetLandIds, fallbackAllowed: true, plantedLandIds: [], totalPlanted: 0, occupiedCount: 0, plantedBySeed: {} };
    }

    let remainingLandIds: number[] = [...targetLandIds];
    let fallbackAllowed: boolean = true;
    let totalPlanted: number = 0;
    let occupiedCount: number = 0;
    const plantedLandIds: number[] = [];
    const plantedBySeed: Record<string, number> = {};
    const usedSeedLogs: string[] = [];

    for (const seed of usableSeeds) {
        if (remainingLandIds.length === 0) break;
        if (totalPlanted >= maxTotalPlantCount) break;

        const plantSize = Math.max(1, Number(seed.plantSize) || 1);
        const availablePlantCount = (await buildPlantingLandGroups(remainingLandIds, plantSize)).length;
        const maxPlantCount = Math.min(Number(seed.count || 0), availablePlantCount, maxTotalPlantCount - totalPlanted);
        if (maxPlantCount <= 0) continue;

        const result = await plantSeeds(seed.seedId, remainingLandIds, { maxPlantCount });
        const currentOccupied: number[] = (Array.isArray(result.occupiedLandIds) ? result.occupiedLandIds : []).map(Number).filter((id: number) => id > 0);
        const currentPlantedLandIds: number[] = (Array.isArray(result.plantedLandIds) ? result.plantedLandIds : []).map(Number).filter((id: number) => id > 0);
        if (result.planted > 0) {
            totalPlanted += result.planted;
            occupiedCount += currentOccupied.length > 0 ? currentOccupied.length : result.planted;
            plantedLandIds.push(...currentPlantedLandIds);
            remainingLandIds = remainingLandIds.filter((id: number) => !currentOccupied.includes(id));
            plantedBySeed[String(seed.seedId)] = (plantedBySeed[String(seed.seedId)] || 0) + result.planted;
            usedSeedLogs.push(`${seed.name}x${result.planted}`);
        }

        if (result.planted < maxPlantCount && remainingLandIds.length > 0) {
            fallbackAllowed = false;
            logWarn('种植', `背包种子 ${seed.name} 实际种植 ${result.planted}/${maxPlantCount}，为避免误购商店种子，本轮不执行第二优先策略`, {
                module: 'farm',
                event: '种植种子',
                result: 'partial_bag_failure',
                seedId: seed.seedId,
                requested: maxPlantCount,
                planted: result.planted,
            });
        }
    }

    if (usedSeedLogs.length > 0) {
        log('种植', `已按背包优先策略种植: ${usedSeedLogs.join('，')}`, {
            module: 'farm',
            event: '种植种子',
            result: 'ok',
            strategy: 'bag_priority',
            count: totalPlanted,
        });
    }

    return {
        remainingLandIds,
        fallbackAllowed,
        plantedLandIds: [...new Set(plantedLandIds)],
        totalPlanted,
        occupiedCount,
        plantedBySeed,
    };
}

async function findBestSeed(overrideStrategy?: string, options: { excludedSeedIds?: Iterable<number> } = {}): Promise<any | null> {
    const SEED_SHOP_ID: number = 2;
    const { getShopInfo } = require('./api');
    const shopReply = await getShopInfo(SEED_SHOP_ID);
    if (!shopReply.goods_list || shopReply.goods_list.length === 0) {
        logWarn('商店', '种子商店无商品');
        return null;
    }

    const state = getUserState();
    const excludedSeedIds = new Set(Array.from(options.excludedSeedIds || []).map(Number).filter((id: number) => id > 0));
    const available: any[] = [];
    for (const goods of shopReply.goods_list) {
        if (!goods.unlocked) continue;
        if (excludedSeedIds.has(toNum(goods.item_id))) continue;

        let meetsConditions: boolean = true;
        let requiredLevel: number = 0;
        const conds: any[] = goods.conds || [];
        for (const cond of conds) {
            if (toNum(cond.type) === 1) {
                requiredLevel = toNum(cond.param);
                if (state.level < requiredLevel) {
                    meetsConditions = false;
                    break;
                }
            }
        }
        if (!meetsConditions) continue;

        const limitCount = toNum(goods.limit_count);
        const boughtNum = toNum(goods.bought_num);
        if (limitCount > 0 && boughtNum >= limitCount) continue;

        available.push({
            goods,
            goodsId: toNum(goods.id),
            seedId: toNum(goods.item_id),
            price: toNum(goods.price),
            requiredLevel,
        });
    }

    if (available.length === 0) {
        logWarn('商店', '没有可购买的种子');
        return null;
    }

    // 按策略排序
    const strategy: string = overrideStrategy || getPlantingStrategy();
    const analyticsSortByMap: Record<string, string> = {
        max_exp: 'exp',
        max_fert_exp: 'fert',
        max_profit: 'profit',
        max_fert_profit: 'fert_profit',
    };
    const analyticsSortBy = analyticsSortByMap[strategy];
    if (analyticsSortBy) {
        try {
            const rankings = getPlantRankings(analyticsSortBy);
            const availableBySeedId = new Map<number, any>(available.map((a: any) => [a.seedId, a]));
            for (const row of rankings) {
                const seedId = Number(row && row.seedId) || 0;
                if (seedId <= 0) continue;
                const lv = Number(row && row.level);
                if (Number.isFinite(lv) && lv > state.level) continue;
                const found = availableBySeedId.get(seedId);
                if (found) return found;
            }
            logWarn('商店', `策略 ${strategy} 未找到可购买作物，回退最高等级`);
        } catch (e: any) {
            logWarn('商店', `策略 ${strategy} 计算失败: ${e.message}，回退最高等级`);
        }
        available.sort((a: any, b: any) => b.requiredLevel - a.requiredLevel);
        return available[0];
    }

    // 偏好模式
    if (strategy === 'preferred') {
        const preferred = getPreferredSeed();
        if (preferred > 0) {
            const found = available.find((a: any) => a.seedId === preferred);
            if (found) return found;
            logWarn('商店', `优先种子 ${preferred} 当前不可购买，回退自动选择`);
        }
        // 如果偏好未找到或未设置，回退到默认（等级最高）
        available.sort((a: any, b: any) => b.requiredLevel - a.requiredLevel);
    }
    // 最高等级模式
    else if (strategy === 'level') {
        available.sort((a: any, b: any) => b.requiredLevel - a.requiredLevel);
    }
    // 默认
    else {
        available.sort((a: any, b: any) => b.requiredLevel - a.requiredLevel);
    }

    return available[0];
}

async function findShopSeedBySeedId(seedId: number | string): Promise<any | null> {
    const targetSeedId = toNum(seedId);
    if (targetSeedId <= 0) return null;

    const SEED_SHOP_ID: number = 2;
    const { getShopInfo } = require('./api');
    const shopReply = await getShopInfo(SEED_SHOP_ID);
    if (!shopReply.goods_list || shopReply.goods_list.length === 0) return null;

    const state = getUserState();
    for (const goods of shopReply.goods_list) {
        if (toNum(goods.item_id) !== targetSeedId) continue;
        if (!goods.unlocked) return null;

        let requiredLevel = 0;
        for (const cond of goods.conds || []) {
            if (toNum(cond.type) === 1) {
                requiredLevel = toNum(cond.param);
                if (state.level < requiredLevel) return null;
            }
        }

        const limitCount = toNum(goods.limit_count);
        const boughtNum = toNum(goods.bought_num);
        if (limitCount > 0 && boughtNum >= limitCount) return null;

        return {
            goods,
            goodsId: toNum(goods.id),
            seedId: targetSeedId,
            price: toNum(goods.price),
            requiredLevel,
        };
    }

    return null;
}

async function getAvailableSeeds(): Promise<any[]> {
    const SEED_SHOP_ID: number = 2;
    const { getShopInfo } = require('./api');
    const state = getUserState();
    let list: any[] = [];

    const getSeedConfigMeta = (seedId: number): any => {
        const plant: any = getPlantBySeedId(seedId);
        const mutationConfigIds = [...new Set([
            plant && plant.mutant,
            plant && plant.mutant_id,
            plant && plant.mutant_effect_plant,
        ]
            .flatMap((value: any) => String(value || '').split(';'))
            .map((part: string) => part.split(':')[0])
            .filter(Boolean))];

        return {
            plantId: plant ? toNum(plant.id) : 1020000 + (seedId - 20000),
            image: getSeedImageBySeedId(seedId),
            mutationConfigIds,
        };
    };

    try {
        const shopReply = await getShopInfo(SEED_SHOP_ID);
        if (shopReply.goods_list) {
            for (const goods of shopReply.goods_list) {
                // 不再过滤不可用的种子，而是返回给前端展示状态
                let requiredLevel: number = 0;
                for (const cond of goods.conds || []) {
                    if (toNum(cond.type) === 1) requiredLevel = toNum(cond.param);
                }

                const limitCount = toNum(goods.limit_count);
                const boughtNum = toNum(goods.bought_num);
                const isSoldOut: boolean = limitCount > 0 && boughtNum >= limitCount;
                const seedId = toNum(goods.item_id);
                const seedMeta = getSeedConfigMeta(seedId);

                list.push({
                    seedId,
                    plantId: seedMeta.plantId,
                    goodsId: toNum(goods.id),
                    name: getPlantNameBySeedId(seedId),
                    price: toNum(goods.price),
                    requiredLevel,
                    image: seedMeta.image,
                    plantSize: getPlantSizeBySeedId(seedId),
                    locked: !goods.unlocked || state.level < requiredLevel,
                    soldOut: isSoldOut,
                    mutationConfigIds: seedMeta.mutationConfigIds,
                });
            }
        }
    } catch (e: any) {
        const wsErr = getWsErrorState();
        if (!wsErr || Number(wsErr.code) !== 400) {
            logWarn('商店', `获取商店失败: ${e.message}，使用本地备选列表`);
        }
    }

    // 如果商店请求失败或为空，使用本地配置
    if (list.length === 0) {
        const allSeeds = getAllSeeds();
        list = allSeeds.map((s: any) => ({
            ...s,
            goodsId: 0,
            price: null, // 未知价格
            requiredLevel: null, // 未知等级
            plantSize: getPlantSizeBySeedId(s.seedId),
            unknownMeta: true,
            locked: false,
            soldOut: false,
        }));
    }

    try {
        const bagSeeds = await getBagSeeds();
        const seedMap = new Map<number, any>();
        for (const seed of list) {
            seedMap.set(toNum(seed.seedId), seed);
        }

        for (const bagSeed of bagSeeds) {
            const seedId = toNum(bagSeed && bagSeed.seedId);
            const bagCount = toNum(bagSeed && bagSeed.count);
            if (seedId <= 0 || bagCount <= 0) continue;

            const existing = seedMap.get(seedId);
            if (existing) {
                existing.fromBag = true;
                existing.bagCount = bagCount;
                existing.plantSize = getPlantSizeBySeedId(seedId);
                if (!existing.image && bagSeed.image) existing.image = bagSeed.image;
                continue;
            }

            const seedMeta = getSeedConfigMeta(seedId);
            const mergedSeed = {
                seedId,
                plantId: seedMeta.plantId,
                goodsId: 0,
                name: bagSeed.name || getPlantNameBySeedId(seedId),
                price: null,
                requiredLevel: bagSeed.requiredLevel ?? 0,
                image: bagSeed.image || seedMeta.image,
                locked: false,
                soldOut: false,
                fromBag: true,
                bagCount,
                plantSize: getPlantSizeBySeedId(seedId),
                mutationConfigIds: seedMeta.mutationConfigIds,
            };
            list.push(mergedSeed);
            seedMap.set(seedId, mergedSeed);
        }
    } catch (e: any) {
        logWarn('仓库', `获取背包种子失败: ${e.message}`);
    }

    return list.sort((a: any, b: any) => {
        const av = (a.requiredLevel === null || a.requiredLevel === undefined) ? 9999 : a.requiredLevel;
        const bv = (b.requiredLevel === null || b.requiredLevel === undefined) ? 9999 : b.requiredLevel;
        return av - bv;
    });
}

async function getLandsDetail(): Promise<{ lands: any[]; summary: any }> {
    try {
        const landsReply = await getAllLands();
        if (!landsReply.lands) return { lands: [], summary: {} };
        const nowSec: number = getServerTimeSec();
        const lands: any[] = [];
        const landsMap = buildLandMap(landsReply.lands);

        for (const land of landsReply.lands) {
            const id = toNum(land.id);
            const level = toNum(land.level);
            const maxLevel = toNum(land.max_level);
            const landsLevel = toNum(land.lands_level);
            const couldUnlock = !!land.could_unlock;
            const couldUpgrade = !!land.could_upgrade;
            const {
                sourceLand,
                occupiedByMaster,
                masterLandId,
                occupiedLandIds,
            } = getDisplayLandContext(land, landsMap);
            const landSize = toNum(sourceLand && sourceLand.land_size) || toNum(land.land_size);
            if (!land.unlocked) {
                lands.push({
                    id,
                    unlocked: false,
                    status: 'locked',
                    plantName: '',
                    phaseName: '',
                    level,
                    maxLevel,
                    landsLevel,
                    landSize,
                    couldUnlock,
                    couldUpgrade,
                    currentSeason: 0,
                    totalSeason: 0,
                    occupiedByMaster: false,
                    masterLandId: 0,
                    occupiedLandIds: [],
                    plantSize: 1,
                });
                continue;
            }
            const plant = sourceLand && sourceLand.plant;
            if (!plant || !plant.phases || plant.phases.length === 0) {
                lands.push({
                    id,
                    unlocked: true,
                    status: 'empty',
                    plantName: '',
                    phaseName: '空地',
                    level,
                    maxLevel,
                    landsLevel,
                    landSize,
                    couldUnlock,
                    couldUpgrade,
                    currentSeason: 0,
                    totalSeason: 0,
                    occupiedByMaster,
                    masterLandId,
                    occupiedLandIds,
                    plantSize: 1,
                });
                continue;
            }
            const currentPhase = getCurrentPhase(plant.phases, false, '');
            if (!currentPhase) {
                lands.push({
                    id,
                    unlocked: true,
                    status: 'empty',
                    plantName: '',
                    phaseName: '',
                    level,
                    maxLevel,
                    landsLevel,
                    landSize,
                    couldUnlock,
                    couldUpgrade,
                    currentSeason: 0,
                    totalSeason: 0,
                    occupiedByMaster,
                    masterLandId,
                    occupiedLandIds,
                    plantSize: 1,
                });
                continue;
            }
            const phaseVal = currentPhase.phase;
            const plantId = toNum(plant.id);
            const plantName = getPlantName(plantId) || plant.name || '未知';
            const plantCfg = getPlantById(plantId);
            const protocolSeedId = toNum(plant && (plant.seed_id ?? plant.seedId));
            const seedId = toNum(protocolSeedId || (plantCfg && plantCfg.seed_id));
            const seedImage = seedId > 0
                ? (getSeedImageBySeedId(seedId, 'crop') || getSeedImageBySeedId(seedId))
                : (plantId > 0 ? (getSeedImageBySeedId(plantId, 'crop') || getSeedImageBySeedId(plantId)) : '');
            const plantSize = getPlantSizeFromLand(sourceLand || land);
            const totalSeason = Math.max(1, toNum(plantCfg && plantCfg.seasons) || 1);
            const currentSeasonRaw = toNum(plant.season);
            const currentSeason = currentSeasonRaw > 0 ? Math.min(currentSeasonRaw, totalSeason) : 1;
            const maturePhase = Array.isArray(plant.phases)
                ? plant.phases.find((p: any) => p && toNum(p.phase) === PlantPhase.MATURE)
                : null;
            const matureBegin = maturePhase ? toTimeSec(maturePhase.begin_time) : 0;
            const matureInSec = matureBegin > nowSec ? (matureBegin - nowSec) : 0;
            const actualGrowTime = toNum(plant.grow_sec);
            const totalGrowTime = actualGrowTime > 0 ? actualGrowTime : getPlantGrowTime(plantId);
            const phaseName = resolvePlantPhaseName(
                plantId,
                matureBegin > 0 ? matureInSec : null,
                actualGrowTime,
                phaseVal,
            );

            let landStatus = 'growing';
            if (phaseVal === PlantPhase.MATURE) landStatus = 'harvestable';
            else if (phaseVal === PlantPhase.DEAD) landStatus = 'dead';
            else if (phaseVal === PlantPhase.UNKNOWN || !plant.phases.length) landStatus = 'empty';

            const needWater = (toNum(plant.dry_num) > 0) || (toTimeSec(currentPhase.dry_time) > 0 && toTimeSec(currentPhase.dry_time) <= nowSec);
            const needWeed = (plant.weed_owners && plant.weed_owners.length > 0) || (toTimeSec(currentPhase.weeds_time) > 0 && toTimeSec(currentPhase.weeds_time) <= nowSec);
            const needBug = (plant.insect_owners && plant.insect_owners.length > 0) || (toTimeSec(currentPhase.insect_time) > 0 && toTimeSec(currentPhase.insect_time) <= nowSec);
            const mutants = normalizePlantMutants(plant, currentPhase);

            lands.push({
                id,
                unlocked: true,
                status: landStatus,
                plantName,
                seedId,
                seedImage,
                phaseName,
                currentSeason,
                totalSeason,
                matureInSec,
                totalGrowTime,
                needWater,
                needWeed,
                needBug,
                stealable: !!plant.stealable,
                level,
                maxLevel,
                landsLevel,
                landSize,
                couldUnlock,
                couldUpgrade,
                occupiedByMaster,
                masterLandId,
                occupiedLandIds,
                plantSize,
                mutants,
            });
        }

        return {
            lands,

            summary: summarizeLandDetails(lands),
        };
    } catch {
        return { lands: [], summary: {} };
    }
}

function getServerDateKey(): string {
    const serverSec = getServerTimeSec();
    return new Date((serverSec + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

async function getLandTypeMapForPlanting(): Promise<Map<number, string>> {
    try {
        const reply = await getAllLands();
        const lands = Array.isArray(reply && reply.lands) ? reply.lands : [];
        const map = new Map<number, string>();
        for (const land of lands) {
            const id = toNum(land && land.id);
            if (!id) continue;
            map.set(id, getLandTypeByLevel(toNum(land && land.level)));
        }
        return map;
    } catch (e: any) {
        logWarn('绉嶆', `璇诲彇鍦熷湴绫诲瀷澶辫触: ${e.message}`);
        return new Map();
    }
}

async function plantByLandTypeConfig(landsToPlant: number[], state: any, plantedLands: number[], options: { bagOnly?: boolean, excludedSeedIds?: Iterable<number> } = {}): Promise<number[]> {
    let remaining = [...landsToPlant];
    if (!getLandTypePlantingEnabled()) return remaining;

    const config = getLandTypeSeedConfig();
    const landTypeMap = await getLandTypeMapForPlanting();
    const landTypes = ['purple-gold', 'gold', 'black', 'red', 'normal'];
    const excludedSeedIds = new Set(Array.from(options.excludedSeedIds || []).map(Number).filter((id: number) => id > 0));

    for (const landType of landTypes) {
        const seedIds = Array.isArray(config && config[landType])
            ? config[landType].map(Number).filter((id: number) => id > 0 && !excludedSeedIds.has(id))
            : [];
        if (seedIds.length === 0) continue;

        let typeLandIds = remaining.filter((landId: number) => landTypeMap.get(landId) === landType);
        if (typeLandIds.length === 0) continue;

        for (const seedId of seedIds) {
            if (typeLandIds.length === 0) break;
            const beforeTypeLandIds = [...typeLandIds];
            const result = await plantSpecificSeed(seedId, typeLandIds, state, {
                preferBag: true,
                bagOnly: !!options.bagOnly,
                excludedSeedIds,
            });
            plantedLands.push(...(result.plantedLands || []));
            typeLandIds = result.remainingLandIds || [];
            const left = new Set(typeLandIds);
            const occupied = new Set(beforeTypeLandIds.filter((landId: number) => !left.has(landId)));
            if (occupied.size > 0) {
                remaining = remaining.filter((landId: number) => !occupied.has(landId));
            }
        }
    }

    return remaining;
}

async function plantWithGlobalStrategy(landsToPlant: number[], state: any, plantedLands: number[], overrideStrategy?: string, options: { skipBagFirst?: boolean, excludedSeedIds?: Iterable<number> } = {}): Promise<void> {
    if (!landsToPlant || landsToPlant.length === 0) return;

    const strategy = String(overrideStrategy || getPlantingStrategy() || '').trim();
    const excludedSeedIds = new Set(Array.from(options.excludedSeedIds || []).map(Number).filter((id: number) => id > 0));
    const preferredSeedId = strategy === 'preferred' ? toNum(getPreferredSeed()) : 0;
    const useBagFirst = !options.skipBagFirst && (getUseBagSeedsFirst() || strategy === 'bag_priority');

    if (useBagFirst) {
        let bagResult: any;
        try {
            bagResult = await plantFromBagSeeds(landsToPlant, { preferredSeedId, excludedSeedIds });
        } catch (e: any) {
            logWarn('种植', `读取背包种子失败，本轮跳过后续购买以避免误购: ${e.message}`, {
                module: 'farm',
                event: '种植种子',
                result: 'bag_load_error',
            });
            return;
        }

        plantedLands.push(...(bagResult.plantedLandIds || []));
        if (!bagResult.fallbackAllowed || !bagResult.remainingLandIds || bagResult.remainingLandIds.length === 0) return;

        const fallbackStrategy = strategy === 'bag_priority'
            ? (overrideStrategy ? 'level' : (getBagSeedFallbackStrategy() || 'level'))
            : (overrideStrategy || getPlantingStrategy());
        await plantWithGlobalStrategy(bagResult.remainingLandIds, state, plantedLands, fallbackStrategy, {
            skipBagFirst: true,
            excludedSeedIds,
        });
        return;
    }

    if (strategy === 'preferred' && preferredSeedId > 0 && !excludedSeedIds.has(preferredSeedId)) {
        const preferredResult = await plantSpecificSeed(preferredSeedId, landsToPlant, state, {
            preferBag: true,
            excludedSeedIds,
        });
        plantedLands.push(...(preferredResult.plantedLands || []));
        const remainingLandIds = preferredResult.remainingLandIds || [];
        if (!preferredResult.fallbackAllowed || remainingLandIds.length === 0) return;

        const fallbackResult = await plantFromShop(remainingLandIds, state, 'level', { excludedSeedIds });
        plantedLands.push(...(fallbackResult.plantedLands || []));
        return;
    }

    const shopResult = await plantFromShop(landsToPlant, state, overrideStrategy, { excludedSeedIds });
    plantedLands.push(...(shopResult.plantedLands || []));
}

async function autoPlantEmptyLands(deadLandIds: number[], emptyLandIds: number[]): Promise<any> {
    const landsToPlant: number[] = [...emptyLandIds];
    const state = getUserState();

    // 1. 铲除枯死/收获残留植物（一键操作）
    if (deadLandIds.length > 0) {
        try {
            await removePlant(deadLandIds);
            log('铲除', `已铲除 ${deadLandIds.length} 块 (${deadLandIds.join(',')})`, {
                module: 'farm', event: '铲除植物', result: 'ok', count: deadLandIds.length
            });
            landsToPlant.push(...deadLandIds);
        } catch (e: any) {
            logWarn('铲除', `批量铲除失败: ${e.message}`, {
                module: 'farm', event: '铲除植物', result: 'error'
            });
            // 失败时仍然尝试种植
            landsToPlant.push(...deadLandIds);
        }
    }

    if (landsToPlant.length === 0) return;

    let remainingLandIds = [...landsToPlant];
    const plantedLands: number[] = [];
    let quotaConfig: any = null;
    let targetSeedId = 0;
    let quotaLimit = 0;
    let dateKey = '';
    let currentPlanted = 0;

    if (getDailyQuotaPlantingEnabled()) {
        quotaConfig = getDailyQuotaConfig();
        targetSeedId = toNum(quotaConfig && quotaConfig.seedId);
        quotaLimit = Math.max(0, toNum(quotaConfig && quotaConfig.limit));
        if (targetSeedId > 0 && quotaLimit > 0) {
            dateKey = getServerDateKey();
            const stateSnapshot = getDailyQuotaState();
            currentPlanted = (stateSnapshot.dateKey === dateKey && toNum(stateSnapshot.seedId) === targetSeedId)
                ? Math.max(0, toNum(stateSnapshot.planted))
                : 0;
        }
    }

    let quotaFallbackStrategy = '';
    const excludedSeedIds = new Set<number>();

    if (quotaConfig && targetSeedId > 0 && quotaLimit > 0) {
        if (currentPlanted >= quotaLimit) {
            excludedSeedIds.add(targetSeedId);
            quotaFallbackStrategy = quotaConfig.fallbackStrategy || '';
        } else {
            const remainingQuota = Math.max(0, quotaLimit - currentPlanted);
            const quotaResult = await plantSpecificSeed(targetSeedId, remainingLandIds, state, {
                preferBag: true,
                maxPlantCount: remainingQuota,
            });
            const plantedCount = Math.max(0, toNum(quotaResult.planted));
            if (plantedCount > 0) {
                currentPlanted += plantedCount;
                setDailyQuotaState(undefined, {
                    dateKey,
                    seedId: targetSeedId,
                    planted: currentPlanted,
                });
                plantedLands.push(...(quotaResult.plantedLands || []));
                remainingLandIds = quotaResult.remainingLandIds || remainingLandIds;
            }

            if (currentPlanted >= quotaLimit) {
                excludedSeedIds.add(targetSeedId);
                quotaFallbackStrategy = quotaConfig.fallbackStrategy || '';
            } else if (remainingLandIds.length > 0) {
                excludedSeedIds.add(targetSeedId);
            }
        }
    }

    if (remainingLandIds.length > 0) {
        if (getUseBagSeedsFirst()) {
            remainingLandIds = await plantByLandTypeConfig(remainingLandIds, state, plantedLands, {
                bagOnly: true,
                excludedSeedIds,
            });

            if (remainingLandIds.length > 0) {
                let bagResult: any;
                try {
                    const preferredSeedId = String(getPlantingStrategy() || '').trim() === 'preferred' ? toNum(getPreferredSeed()) : 0;
                    bagResult = await plantFromBagSeeds(remainingLandIds, { preferredSeedId, excludedSeedIds });
                } catch (e: any) {
                    logWarn('种植', `读取背包种子失败，本轮跳过后续购买以避免误购: ${e.message}`, {
                        module: 'farm',
                        event: '种植种子',
                        result: 'bag_load_error',
                    });
                    return { plantedLands: [] };
                }

                plantedLands.push(...(bagResult.plantedLandIds || []));
                remainingLandIds = bagResult.remainingLandIds || [];

                if (!bagResult.fallbackAllowed) {
                    if (plantedLands.length > 0) {
                        await runFertilizerByConfig([...new Set(plantedLands)]);
                    }
                    return;
                }
            }

            if (remainingLandIds.length > 0) {
                await plantWithGlobalStrategy(remainingLandIds, state, plantedLands, quotaFallbackStrategy || undefined, {
                    skipBagFirst: true,
                    excludedSeedIds,
                });
            }
        } else {
            const afterLandType = await plantByLandTypeConfig(remainingLandIds, state, plantedLands, { excludedSeedIds });
            await plantWithGlobalStrategy(afterLandType, state, plantedLands, quotaFallbackStrategy || undefined, { excludedSeedIds });
        }
    }

    if (plantedLands.length > 0) {
        await runFertilizerByConfig([...new Set(plantedLands)]);
    }
    return;

    if (getUseBagSeedsFirst() && remainingLandIds.length > 0) {
        let bagResult: any;
        try {
            bagResult = await plantFromBagSeeds(remainingLandIds);
        } catch (e: any) {
            logWarn('种植', `读取背包种子失败，本轮跳过后续购买以避免误购: ${e.message}`, {
                module: 'farm',
                event: '种植种子',
                result: 'bag_load_error',
            });
            return { plantedLands: [] };
        }

        plantedLands.push(...(bagResult.plantedLandIds || []));
        remainingLandIds = bagResult.remainingLandIds || [];

        const quotaBagCount = targetSeedId > 0 ? Math.max(0, toNum((bagResult.plantedBySeed || {})[String(targetSeedId)])) : 0;
        if (quotaBagCount > 0 && dateKey) {
            currentPlanted += quotaBagCount;
            setDailyQuotaState(undefined, {
                dateKey,
                seedId: targetSeedId,
                planted: currentPlanted,
            });
        }

        if (!bagResult.fallbackAllowed) {
            if (plantedLands.length > 0) {
                await runFertilizerByConfig([...new Set(plantedLands)]);
            }
            return;
        }
    }

    if (quotaConfig) {
        if (targetSeedId > 0 && quotaLimit > 0) {
            const remainingQuota = Math.max(0, quotaLimit - currentPlanted);
            if (remainingQuota > 0) {
                const quotaResult = await plantSpecificSeed(targetSeedId, remainingLandIds, state, {
                    preferBag: false,
                    maxPlantCount: remainingQuota,
                });
                const plantedCount = Math.max(0, toNum(quotaResult.planted));
                if (plantedCount > 0) {
                    setDailyQuotaState(undefined, {
                        dateKey,
                        seedId: targetSeedId,
                        planted: currentPlanted + plantedCount,
                    });
                    plantedLands.push(...(quotaResult.plantedLands || []));
                    remainingLandIds = quotaResult.remainingLandIds || remainingLandIds;
                }
            }

            const latestState = getDailyQuotaState();
            const quotaFull = latestState.dateKey === dateKey
                && toNum(latestState.seedId) === targetSeedId
                && toNum(latestState.planted) >= quotaLimit;
            if (quotaFull && remainingLandIds.length > 0) {
                const afterLandType = await plantByLandTypeConfig(remainingLandIds, state, plantedLands);
                await plantWithGlobalStrategy(afterLandType, state, plantedLands, quotaConfig.fallbackStrategy || 'level');
                remainingLandIds = [];
            }
        }
    }

    if (remainingLandIds.length > 0) {
        const afterLandType = await plantByLandTypeConfig(remainingLandIds, state, plantedLands);
        await plantWithGlobalStrategy(afterLandType, state, plantedLands);
    }

    if (plantedLands.length > 0) {
        await runFertilizerByConfig([...new Set(plantedLands)]);
    }
    return;

    const accountStrategy = String(getPlantingStrategy() || '').trim();

    // 背包种子优先策略
    if (accountStrategy === 'bag_priority') {
        let bagResult: any;
        try {
            bagResult = await plantFromBagSeeds(landsToPlant);
        } catch (e: any) {
            logWarn('种植', `读取背包种子失败，本轮跳过第二优先策略以避免误购: ${e.message}`, {
                module: 'farm',
                event: '种植种子',
                result: 'bag_load_error',
            });
            return { plantedLands: [] };
        }

        const plantedLands: number[] = bagResult.plantedLandIds || [];

        // 如果允许回退且有剩余空地，使用第二优先策略补种
        if (bagResult.fallbackAllowed && bagResult.remainingLandIds.length > 0) {
            const fallbackStrategy = getBagSeedFallbackStrategy() || 'level';
            log('种植', `开始按第二优先策略"${getPlantingStrategyLabel(fallbackStrategy)}"补种剩余空地`, {
                module: 'farm',
                event: '种植种子',
                result: 'fallback_start',
                strategy: fallbackStrategy,
                remainingCount: bagResult.remainingLandIds.length,
            });
            const shopResult = await plantFromShop(bagResult.remainingLandIds, state, fallbackStrategy);
            plantedLands.push(...(shopResult.plantedLands || []));
        }

        // 施肥
        if (plantedLands.length > 0) {
            await runFertilizerByConfig(plantedLands);
        }
        return;
    }

    // 其他策略：从商店购买种植
    const shopResult = await plantFromShop(landsToPlant, state);
    if (shopResult.plantedLands && shopResult.plantedLands.length > 0) {
        await runFertilizerByConfig(shopResult.plantedLands);
    }
}

async function plantFromShop(landsToPlant: number[], state: any, overrideStrategy?: string, options: { excludedSeedIds?: Iterable<number> } = {}): Promise<any> {
    // 2. 查询种子商店
    let bestSeed: any;
    try {
        bestSeed = await findBestSeed(overrideStrategy, { excludedSeedIds: options.excludedSeedIds });
    } catch (e: any) {
        logWarn('商店', `查询失败: ${e.message}`);
        return { plantedLands: [] };
    }
    if (!bestSeed) return { plantedLands: [] };

    const seedName = getPlantNameBySeedId(bestSeed.seedId);
    const growTime = getPlantGrowTime(1020000 + (bestSeed.seedId - 20000));  // 转换为植物ID
    const growTimeStr = growTime > 0 ? ` 生长${formatGrowTime(growTime)}` : '';
    const plantSize = getPlantSizeBySeedId(bestSeed.seedId);
    const landFootprint = plantSize * plantSize;
    const availablePlantCount = (await buildPlantingLandGroups(landsToPlant, plantSize)).length;
    log('商店', `最佳种子: ${seedName} (${bestSeed.seedId}) 价格=${bestSeed.price}金币${growTimeStr}`, {
        module: 'warehouse', event: '选择种子', seedId: bestSeed.seedId, price: bestSeed.price
    });

    // 3. 购买
    let needCount = plantSize > 1 ? availablePlantCount : landsToPlant.length;
    if (landFootprint > 1) {
        if (needCount <= 0) {
            log('种植', `${seedName} 需要 ${plantSize}x${plantSize} 连续空地才能种植，当前没有可用位置，已跳过`, {
                module: 'farm',
                event: '种植种子',
                result: 'skip',
                seedId: bestSeed.seedId,
                landFootprint,
                emptyCount: landsToPlant.length,
            });
            return;
        }
    }
    const totalCost = bestSeed.price * needCount;
    if (totalCost > state.gold) {
        logWarn('商店', `金币不足! 需要 ${totalCost} 金币, 当前 ${state.gold} 金币`, {
            module: 'farm', event: '购买种子跳过', result: 'insufficient_gold', need: totalCost, current: state.gold
        });
        const canBuy = Math.floor(state.gold / bestSeed.price);
        if (canBuy <= 0) return { plantedLands: [] };
        needCount = canBuy;
        log('商店', plantSize > 1 ? `金币有限，只尝试种植 ${canBuy} 组 ${plantSize}x${plantSize} 作物` : `金币有限，只种 ${canBuy} 块地`);
    }

    let actualSeedId = bestSeed.seedId;
    try {
        const buyReply = await buyGoods(bestSeed.goodsId, needCount, bestSeed.price);
        if (buyReply.get_items && buyReply.get_items.length > 0) {
            const gotItem = buyReply.get_items[0];
            const gotId = toNum(gotItem.id);
            if (gotId > 0) actualSeedId = gotId;
        }
        if (buyReply.cost_items) {
            for (const item of buyReply.cost_items) {
                state.gold -= toNum(item.count);
            }
        }
        const boughtName = getPlantNameBySeedId(actualSeedId);
        log('购买', `已购买 ${boughtName}种子 x${needCount}, 花费 ${bestSeed.price * needCount} 金币`, {
            module: 'warehouse',
            event: '购买种子',
            result: 'ok',
            seedId: actualSeedId,
            count: needCount,
            cost: bestSeed.price * needCount,
        });
    } catch (e: any) {
        logWarn('购买', e.message);
        return { plantedLands: [] };
    }

    // 4. 种植（逐块拖动，间隔由账号配置控制）
    let plantedLands: number[] = [];
    try {
        const { planted, plantedLandIds, occupiedLandIds } = await plantSeeds(actualSeedId, landsToPlant, { maxPlantCount: needCount });
        const occupiedCount = occupiedLandIds.length > 0 ? occupiedLandIds.length : planted;
        log('种植', plantSize > 1
            ? `已种植 ${planted} 组 ${plantSize}x${plantSize} 作物，占用 ${occupiedCount} 块地 (${occupiedLandIds.join(',')})`
            : `已在 ${planted} 块地种植 (${landsToPlant.slice(0, planted).join(',')})`, {
            module: 'farm',
            event: '种植种子',
            result: 'ok',
            seedId: actualSeedId,
            count: planted,
            occupiedCount,
        });
        if (planted > 0) {
            plantedLands = plantedLandIds;
        }
    } catch (e: any) {
        logWarn('种植', e.message);
    }

    return { plantedLands };
}

async function plantSpecificSeedFromShop(seedId: number, landsToPlant: number[], state: any, maxPlantCount?: number): Promise<any> {
    const landIds = (Array.isArray(landsToPlant) ? landsToPlant : []).map(Number).filter((id: number) => id > 0);
    if (landIds.length === 0 || !seedId) return { plantedLands: [], planted: 0, remainingLandIds: landIds };

    let seedGoods: any;
    try {
        seedGoods = await findShopSeedBySeedId(seedId);
    } catch (e: any) {
        logWarn('商店', `查询指定种子失败: ${e.message}`);
        return { plantedLands: [], planted: 0, remainingLandIds: landIds };
    }
    if (!seedGoods) {
        logWarn('种植', `指定种子 ${seedId} 当前不可购买`);
        return { plantedLands: [], planted: 0, remainingLandIds: landIds };
    }

    const plantSize = getPlantSizeBySeedId(seedGoods.seedId);
    const availablePlantCount = (await buildPlantingLandGroups(landIds, plantSize)).length;
    let needCount = Math.min(landIds.length, Math.max(0, toNum(maxPlantCount) || 0) || landIds.length);
    if (plantSize > 1) {
        needCount = Math.min(needCount, availablePlantCount);
        if (needCount <= 0) return { plantedLands: [], planted: 0, remainingLandIds: landIds };
    }

    const totalCost = seedGoods.price * needCount;
    if (totalCost > state.gold) {
        const canBuy = Math.floor(state.gold / seedGoods.price);
        needCount = Math.min(needCount, canBuy);
        if (needCount <= 0) return { plantedLands: [], planted: 0, remainingLandIds: landIds };
    }

    let actualSeedId = seedGoods.seedId;
    try {
        const buyReply = await buyGoods(seedGoods.goodsId, needCount, seedGoods.price);
        if (buyReply.get_items && buyReply.get_items.length > 0) {
            const gotId = toNum(buyReply.get_items[0].id);
            if (gotId > 0) actualSeedId = gotId;
        }
        if (buyReply.cost_items) {
            for (const item of buyReply.cost_items) {
                state.gold -= toNum(item.count);
            }
        }
    } catch (e: any) {
        logWarn('购买', e.message);
        return { plantedLands: [], planted: 0, remainingLandIds: landIds };
    }

    try {
        const result = await plantSeeds(actualSeedId, landIds, { maxPlantCount: needCount });
        const occupiedIds = (result.occupiedLandIds || []).map(Number).filter((id: number) => id > 0);
        const remainingLandIds = occupiedIds.length > 0
            ? landIds.filter((id: number) => !occupiedIds.includes(id))
            : landIds.slice(result.planted);
        return {
            plantedLands: result.plantedLandIds || [],
            planted: result.planted || 0,
            remainingLandIds,
        };
    } catch (e: any) {
        logWarn('绉嶆', e.message);
        return { plantedLands: [], planted: 0, remainingLandIds: landIds };
    }
}

async function plantSpecificSeed(seedId: number, landsToPlant: number[], state: any, options: { preferBag?: boolean, maxPlantCount?: number, bagOnly?: boolean, excludedSeedIds?: Iterable<number> } = {}): Promise<any> {
    let remainingLandIds = (Array.isArray(landsToPlant) ? landsToPlant : []).map(Number).filter((id: number) => id > 0);
    const plantedLands: number[] = [];
    let planted = 0;
    const maxPlantCount = Math.max(0, toNum(options.maxPlantCount) || 0) || remainingLandIds.length;
    const excludedSeedIds = new Set(Array.from(options.excludedSeedIds || []).map(Number).filter((id: number) => id > 0));
    if (excludedSeedIds.has(toNum(seedId))) {
        return { plantedLands, planted, remainingLandIds, fallbackAllowed: true };
    }

    if (options.preferBag) {
        const bagResult = await plantFromBagSeeds(remainingLandIds, { seedIds: [seedId], maxPlantCount, excludedSeedIds });
        plantedLands.push(...(bagResult.plantedLandIds || []));
        planted += Number(bagResult.totalPlanted || 0);
        remainingLandIds = bagResult.remainingLandIds || [];
        if (options.bagOnly || !bagResult.fallbackAllowed || planted >= maxPlantCount || remainingLandIds.length === 0) {
            return { plantedLands, planted, remainingLandIds, fallbackAllowed: bagResult.fallbackAllowed };
        }
    }

    const shopResult = await plantSpecificSeedFromShop(seedId, remainingLandIds, state, maxPlantCount - planted);
    plantedLands.push(...(shopResult.plantedLands || []));
    planted += Number(shopResult.planted || 0);
    remainingLandIds = shopResult.remainingLandIds || remainingLandIds;

    return { plantedLands, planted, remainingLandIds, fallbackAllowed: true };
}

function getConfiguredFertilizerPhase(value: unknown): number {
    const phase = toNum(value);
    return phase >= PlantPhase.SEED && phase <= PlantPhase.BLOOMING ? phase : PlantPhase.SEED;
}

function normalizePlantMutants(plant: any, currentPhase: any): any[] {
    const byId = new Map<number, any>();
    const nowSec = getServerTimeSec();

    const ensureMutant = (id: number): any => {
        const known = getMutantEffectById(id);
        const base = known
            ? { ...known }
            : {
                    id,
                    name: `变异#${id}`,
                    desc: '',
                    effectType: 0,
                    param: 0,
                };
        const existing = byId.get(id) || {};
        const next = { ...base, ...existing, id };
        byId.set(id, next);
        return next;
    };

    for (const id of Array.isArray(plant && plant.mutant_config_ids) ? plant.mutant_config_ids : []) {
        const value = toNum(id);
        if (value > 0) ensureMutant(value);
    }

    const phaseMutants: any[] = [];
    if (Array.isArray(plant && plant.phases)) {
        for (const phase of plant.phases) {
            if (Array.isArray(phase && phase.mutants)) phaseMutants.push(...phase.mutants);
        }
    } else if (Array.isArray(currentPhase && currentPhase.mutants)) {
        phaseMutants.push(...currentPhase.mutants);
    }

    for (const mutant of phaseMutants) {
        const id = toNum(mutant && mutant.mutant_config_id);
        if (id <= 0) continue;

        const item = ensureMutant(id);
        const mutantTime = toTimeSec(mutant && mutant.mutant_time);
        const rawEtaSec = toNum(mutant && (mutant.etaSec ?? mutant.eta_sec));
        const etaSec = rawEtaSec > 0 ? rawEtaSec : (mutantTime > nowSec ? (mutantTime - nowSec) : 0);
        const pending = Object.prototype.hasOwnProperty.call(mutant || {}, 'pending')
            ? !!mutant.pending
            : etaSec > 0;
        const existingEtaSec = toNum(item && item.etaSec);
        if (!pending && item && item.pending) continue;
        if (pending && existingEtaSec > 0 && existingEtaSec <= etaSec) continue;
        byId.set(id, {
            ...item,
            mutantTime,
            weatherId: toNum(mutant && mutant.weather_id),
            etaSec,
            pending,
        });
    }

    return [...byId.values()];
}

function getLandCurrentPhaseValue(land: any): number {
    const plant = land && land.plant;
    if (!plant || !Array.isArray(plant.phases) || plant.phases.length === 0) return 0;
    const currentPhase = getCurrentPhase(plant.phases, false, '');
    return currentPhase ? toNum(currentPhase.phase) : 0;
}

function hasCurrentPhaseUsedFertilizer(land: any): boolean {
    const plant = land && land.plant;
    if (!plant || !Array.isArray(plant.phases) || plant.phases.length === 0) return false;
    const currentPhase = getCurrentPhase(plant.phases, false, '');
    if (!currentPhase) return false;
    const fertsUsed = currentPhase.ferts_used || currentPhase.fertsUsed;
    if (!fertsUsed) return false;
    if (fertsUsed instanceof Map) return fertsUsed.size > 0;
    if (typeof fertsUsed === 'object') {
        return Object.values(fertsUsed).some((value: any) => toNum(value) > 0);
    }
    return false;
}

function filterLandIdsByPhase(landIds: number[], lands: any[], phase: number): number[] {
    const idSet = new Set((Array.isArray(landIds) ? landIds : []).map((id: any) => toNum(id)).filter(Boolean));
    if (idSet.size === 0) return [];
    const phaseById = new Map<number, number>();
    for (const land of Array.isArray(lands) ? lands : []) {
        const landId = toNum(land && land.id);
        if (!landId || !idSet.has(landId)) continue;
        phaseById.set(landId, getLandCurrentPhaseValue(land));
    }
    return [...idSet].filter((landId: number) => phaseById.get(landId) === phase);
}

function filterLandIdsWithoutCurrentPhaseFertilizer(landIds: number[], lands: any[]): number[] {
    const idSet = new Set((Array.isArray(landIds) ? landIds : []).map((id: any) => toNum(id)).filter(Boolean));
    if (idSet.size === 0) return [];
    const fertilizedById = new Map<number, boolean>();
    for (const land of Array.isArray(lands) ? lands : []) {
        const landId = toNum(land && land.id);
        if (!landId || !idSet.has(landId)) continue;
        fertilizedById.set(landId, hasCurrentPhaseUsedFertilizer(land));
    }
    return [...idSet].filter((landId: number) => !fertilizedById.get(landId));
}

function getFertilizerPhaseTargetsFromLands(lands: any[], phase: number): number[] {
    const targets: number[] = [];
    for (const land of Array.isArray(lands) ? lands : []) {
        if (!land || !land.unlocked) continue;
        const landId = toNum(land.id);
        if (!landId) continue;
        if (getLandCurrentPhaseValue(land) !== phase) continue;
        targets.push(landId);
    }
    return targets;
}

async function runFertilizerByConfig(plantedLands: any[] = [], options: { skipNormal?: boolean; reason?: string } = {}): Promise<{ normal: number; organic: number }> {
    const { fertilize, fertilizeOrganicLoop } = require('./api');
    const automation = getAutomation() || {};
    const fertilizerConfig = automation.fertilizer || 'none';
    const fertilizerPhase = getConfiguredFertilizerPhase(automation.fertilizer_phase);
    const fertilizerPhaseName = PHASE_NAMES[fertilizerPhase] || `阶段${fertilizerPhase}`;
    const fertilizerOnce = !!automation.fertilizer_once;
    const reason = String(options.reason || '').trim().toLowerCase() === 'multi_season' ? 'multi_season' : 'normal';
    const reasonLabel = reason === 'multi_season' ? '多季补肥' : '常规施肥';
    const eventName = reason === 'multi_season' ? '多季节施肥' : '常规施肥';
    const selectedLandTypes = normalizeFertilizerLandTypes(automation.fertilizer_land_types);
    const selectedLandTypeNames = formatFertilizerLandTypes(selectedLandTypes);
    const planted: number[] = [...new Set((Array.isArray(plantedLands) ? plantedLands : []).map((v: any) => toNum(v)).filter(Boolean))];

    if (selectedLandTypes.length === 0) {
        log('施肥', `${reasonLabel}：未勾选施肥范围，跳过本轮施肥`, {
            module: 'farm',
            event: eventName,
            result: 'skip',
            reason,
            scope: 'none',
        });
        return { normal: 0, organic: 0 };
    }

    const { skipNormal = false } = options;

    if (fertilizerConfig === 'none') {
        return { normal: 0, organic: 0 };
    }
    let latestLands: any[] = [];
    const landTypeById = new Map<number, string>();
    try {
        const latest = await getAllLands();
        latestLands = Array.isArray(latest && latest.lands) ? latest.lands : [];
        for (const land of latestLands) {
            if (!land) continue;
            const landId = toNum(land.id);
            if (!landId) continue;
            landTypeById.set(landId, getLandTypeByLevel(land.level));
        }
    } catch (e: any) {
        logWarn('施肥', `${reasonLabel}：获取土地信息失败，按已知地块继续: ${e.message}`, {
            module: 'farm',
            event: eventName,
            result: 'error',
            reason,
        });
    }

    const isAllLandTypesSelected: boolean = selectedLandTypes.length === ALL_FERTILIZER_LAND_TYPES.length;
    if (landTypeById.size === 0 && !isAllLandTypesSelected) {
        logWarn('施肥', `${reasonLabel}：无法确认土地类型，已跳过本轮施肥`, {
            module: 'farm',
            event: eventName,
            result: 'skip',
            reason,
            landTypes: selectedLandTypes,
        });
        return { normal: 0, organic: 0 };
    }

    let phaseTargets: number[] = planted.length > 0
        ? filterLandIdsByPhase(planted, latestLands, fertilizerPhase)
        : getFertilizerPhaseTargetsFromLands(latestLands, fertilizerPhase);

    if (fertilizerOnce) {
        phaseTargets = filterLandIdsWithoutCurrentPhaseFertilizer(phaseTargets, latestLands);
    }

    if (phaseTargets.length === 0) {
        log('施肥', `${reasonLabel}：当前没有处于${fertilizerPhaseName}的目标地块，跳过本轮施肥`, {
            module: 'farm',
            event: eventName,
            result: 'skip',
            reason,
            phase: fertilizerPhase,
        });
        return { normal: 0, organic: 0 };
    }

    let normalTargets: number[] = phaseTargets;
    if (landTypeById.size > 0) {
        normalTargets = filterLandIdsByTypes(phaseTargets, landTypeById, selectedLandTypes);
    }

    let fertilizedNormal: number = 0;
    let fertilizedOrganic: number = 0;

    if (!skipNormal && (fertilizerConfig === 'normal' || fertilizerConfig === 'both' || fertilizerConfig === 'smart') && normalTargets.length > 0) {
        fertilizedNormal = await fertilize(normalTargets, NORMAL_FERTILIZER_ID);
        if (fertilizedNormal > 0) {
            log('施肥', `${reasonLabel}：已为 ${fertilizedNormal}/${normalTargets.length} 块地施普通化肥（范围: ${selectedLandTypeNames.join('、')}）`, {
            module: 'farm',
            event: eventName,
            result: 'ok',
            reason,
            type: 'normal',
            count: fertilizedNormal,
            landTypes: selectedLandTypes,
        });
            recordOperation('fertilize', fertilizedNormal);
        }
    }

    if (fertilizerConfig === 'organic' || fertilizerConfig === 'both') {
        let organicTargets: number[] = phaseTargets;

        if (latestLands.length > 0) {
            organicTargets = getOrganicFertilizerTargetsFromLands(latestLands);
            organicTargets = filterLandIdsByPhase(organicTargets, latestLands, fertilizerPhase);
            if (fertilizerOnce) {
                organicTargets = filterLandIdsWithoutCurrentPhaseFertilizer(organicTargets, latestLands);
            }
        }
        if (landTypeById.size > 0) {
            organicTargets = filterLandIdsByTypes(organicTargets, landTypeById, selectedLandTypes);
            }
        if (fertilizerOnce && fertilizedNormal > 0) {
            const normalAppliedIds = new Set(normalTargets.slice(0, fertilizedNormal));
            organicTargets = organicTargets.filter((landId: number) => !normalAppliedIds.has(landId));
        }

        fertilizedOrganic = fertilizerOnce
            ? await fertilize(organicTargets, ORGANIC_FERTILIZER_ID)
            : await fertilizeOrganicLoop(organicTargets);
        if (fertilizedOrganic > 0) {
            log('施肥', `${reasonLabel}：有机化肥循环施肥完成，共施 ${fertilizedOrganic} 次（范围: ${selectedLandTypeNames.join('、')}）`, {
                module: 'farm',
                event: eventName,
                result: 'ok',
                reason,
                type: 'organic',
                count: fertilizedOrganic,
                landTypes: selectedLandTypes,
            });
            recordOperation('fertilize', fertilizedOrganic);
        }
    }
    else if (fertilizerConfig === 'smart') {
        let organicTargets: number[] = [];
        const smartSeconds = toNum(automation.fertilizer_smart_seconds) || 300;
        try {
            const latest = await getAllLands();
            organicTargets = getFastMatureLands(latest && latest.lands, smartSeconds);
            organicTargets = filterLandIdsByPhase(organicTargets, latest && latest.lands, fertilizerPhase);
            if (fertilizerOnce) {
                organicTargets = filterLandIdsWithoutCurrentPhaseFertilizer(organicTargets, latest && latest.lands);
            }
        } catch (e: any) {
            logWarn('施肥', `获取全农场地块失败: ${e.message}`);
        }

        if (organicTargets.length > 0) {
            fertilizedOrganic = fertilizerOnce
                ? await fertilize(organicTargets, ORGANIC_FERTILIZER_ID)
                : await fertilizeOrganicLoop(organicTargets);
            if (fertilizedOrganic > 0) {
                log('施肥', `有机化肥循环施肥完成，共施 ${fertilizedOrganic} 次`, {
                    module: 'farm',
                    event: '施肥',
                    result: 'ok',
                    type: 'organic',
                    count: fertilizedOrganic,
                });
                recordOperation('fertilize', fertilizedOrganic);
            }
        }
    }

    return { normal: fertilizedNormal, organic: fertilizedOrganic };
}

// 普通肥料 ID
const NORMAL_FERTILIZER_ID: number = 1011;
// 有机肥料 ID
const ORGANIC_FERTILIZER_ID: number = 1012;
// 金/黑/红/普通土地类型
const ALL_FERTILIZER_LAND_TYPES: string[] = ['gold', 'black', 'red', 'normal'];

module.exports = {
    getPlantSizeBySeedId,
    plantSeeds,
    getPlantingStrategyLabel,
    sortBagSeedsForPlanting,
    plantFromBagSeeds,
    findBestSeed,
    getAvailableSeeds,
    getLandsDetail,
    normalizePlantMutants,
    autoPlantEmptyLands,
    plantFromShop,
    runFertilizerByConfig,
};
