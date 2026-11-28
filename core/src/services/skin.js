/**
 * 装扮系统服务
 */

const path = require('path');
const fs = require('fs');
const { getDataFile, getResourcePath } = require('../config/runtime-paths');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { log } = require('../utils/utils');
const { getSkinSlotFromId, resolveSkinImage } = require('../utils/appearance-assets');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');

const SKIN_SLOTS = [
  { id: 1, name: '小屋' },
  { id: 2, name: '木牌' },
  { id: 3, name: '栅栏' },
  { id: 4, name: '盆栽' },
  { id: 5, name: '狗窝' },
  { id: 6, name: '仓库' },
  { id: 7, name: '道路' },
  { id: 8, name: '围栏' },
];

function parseOwnedSkinSnapshot(pairs) {
  const list = Array.isArray(pairs) ? pairs : [];
  return {
    loaded: list.length > 0,
    // SkinsOwned returns only owned Pair entries. Pair.owned is not an
    // ownership flag in this protocol; the second field is the slot/value.
    ownedIds: list.map(item => Number(item?.id)).filter(id => id > 0),
  };
}

function getSkinDataPath(accountId) {
  const suffix = accountId ? `-${accountId}` : '';
  return getDataFile(`skin-data${suffix}.json`);
}

function loadSkinData(accountId) {
  try {
    const filePath = getSkinDataPath(accountId);
    return readJsonFile(filePath, () => ({ owned: [], equipped: [] }));
  } catch (e) {}
  return { owned: [], equipped: [] };
}

function saveSkinData(accountId, data) {
  try {
    const filePath = getSkinDataPath(accountId);
    const existing = readJsonFile(filePath, () => ({}));
    const next = { ...existing, ...data };
    writeJsonFileAtomic(filePath, next);
  } catch (e) {}
}

function buildSkinListFromConfig() {
  const configPath = path.join(getResourcePath('gameConfig'), 'ItemInfo.json');
  const imageDir = path.join(getResourcePath('gameConfig'), 'seed_images_named', 'seed_images');
  if (!fs.existsSync(configPath)) return [];
  try {
    const items = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return items.filter(i => i.type === 18).map(item => {
      const slot = getSkinSlotFromId(item.id);
      const image = resolveSkinImage(item, imageDir);
      return { id: item.id, name: item.name || '', desc: item.desc || '', image, slot, owned: false, equipped: false };
    });
  } catch (e) { return []; }
}

async function getSkinList(accountId, ownedSkinIdsFromServer) {
  try {
    const allSkins = buildSkinListFromConfig();
    const existingIds = new Set(allSkins.map(s => s.id));
    const skinData = loadSkinData(accountId);
    const ownedFromServer = Array.isArray(ownedSkinIdsFromServer)
      ? ownedSkinIdsFromServer.map(Number).filter(id => id > 0)
      : [];
    const defaultSkinIds = [
      201001, 202001, 203001, 204001, 205001, 206001, 207001, 208001,
    ];
    const localOwned = (skinData.owned || []).map(Number).filter(id => id > 0);
    const equippedSkinIds = (skinData.equipped || [])
      .map(item => Number(item?.skinId))
      .filter(id => id > 0);
    const mergedOwned = new Set([...localOwned, ...ownedFromServer, ...equippedSkinIds, ...defaultSkinIds]);
    // 补充游戏服有但配置里没有的装扮 & 显示已知未解锁装扮
    const skinNameMap = {
      205004: { name: '枕水听荷狗屋', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      205005: { name: '绿荫闲庭狗屋', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      206004: { name: '枕水听荷仓库', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      206005: { name: '绿荫闲庭仓库', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      207005: { name: '枕水听荷街道', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      207006: { name: '绿荫闲庭街道', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      208001: { name: '默认围栏', desc: '默认装扮' },
      208002: { name: '哈哈南瓜围栏', desc: '【南瓜乐翻天】活动限定装扮，可在【装扮】功能中进行装备。' },
      208003: { name: '嘻嘻南瓜围栏', desc: '【南瓜乐翻天】活动限定装扮，可在【装扮】功能中进行装备。' },
      208004: { name: '晴空庄园围栏', desc: '开通SVIP获取' },
      208005: { name: '枕水听荷围栏', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      208006: { name: '绿荫闲庭围栏', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      201005: { name: '枕水听荷小屋', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      201006: { name: '绿荫闲庭小屋', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      202004: { name: '枕水听荷木牌', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      202005: { name: '绿荫闲庭木牌', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      203005: { name: '枕水听荷栅栏', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      203006: { name: '绿荫闲庭栅栏', desc: '【荷风十里蝉初鸣】活动限定装扮，可在【装扮】功能中进行装备。' },
      204004: { name: '月华宝荷', desc: '活动期间收获，可以获得游记积分；出售可以获得金币。' },
      204005: { name: '黄金·月华宝荷', desc: '活动期间收获，可以获得游记积分；出售可以获得金豆豆。' },
      201004: { name: '晴空庄园小屋', desc: '开通SVIP获取' },
      202003: { name: '晴空庄园木牌', desc: '开通SVIP获取' },
      203004: { name: '晴空庄园栅栏', desc: '开通SVIP获取' },
      205003: { name: '晴空庄园狗屋', desc: '开通SVIP获取' },
      206003: { name: '晴空庄园仓库', desc: '开通SVIP获取' },
      207004: { name: '晴空庄园街道', desc: '开通SVIP获取' },
    };
    const knownSkinIds = [...Object.keys(skinNameMap).map(Number), ...ownedFromServer];
    for (const sid of new Set(knownSkinIds)) {
      if (!existingIds.has(sid)) {
        const owned = ownedFromServer.includes(sid);
        const meta = skinNameMap[sid] || {};
        const name = meta.name || `装扮${sid}`;
        const desc = meta.desc || '';
        const image = resolveSkinImage({ id: sid }, path.join(getResourcePath('gameConfig'), 'seed_images_named', 'seed_images'));
        allSkins.push({
          id: sid, name, desc,
          image,
          slot: Math.floor(sid / 1000) % 10,
          owned, equipped: false,
        });
        existingIds.add(sid);
      }
    }
    const equippedMap = {};
    (skinData.equipped || []).forEach(e => {
      equippedMap[e.slot] = e.skinId;
    });
    const skins = allSkins.map(s => ({ ...s, owned: mergedOwned.has(s.id), equipped: equippedMap[s.slot] === s.id }));
    const equippedList = (skinData.equipped || []).map(e => ({ slot: e.slot, skinId: e.skinId }));
    return { ok: true, data: { skins, owned: Array.from(mergedOwned), equipped: equippedList } };
  } catch (e) { return { ok: false, error: e.message }; }
}

async function tryEquipViaGameServer(skinId, slot) {
  try {
    const body = types.EquipSkinRequest.encode(types.EquipSkinRequest.create({ skin_id: skinId, slot })).finish();
    const reply = types.EquipSkinReply.decode((await sendMsgAsync('gamepb.skinpb.SkinService', 'Equip', Buffer.from(body), 5000)).body);
    return reply.code === 0 || reply.success;
  } catch (e) { return false; }
}

async function equipSkin(accountId, skinId, slot) {
  try {
    const allSkins = buildSkinListFromConfig();
    let skin = allSkins.find(s => s.id === skinId);
    if (!skin) {
      // 检查补充的装扮名称映射
      const nameMap = {
        201004: '晴空庄园小屋', 201005: '枕水听荷小屋', 201006: '绿荫闲庭小屋',
        202003: '晴空庄园木牌',
        202004: '枕水听荷木牌', 202005: '绿荫闲庭木牌',
        203004: '晴空庄园栅栏',
        203005: '枕水听荷栅栏', 203006: '绿荫闲庭栅栏',
        204004: '月华宝荷', 204005: '黄金·月华宝荷',
        205003: '晴空庄园狗屋',
        205004: '枕水听荷狗屋', 205005: '绿荫闲庭狗屋',
        206003: '晴空庄园仓库',
        206004: '枕水听荷仓库', 206005: '绿荫闲庭仓库',
        207004: '晴空庄园街道',
        207005: '枕水听荷街道', 207006: '绿荫闲庭街道',
        208001: '默认围栏', 208002: '哈哈南瓜围栏', 208003: '嘻嘻南瓜围栏',
        208004: '晴空庄园围栏',
        208005: '枕水听荷围栏', 208006: '绿荫闲庭围栏',
      };
      if (nameMap[skinId]) {
        skin = { id: skinId, name: nameMap[skinId], slot: Math.floor(skinId / 1000) % 10 };
      }
    }
    if (!skin) return { ok: false, error: '装扮不存在' };
    const skinData = loadSkinData(accountId) || { owned: [], equipped: [] };

    const isDefault = String(skinId).endsWith('001');
    const { getWs } = require('../utils/network');
    const ws = getWs();
    if (ws && ws.readyState === 1) {
      await tryEquipViaGameServer(isDefault ? 0 : skinId, slot);
    }
    skinData.equipped = (skinData.equipped || []).filter(e => e.slot !== slot);
    skinData.equipped.push({ slot, skinId });
    saveSkinData(accountId, skinData);
    return { ok: true, data: { success: true } };
  } catch (e) { return { ok: false, error: e.message }; }
}

module.exports = {
  parseOwnedSkinSnapshot,
  getSkinList,
  equipSkin,
  saveSkinData,
  loadSkinData,
  buildSkinListFromConfig,
};
