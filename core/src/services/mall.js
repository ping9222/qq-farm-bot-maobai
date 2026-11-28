const { Buffer } = require('node:buffer');
/**
 * 商城自动购买
 */

const { sendMsgAsync, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum, log, sleep } = require('../utils/utils');
const { getTodayKey } = require('../utils/date-utils');
const { withPurchaseLock } = require('./purchase-lock');
const { getClientVersion } = require('../utils/client-profile');

const ORGANIC_FERTILIZER_MALL_GOODS_ID = 1002;
const INORGANIC_FERTILIZER_MALL_GOODS_ID = 1003;
const BUY_COOLDOWN_MS = 10 * 60 * 1000;
const CHECK_BUY_COOLDOWN_MS = 60 * 1000;
const MAX_ROUNDS = 100;
const BUY_PER_ROUND = 10;
const FREE_GIFTS_DAILY_KEY = 'mall_free_gifts';
const SVIP_DAILY_GIFT_GOODS_ID = 1053;
const SVIP_DAILY_GIFT_KEY = 'svip_daily_free_gift';

let lastBuyAt = 0;
const lastCheckBuyAt = 0;
let buyDoneDateKey = '';
let buyLastSuccessAt = 0;
let buyPausedNoGoldDateKey = '';
let freeGiftDoneDateKey = '';
let freeGiftLastAt = 0;
let freeGiftLastCheckAt = 0;
let svipDailyGiftDoneDateKey = '';
let svipDailyGiftLastAt = 0;

function getDateKey() {
    return getTodayKey();
}

function isDecodedMessage(value) {
    return value && typeof value === 'object' && !Buffer.isBuffer(value) && !ArrayBuffer.isView(value);
}

function getRawMallGoods(reply) {
    return Array.isArray(reply && reply.goods_list) ? reply.goods_list : [];
}

function usesOfficialMallSchema() {
    const match = /^(\d+)\.(\d+)/.exec(String(getClientVersion() || ''));
    return !!match && (Number(match[1]) > 1 || (Number(match[1]) === 1 && Number(match[2]) >= 15));
}

function hasActivePurchaseLimit(limit = {}) {
    // Protobuf proto3 omits scalar defaults, so an absent limit_type on an
    // existing PurchaseLimit message is the same as the unlimited value 0.
    if (!limit || toNum(limit.limit_type) === 0) return false;
    return toNum(limit && limit.limit_count) > 0;
}

function decodeMallGoods(value) {
    if (isDecodedMessage(value)) return value;
    return types.MallGoods.decode(value);
}

async function getMallListBySlotType(slotType = 1, subSlotType = 0) {
    const normalizedSlotType = Number(slotType) || 1;
    // SVIP is a manually opened catalog. Without this flag the gateway can
    // return the display quota from the regular catalog while rejecting the
    // actual purchase.
    const normalizedSubSlotType = normalizedSlotType === 4 ? 1 : (Number(subSlotType) || 0);
    // The current gateway uses the official request shape.  Its field 2 is
    // a manual-open flag, not the old V2 sub-slot field.  Keeping the V2
    // request as a fallback preserves compatibility with older gateways.
    let body;
    if (types.GetMallListBySlotTypeRequestOfficial) {
        body = types.GetMallListBySlotTypeRequestOfficial.encode(
            types.GetMallListBySlotTypeRequestOfficial.create({
                slot_type: normalizedSlotType,
                is_manual_open: normalizedSubSlotType === 1,
            }),
        ).finish();
    } else {
        const request = { slot_type: normalizedSlotType };
        if (normalizedSubSlotType !== 0) request.sub_slot_type = normalizedSubSlotType;
        body = types.GetMallListBySlotTypeRequestV2.encode(
            types.GetMallListBySlotTypeRequestV2.create(request),
        ).finish();
    }
    const { body: replyBody } = await sendMsgAsync('gamepb.mallpb.MallService', 'GetMallListBySlotType', body);
    if (usesOfficialMallSchema()) {
        // In the official schema field 8 is availability; in the historical
        // V2 schema it is is_limited. Never infer a schema from account state.
        return types.GetMallListBySlotTypeResponseOfficial.decode(replyBody);
    }
    try {
        const modern = types.GetMallListBySlotTypeResponseV2.decode(replyBody);
        if (getRawMallGoods(modern).length > 0) return modern;
    } catch (_) {
        // Older servers return bytes-wrapped MallGoods; use the legacy schema below.
    }
    return types.GetMallListBySlotTypeResponse.decode(replyBody);
}

async function resolveCurrencyBalance(currencyId) {
    const state = getUserState() || {};
    const stateValues = {
        1001: state.gold,
        1002: state.coupon ?? state.ticket,
        1004: state.diamond,
        1005: state.goldBean,
    };
    let balance = Math.max(0, toNum(stateValues[currencyId]));
    if (currencyId === 1001 || balance > 0) return { value: balance, known: true, source: 'state' };
    try {
        const warehouse = require('./warehouse');
        const items = warehouse.getBagItems(await warehouse.getBag());
        const currency = items.find(item => toNum(item && item.id) === currencyId);
        balance = Math.max(0, toNum(currency && currency.count));
        return { value: balance, known: true, source: 'bag' };
    } catch (_) {
        return { value: 0, known: false, source: 'unavailable' };
    }
}

async function findLiveMallGoods(goodsId, preferredSlotType = 0) {
    const slots = preferredSlotType === 4
        ? [4]
        : preferredSlotType > 0
            ? [preferredSlotType, ...[1, 2, 0, 3, 4].filter(slot => slot !== preferredSlotType)]
        : [1, 2, 0, 3, 4];
    for (const slotType of slots) {
        try {
            const catalog = await getMallCatalog(slotType, slotType === 4 ? 1 : 0);
            const goods = catalog.goods.find(item => toNum(item && item.goods_id) === goodsId);
            if (goods) return goods;
        } catch (_) {}
    }
    return null;
}

async function purchaseMallGoods(goodsId, count = 1, slotType = 0, expectedPrice = null) {
 return withPurchaseLock(async () => {
    const targetGoodsId = Number(goodsId) || 0;
    const buyCount = Math.max(1, Math.floor(Number(count) || 1));
    if (targetGoodsId <= 0) throw new Error('商品参数无效');

    // 下单前必须使用最新商城快照，旧卡片状态不能直接发起购买。
    const goods = await findLiveMallGoods(targetGoodsId, Number(slotType) || 0);
    if (!goods) throw new Error('商品已下架或已过期');
    const effectivePrice = getEffectiveMallPrice(goods);
    if (expectedPrice && (toNum(expectedPrice.id) !== toNum(goods.price && goods.price.id)
        || toNum(expectedPrice.count) !== effectivePrice)) {
        const error = new Error('商品价格已变化，请刷新商城后重新确认');
        error.code = 'MALL_PRICE_CHANGED';
        throw error;
    }
    if (goods.is_owned === true) throw new Error('商品已拥有');
    if (Object.prototype.hasOwnProperty.call(goods, 'is_available') && goods.is_available === false) {
        throw new Error('商品当前不可购买');
    }
    const limit = goods.purchase_limit || {};
    const limitCount = Math.max(0, toNum(limit.limit_count));
    const boughtCount = Math.max(0, toNum(limit.bought_count));
    if (hasActivePurchaseLimit(limit) && limitCount > 0 && boughtCount + buyCount > limitCount) {
        throw new Error('商品已售罄或限购次数不足');
    }

    const currencyId = toNum(goods && goods.price && goods.price.id);
    const unitPrice = getEffectiveMallPrice(goods);
    if (!goods.is_free && currencyId > 0 && unitPrice > 0) {
        const balance = await resolveCurrencyBalance(currencyId);
        if (!balance.known) {
            const error = new Error('余额暂时无法确认，请刷新背包后重试');
            error.code = 'BALANCE_UNKNOWN';
            throw error;
        }
        if (balance.value < unitPrice * buyCount) {
            const name = currencyId === 1004 ? '钻石' : currencyId === 1005 ? '金豆豆'
                : currencyId === 1002 ? '点券' : '金币';
            throw new Error(`${name}不足`);
        }
    }

    const body = types.PurchaseRequest.encode(types.PurchaseRequest.create({
        goods_id: targetGoodsId,
        count: buyCount,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.mallpb.MallService', 'Purchase', body, undefined, {
      idempotencyKey: `mall:Purchase:${toNum(getUserState()?.gid)}:${Number(slotType) || 0}:${targetGoodsId}:${buyCount}`,
      idempotencyTtlMs: 10000,
    });
    let reply;
    try {
        const official = types.PurchaseResponseOfficial.decode(replyBody);
        if (Object.prototype.hasOwnProperty.call(official, 'success')) {
            reply = official;
        } else {
            reply = types.PurchaseResponseV2.decode(replyBody);
        }
    } catch (_) {
        reply = types.PurchaseResponseV2.decode(replyBody);
    }
    if (Object.prototype.hasOwnProperty.call(reply, 'success') && reply.success === false) {
        throw new Error('商城购买未成功');
    }
    // 购买成功后重新拉取目录确认限购/库存已经变化；服务端异步刷新时保留成功回包，
    // 但把确认状态显式返回给调用方，避免把“已下单”误显示成“已到账”。
    let confirmation = { confirmed: false, checkedAt: Date.now(), after: null };
    try {
        await sleep(250);
        const after = await findLiveMallGoods(targetGoodsId, Number(slotType) || 0);
        confirmation = {
            confirmed: !after || !hasActivePurchaseLimit(after.purchase_limit || {})
                || toNum(after.purchase_limit && after.purchase_limit.bought_count) >= boughtCount + buyCount,
            checkedAt: Date.now(),
            after: after ? {
                isAvailable: after.is_available,
                boughtCount: toNum(after.purchase_limit && after.purchase_limit.bought_count),
                limitCount: toNum(after.purchase_limit && after.purchase_limit.limit_count),
            } : null,
        };
    } catch (error) {
        confirmation.error = String(error && error.message || error);
    }
    return { ...reply, purchaseConfirmation: confirmation };
 });
}

async function getMallGoodsList(slotType = 1, subSlotType = 0) {
    const catalog = await getMallCatalog(slotType, subSlotType);
    return catalog.goods;
}

async function getMallCatalog(slotType = 1, subSlotType = 0) {
    const mall = await getMallListBySlotType(slotType, subSlotType);
    const raw = getRawMallGoods(mall);
    const goods = [];
    for (const b of raw) {
        try {
            goods.push(decodeMallGoods(b));
        } catch {
            // ignore
        }
    }
    return {
        goods,
        refreshCountdown: Math.max(0, Number(mall && mall.refresh_countdown) || 0),
    };
}

function parseMallPriceValue(priceField) {
    if (priceField == null) return 0;
    if (typeof priceField === 'number') return Math.max(0, Math.floor(priceField));
    if (isDecodedMessage(priceField)) return Math.max(0, Math.floor(Number(priceField.count) || 0));
    const bytes = Buffer.isBuffer(priceField) ? priceField : Buffer.from(priceField || []);
    if (!bytes.length) return 0;
    // 从 bytes 中读取 field=2 的 varint 作为价格
    let idx = 0;
    let parsed = 0;
    while (idx < bytes.length) {
        const key = bytes[idx++];
        const field = key >> 3;
        const wire = key & 0x07;
        if (wire !== 0) break;
        let val = 0;
        let shift = 0;
        while (idx < bytes.length) {
            const b = bytes[idx++];
            val |= (b & 0x7F) << shift;
            if ((b & 0x80) === 0) break;
            shift += 7;
        }
        if (field === 2) parsed = val;
    }
    return Math.max(0, Math.floor(parsed || 0));
}

function getEffectiveMallPrice(goods) {
    const original = parseMallPriceValue(goods && goods.price);
    const discounted = Math.max(0, toNum(goods && goods.discount_price));
    const start = toNum(goods && goods.promotion_start_time);
    const end = toNum(goods && goods.promotion_end_time);
    const now = Math.floor(Date.now() / 1000);
    return discounted > 0 && (!start || start <= now) && (!end || end > now) ? discounted : original;
}

function findOrganicFertilizerMallGoods(goodsList) {
    const list = Array.isArray(goodsList) ? goodsList : [];
    return list.find((g) => toNum(g && g.goods_id) === ORGANIC_FERTILIZER_MALL_GOODS_ID) || null;
}

function findInorganicFertilizerMallGoods(goodsList) {
    const list = Array.isArray(goodsList) ? goodsList : [];
    return list.find((g) => toNum(g && g.goods_id) === INORGANIC_FERTILIZER_MALL_GOODS_ID) || null;
}

function findFertilizerMallGoods(goodsList, type = 'organic') {
    if (type === 'normal') {
        return findInorganicFertilizerMallGoods(goodsList);
    }
    return findOrganicFertilizerMallGoods(goodsList);
}

async function autoBuyOrganicFertilizerViaMall() {
    const goodsList = await getMallGoodsList(1);
    const goods = findOrganicFertilizerMallGoods(goodsList);
    if (!goods) return 0;

    const goodsId = toNum(goods.goods_id);
    if (goodsId <= 0) return 0;
    const singlePrice = parseMallPriceValue(goods.price);
    let ticket = Math.max(0, toNum((getUserState() || {}).ticket));
    let totalBought = 0;
    let perRound = BUY_PER_ROUND;
    if (singlePrice > 0 && ticket > 0) {
        perRound = Math.max(1, Math.min(BUY_PER_ROUND, Math.floor(ticket / singlePrice) || 1));
    }

    for (let i = 0; i < MAX_ROUNDS; i++) {
        if (singlePrice > 0 && ticket > 0 && ticket < singlePrice) {
            buyPausedNoGoldDateKey = getDateKey();
            break;
        }
        try {
            await purchaseMallGoods(goodsId, perRound);
            totalBought += perRound;
            if (singlePrice > 0 && ticket > 0) {
                ticket = Math.max(0, ticket - (singlePrice * perRound));
                if (ticket < singlePrice) break;
            }
            await sleep(120);
        } catch (e) {
            const msg = String((e && e.message) || '');
            log('商城', `购买化肥失败: ${msg}`, {
                module: 'warehouse',
                event: '购买化肥',
                result: 'error',
                error: msg,
            });
            if (msg.includes('余额不足') || msg.includes('点券不足') || msg.includes('code=1000019')) {
                if (perRound > 1) {
                    perRound = 1;
                    continue;
                }
                buyPausedNoGoldDateKey = getDateKey();
            }
            break;
        }
    }
    
    if (totalBought > 0) {
        log('商城', `购买化肥成功，共购买 ${totalBought} 个`, {
            module: 'warehouse',
            event: '购买化肥',
            result: 'ok',
            count: totalBought,
            type: 'organic',
        });
    }
    
    return totalBought;
}

async function autoBuyFertilizerViaMall(type = 'organic', targetCount = 0) {
    log('商城', `开始购买化肥, 类型: ${type === 'normal' ? '无机化肥' : '有机化肥'}, 数量: ${targetCount || '不限'}`, {
        module: 'warehouse',
        event: '购买化肥',
        type,
        targetCount,
    });
    
    const goodsList = await getMallGoodsList(1);
    const goods = findFertilizerMallGoods(goodsList, type);
    if (!goods) {
        log('商城', `未找到化肥商品`, {
            module: 'warehouse',
            event: '购买化肥',
            result: 'error',
            type,
            error: '商品不存在',
        });
        return 0;
    }

    const goodsId = toNum(goods.goods_id);
    if (goodsId <= 0) return 0;
    const singlePrice = parseMallPriceValue(goods.price);
    let ticket = Math.max(0, toNum((getUserState() || {}).ticket));
    let totalBought = 0;
    let perRound = BUY_PER_ROUND;
    if (singlePrice > 0 && ticket > 0) {
        perRound = Math.max(1, Math.min(BUY_PER_ROUND, Math.floor(ticket / singlePrice) || 1));
    }

    log('商城', `准备购买化肥: goodsId=${goodsId}, 单价=${singlePrice}`, {
        module: 'warehouse',
        event: '购买化肥',
        goodsId,
        singlePrice,
        ticket,
        perRound,
    });

    const remainingToBuy = targetCount > 0 ? targetCount : Infinity;

    for (let i = 0; i < MAX_ROUNDS; i++) {
        if (targetCount > 0 && totalBought >= remainingToBuy) break;
        if (singlePrice > 0 && ticket > 0 && ticket < singlePrice) {
            buyPausedNoGoldDateKey = getDateKey();
            break;
        }
        const buyCount = targetCount > 0 ? Math.min(perRound, remainingToBuy - totalBought) : perRound;
        try {
            await purchaseMallGoods(goodsId, buyCount);
            totalBought += buyCount;
            if (singlePrice > 0 && ticket > 0) {
                ticket = Math.max(0, ticket - (singlePrice * buyCount));
                if (ticket < singlePrice) break;
            }
            await sleep(120);
        } catch (e) {
            const msg = String((e && e.message) || '');
            log('商城', `购买化肥失败: ${msg}`, {
                module: 'warehouse',
                event: '购买化肥',
                result: 'error',
                error: msg,
                type,
            });
            if (msg.includes('余额不足') || msg.includes('点券不足') || msg.includes('code=1000019')) {
                if (perRound > 1) {
                    perRound = 1;
                    continue;
                }
                buyPausedNoGoldDateKey = getDateKey();
            }
            break;
        }
    }
    
    if (totalBought > 0) {
        log('商城', `购买化肥成功，共购买 ${totalBought} 个`, {
            module: 'warehouse',
            event: '购买化肥',
            result: 'ok',
            count: totalBought,
            type,
        });
    }
    
    return totalBought;
}

async function autoBuyOrganicFertilizer(force = false) {
    const now = Date.now();
    if (!force && now - lastBuyAt < BUY_COOLDOWN_MS) return 0;
    lastBuyAt = now;

    try {
        const totalBought = await autoBuyOrganicFertilizerViaMall();
        if (totalBought > 0) {
            buyDoneDateKey = getDateKey();
            buyLastSuccessAt = Date.now();
            log('商城', `自动购买有机化肥 x${totalBought}`, {
                module: 'warehouse',
                event: '购买化肥',
                result: 'ok',
                count: totalBought,
            });
        }
        return totalBought;
    } catch {
        return 0;
    }
}

async function autoBuyFertilizer(force = false, type = 'organic', targetCount = 0) {
    const now = Date.now();
    if (!force && now - lastBuyAt < BUY_COOLDOWN_MS) return 0;
    lastBuyAt = now;

    try {
        const totalBought = await autoBuyFertilizerViaMall(type, targetCount);
        if (totalBought > 0) {
            buyDoneDateKey = getDateKey();
            buyLastSuccessAt = Date.now();
            const typeName = type === 'normal' ? '无机化肥' : '有机化肥';
            log('商城', `自动购买${typeName} x${totalBought}`, {
                module: 'warehouse',
                event: '购买化肥',
                result: 'ok',
                count: totalBought,
                type,
            });
        }
        return totalBought;
    } catch {
        return 0;
    }
}

function isDoneTodayByKey(key) {
    return String(key || '') === getDateKey();
}

async function buyFreeGifts(force = false) {
    const now = Date.now();
    if (!force && isDoneTodayByKey(freeGiftDoneDateKey)) return 0;
    if (!force && now - freeGiftLastCheckAt < BUY_COOLDOWN_MS) return 0;
    freeGiftLastCheckAt = now;

    try {
        const mall = await getMallListBySlotType(1, 0);
        const raw = getRawMallGoods(mall);
        const goods = [];
        for (const b of raw) {
            try {
                goods.push(decodeMallGoods(b));
            } catch {
                // ignore
            }
        }
        const free = goods.filter((g) => !!g && g.is_free === true && Number(g.goods_id || 0) > 0);
        if (!free.length) {
            freeGiftDoneDateKey = getDateKey();
            log('商城', '今日暂无可领取免费礼包', {
                module: 'task',
                event: FREE_GIFTS_DAILY_KEY,
                result: 'none',
            });
            return 0;
        }

        let bought = 0;
        for (const g of free) {
            try {
                await purchaseMallGoods(Number(g.goods_id || 0), 1);
                bought += 1;
            } catch {
                // 单个失败跳过
            }
        }
        freeGiftDoneDateKey = getDateKey();
        if (bought > 0) {
            freeGiftLastAt = Date.now();
            log('商城', `自动购买免费礼包 x${bought}`, {
                module: 'task',
                event: FREE_GIFTS_DAILY_KEY,
                result: 'ok',
                count: bought,
            });
        } else {
            log('商城', '本次未成功领取免费礼包', {
                module: 'task',
                event: FREE_GIFTS_DAILY_KEY,
                result: 'none',
            });
        }
        return bought;
    } catch (e) {
        log('商城', `领取免费礼包失败: ${e.message}`, {
            module: 'task',
            event: FREE_GIFTS_DAILY_KEY,
            result: 'error',
        });
        return 0;
    }
}

function isSvipDailyFreeGiftClaimable(status, goods) {
    if (status?.is_qq_vip !== true || !goods) return false;
    if (toNum(goods.goods_id) !== SVIP_DAILY_GIFT_GOODS_ID) return false;
    if (goods.is_available === false || goods.is_owned === true) return false;
    const limit = goods.purchase_limit || {};
    if (hasActivePurchaseLimit(limit)
        && toNum(limit.limit_count) > 0
        && toNum(limit.bought_count) >= toNum(limit.limit_count)) return false;
    return goods.is_free === true
        || (goods.price != null && getEffectiveMallPrice(goods) === 0);
}

async function buySvipDailyFreeGift(force = false) {
    if (!force && svipDailyGiftDoneDateKey === getDateKey()) return false;

    try {
        const { getQQVipRewardsStatus } = require('./qqvip');
        const status = await getQQVipRewardsStatus();
        if (status?.is_qq_vip !== true) {
            log('商城', 'SVIP每日免费礼包：当前账号无会员资格，跳过', {
                module: 'task', event: SVIP_DAILY_GIFT_KEY, result: 'not_vip',
            });
            return false;
        }

        const catalog = await getMallCatalog(4, 1);
        const goods = catalog.goods.find(item => toNum(item && item.goods_id) === SVIP_DAILY_GIFT_GOODS_ID);
        if (!goods) {
            log('商城', 'SVIP每日免费礼包：商城未返回商品 #1053', {
                module: 'task', event: SVIP_DAILY_GIFT_KEY, result: 'not_found',
            });
            return false;
        }
        if (!isSvipDailyFreeGiftClaimable(status, goods)) {
            const limit = goods.purchase_limit || {};
            const alreadyClaimed = goods.is_owned === true || (hasActivePurchaseLimit(limit)
                && toNum(limit.limit_count) > 0
                && toNum(limit.bought_count) >= toNum(limit.limit_count));
            if (alreadyClaimed) svipDailyGiftDoneDateKey = getDateKey();
            log('商城', alreadyClaimed
                ? 'SVIP每日免费礼包：今日已领取'
                : 'SVIP每日免费礼包：商品当前不可领取或已不是免费商品', {
                module: 'task', event: SVIP_DAILY_GIFT_KEY, result: alreadyClaimed ? 'daily_done' : 'unavailable',
            });
            return false;
        }

        await purchaseMallGoods(SVIP_DAILY_GIFT_GOODS_ID, 1, 4);
        svipDailyGiftDoneDateKey = getDateKey();
        svipDailyGiftLastAt = Date.now();
        log('商城', '自动领取 SVIP 每日免费礼包：化肥(1小时) ×1', {
            module: 'task', event: SVIP_DAILY_GIFT_KEY, result: 'ok',
            goodsId: SVIP_DAILY_GIFT_GOODS_ID, count: 1,
        });
        return true;
    } catch (error) {
        log('商城', `SVIP每日免费礼包领取失败: ${error.message || error}`, {
            module: 'task', event: SVIP_DAILY_GIFT_KEY, result: 'error',
        });
        return false;
    }
}

async function checkAndBuyFertilizerByThreshold(type, count, thresholdHours) {
    const { getBag, getBagItems, getContainerHoursFromBagItems } = require('./warehouse');
    
    if (count <= 0 || thresholdHours <= 0) {
        return { bought: 0, message: '参数无效' };
    }

    try {
        const bagReply = await getBag();
        const bagItems = getBagItems(bagReply);
        const containerHours = getContainerHoursFromBagItems(bagItems);
        
        const currentHours = type === 'normal' ? containerHours.normal : containerHours.organic;
        const typeName = type === 'normal' ? '无机化肥' : '有机化肥';

        log('商城', `检测${typeName}容器: 剩余 ${currentHours.toFixed(1)} 小时，阈值 ${thresholdHours} 小时`, {
            module: 'mall',
            event: 'check_fertilizer',
            type,
            currentHours,
            thresholdHours,
        });

        if (currentHours < thresholdHours) {
            const bought = await autoBuyFertilizer(true, type, count);
            return { bought, currentHours, thresholdHours, needed: true };
        }

        return { bought: 0, currentHours, thresholdHours, needed: false };
    } catch (e) {
        log('商城', `检测化肥容器失败: ${e.message}`, {
            module: 'mall',
            event: 'check_fertilizer',
            result: 'error',
            error: e.message,
        });
        return { bought: 0, error: e.message };
    }
}

async function checkAndBuyFertilizerBoth(options) {
    const { getBag, getBagItems, getContainerHoursFromBagItems } = require('./warehouse');
    const { sleep, randomDelay } = require('../utils/utils');
    
    const {
        buyOrganic = false,
        buyNormal = false,
        organicCount = 0,
        organicThresholdHours = 0,
        normalCount = 0,
        normalThresholdHours = 0,
    } = options || {};

    const result = {
        organicBought: 0,
        normalBought: 0,
        organicCurrentHours: 0,
        normalCurrentHours: 0,
    };

    if (!buyOrganic && !buyNormal) {
        return result;
    }

    try {
        const bagReply = await getBag();
        const bagItems = getBagItems(bagReply);
        const containerHours = getContainerHoursFromBagItems(bagItems);
        
        result.organicCurrentHours = containerHours.organic;
        result.normalCurrentHours = containerHours.normal;

        // 优先购买有机化肥
        if (buyOrganic && organicCount > 0 && organicThresholdHours > 0) {
            log('商城', `检测有机化肥容器: 剩余 ${containerHours.organic.toFixed(1)} 小时，阈值 ${organicThresholdHours} 小时`, {
                module: 'mall',
                event: 'check_fertilizer_organic',
                currentHours: containerHours.organic,
                thresholdHours: organicThresholdHours,
            });

            if (containerHours.organic < organicThresholdHours) {
                result.organicBought = await autoBuyFertilizer(true, 'organic', organicCount);
            }
        }

        // 如果同时购买两种化肥，添加随机延迟
        if (buyOrganic && buyNormal && result.organicBought > 0) {
            const delay = 1000 + Math.random() * 1000; // 1000-2000ms
            await sleep(delay);
        }

        // 购买无机化肥
        if (buyNormal && normalCount > 0 && normalThresholdHours > 0) {
            log('商城', `检测无机化肥容器: 剩余 ${containerHours.normal.toFixed(1)} 小时，阈值 ${normalThresholdHours} 小时`, {
                module: 'mall',
                event: 'check_fertilizer_normal',
                currentHours: containerHours.normal,
                thresholdHours: normalThresholdHours,
            });

            if (containerHours.normal < normalThresholdHours) {
                result.normalBought = await autoBuyFertilizer(true, 'normal', normalCount);
            }
        }

        return result;
    } catch (e) {
        log('商城', `检测化肥容器失败: ${e.message}`, {
            module: 'mall',
            event: 'check_fertilizer',
            result: 'error',
            error: e.message,
        });
        return { ...result, error: e.message };
    }
}

module.exports = {
    purchaseMallGoods,
    getMallGoodsList,
    getMallCatalog,
    hasActivePurchaseLimit,
    getMallListBySlotType,
    autoBuyOrganicFertilizer,
    autoBuyFertilizer,
    checkAndBuyFertilizerByThreshold,
    checkAndBuyFertilizerBoth,
    buyFreeGifts,
    buySvipDailyFreeGift,
    getSvipDailyGiftState: () => ({
        key: SVIP_DAILY_GIFT_KEY,
        doneToday: svipDailyGiftDoneDateKey === getDateKey(),
        lastClaimAt: svipDailyGiftLastAt,
    }),
    getFertilizerBuyDailyState: () => ({
        key: 'fertilizer_buy',
        doneToday: buyDoneDateKey === getDateKey(),
        pausedNoGoldToday: buyPausedNoGoldDateKey === getDateKey(),
        lastSuccessAt: buyLastSuccessAt,
    }),
    getFreeGiftDailyState: () => ({
        key: FREE_GIFTS_DAILY_KEY,
        doneToday: freeGiftDoneDateKey === getDateKey(),
        lastCheckAt: freeGiftLastCheckAt,
        lastClaimAt: freeGiftLastAt,
    }),
    _test: { isSvipDailyFreeGiftClaimable },
};
