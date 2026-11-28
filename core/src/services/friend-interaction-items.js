'use strict';

// 活动土地道具单独走这里，避免修改 warehouse.js 的通用 UseItem 规则。
const { sendMsgAsync, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { getBag, getBagItems } = require('./warehouse');
const { enterFriendFarm, leaveFriendFarm } = require('./friend');

const FRIEND_LAND_ITEM_IDS = new Set([5004, 301101, 301102, 301103]);
const FRIEND_FARM_ITEM_IDS = new Set([5005]);
const SELF_LAND_ITEM_IDS = new Set([5003, 301103]);
const MAX_LANDS = 48;

function normalizeItemId(value) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('无效的互动道具编号');
    return id;
}

function normalizeLandIds(value) {
    const values = Array.isArray(value) ? value : [value];
    const ids = [...new Set(values.map(item => Number(item)).filter(Number.isSafeInteger).filter(item => item > 0))];
    if (!ids.length) throw new Error('至少选择一块地');
    if (ids.length > MAX_LANDS) throw new Error(`单次最多选择 ${MAX_LANDS} 块地`);
    return ids.sort((a, b) => a - b);
}

function getMetadata(itemId) {
    const info = getItemById(itemId) || {};
    return {
        id: String(itemId),
        itemId: String(itemId),
        name: String(info.name || `互动道具 ${itemId}`),
        image: getItemImageById(itemId) || '',
        description: String(info.desc || info.effectDesc || ''),
        interactionType: String(info.interaction_type || ''),
        targetKind: FRIEND_FARM_ITEM_IDS.has(itemId) ? 'farm' : 'land',
        serverValidationRequired: true,
        confirmationRequired: true,
    };
}

async function inventory(predicate) {
    const items = getBagItems(await getBag()) || [];
    const byId = new Map();
    for (const stack of items) {
        const itemId = toNum(stack && (stack.id ?? stack.item_id));
        const count = Math.max(0, toNum(stack && stack.count));
        const uid = toNum(stack && stack.uid);
        const locked = stack && (stack.locked === true || stack.is_locked === true || stack.isLocked === true);
        if (!itemId || count <= 0 || !uid || locked || !predicate(itemId)) continue;
        const entry = byId.get(itemId) || { ...getMetadata(itemId), count: 0, stacks: [] };
        entry.count += count;
        entry.stacks.push({ uid, count, raw: stack });
        byId.set(itemId, entry);
    }
    return [...byId.values()].sort((a, b) => b.count - a.count || Number(a.itemId) - Number(b.itemId));
}

async function getFriendInteractionItems() {
    const items = await inventory(id => FRIEND_LAND_ITEM_IDS.has(id) || FRIEND_FARM_ITEM_IDS.has(id));
    return {
        items,
        count: items.length,
        serverValidationRequired: true,
        confirmationRequired: true,
        message: items.length ? '请选择好友农场或土地使用' : '背包中暂无可用于好友农场的特殊互动道具',
    };
}

async function getSelfInteractionItems() {
    const items = await inventory(id => SELF_LAND_ITEM_IDS.has(id));
    return {
        items,
        count: items.length,
        serverValidationRequired: true,
        confirmationRequired: true,
        message: items.length ? '请选择自己农场中符合条件的土地使用' : '背包中暂无可对自己农场使用的特殊互动道具',
    };
}

async function useRequest(itemId, stack, hostGid, landIds = []) {
    const request = types.UseRequest.create({
        item: { id: toLong(itemId), count: toLong(1), uid: toLong(stack.uid) },
        target: {
            host_gid: toLong(hostGid || 0),
            land_ids: landIds.map(id => toLong(id)),
            use_config_id: toLong(0),
        },
    });
    const body = types.UseRequest.encode(request).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.itempb.ItemService', 'Use', body, 20000, {
        idempotencyKey: `interaction:Use:${itemId}:${stack.uid}:${hostGid || 0}:${landIds.join(',')}`,
        idempotencyTtlMs: 8000,
    });
    return types.UseReply.decode(replyBody);
}

function stackFor(items, itemId) {
    const row = items.find(item => Number(item.itemId) === itemId);
    return row && row.stacks && row.stacks.find(stack => stack.count > 0);
}

async function useBatch(itemIdInput, landIdsInput, hostGid = 0, friendMode = false) {
    const itemId = normalizeItemId(itemIdInput);
    const landIds = normalizeLandIds(landIdsInput);
    const allowed = friendMode ? FRIEND_LAND_ITEM_IDS : SELF_LAND_ITEM_IDS;
    if (!allowed.has(itemId)) throw new Error('该互动道具不允许用于此农场');

    const rows = await inventory(id => id === itemId);
    const stack = stackFor(rows, itemId);
    if (!stack) throw new Error('背包中没有可用的未锁定道具');

    let entered = false;
    const results = [];
    try {
        if (friendMode) {
            await enterFriendFarm(hostGid, { source: 'interaction-item' });
            entered = true;
        }
        for (const landId of landIds) {
            try {
                const reply = await useRequest(itemId, stack, hostGid, [landId]);
                results.push({ landId, ok: true, reply });
                stack.count -= 1;
                if (stack.count <= 0) break;
            } catch (error) {
                results.push({ landId, ok: false, error: String(error && error.message || error) });
            }
        }
    } finally {
        if (entered) {
            try { await leaveFriendFarm(hostGid, { source: 'interaction-item' }); } catch {}
        }
    }
    return {
        itemId: String(itemId),
        hostGid: String(hostGid || getUserState()?.gid || 0),
        requested: landIds.length,
        succeeded: results.filter(item => item.ok).length,
        failed: results.filter(item => !item.ok).length,
        results,
        inventoryRefreshRequired: true,
    };
}

async function useFriendInteractionItemBatch(friendGid, itemId, landIds) {
    const gid = Number(friendGid);
    if (!Number.isSafeInteger(gid) || gid <= 0) throw new Error('无效的好友 GID');
    return useBatch(itemId, landIds, gid, true);
}

async function useSelfInteractionItemBatch(itemId, landIds) {
    return useBatch(itemId, landIds, Number(getUserState()?.gid) || 0, false);
}

async function useFriendFarmInteractionItem(friendGid, itemId) {
    const gid = Number(friendGid);
    const id = normalizeItemId(itemId);
    if (!Number.isSafeInteger(gid) || gid <= 0) throw new Error('无效的好友 GID');
    if (!FRIEND_FARM_ITEM_IDS.has(id)) throw new Error('该互动道具不允许用于好友农场');
    const rows = await inventory(candidate => candidate === id);
    const stack = stackFor(rows, id);
    if (!stack) throw new Error('背包中没有可用的未锁定道具');
    let entered = false;
    try {
        await enterFriendFarm(gid, { source: 'interaction-item-farm' });
        entered = true;
        const reply = await useRequest(id, stack, gid, []);
        return { itemId: String(id), hostGid: String(gid), ok: true, reply, inventoryRefreshRequired: true };
    } finally {
        if (entered) {
            try { await leaveFriendFarm(gid, { source: 'interaction-item-farm' }); } catch {}
        }
    }
}

module.exports = {
    getFriendInteractionItems,
    getSelfInteractionItems,
    useFriendInteractionItemBatch,
    useSelfInteractionItemBatch,
    useFriendFarmInteractionItem,
    _test: { normalizeLandIds, normalizeItemId, FRIEND_LAND_ITEM_IDS, SELF_LAND_ITEM_IDS },
};
