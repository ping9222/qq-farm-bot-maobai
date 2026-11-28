'use strict';

const { sendMsgAsync } = require('../utils/network');
const { types, waitForProtoReady } = require('../utils/proto');
const { toLong, toNum, logWarn } = require('../utils/utils');
const {
  getCategorizedSeedImageById,
  getPlantName,
  getFruitName,
  getPlantByFruitId,
  getSeedImageBySeedId,
  getItemImageById,
  getItemById,
} = require('../config/gameConfig');

function resolveCareerItemName(typeId) {
  const itemInfo = getItemById(typeId);
  return (itemInfo && itemInfo.name)
    || getFruitName(typeId)
    || getPlantName(typeId)
    || `作物${typeId}`;
}

function resolveCareerItemImage(typeId) {
  // 突变果实优先按物品 ID 取图，避免回退到普通种子幼苗图。
  const category = typeId >= 100000 ? 'mutant' : 'crop';
  let image = getCategorizedSeedImageById(typeId, category) || '';
  if (typeId >= 100000) image = getItemImageById(typeId) || image;
  if (image) return image;

  const plantInfo = getPlantByFruitId(typeId);
  const seedId = plantInfo ? toNum(plantInfo.seed_id) : 0;
  if (seedId > 0) image = getSeedImageBySeedId(seedId) || '';
  if (image) return image;

  // 部分服务器果实 ID 在 illustrated_seed_map 中通过 40000 偏移关联种子。
  try {
    const { getIllustratedSeedMap } = require('../config/gameConfig');
    const seedMap = typeof getIllustratedSeedMap === 'function' ? getIllustratedSeedMap() || {} : {};
    const entry = seedMap[String(typeId)] || seedMap[String(40000 + (typeId % 10000))];
    if (entry && entry.seedId) image = getSeedImageBySeedId(entry.seedId) || '';
  } catch (_) {
    // 图标缺失不应影响生涯数据读取。
  }
  return image || getItemImageById(typeId) || '';
}

function mapCareerEntries(items) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      const typeId = toNum(item && (item.fruit_id ?? item.fruitId));
      const count = toNum(item && (item.harvest_count ?? item.harvestCount));
      if (!typeId) return null;
      return {
        typeId,
        count,
        name: resolveCareerItemName(typeId),
        image: resolveCareerItemImage(typeId),
      };
    })
    .filter(Boolean);
}

function mapRanchCareerInfo(ranch) {
  if (!ranch || typeof ranch !== 'object') return null;
  return {
    entries: (Array.isArray(ranch.harvest_items ?? ranch.harvestItems) ? ranch.harvest_items ?? ranch.harvestItems : [])
      .map((item) => {
        const typeId = toNum(item && (item.item_id ?? item.itemId));
        const count = toNum(item && (item.harvest_count ?? item.harvestCount));
        if (!typeId) return null;
        return { typeId, count, name: resolveCareerItemName(typeId), image: resolveCareerItemImage(typeId) };
      })
      .filter(Boolean),
    totalHarvest: toNum(ranch.total_harvest_count ?? ranch.totalHarvestCount),
    totalMature: toNum(ranch.total_mature_count ?? ranch.totalMatureCount),
    totalSteal: toNum(ranch.total_steal_count ?? ranch.totalStealCount),
    level: toNum(ranch.level),
    exp: toNum(ranch.exp),
  };
}

/**
 * 使用 CareerInfoGet 正式协议读取指定 GID 的生涯数据。
 * 与手动扫描字节不同，这里显式发送 gid，并保留 int64 到 Number 的转换。
 */
async function getCareerInfo(gid) {
  await waitForProtoReady();
  const numericGid = toNum(gid);
  if (!numericGid) throw new Error('缺少有效的角色 GID');
  if (!types.CareerInfoGetRequest || !types.CareerInfoGetReply) {
    throw new Error('生涯协议尚未加载');
  }

  const requestBody = types.CareerInfoGetRequest.encode(types.CareerInfoGetRequest.create({
    gid: toLong(numericGid),
  })).finish();
  const { body: replyBody } = await sendMsgAsync(
    'gamepb.careerpb.CareerService',
    'CareerInfoGet',
    requestBody,
  );
  const reply = types.CareerInfoGetReply.toObject(
    types.CareerInfoGetReply.decode(replyBody),
    { longs: Number, defaults: true },
  );

  const totalHarvest = toNum(reply.total_harvest_count ?? reply.totalHarvestCount);
  const totalSteal = toNum(reply.total_steal_count ?? reply.totalStealCount);
  const level = toNum(reply.level);
  const result = {
    gid: toNum(reply.gid) || numericGid,
    entries: mapCareerEntries(reply.harvest_items ?? reply.harvestItems),
    totalHarvest,
    totalSteal,
    level,
    exp: toNum(reply.exp),
    name: String(reply.name || ''),
    avatar: String(reply.avatar_url ?? reply.avatarUrl ?? ''),
    openId: String(reply.open_id ?? reply.openId ?? ''),
    platform: toNum(reply.platform),
    ranch: mapRanchCareerInfo(reply.ranch),
  };

  // 兼容旧版前端/日志字段；新页面应使用 totalHarvest/totalSteal。
  result.total = result.totalHarvest;
  result.steal = result.totalSteal;
  return result;
}

async function getCareerInfoOrNull(gid, propagateErrors = false) {
  try {
    return await getCareerInfo(gid);
  } catch (error) {
    if (propagateErrors) throw error;
    logWarn('生涯', `查询失败: ${error && error.message ? error.message : error}`);
    return null;
  }
}

module.exports = { getCareerInfo, getCareerInfoOrNull, mapRanchCareerInfo };
