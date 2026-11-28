'use strict';

const path = require('node:path');
const { getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');

const MANUAL_GIDS_DIR = getDataFile('manual_friend_gids');

function safeAccountId(accountId) {
    return String(accountId || 'default').replace(/[^\w-]/g, '_') || 'default';
}

function normalizeGid(value) {
    const gid = Number(value);
    return Number.isSafeInteger(gid) && gid > 0 ? gid : 0;
}

function normalizeGids(values) {
    const result = [];
    const seen = new Set();
    for (const value of (Array.isArray(values) ? values : [])) {
        const gid = normalizeGid(value);
        if (!gid || seen.has(gid)) continue;
        seen.add(gid);
        result.push(gid);
    }
    return result;
}

function getFile(accountId) {
    return path.join(MANUAL_GIDS_DIR, `${safeAccountId(accountId)}.json`);
}

function getManualFriendGids(accountId) {
    const data = readJsonFile(getFile(accountId), () => ({ gids: [] }));
    return normalizeGids(data && data.gids);
}

function setManualFriendGids(accountId, gids) {
    const normalized = normalizeGids(gids);
    writeJsonFileAtomic(getFile(accountId), {
        version: 1,
        accountId: String(accountId || ''),
        updatedAt: Date.now(),
        gids: normalized,
    });
    return normalized;
}

function addManualFriendGids(accountId, gids) {
    return setManualFriendGids(accountId, [
        ...getManualFriendGids(accountId),
        ...normalizeGids(gids),
    ]);
}

function removeManualFriendGids(accountId, gids) {
    const removeSet = new Set(normalizeGids(gids));
    return setManualFriendGids(
        accountId,
        getManualFriendGids(accountId).filter(gid => !removeSet.has(gid)),
    );
}

module.exports = {
    getManualFriendGids,
    setManualFriendGids,
    addManualFriendGids,
    removeManualFriendGids,
    normalizeGids,
};
