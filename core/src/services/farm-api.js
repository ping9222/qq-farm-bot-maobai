"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
const { sendMsgAsync, getUserState, waitForSessionReady } = require('../utils/network');
const { types, waitForProtoReady } = require('../utils/proto');
const { toLong, randomDelay, sleep } = require('../utils/utils');
const { getConfiguredOperationDelayMs } = require('../utils/operation-delay');
/** 普通化肥 ID */
const NORMAL_FERTILIZER_ID = 1011;
/** 有机化肥 ID */
const ORGANIC_FERTILIZER_ID = 1012;
const FERTILIZER_RATE_LIMIT_CODES = ['1020012', '1020014', '1020015'];
function operationKey(method, ids = [], extra = '') {
    const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Number.isFinite).sort((a, b) => a - b).join(',');
    return `farm:${method}:${list}${extra ? `:${extra}` : ''}`;
}
async function waitBetweenFarmOperations(operation, fallbackMinMs, fallbackMaxMs) {
    const configuredMs = getConfiguredOperationDelayMs(operation);
    if (configuredMs === null) {
        await randomDelay(fallbackMinMs, fallbackMaxMs);
    }
    else if (configuredMs > 0) {
        await sleep(configuredMs);
    }
}
function isFertilizerRateLimitError(err) {
    const message = String(err && err.message || '');
    return FERTILIZER_RATE_LIMIT_CODES.some(code => message.includes(code));
}
async function sendFertilizeRequest(payload, maxRetries = 2) {
    let retries = 0;
    while (true) {
        try {
            return await sendMsgAsync('gamepb.plantpb.PlantService', 'Fertilize', payload);
        }
        catch (err) {
            if (!isFertilizerRateLimitError(err) || retries >= maxRetries)
                throw err;
            retries++;
            await randomDelay(500, 800);
        }
    }
}
// ─── 操作次数限制回调 ───
let onOperationLimitsUpdate = null;
function setOperationLimitsCallback(callback) {
    onOperationLimitsUpdate = callback;
}
// ─── 内部辅助 ───
/** 发送种植相关请求（通用） */
async function sendPlantRequest(ReqType, ReplyType, method, landIds, hostGid) {
    const payload = ReqType.encode(ReqType.create({
        land_ids: landIds,
        host_gid: toLong(hostGid)
    })).finish();
    const { body } = await sendMsgAsync('gamepb.plantpb.PlantService', method, payload, undefined, {
        idempotencyKey: operationKey(method, landIds, hostGid),
        idempotencyTtlMs: 8000,
    });
    return ReplyType.decode(body);
}
// ─── 农场 API ───
/** 获取所有地块数据 */
async function getAllLands() {
    const payload = types.AllLandsRequest.encode(types.AllLandsRequest.create({})).finish();
    const { body } = await sendMsgAsync('gamepb.plantpb.PlantService', 'AllLands', payload);
    const reply = types.AllLandsReply.decode(body);
    if (reply.operation_limits && onOperationLimitsUpdate) {
        onOperationLimitsUpdate(reply.operation_limits);
    }
    return reply;
}
/** 一键收获 */
async function harvest(landIds) {
    const userState = getUserState();
    await waitBetweenFarmOperations('harvest', 0, 0);
    const payload = types.HarvestRequest.encode(types.HarvestRequest.create({
        land_ids: landIds,
        host_gid: toLong(userState.gid),
        is_all: true
    })).finish();
    const { body } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Harvest', payload, undefined, {
        idempotencyKey: operationKey('Harvest', landIds, userState.gid),
        idempotencyTtlMs: 8000,
    });
    return types.HarvestReply.decode(body);
}
/** 浇水 */
async function waterLand(landIds) {
    const userState = getUserState();
    return sendPlantRequest(types.WaterLandRequest, types.WaterLandReply, 'WaterLand', landIds, userState.gid);
}
/** 一键务农（浇水/除草/除虫） */
async function farming(landIds, hostGid, options = {}) {
    const userState = getUserState();
    const targets = [...new Set((Array.isArray(landIds) ? landIds : [])
            .map(Number)
            .filter(id => Number.isSafeInteger(id) && id > 0))];
    if (targets.length === 0) {
        return { lands: [], operation_limits: [], results: [] };
    }
    const payload = types.FarmingRequest.encode(types.FarmingRequest.create({
        land_ids: targets,
        host_gid: toLong(hostGid || userState.gid),
        unknown_3: 0,
        unknown_4: hostGid && Number(hostGid) !== Number(userState.gid) ? 2 : 0,
        social_event_item_ids: (options.socialEventItemIds || []).map(toLong),
    })).finish();
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : undefined;
    const { body } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Farming', payload, timeoutMs, {
        idempotencyKey: operationKey('Farming', targets, hostGid || userState.gid),
        idempotencyTtlMs: 8000,
    });
    return types.FarmingReply.decode(body);
}
/** 除草 */
async function weedOut(landIds) {
    const userState = getUserState();
    return sendPlantRequest(types.WeedOutRequest, types.WeedOutReply, 'WeedOut', landIds, userState.gid);
}
/** 除虫 */
async function insecticide(landIds) {
    const userState = getUserState();
    return sendPlantRequest(types.InsecticideRequest, types.InsecticideReply, 'Insecticide', landIds, userState.gid);
}
/**
 * 施肥
 * @param {number[]} landIds - 地块 ID 列表
 * @param {number} fertilizerId - 化肥类型（默认普通化肥）
 * @returns {number} 成功施肥次数
 */
async function fertilize(landIds, fertilizerId = NORMAL_FERTILIZER_ID) {
    let successCount = 0;
    for (const landId of landIds) {
        try {
            const payload = types.FertilizeRequest.encode(types.FertilizeRequest.create({
                land_ids: [toLong(landId)],
                fertilizer_id: toLong(fertilizerId)
            })).finish();
            await sendFertilizeRequest(payload);
            successCount++;
        }
        catch {
            // 单块地失败不能中断整批施肥，继续尝试后续地块。
            continue;
        }
        // 多地施肥时加入间隔避免请求过快
        if (landIds.length > 1) {
            await waitBetweenFarmOperations('fertilize', 40, 80);
        }
    }
    return successCount;
}
/** 铲除植物 */
async function removePlant(landIds) {
    const payload = types.RemovePlantRequest.encode(types.RemovePlantRequest.create({
        land_ids: landIds.map(id => toLong(id))
    })).finish();
    const { body } = await sendMsgAsync('gamepb.plantpb.PlantService', 'RemovePlant', payload, undefined, {
        idempotencyKey: operationKey('RemovePlant', landIds),
        idempotencyTtlMs: 8000,
    });
    return types.RemovePlantReply.decode(body);
}
/** 升级土地 */
async function upgradeLand(landId) {
    const payload = types.UpgradeLandRequest.encode(types.UpgradeLandRequest.create({
        land_id: toLong(landId)
    })).finish();
    const { body } = await sendMsgAsync('gamepb.plantpb.PlantService', 'UpgradeLand', payload, undefined, {
        idempotencyKey: operationKey('UpgradeLand', [landId]),
        idempotencyTtlMs: 8000,
    });
    return types.UpgradeLandReply.decode(body);
}
/**
 * 解锁土地
 * @param {number} landId - 土地 ID
 * @param {boolean} doShared - 是否使用共享解锁
 */
async function unlockLand(landId, doShared = false) {
    const payload = types.UnlockLandRequest.encode(types.UnlockLandRequest.create({
        land_id: toLong(landId),
        do_shared: !!doShared
    })).finish();
    const { body } = await sendMsgAsync('gamepb.plantpb.PlantService', 'UnlockLand', payload, undefined, {
        idempotencyKey: operationKey('UnlockLand', [landId], doShared ? 1 : 0),
        idempotencyTtlMs: 8000,
    });
    return types.UnlockLandReply.decode(body);
}
/** 获取商店列表 */
async function getShopProfiles() {
    await waitForProtoReady();
    const payload = types.ShopProfilesRequest.encode(types.ShopProfilesRequest.create({})).finish();
    const { body } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopProfiles', payload);
    return types.ShopProfilesReply.decode(body);
}
/** 种子商店 ID：协议与管理面板都已固定为 2 */
const cachedSeedShopId = 2;
async function getSeedShopId() {
    return cachedSeedShopId;
}
/** 获取商店商品信息 */
async function getShopInfo(shopId) {
    await waitForSessionReady();
    await waitForProtoReady();
    const payload = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({
        shop_id: toLong(shopId)
    })).finish();
    const { body } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopInfo', payload, 20000, {
        // 商店属于可恢复的读取请求，单次超时不应推动整条 socket 重连。
        skipGlobalReconnect: true,
    });
    return types.ShopInfoReply.decode(body);
}
/**
 * 购买商品
 * @param {number} goodsId - 商品 ID
 * @param {number} num - 购买数量
 * @param {number} price - 单价
 */
async function buyGoods(goodsId, num, price) {
    await waitForProtoReady();
    const payload = types.BuyGoodsRequest.encode(types.BuyGoodsRequest.create({
        goods_id: toLong(goodsId),
        num: toLong(num),
        price: toLong(price)
    })).finish();
    const { body } = await sendMsgAsync('gamepb.shoppb.ShopService', 'BuyGoods', payload, undefined, {
        idempotencyKey: operationKey('BuyGoods', [goodsId], `${num}:${price}`),
        idempotencyTtlMs: 10000,
    });
    return types.BuyGoodsReply.decode(body);
}
module.exports = {
    NORMAL_FERTILIZER_ID,
    ORGANIC_FERTILIZER_ID,
    sendFertilizeRequest,
    setOperationLimitsCallback,
    getAllLands,
    harvest,
    waterLand,
    farming,
    weedOut,
    insecticide,
    fertilize,
    removePlant,
    upgradeLand,
    unlockLand,
    getShopInfo,
    buyGoods,
    getShopProfiles,
    getSeedShopId
};
