const { types } = require('../utils/proto');
const { sendMsgAsync, waitForSessionReady, getUserState } = require('../utils/network');
const { log, toLong, toNum } = require('../utils/utils');
const fs = require('fs');
const path = require('path');
const { withPurchaseLock } = require('./purchase-lock');
const { getItemById, getItemImageById } = require('../config/gameConfig');

const BASE_DIR = path.resolve(__dirname, '..'); // core/src/
const PLANT_PATH = path.join(BASE_DIR, 'gameConfig', 'Plant.json');
const LIMITED_MALL_PATH = path.join(BASE_DIR, 'gameConfig', 'LimitedMall.json');

let _plantMap = null;

function initPlantData() {
  if (_plantMap) return;
  _plantMap = {};
  try {
    if (fs.existsSync(PLANT_PATH)) {
      const plants = JSON.parse(fs.readFileSync(PLANT_PATH, 'utf8'));
      for (const p of plants) {
        if (p.seed_id) {
          _plantMap[String(p.seed_id)] = p;
          _plantMap[String(p.id)] = p;
        }
      }
    }
  } catch (e) {
    log('商城', `加载植物配置失败: ${e.message}`);
  }
}

function getPlantInfo(seedId) {
  initPlantData();
  return _plantMap[String(seedId)] || null;
}

function resolveDecorationImage(itemId) {
  return resolveShopItemImage(itemId);
}

function resolveShopItemImage(itemId) {
  const id = Number(itemId) || 0;
  if (!id) return '';

  // 与背包、图鉴共用编号图片索引，不在每件商品渲染时扫描目录。
  try {
    const configured = getItemImageById(id);
    if (configured) return configured;
  } catch (_) {}
  return '';
}

function parseIdCountPairs(value) {
  return String(value || '')
    .split(';')
    .map((entry) => {
      const [rawId, rawCount] = entry.split(':');
      return { id: Number(rawId) || 0, count: Number(rawCount) || 0 };
    })
    .filter(entry => entry.id > 0 && entry.count > 0);
}

// The V2 mall response contains repeated corepb.Item values.  Older gateway
// builds still wrap the same values in bytes (item_ids/price/limit), so keep a
// small wire reader here instead of dropping an entire activity when one of
// the local config files has not caught up with the server.
function readMallWire(value, depth = 0) {
  if (depth > 4 || value == null) return { values: [], messages: [] };
  let bytes;
  try {
    if (Buffer.isBuffer(value)) bytes = value;
    else if (value instanceof Uint8Array) bytes = Buffer.from(value);
    else if (Array.isArray(value)) bytes = Buffer.from(value);
    else bytes = Buffer.from(String(value || ''), 'base64');
  } catch (_) {
    return { values: [], messages: [] };
  }
  const values = [];
  const messages = [];
  let index = 0;
  const readVarint = () => {
    let result = 0;
    let shift = 0;
    while (index < bytes.length && shift <= 53) {
      const byte = bytes[index++];
      result += (byte & 0x7F) * (2 ** shift);
      if (!(byte & 0x80)) return result;
      shift += 7;
    }
    return null;
  };
  while (index < bytes.length) {
    const key = readVarint();
    if (key == null || key <= 0) break;
    const field = Math.floor(key / 8);
    const wire = key % 8;
    if (wire === 0) {
      const val = readVarint();
      if (val == null) break;
      values.push({ field, value: val });
      continue;
    }
    if (wire === 2) {
      const length = readVarint();
      if (length == null || length < 0 || index + length > bytes.length) break;
      const child = bytes.subarray(index, index + length);
      index += length;
      messages.push(child);
      continue;
    }
    if (wire === 1) index += 8;
    else if (wire === 5) index += 4;
    else break;
    if (index > bytes.length) break;
  }
  return { values, messages };
}

function parseLegacyItemBytes(value) {
  if (value == null || value === '') return [];
  if (typeof value === 'string' && /\d+\s*:\s*\d+/.test(value)) return parseIdCountPairs(value);
  let bytes;
  try {
    if (Buffer.isBuffer(value)) bytes = value;
    else if (value instanceof Uint8Array) bytes = Buffer.from(value);
    else if (Array.isArray(value)) bytes = Buffer.from(value);
    else bytes = Buffer.from(String(value || ''), 'base64');
  } catch (_) {
    return [];
  }
  if (!bytes.length) return [];

  const walk = (payload) => {
    const parsed = readMallWire(payload);
    const directId = parsed.values.find(item => item.field === 1)?.value;
    const directCount = parsed.values.find(item => item.field === 2)?.value;
    const result = [];
    if (directId > 0 && directCount > 0) result.push({ id: directId, count: directCount });
    for (const child of parsed.messages) result.push(...walk(child));
    return result;
  };
  const nestedItems = walk(bytes);
  if (nestedItems.length) {
    const unique = new Map();
    for (const item of nestedItems) {
      const key = `${item.id}:${item.count}`;
      if (!unique.has(key)) unique.set(key, item);
    }
    return Array.from(unique.values());
  }

  // A few legacy builds sent a packed list of ids rather than Item messages.
  const parsed = readMallWire(bytes);
  return parsed.values
    .filter(item => item.field === 1 && item.value > 0)
    .map(item => ({ id: item.value, count: 1 }));
}

function normalizeMallItem(item, fallbackCount = 1) {
  if (item == null) return null;
  if (typeof item === 'number' || typeof item === 'string') {
    const id = Number(item) || 0;
    return id > 0 ? { id, count: fallbackCount } : null;
  }
  const id = Number(toNum(item.id ?? item.item_id ?? item.itemId)) || 0;
  const count = Math.max(0, Number(toNum(item.count ?? item.num ?? item.item_count)) || 0);
  return id > 0 ? { id, count: count > 0 ? count : fallbackCount } : null;
}

function getMallRewardItems(goods, fallback = []) {
  const direct = Array.isArray(goods?.reward_items)
    ? goods.reward_items.map(item => normalizeMallItem(item)).filter(Boolean)
    : [];
  if (direct.length) return direct;
  const legacy = parseLegacyItemBytes(goods?.item_ids);
  if (legacy.length) return legacy;
  return Array.isArray(fallback) ? fallback.map(item => normalizeMallItem(item)).filter(Boolean) : [];
}

function parseMallPriceInfo(value) {
  if (value && typeof value === 'object' && !Buffer.isBuffer(value) && !(value instanceof Uint8Array)) {
    const id = Number(toNum(value.id ?? value.item_id ?? value.currency_id)) || 0;
    const count = Math.max(0, Number(toNum(value.count ?? value.num ?? value.amount)) || 0);
    if (id > 0 || count > 0) return { id, count };
  }
  const parsed = parseLegacyItemBytes(value);
  if (parsed.length) return parsed[0];
  return { id: 0, count: parseDecoPrice(value) };
}

function mallItemDisplay(item) {
  const id = Number(item?.id) || 0;
  const info = id > 0 ? (getItemById(id) || getItemInfo(id)) : null;
  return {
    id,
    count: Math.max(0, Number(item?.count) || 0),
    name: String(info?.name || item?.name || (id > 0 ? `物品 #${id}` : '未知物品')),
    image: id > 0 ? (getItemImageById(id) || resolveShopItemImage(id)) : '',
  };
}

const DEFAULT_MALL_GOODS_IMAGES = {
  1002: [80011, 80013],
  1003: [80001, 80003],
  1006: [90004, 90005, 90006],
};
const DEFAULT_MALL_GOODS_LAYOUT = { 1002: 'horizontal', 1003: 'horizontal', 1006: 'triangle' };
const LIMITED_ACTIVITY_NAME_LIST = [
  '绅士时装礼包',
  '甜心时装礼包',
  '恐龙时装礼包',
  '比熊点券礼包',
  '比熊钻石礼包',
  '比熊棉花糖礼包',
  '中级挑战书',
  '高级挑战书',
];

function isNamedLimitedActivity(goods, fallback = null) {
  const name = String(goods?.name || fallback?.name || '').replace(/\s+/g, '').trim();
  if (!name) return false;
  return LIMITED_ACTIVITY_NAME_LIST.some(activityName => name === activityName || name.includes(activityName));
}

function isPetMallGood(goods) {
  const goodsId = toNum(goods?.goods_id ?? goods?.goodsId ?? goods?.id) || 0;
  if ([13, 14, 1006, 90011].includes(goodsId)) return true;
  const name = String(goods?.name || '').replace(/\s+/g, '');
  if (name.includes('狗粮')) return true;
  const rewards = Array.isArray(goods?.reward_items) ? goods.reward_items : [];
  return rewards.some(item => [90001, 90002, 90003, 90004, 90005, 90006, 90011].includes(toNum(item?.id ?? item?.item_id)));
}

const FALLBACK_PET_GOODS = [
  { id: 13, itemId: 90002, price: 500000, currencyId: 1001, requiredLevel: 12 },
  { id: 14, itemId: 90003, price: 1000000, currencyId: 1001, requiredLevel: 20 },
  { id: 90011, itemId: 90011, price: 4800, currencyId: 1005, requiredLevel: 8 },
];

function buildFallbackPetGoods() {
  return FALLBACK_PET_GOODS.map(entry => {
    const info = getItemInfo(entry.itemId);
    const image = resolveShopItemImage(entry.itemId);
    return {
      id: String(entry.id),
      goodsId: entry.id,
      purchaseType: 'shop',
      itemId: entry.itemId,
      name: info?.name || `宠物 #${entry.itemId}`,
      price: entry.price,
      currencyId: entry.currencyId,
      currencyName: getItemInfo(entry.currencyId)?.name || '',
      isGoldenBean: entry.currencyId === 1005,
      unlocked: true,
      canBuy: true,
      limitCount: 1,
      boughtNum: 0,
      remainingNum: 1,
      purchaseStateKnown: false,
      isSoldOut: false,
      requiredLevel: entry.requiredLevel,
      desc: info?.desc || '',
      effectDesc: info?.desc || '',
      image,
      images: [image],
      contents: [{ id: entry.itemId, count: 1, name: info?.name || `宠物 #${entry.itemId}`, image }],
      layout: 'single',
    };
  });
}

function mapServerMallGood(goods, fallback = null, refreshCountdown = 0) {
  const goodsId = toNum(goods?.goods_id ?? goods?.goodsId ?? goods?.id) || Number(fallback?.goodsId) || 0;
  if (goodsId <= 0) return null;
  const fallbackContents = fallback?.contents || [];
  const rawContents = getMallRewardItems(goods, fallbackContents);
  const contents = rawContents.map(mallItemDisplay);
  const priceInfo = parseMallPriceInfo(goods?.price);
  const currencyId = priceInfo.id || Number(fallback?.currencyId) || 0;
  const originalPrice = priceInfo.count || Number(fallback?.price) || 0;
  const discountPrice = Math.max(0, toNum(goods?.discount_price));
  const promotionStart = toNum(goods?.promotion_start_time);
  const promotionEnd = toNum(goods?.promotion_end_time);
  const nowSec = Math.floor(Date.now() / 1000);
  const promotionActive = discountPrice > 0 && promotionStart <= nowSec && promotionEnd > nowSec;
  const price = promotionActive ? discountPrice : originalPrice;
  const purchaseLimit = goods?.purchase_limit || goods?.limit;
  const unlimitedByServer = purchaseLimit && typeof purchaseLimit === 'object' && !Buffer.isBuffer(purchaseLimit)
    && (!Object.prototype.hasOwnProperty.call(purchaseLimit, 'limit_type') || Number(purchaseLimit.limit_type) === 0);
  const parsedLimit = unlimitedByServer
    ? { known: false, boughtNum: 0, remainingNum: 0 }
    : parseMallLimit(purchaseLimit, Number(fallback?.limitCount) || 0);
  const limitCount = unlimitedByServer ? 0 : parsedLimit.known
    ? Math.max(0, parsedLimit.boughtNum + parsedLimit.remainingNum)
    : Math.max(0, Number(fallback?.limitCount) || 0);
  const hasLimit = !unlimitedByServer && (!!goods?.is_limited || limitCount > 0 || parsedLimit.known);
  const isFree = goods?.is_free === true
    || (!goods?.price && currencyId <= 0 && price <= 0 && !fallback?.currencyId);
  const available = Object.prototype.hasOwnProperty.call(goods || {}, 'is_available')
    ? goods.is_available !== false
    : fallback?.available !== false;
  const restricted = goods?.is_owned === true || goods?.ad_only === true
    || (goods?.share?.share_only && toNum(goods.share.share_status) !== 2);
  const knownImages = DEFAULT_MALL_GOODS_IMAGES[goodsId] || [];
  const images = knownImages.length
    ? knownImages.map(resolveShopItemImage).filter(Boolean)
    : contents.map(item => item.image).filter(Boolean);
  const name = String(goods?.name || fallback?.name || `商品 #${goodsId}`);
  const unavailableReason = String(
    goods?.unavailable_reason || fallback?.unavailableReason || (available ? '' : '当前不可购买'),
  );
  const restrictionType = unlimitedByServer ? 0 : Number(toNum(purchaseLimit?.limit_type ?? goods?.limit_type)) || Number(fallback?.restrictionType) || 0;
  const limitLabel = hasLimit
    ? (restrictionType === 1 ? `每日限购 ${limitCount}` : `限购 ${limitCount}`)
    : '';
  const effectDesc = contents.map(item => `${item.name} ×${item.count}`).join(' · ')
    || String(fallback?.effectDesc || '');
  return {
    ...(fallback || {}),
    id: String(goodsId),
    goodsId,
    itemId: contents[0]?.id || Number(fallback?.itemId) || goodsId,
    name,
    type: Number(toNum(goods?.goods_type ?? goods?.type)) || Number(fallback?.type) || 0,
    price,
    originalPrice: promotionActive ? originalPrice : null,
    currencyId,
    currencyName: getItemInfo(currencyId)?.name || fallback?.currencyName || '',
    contents,
    rewards: contents,
    images,
    image: images[0] || contents[0]?.image || fallback?.image || '',
    effectDesc,
    desc: effectDesc || fallback?.desc || '',
    isFree,
    isLimited: !unlimitedByServer && (!!goods?.is_limited || !!fallback?.isLimited || hasLimit),
    restrictionType,
    limitCount,
    limitLabel,
    boughtNum: unlimitedByServer ? 0 : parsedLimit.known ? parsedLimit.boughtNum : Number(fallback?.boughtNum) || 0,
    remainingNum: unlimitedByServer ? 0 : parsedLimit.known ? parsedLimit.remainingNum : (Number(fallback?.remainingNum) || limitCount),
    purchaseStateKnown: !unlimitedByServer && (parsedLimit.known || !!fallback?.purchaseStateKnown),
    isSoldOut: unlimitedByServer ? false : parsedLimit.known ? parsedLimit.remainingNum <= 0 : !!fallback?.isSoldOut,
    discount: promotionActive ? `${Math.round(price / Math.max(1, originalPrice) * 1000) / 10}折` : (goods?.discount_text || goods?.discount || fallback?.discount || ''),
    discountText: goods?.discount_text || goods?.discount || fallback?.discountText || fallback?.discount || '',
    isDiscounted: promotionActive || !!goods?.is_discounted || !!fallback?.isDiscounted,
    discountEndTime: Math.max(0, promotionEnd || toNum(goods?.discount_end_time) || Number(fallback?.discountEndTime) / 1000 || 0) * 1000,
    available: available && !restricted,
    unavailableReason,
    owned: goods?.is_owned === true,
    refreshCountdown: Math.max(0, Number(refreshCountdown) || Number(fallback?.refreshCountdown) || 0),
    canBuy: available && !restricted && (!hasLimit || (parsedLimit.known ? parsedLimit.remainingNum > 0 : fallback?.canBuy !== false)),
    layout: DEFAULT_MALL_GOODS_LAYOUT[goodsId] || fallback?.layout || (contents.length > 1 ? 'bundle' : 'single'),
    purchaseType: 'mall',
  };
}

function buildLimitedGoods() {
  try {
    const source = JSON.parse(fs.readFileSync(LIMITED_MALL_PATH, 'utf8'));
    return source.map((entry) => {
      const goodsId = Number(entry.id) || 0;
      const contents = parseIdCountPairs(entry.items).map((content) => {
        const info = getItemInfo(content.id);
        return {
          ...content,
          name: info?.name || `物品 #${content.id}`,
          image: resolveShopItemImage(content.id),
        };
      });
      const [cost] = parseIdCountPairs(entry.price);
      const currency = getItemInfo(cost?.id);
      const limitCount = Math.max(0, Number(entry.restriction?.times) || 0);
      const restrictionType = Number(entry.restriction?.typet) || 0;
      const images = contents.map(item => item.image).filter(Boolean);

      return {
        id: String(goodsId),
        goodsId,
        name: entry.name || `商品 #${goodsId}`,
        price: cost?.count || 0,
        currencyId: cost?.id || 0,
        currencyName: currency?.name || '',
        contents,
        images,
        image: images[0] || '',
        effectDesc: contents.map(item => `${item.name} ×${item.count}`).join(' · '),
        discount: entry.discount || '',
        startTime: entry.start_time || '',
        endTime: entry.end_time || '',
        restrictionType,
        limitCount,
        limitLabel: restrictionType === 1 ? `每日限购 ${limitCount}` : `限购 ${limitCount}`,
        boughtNum: 0,
        remainingNum: limitCount,
        purchaseStateKnown: false,
        unlocked: true,
        canBuy: true,
        isSoldOut: false,
      };
    }).filter(item => item.goodsId > 0);
  } catch (e) {
    log('商城', `加载限时商城配置失败: ${e.message}`);
    return [];
  }
}

// MallGoods.limit is an embedded protobuf payload whose schema differs between
// server versions. Keep the wire parser deliberately small and collect nested
// varints so both the old and new payload shapes can be handled.
function readLimitVarints(value, depth = 0, result = []) {
  if (depth > 3 || value == null) return result;
  let bytes;
  try {
    bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  } catch (_) {
    return result;
  }
  let index = 0;
  while (index < bytes.length) {
    const keyStart = index;
    let key = 0;
    let shift = 0;
    let complete = false;
    while (index < bytes.length && shift <= 28) {
      const byte = bytes[index++];
      key |= (byte & 0x7F) << shift;
      if (!(byte & 0x80)) {
        complete = true;
        break;
      }
      shift += 7;
    }
    if (!complete) break;
    const field = key >>> 3;
    const wire = key & 7;
    if (!field) break;
    if (wire === 0) {
      let number = 0;
      shift = 0;
      complete = false;
      while (index < bytes.length && shift <= 28) {
        const byte = bytes[index++];
        number += (byte & 0x7F) * (2 ** shift);
        if (!(byte & 0x80)) {
          complete = true;
          break;
        }
        shift += 7;
      }
      if (!complete) break;
      result.push({ field, value: number, depth });
      continue;
    }
    if (wire === 2) {
      let length = 0;
      shift = 0;
      complete = false;
      while (index < bytes.length && shift <= 28) {
        const byte = bytes[index++];
        length += (byte & 0x7F) * (2 ** shift);
        if (!(byte & 0x80)) {
          complete = true;
          break;
        }
        shift += 7;
      }
      if (!complete || length < 0 || index + length > bytes.length) break;
      readLimitVarints(bytes.subarray(index, index + length), depth + 1, result);
      index += length;
      continue;
    }
    if (wire === 1) {
      index += 8;
    } else if (wire === 5) {
      index += 4;
    } else {
      // Groups are not expected in this payload; stop rather than guessing.
      break;
    }
    if (index <= keyStart || index > bytes.length) break;
  }
  return result;
}

function parseMallLimit(limitBytes, configuredLimit = 0) {
  if (limitBytes && typeof limitBytes === 'object' && !Buffer.isBuffer(limitBytes)) {
    // limit_type=0 means unlimited. A stale catalog may still carry a
    // non-zero limit_count, which must not make another account look sold out.
    if (!Object.prototype.hasOwnProperty.call(limitBytes, 'limit_type')
      || Number(limitBytes.limit_type) === 0) {
      return { known: false, boughtNum: 0, remainingNum: 0 };
    }
    const limit = Math.max(0, Number(limitBytes.limit_count ?? configuredLimit) || 0);
    const bought = Math.max(0, Number(limitBytes.bought_count) || 0);
    if (limit > 0) {
      const boughtNum = Math.min(limit, Math.floor(bought));
      return { known: true, boughtNum, remainingNum: Math.max(0, limit - boughtNum) };
    }
  }
  // A few gateway builds sent this embedded message as JSON text during
  // rollout. Accept those aliases before falling back to protobuf wire data.
  try {
    const text = Buffer.isBuffer(limitBytes) ? limitBytes.toString('utf8').trim() : String(limitBytes || '').trim();
    if (text.startsWith('{')) {
      const json = JSON.parse(text);
      const limit = Math.max(0, Number(json.limitCount ?? json.limit_count ?? configuredLimit) || 0);
      const bought = Number(json.boughtNum ?? json.bought_num ?? json.purchased ?? json.used);
      const remaining = Number(json.remainingNum ?? json.remaining ?? json.left);
      if (limit > 0 && Number.isFinite(bought)) {
        const boughtNum = Math.max(0, Math.min(limit, Math.floor(bought)));
        return { known: true, boughtNum, remainingNum: Math.max(0, limit - boughtNum) };
      }
      if (limit > 0 && Number.isFinite(remaining)) {
        const remainingNum = Math.max(0, Math.min(limit, Math.floor(remaining)));
        return { known: true, boughtNum: limit - remainingNum, remainingNum };
      }
    }
  } catch (_) {}
  const values = readLimitVarints(limitBytes);
  const configured = Math.max(0, Number(configuredLimit) || 0);
  const direct = values.filter(item => item.depth === 0);
  const field2 = direct.find(item => item.field === 2)?.value;
  const field3 = direct.find(item => item.field === 3)?.value;

  // Current MallRestriction wire format:
  // field 1 = restriction type, field 2 = purchased count, field 3 = limit.
  // Proto3 omits field 2 when the purchased count is zero.
  if (field3 != null && field3 > 0) {
    if (field2 == null || field2 <= field3) {
      const limit = Math.max(0, Math.floor(field3));
      const boughtNum = Math.max(0, Math.min(limit, Math.floor(field2 || 0)));
      return { known: true, boughtNum, remainingNum: Math.max(0, limit - boughtNum) };
    }
    // Compatibility with the previously observed reversed field order.
    const limit = Math.max(0, Math.floor(field2));
    const boughtNum = Math.max(0, Math.min(limit, Math.floor(field3)));
    return { known: true, boughtNum, remainingNum: Math.max(0, limit - boughtNum) };
  }
  if (configured > 0 && field2 != null && field2 >= 0 && field2 < configured) {
    const boughtNum = Math.floor(field2);
    return { known: true, boughtNum, remainingNum: configured - boughtNum };
  }

  const limit = configured;
  if (!values.length || limit <= 0) return { known: false, boughtNum: 0, remainingNum: limit };

  const bounded = values.filter(item => item.value >= 0 && item.value <= limit);
  // In all currently observed payloads the quota is one field and the usage
  // counter is a nearby field (usually field 3 or 4). Prefer those fields.
  const preferred = bounded
    .filter(item => item.value !== limit && (item.field === 3 || item.field === 4))
    .sort((a, b) => a.depth - b.depth || a.field - b.field);
  const fallback = bounded
    .filter(item => item.value !== limit && (item.field !== 1 || item.value > 4))
    .sort((a, b) => a.depth - b.depth || a.field - b.field);
  const bought = (preferred[0] || fallback[0])?.value;
  if (bought == null) {
    // Some payloads omit the configured quota because the client already has
    // it from the event catalog. A single non-type bounded value is then the
    // usage counter; never infer from a value equal to the quota itself.
    const inferred = bounded
      .filter(item => item.value !== limit && item.field !== 1)
      .sort((a, b) => a.depth - b.depth || a.field - b.field);
    if (inferred.length === 1) {
      const boughtNum = Math.max(0, Math.min(limit, Math.floor(inferred[0].value)));
      return { known: true, boughtNum, remainingNum: Math.max(0, limit - boughtNum) };
    }
    return { known: false, boughtNum: 0, remainingNum: limit };
  }
  const boughtNum = Math.max(0, Math.min(limit, Math.floor(bought)));
  return {
    known: true,
    boughtNum,
    remainingNum: Math.max(0, limit - boughtNum),
  };
}

function getLimitedGoods() {
  return buildLimitedGoods();
}

async function getLimitedGoodsLive() {
  const catalog = buildLimitedGoods();
  const fallbackById = new Map(catalog.map(item => [item.goodsId, item]));
  const { getMallCatalog } = require('./mall');
  for (const slotType of [5, 1]) {
    let mall;
    try {
      mall = await getMallCatalog(slotType, 0);
    } catch (_) {
      continue;
    }
    const goodsList = Array.isArray(mall.goods) ? mall.goods : [];
    const live = [];
    for (const goods of goodsList) {
      const goodsId = toNum(goods?.goods_id ?? goods?.goodsId ?? goods?.id) || 0;
      if (goodsId <= 0) continue;
      const fallback = fallbackById.get(goodsId) || null;
      const parsedLimit = parseMallLimit(goods?.purchase_limit || goods?.limit, fallback?.limitCount || 0);
      const explicitlyLimited = goods?.is_limited === true
        || parsedLimit.known
        || Number(goods?.purchase_limit?.limit_count) > 0
        || !!fallback;
      // Slot 5 is the server's dedicated limited-time catalog. Its product
      // names change by event, so the legacy name list must not hide them.
      if (slotType !== 5 && !explicitlyLimited && !isNamedLimitedActivity(goods, fallback)) continue;
      const mapped = mapServerMallGood(goods, fallback, mall.refreshCountdown);
      if (mapped) {
        if (slotType === 5) mapped.isLimited = true;
        live.push(mapped);
      }
    }
    if (live.length) return live;
  }
  return [];
}

async function getDecorationGoods() {
  await waitForSessionReady();
  const candidateShops = [4, 5, 6, 10];
  for (const sid of candidateShops) {
    try {
      const body = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({
        shop_id: toLong(sid),
      })).finish();
      const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopInfo', body, 20000, { skipGlobalReconnect: true });
      const reply = types.ShopInfoReply.decode(replyBody);
      const raw = Array.isArray(reply.goods_list) ? reply.goods_list : [];
      if (raw.length > 0) {
        return raw.map(g => {
          const itemId = toNum(g.item_id) || 0;
          const itemInfo = getItemInfo(itemId);
          const itemIdNum = Number(itemId);
          const imagePath = resolveDecorationImage(itemIdNum, g.name || itemInfo?.name || '');
          return {
            id: String(toNum(g.id) || ''),
            itemId,
            name: g.name || itemInfo?.name || '',
            price: toNum(g.price) || 0,
            isGoldenBean: true,
            canBuy: (toNum(g.price) || 0) > 0 && g.owned !== true,
            unlocked: !!g.unlocked,
            owned: g.owned === true,
            effectDesc: itemInfo?.description || itemInfo?.desc || '',
            image: imagePath,
          };
        });
      }
    } catch (e) {}
  }
  return getStaticDecorationGoods();
}

function getStaticDecorationGoods() {
  try {
    const raw = fs.readFileSync(path.join(BASE_DIR, 'gameConfig', 'ItemInfo.json'), 'utf-8');
    const items = JSON.parse(raw);
    const decoItems = items.filter(i => i.type === 10);
    const DECO_PRICES = { 2101: 299, 2102: 299, 2103: 299 };
    const result = decoItems.map(i => {
      const itemId = i.id ?? i.itemId ?? 0;
      const price = DECO_PRICES[Number(itemId)] || 0;
      const itemIdNum = Number(itemId);
      const imagePath = resolveDecorationImage(itemIdNum, i.name || '');
      return {
        id: String(itemId), itemId: itemIdNum, name: i.name || '', price,
        isGoldenBean: true, canBuy: price > 0, unlocked: true,
        effectDesc: i.description || i.desc || '', desc: i.desc || '', image: imagePath,
      };
    });
    return result.filter(i => i.price > 0);
  } catch (e) {
    log('商城', `获取装饰失败: ${e.message}`);
    return [];
  }
}

async function getMallGoods(slotType = 1) {
  const { getMallCatalog } = require('./mall');
  const candidateSlots = Number(slotType) === 4 ? [4] : [1, 2, 0, 3, 4];
  for (const slotType of candidateSlots) {
    try {
      const mall = await getMallCatalog(slotType, slotType === 4 ? 1 : 0);
      const raw = mall.goods;
      // log('商城', `道具 MallService(slot=${slotType}) -> ${raw.length} items`);
      if (raw.length > 0) {
        const items = [];
        for (const g of raw) {
          try {
            if (isNamedLimitedActivity(g)) continue;
            const mapped = mapServerMallGood(g, null, mall.refreshCountdown);
            if (mapped) items.push(mapped);
          } catch (_) {}
        }
        return items;
      }
    } catch (e) {
      // log('商城', `道具 MallService(slot=${slotType}) 失败: ${e.message?.slice(0,80)}`);
    }
  }
  return [];
}

function parseDecoPrice(priceField) {
  if (priceField == null) return 0;
  if (typeof priceField === 'number') return Math.max(0, Math.floor(priceField));
  if (priceField && typeof priceField === 'object' && !Buffer.isBuffer(priceField)) {
    return Math.max(0, Math.floor(Number(priceField.count) || 0));
  }
  try {
    const buf = Buffer.isBuffer(priceField) ? priceField : Buffer.from(priceField || []);
    if (!buf.length) return 0;
    let idx = 0;
    while (idx < buf.length) {
      const key = buf[idx++];
      const field = key >> 3;
      const wire = key & 0x07;
      if (wire !== 0) break;
      let val = 0; let shift = 0;
      while (idx < buf.length) {
        const b = buf[idx++];
        val |= (b & 0x7F) << shift;
        if ((b & 0x80) === 0) break;
        shift += 7;
      }
      if (field === 2) return val;
    }
  } catch (_) {}
  return 0;
}

async function getShopGoods(type) {
  try {
    if (type === 'seed') return await getSeedGoods();
    if (type === 'pet') return await getPetGoods();
    if (type === 'decoration') return await getDecorationGoods();
    if (type === 'mall') return await getMallGoods();
    if (type === 'svip') {
      const goods = await getMallGoods(4);
      let membershipStatus;
      try {
        const { getQQVipRewardsStatus } = require('./qqvip');
        membershipStatus = await getQQVipRewardsStatus();
      } catch (error) {
        return goods.map(item => ({
          ...item,
          membershipStatusKnown: false,
          membershipRequired: false,
          canBuy: false,
          unavailableReason: `无法确认 SVIP 资格：${error.message || '会员状态查询失败'}`,
        }));
      }
      const isMember = membershipStatus?.is_qq_vip === true;
      return goods.map(item => ({
        ...item,
        membershipStatusKnown: true,
        membershipRequired: !isMember,
        canBuy: isMember && item.canBuy !== false,
        unavailableReason: isMember ? item.unavailableReason : '需要开通 QQ 会员 / SVIP',
      }));
    }
    if (type === 'limited') return await getLimitedGoodsLive();
  } catch (e) {
    const msg = e.message || '';
    if (!msg.includes('连接未打开') && !msg.includes('账号未运行')) {
      log('商城', `获取${type}失败: ${msg}`);
    }
  }
  return [];
}

async function getSeedGoods() {
  await waitForSessionReady();
  if (!types.ShopInfoRequest || !types.ShopInfoReply) return [];
  const body = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({
    shop_id: toLong(2),
  })).finish();
  const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopInfo', body, 20000, { skipGlobalReconnect: true });
  const reply = types.ShopInfoReply.decode(replyBody);
  const raw = Array.isArray(reply.goods_list) ? reply.goods_list : [];
  return raw.map(g => {
    const itemId = toNum(g.item_id) || 0;
    const plant = getPlantInfo(itemId);
    const seasons = plant ? toNum(plant.seasons) || 1 : 1;
    const expPerSeason = plant ? toNum(plant.exp) || 0 : 0;
    const landLevelNeed = plant ? toNum(plant.land_level_need) || 0 : 0;
    const fruitCount = plant && plant.fruit ? toNum(plant.fruit.count) || 0 : 0;
    const price = toNum(g.price) || 0;
    const incomePerSeason = fruitCount > 0 ? Math.round(fruitCount * price / 50) : 0;
    return {
      id: String(toNum(g.id) || ''),
      itemId,
      name: plant ? plant.name : `种子#${itemId}`,
      itemCount: toNum(g.item_count) || 1,
      price,
      currencyId: 1001,
      unlocked: !!g.unlocked,
      owned: g.owned === true,
      limitCount: toNum(g.limit_count) || 0,
      boughtNum: toNum(g.bought_num) || 0,
      seedLevel: landLevelNeed,
      expPerSeason,
      seasons,
      incomePerSeason,
      isSoldOut: false,
      requiredLevel: getRequiredLevel(g.conds),
      image: resolveShopItemImage(itemId),
    };
  });
}

let _itemInfoMap = null;
function getItemInfo(itemId) {
  const id = Number(itemId) || 0;
  if (id <= 0) return null;
  try {
    const configured = getItemById(id);
    if (configured) return configured;
  } catch (_) {}
  if (!_itemInfoMap) {
    _itemInfoMap = new Map();
    try {
      const raw = fs.readFileSync(path.join(BASE_DIR, 'gameConfig', 'ItemInfo.json'), 'utf-8');
      const items = JSON.parse(raw);
      for (const item of Array.isArray(items) ? items : []) {
        const itemIdValue = Number(item?.id ?? item?.itemId ?? 0) || 0;
        if (itemIdValue > 0) _itemInfoMap.set(itemIdValue, item);
      }
    } catch (_) {}
  }
  return _itemInfoMap.get(id) || null;
}

async function getPetGoods() {
  await waitForSessionReady();
  if (!types.ShopInfoRequest || !types.ShopInfoReply) return [];
  try {
    const body = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({
      shop_id: toLong(3),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopInfo', body, 20000, { skipGlobalReconnect: true });
    const reply = types.ShopInfoReply.decode(replyBody);
    const raw = Array.isArray(reply.goods_list) ? reply.goods_list : [];
    const legacyGoods = raw.map(g => {
      const itemId = toNum(g.item_id) || 0;
      const itemInfo = getItemInfo(itemId);
      return {
        id: String(toNum(g.id) || ''),
        purchaseType: 'shop',
        itemId,
        name: g.name || itemInfo?.name || '',
        price: toNum(g.price) || 0,
        isGoldenBean: [90011].includes(itemId),
        unlocked: !!g.unlocked,
        owned: g.owned === true,
        limitCount: toNum(g.limit_count) || 0,
        boughtNum: toNum(g.bought_num) || 0,
        isSoldOut: false,
        requiredLevel: getRequiredLevel(g.conds),
        desc: itemInfo?.desc || '',
        image: resolveShopItemImage(itemId),
      };
    });
    if (legacyGoods.length) return legacyGoods;
  } catch (_) {}

  // Newer servers moved pet food out of ShopInfo(3) and expose it through the
  // V2 mall catalog as a dog-food gift pack (goods 1006 and related IDs).
  // Keep the legacy endpoint above for older accounts, then adapt the live V2
  // item into the existing pet-shop card shape.
  try {
    const { getMallCatalog } = require('./mall');
    for (const slotType of [1, 2, 0, 3, 4]) {
      const mall = await getMallCatalog(slotType, slotType === 4 ? 1 : 0);
      const petGoods = (Array.isArray(mall.goods) ? mall.goods : [])
        .filter(isPetMallGood)
        .map(goods => mapServerMallGood(goods, null, mall.refreshCountdown))
        .filter(Boolean);
      if (petGoods.length) return petGoods;
    }
  } catch (e) {
    log('商城', `读取宠物商城失败: ${e.message}`);
  }
  return buildFallbackPetGoods();
}

function getRequiredLevel(conds) {
  if (!conds || !Array.isArray(conds)) return 0;
  for (const c of conds) {
    if (toNum(c.type) === 1) return toNum(c.param) || 0;
  }
  return 0;
}

async function buyShopGoods(goodsId, count = 1) {
  return withPurchaseLock(async () => {
   try {
    const targetGoodsId = Number(goodsId) || 0;
    const buyCount = Math.max(1, Math.floor(Number(count) || 1));
    if (targetGoodsId <= 0) return { ok: false, error: '商品参数无效' };
    await waitForSessionReady();

    // 下单前重新读取所属商店，确认解锁、限购、价格和实时余额。
    let liveGoods = null;
    let liveShopId = 0;
    for (const shopId of [2, 3, 4, 5, 6, 10]) {
      try {
        const infoBody = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({ shop_id: toLong(shopId) })).finish();
        const { body: infoReplyBody } = await sendMsgAsync(
          'gamepb.shoppb.ShopService', 'ShopInfo', infoBody, 20000, { skipGlobalReconnect: true },
        );
        const info = types.ShopInfoReply.decode(infoReplyBody);
        liveGoods = (info.goods_list || []).find(good => toNum(good && good.id) === targetGoodsId) || null;
        if (liveGoods) {
          liveShopId = shopId;
          break;
        }
      } catch (_) {}
    }
    if (!liveGoods) return { ok: false, error: '商品已下架或当前不可购买' };
    if (liveGoods.unlocked === false) return { ok: false, error: '商品尚未解锁' };
    const limit = Math.max(0, toNum(liveGoods.limit_count));
    const bought = Math.max(0, toNum(liveGoods.bought_num));
    if (limit > 0 && bought + buyCount > limit) return { ok: false, error: '商品限购次数不足' };
    const price = Math.max(0, toNum(liveGoods.price));
    const state = getUserState() || {};
    const balance = liveShopId === 2 ? Math.max(0, toNum(state.gold)) : Math.max(0, toNum(state.goldBean));
    if (price > 0 && balance < price * buyCount) {
      return { ok: false, error: liveShopId === 2 ? '金币不足' : '金豆豆不足' };
    }
    const body = types.BuyGoodsRequest.encode(types.BuyGoodsRequest.create({
      goods_id: toLong(targetGoodsId),
      num: toLong(buyCount),
      price: toLong(price),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'BuyGoods', body, undefined, {
      idempotencyKey: `shop:BuyGoods:${toNum(getUserState()?.gid)}:${targetGoodsId}:${buyCount}:${price}`,
      idempotencyTtlMs: 10000,
    });
    const reply = types.BuyGoodsReply.decode(replyBody);
    let purchaseConfirmation = { confirmed: false, checkedAt: Date.now(), remaining: null };
    try {
      const verifyBody = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({ shop_id: toLong(liveShopId) })).finish();
      const { body: verifyReplyBody } = await sendMsgAsync(
        'gamepb.shoppb.ShopService', 'ShopInfo', verifyBody, 20000, { skipGlobalReconnect: true },
      );
      const verifyInfo = types.ShopInfoReply.decode(verifyReplyBody);
      const after = (verifyInfo.goods_list || []).find(good => toNum(good && good.id) === targetGoodsId);
      const remaining = after && Number(toNum(after.limit_count)) > 0
        ? Math.max(0, toNum(after.limit_count) - toNum(after.bought_num))
        : null;
      purchaseConfirmation = {
        confirmed: !after || toNum(after.bought_num) >= bought + buyCount,
        checkedAt: Date.now(),
        remaining,
      };
    } catch (error) {
      purchaseConfirmation.error = String(error && error.message || error);
    }
    return { ok: true, data: reply, purchaseConfirmation };
  } catch (e) {
    return { ok: false, error: e.message };
  }
  });
}

async function buyMallGoods(goodsId, count = 1, expectedPrice = null, slotType = 0) {
  try {
    if (Number(slotType) === 4) {
      const { getQQVipRewardsStatus } = require('./qqvip');
      const membershipStatus = await getQQVipRewardsStatus();
      if (membershipStatus?.is_qq_vip !== true) {
        return { ok: false, error: '需要开通 QQ 会员 / SVIP' };
      }
    }
    const { purchaseMallGoods } = require('./mall');
    const reply = await purchaseMallGoods(goodsId, count, slotType, expectedPrice);
    return { ok: true, data: reply };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = {
  getShopGoods,
  buyShopGoods,
  buyMallGoods,
  getDecorationGoods,
  getLimitedGoods,
  getLimitedGoodsLive,
  _test: {
    buildLimitedGoods,
    parseMallLimit,
    readLimitVarints,
    parseLegacyItemBytes,
    parseMallPriceInfo,
    isNamedLimitedActivity,
    isPetMallGood,
    buildFallbackPetGoods,
    mapServerMallGood,
  },
  resolveDecorationImage,
  resolveShopItemImage,
};
