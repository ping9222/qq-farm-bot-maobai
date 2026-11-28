'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');

const CACHE_VERSION = 1;
const DEFAULT_MIN_REQUEST_INTERVAL_MS = 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 3000;
const DEFAULT_MIN_COMPLETENESS_RATIO = 0.9;
const DEFAULT_MAX_HYDRATE_GIDS = 20;
const DEFAULT_UNRESOLVED_RETRY_MS = 60 * 1000;
const DEFAULT_FAILURE_MAX_COOLDOWN_MS = 15 * 1000;
const MAX_CONSECUTIVE_PARAMETER_REJECTIONS = 3;

function normalizeGid(value) {
    const gid = Number(value) || 0;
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

function normalizeOpenId(value) {
    const openId = String(value || '').trim();
    if (!openId || openId.length > 256) return '';
    return openId;
}

function readFriendIdentity(friend) {
    const gid = normalizeGid(friend && friend.gid);
    const openId = normalizeOpenId(friend && (friend.open_id || friend.openId));
    return gid && openId ? { gid, openId } : null;
}

function isSyncAllParameterError(error) {
    return Number(error && error.code) === 1000020
        || /\bcode=1000020\b/i.test(String(error && error.message || ''));
}

function needsInitialMappingBootstrap(result) {
    return !!result
        && result.status === 'not_ready'
        && ['mapping_incomplete', 'mapping_coverage_low'].includes(result.reason);
}

function safeAccountId(accountId) {
    return String(accountId || 'default').replace(/[^\w-]/g, '_') || 'default';
}

function getUnambiguousMappingsForGids(gids, options = {}) {
    const requested = normalizeGids(gids);
    if (requested.length === 0) return [];

    const directory = options.directory || getDataFile('friend_open_ids');
    let files = [];
    try {
        files = fs.readdirSync(directory)
            .filter(file => file.endsWith('.json') && file !== `${safeAccountId(options.accountId)}.json`)
            .sort();
    } catch {
        return [];
    }

    const requestedSet = new Set(requested);
    const openIdsByGid = new Map();
    const gidsByOpenId = new Map();
    for (const file of files) {
        const data = readJsonFile(path.join(directory, file), () => null);
        for (const record of (Array.isArray(data && data.friends) ? data.friends : [])) {
            const identity = readFriendIdentity(record);
            if (!identity) continue;

            let gids = gidsByOpenId.get(identity.openId);
            if (!gids) {
                gids = new Set();
                gidsByOpenId.set(identity.openId, gids);
            }
            gids.add(identity.gid);

            if (!requestedSet.has(identity.gid)) continue;
            let openIds = openIdsByGid.get(identity.gid);
            if (!openIds) {
                openIds = new Set();
                openIdsByGid.set(identity.gid, openIds);
            }
            openIds.add(identity.openId);
        }
    }

    return requested.flatMap(gid => {
        const openIds = openIdsByGid.get(gid);
        if (!openIds || openIds.size !== 1) return [];
        const openId = openIds.values().next().value;
        const mappedGids = gidsByOpenId.get(openId);
        return mappedGids && mappedGids.size === 1 ? [{ gid, open_id: openId }] : [];
    });
}

function createFriendOpenIdSync(options = {}) {
    const accountId = String(options.accountId || '').trim();
    const cacheFile = options.cacheFile || path.join(
        getDataFile('friend_open_ids'),
        `${safeAccountId(accountId)}.json`,
    );
    const legacyCacheFile = options.legacyCacheFile || path.join(path.dirname(cacheFile), 'default.json');
    const types = options.types || {};
    const sendMsgAsync = options.sendMsgAsync;
    const delay = typeof options.delay === 'function'
        ? options.delay
        : ms => new Promise(resolve => setTimeout(resolve, ms));
    const now = typeof options.now === 'function' ? options.now : () => Date.now();
    const minRequestIntervalMs = Math.max(
        500,
        Number(options.minRequestIntervalMs) || DEFAULT_MIN_REQUEST_INTERVAL_MS,
    );
    const requestTimeoutMs = Math.max(
        500,
        Number(options.requestTimeoutMs) || DEFAULT_REQUEST_TIMEOUT_MS,
    );
    const minCompletenessRatio = Math.max(
        0.5,
        Math.min(1, Number(options.minCompletenessRatio) || DEFAULT_MIN_COMPLETENESS_RATIO),
    );
    const maxHydrateGids = Math.max(
        1,
        Number(options.maxHydrateGids) || DEFAULT_MAX_HYDRATE_GIDS,
    );
    const unresolvedRetryMs = Math.max(
        1000,
        Number(options.unresolvedRetryMs) || DEFAULT_UNRESOLVED_RETRY_MS,
    );

    let loaded = false;
    let loadedFromLegacy = false;
    let mappings = new Map();
    let lastRequestAt = 0;
    const requestStatesByScene = new Map();
    const unresolvedUntil = new Map();

    function load() {
        if (loaded) return;
        loaded = true;
        let data = readJsonFile(cacheFile, () => ({}));
        let records = Array.isArray(data && data.friends) ? data.friends : [];
        if (records.length === 0 && cacheFile !== legacyCacheFile && accountId) {
            data = readJsonFile(legacyCacheFile, () => ({}));
            records = Array.isArray(data && data.friends) ? data.friends : [];
            loadedFromLegacy = records.length > 0;
        }
        mappings = new Map();
        for (const record of records) {
            const identity = readFriendIdentity(record);
            if (!identity) continue;
            mappings.set(identity.gid, identity.openId);
        }
    }

    function persist() {
        const friends = [...mappings.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([gid, openId]) => ({ gid, openId }));
        try {
            writeJsonFileAtomic(cacheFile, {
                version: CACHE_VERSION,
                accountId,
                updatedAt: now(),
                friends,
            });
            return true;
        } catch {
            // 缓存失败不应阻断好友扫描，当前进程仍可继续使用内存映射。
            return false;
        }
    }

    function recordFriends(friends) {
        load();
        let changed = false;
        let added = 0;
        let updated = 0;
        for (const friend of (Array.isArray(friends) ? friends : [])) {
            const identity = readFriendIdentity(friend);
            if (!identity) continue;
            const previous = mappings.get(identity.gid);
            if (previous === identity.openId) continue;
            unresolvedUntil.delete(identity.gid);
            mappings.set(identity.gid, identity.openId);
            changed = true;
            if (previous) updated++;
            else added++;
        }
        if (changed && !loadedFromLegacy) persist();
        return { added, updated, total: mappings.size, changed };
    }

    function removeGid(value) {
        load();
        const gid = normalizeGid(value);
        if (!gid) return false;
        unresolvedUntil.delete(gid);
        const removed = mappings.delete(gid);
        if (removed && !loadedFromLegacy) persist();
        return removed;
    }

    function prepareLegacyMappings(knownGids) {
        if (!loadedFromLegacy) return;
        const knownSet = new Set(normalizeGids(knownGids));
        const filtered = new Map(
            [...mappings.entries()].filter(([gid]) => knownSet.has(gid)),
        );
        mappings = filtered;
        loadedFromLegacy = false;
        const minimumMappings = Math.max(1, Math.ceil(knownSet.size * minCompletenessRatio));
        if (filtered.size >= minimumMappings) persist();
        else mappings.clear();
    }

    function getMappings(gids) {
        load();
        const requested = normalizeGids(gids);
        return requested
            .map(gid => ({ gid, openId: mappings.get(gid) || '' }))
            .filter(item => item.openId);
    }

    function markHydrationResult(requestedGids, friends) {
        const requested = normalizeGids(requestedGids);
        const requestedSet = new Set(requested);
        const rows = (Array.isArray(friends) ? friends : []).filter(friend => requestedSet.has(normalizeGid(friend?.gid)));
        const result = recordFriends(rows);
        const returned = new Set(rows.map(friend => normalizeGid(friend.gid)));
        const retryAt = now() + unresolvedRetryMs;
        for (const gid of requested) {
            if (mappings.has(gid)) unresolvedUntil.delete(gid);
            else unresolvedUntil.set(gid, retryAt);
        }
        return { ...result, returned: returned.size, missing: requested.length - returned.size };
    }

    function activeKnownGids(knownGids) {
        const currentTime = now();
        const active = [];
        for (const gid of normalizeGids(knownGids)) {
            const retryAt = Number(unresolvedUntil.get(gid)) || 0;
            if (retryAt > currentTime) continue;
            if (retryAt) unresolvedUntil.delete(gid);
            active.push(gid);
        }
        return active;
    }

    function getRequestState(sceneKey) {
        let state = requestStatesByScene.get(sceneKey);
        if (!state) {
            state = { failureStreak: 0, retryNotBefore: 0 };
            requestStatesByScene.set(sceneKey, state);
        }
        return state;
    }

    function recordFailure(state) {
        state.failureStreak++;
        const cooldownMs = Math.min(
            DEFAULT_FAILURE_MAX_COOLDOWN_MS,
            2000 * (2 ** Math.max(0, state.failureStreak - 1)),
        );
        state.retryNotBefore = now() + cooldownMs;
        return cooldownMs;
    }

    async function fetchSummaries(params = {}) {
        if (typeof sendMsgAsync !== 'function') {
            return { status: 'not_ready', reason: 'sender_unavailable' };
        }
        const sceneKey = Number.isSafeInteger(Number(params.globalSceneId)) && Number(params.globalSceneId) > 0
            ? Number(params.globalSceneId)
            : 0;
        const syncRequest = sceneKey > 0
            ? types.RanchSyncAllRequest
            : (types.SyncAllRequest || types.SyncAllFriendsRequest);
        const syncReply = types.SyncAllReply || types.SyncAllFriendsReply;
        if (!syncRequest || !syncReply) {
            return { status: 'not_ready', reason: 'proto_unavailable' };
        }

        const knownGids = normalizeGids(params.knownGids);
        if (knownGids.length === 0) {
            return { status: 'not_ready', reason: 'known_gids_empty' };
        }
        const requestState = getRequestState(sceneKey);
        if (now() < requestState.retryNotBefore) {
            return {
                status: 'cooldown',
                reason: 'failure_cooldown',
                retryInMs: requestState.retryNotBefore - now(),
            };
        }

        load();
        prepareLegacyMappings(knownGids);
        let activeGids = activeKnownGids(knownGids);
        let missingGids = activeGids.filter(gid => !mappings.has(gid));
        if (missingGids.length > 0) {
            if (missingGids.length > maxHydrateGids || typeof params.hydrateMissing !== 'function') {
                return {
                    status: 'not_ready',
                    reason: 'mapping_incomplete',
                    missingGids,
                };
            }
            try {
                const hydratedFriends = await params.hydrateMissing(missingGids);
                markHydrationResult(missingGids, hydratedFriends);
            } catch (error) {
                return {
                    status: 'not_ready',
                    reason: 'mapping_hydration_failed',
                    missingGids,
                    error,
                };
            }
            activeGids = activeKnownGids(knownGids);
            missingGids = activeGids.filter(gid => !mappings.has(gid));
        }

        const selected = getMappings(activeGids);
        const minimumMappings = Math.max(1, Math.ceil(activeGids.length * minCompletenessRatio));
        if (selected.length < minimumMappings || params.allowPartialMappings !== true && params.requireComplete === true && selected.length !== knownGids.length) {
            return {
                status: 'not_ready',
                reason: 'mapping_coverage_low',
                mapped: selected.length,
                expected: activeGids.length,
                missingGids,
            };
        }

        // SyncAll describes a single list and has no pagination fields.
        const expected = new Map(selected.map(item => [item.gid, item.openId]));
        if (new Set(expected.values()).size !== expected.size) {
            return { status: 'not_ready', reason: 'ambiguous_mapping' };
        }
        const requestedChunkSize = Number(params.maxOpenIdsPerRequest);
        const chunkSize = Number.isFinite(requestedChunkSize) && requestedChunkSize > 0
            ? Math.max(1, Math.floor(requestedChunkSize))
            : selected.length;
        const requestChunks = [];
        for (let index = 0; index < selected.length; index += chunkSize) {
            requestChunks.push(selected.slice(index, index + chunkSize));
        }
        const callTimeoutMs = Math.max(
            500,
            Number(params.requestTimeoutMs) || requestTimeoutMs,
        );
        const matched = new Map();
        const conflicts = new Set();
        const rejectedGids = new Set();
        const pendingRejectedGids = [];
        let successfulResponses = 0;
        let consecutiveParameterRejections = 0;
        let completedRequests = 0;

        try {
            async function sendChunk(chunk) {
                const scheduledAt = Math.max(now(), lastRequestAt + minRequestIntervalMs);
                const waitMs = scheduledAt - now();
                lastRequestAt = scheduledAt;
                if (waitMs > 0) await delay(waitMs);
                const request = { open_ids: chunk.map(item => item.openId) };
                if (sceneKey > 0) request.global_scene_id = sceneKey;
                else request.sync_flag = 1;
                const body = syncRequest.encode(syncRequest.create(request)).finish();
                try {
                    const { body: replyBody } = await sendMsgAsync(
                        'gamepb.friendpb.FriendService', 'SyncAll', body, callTimeoutMs,
                        { skipGlobalReconnect: true },
                    );
                    const reply = syncReply.decode(replyBody);
                    const rows = reply?.game_friends || reply?.gameFriends || [];
                    const chunkExpected = new Map(chunk.map(item => [item.gid, item.openId]));
                    for (const friend of rows) {
                        const gid = normalizeGid(friend && friend.gid);
                        if (!chunkExpected.has(gid)) continue;
                        const openId = String(friend.open_id || friend.openId || '').trim();
                        if (openId !== chunkExpected.get(gid)) conflicts.add(gid);
                        else if (!matched.has(gid)) matched.set(gid, friend);
                    }
                    completedRequests++;
                    successfulResponses++;
                    consecutiveParameterRejections = 0;
                    for (const gid of pendingRejectedGids.splice(0)) {
                        rejectedGids.add(gid);
                        unresolvedUntil.set(gid, now() + unresolvedRetryMs);
                    }
                } catch (error) {
                    if (!isSyncAllParameterError(error)) throw error;
                    completedRequests++;
                    if (chunk.length > 1) {
                        const midpoint = Math.floor(chunk.length / 2);
                        await sendChunk(chunk.slice(0, midpoint));
                        await sendChunk(chunk.slice(midpoint));
                        return;
                    }
                    const gid = chunk[0].gid;
                    consecutiveParameterRejections++;
                    if (consecutiveParameterRejections >= MAX_CONSECUTIVE_PARAMETER_REJECTIONS) throw error;
                    pendingRejectedGids.push(gid);
                }
            }

            for (const chunk of requestChunks) {
                await sendChunk(chunk);
            }
            if (successfulResponses > 0) {
                for (const gid of pendingRejectedGids.splice(0)) {
                    rejectedGids.add(gid);
                    unresolvedUntil.set(gid, now() + unresolvedRetryMs);
                }
            }
        } catch (error) {
            const cooldownMs = recordFailure(requestState);
            for (const gid of conflicts) matched.delete(gid);
            return {
                status: 'failed',
                reason: 'request_failed',
                error,
                friends: [...matched.values()],
                requested: expected.size,
                returned: matched.size,
                cooldownMs,
                timeoutMs: callTimeoutMs,
                completedRequests,
            };
        }

        for (const gid of conflicts) matched.delete(gid);
        const dedupedFriends = [...matched.values()];
        const minimumReturned = params.requireComplete === true
            ? expected.size
            : Math.max(1, Math.ceil(expected.size * minCompletenessRatio));
        if (rejectedGids.size > 0 || matched.size < minimumReturned) {
            const cooldownMs = rejectedGids.size > 0 ? 0 : recordFailure(requestState);
            if (rejectedGids.size > 0) {
                requestState.failureStreak = 0;
                requestState.retryNotBefore = 0;
            }
            return {
                status: 'incomplete',
                reason: rejectedGids.size > 0 ? 'request_parameter_rejected' : 'response_incomplete',
                friends: dedupedFriends,
                requested: expected.size,
                returned: matched.size,
                cooldownMs,
                completedRequests,
                rejectedGids: [...rejectedGids],
            };
        }

        requestState.failureStreak = 0;
        requestState.retryNotBefore = 0;
        return {
            status: 'success',
            friends: dedupedFriends,
            requested: expected.size,
            returned: matched.size,
            completedRequests,
        };
    }

    function resetRuntime() {
        lastRequestAt = 0;
        requestStatesByScene.clear();
        unresolvedUntil.clear();
    }

    function snapshot() {
        load();
        const defaultRequestState = getRequestState(0);
        return {
            cacheFile,
            mappings: mappings.size,
            loadedFromLegacy,
            unresolved: unresolvedUntil.size,
            lastRequestAt,
            failureStreak: defaultRequestState.failureStreak,
            retryInMs: Math.max(0, defaultRequestState.retryNotBefore - now()),
            minRequestIntervalMs,
        };
    }

    return {
        fetchSummaries,
        recordFriends,
        markHydrationResult,
        removeGid,
        getMappings,
        resetRuntime,
        snapshot,
    };
}

module.exports = {
    createFriendOpenIdSync,
    getUnambiguousMappingsForGids,
    needsInitialMappingBootstrap,
    normalizeGids,
    normalizeOpenId,
    readFriendIdentity,
};
