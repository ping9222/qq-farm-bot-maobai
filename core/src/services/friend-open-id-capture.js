'use strict';

const protobuf = require('protobufjs');
const { getResourcePath } = require('../config/runtime-paths');

let protoRootPromise = null;

function normalizeOpenId(value) {
    const openId = String(value || '').trim();
    if (!openId || openId.length > 256) return '';
    return openId;
}

function normalizeOpenIds(values) {
    const result = [];
    const seen = new Set();
    for (const value of (Array.isArray(values) ? values : [])) {
        const openId = normalizeOpenId(value);
        if (!openId || seen.has(openId)) continue;
        seen.add(openId);
        result.push(openId);
    }
    return result;
}

function extractOpenIdsFromSyncAllText(text) {
    const values = [];
    const pattern = /(?:https?:\/\/)?thirdqq\.qlogo\.cn\/qqapp\/\d+\/([A-Fa-f0-9]{32})\/(?:100|1000)(?!\d)/g;
    let match;
    while ((match = pattern.exec(String(text || ''))) !== null) {
        values.push(match[1].toUpperCase());
    }
    return normalizeOpenIds(values);
}

async function getProtoRoot() {
    if (!protoRootPromise) {
        protoRootPromise = protobuf.load([
            getResourcePath('proto', 'game.proto'),
            getResourcePath('proto', 'friendpb.proto'),
        ]);
    }
    return protoRootPromise;
}

function recordIdentity(record) {
    if (!record || typeof record !== 'object') return null;
    const gid = Number(record.gid || 0);
    const openId = normalizeOpenId(record.open_id || record.openId);
    if (!Number.isSafeInteger(gid) || gid <= 0 || !openId) return null;
    return {
        gid,
        open_id: openId,
        name: String(record.name || '').trim(),
        avatar_url: String(record.avatar_url || record.avatarUrl || '').trim(),
        level: Number(record.level || 0) || 0,
        gold: Number(record.gold || 0) || 0,
    };
}

function recordsFromValue(value, output = []) {
    if (!value) return output;
    if (Array.isArray(value)) {
        for (const item of value) recordsFromValue(item, output);
        return output;
    }
    if (typeof value !== 'object') return output;
    const identity = recordIdentity(value);
    if (identity) output.push(identity);
    for (const child of Object.values(value)) {
        if (child && typeof child === 'object') recordsFromValue(child, output);
    }
    return output;
}

function dedupeRecords(records) {
    const byGid = new Map();
    for (const record of (Array.isArray(records) ? records : [])) {
        const identity = recordIdentity(record);
        if (!identity) continue;
        byGid.set(identity.gid, identity);
    }
    return [...byGid.values()];
}

async function decodeSyncAllCapture(text) {
    const compact = String(text || '').replace(/\s+/g, '');
    if (!compact || compact.length < 32 || !/^[A-Z0-9+/=]+$/i.test(compact)) return [];

    let bytes;
    try {
        bytes = Buffer.from(compact, 'base64');
    } catch {
        return [];
    }
    if (!bytes.length) return [];

    const root = await getProtoRoot();
    const gateMessage = root.lookupType('gatepb.Message');
    const replyType = root.lookupType('gamepb.friendpb.SyncAllReply');
    try {
        const message = gateMessage.decode(bytes);
        const meta = message.meta || {};
        const method = String(meta.methodName || meta.method_name || '');
        const service = String(meta.serviceName || meta.service_name || '');
        if (method !== 'SyncAll' || !service.includes('FriendService') || !message.body) return [];
        const reply = replyType.decode(message.body);
        return dedupeRecords(reply.gameFriends || reply.game_friends || []);
    } catch {
        // Also accept a bare SyncAllReply protobuf body.
        try {
            const reply = replyType.decode(bytes);
            return dedupeRecords(reply.gameFriends || reply.game_friends || []);
        } catch {
            return [];
        }
    }
}

async function parseFriendOpenIdInput(input) {
    const text = String(input || '').trim();
    if (!text) return { format: 'empty', records: [], openIds: [] };

    // JSON exports from protocol tools are handled before Base64 detection.
    if (text.startsWith('{') || text.startsWith('[')) {
        try {
            const records = dedupeRecords(recordsFromValue(JSON.parse(text)));
            if (records.length > 0) {
                return { format: 'json-capture', records, openIds: normalizeOpenIds(records.map(record => record.open_id)) };
            }
        } catch {
            // Continue with plain text parsing so a malformed JSON export gets a useful error.
        }
    }

    // 短抓包也可能是合法的 Base64；解析失败时会安全回退到普通 open_id 列表。
    if (text.length >= 32) {
        const records = await decodeSyncAllCapture(text);
        if (records.length > 0) {
            return { format: 'syncall-capture', records, openIds: normalizeOpenIds(records.map(record => record.open_id)) };
        }
    }

    // Some capture tools export a printable protobuf dump instead of raw Base64.
    // Avatar URLs repeat each QQ open_id, giving us a strict marker that excludes trace IDs.
    const textOpenIds = extractOpenIdsFromSyncAllText(text);
    if (textOpenIds.length > 0) {
        return { format: 'syncall-text', records: [], openIds: textOpenIds };
    }

    const tokens = text.split(/[,，\s]+/).filter(Boolean);
    const openIds = normalizeOpenIds(tokens.filter(token => /^[\w-]{8,256}$/.test(token)));
    return { format: 'open-id-list', records: [], openIds };
}

module.exports = {
    parseFriendOpenIdInput,
    normalizeOpenId,
    normalizeOpenIds,
};
