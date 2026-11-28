// @ts-nocheck
/**
 * 好友农场操作 - 进入/离开/帮忙/偷菜/巡查
 */
const { CONFIG, PlantPhase, PHASE_NAMES } = require('../config/config');
const { getPlantName, getPlantById, getSeedImageBySeedId, getPlantGrowTime, resolvePlantPhaseName, getMutantEffectsByIds } = require('../config/gameConfig');
const { parentPort } = require('node:worker_threads');
const { isAutomationOn, getAutomation, getFriendQuietHours, getFriendBlacklist, setFriendBlacklist, getPlantBlacklist, getKnownFriendGids, getKnownFriendGidSyncCooldownSec, getFriendsListCacheTtlSec, getConfigSnapshot, applyConfigSnapshot, addCareerSteal, } = require('../models/store');
const { sendMsgAsync, getUserState, isConnected, networkEvents, setMethodThrottleOverride } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum, toTimeSec, getServerTimeSec, log, logWarn, sleep, randomDelay } = require('../utils/utils');
const { getConfiguredOperationDelayMs } = require('../utils/operation-delay');
const { getTodayKey, isGameTimeInRange } = require('../utils/date-utils');
const { getCurrentPhase, setOperationLimitsCallback, buildLandMap, getDisplayLandContext, isOccupiedSlaveLand, farming } = require('./farm');
const { shouldSkipBlacklistedPlant } = require('./friend-steal-policy');
const { createFriendDogCache } = require('./friend-pet-cache');
const { createFriendProtocolClient } = require('./friend-protocol');
const { createVisitDenials } = require('./friend-visit-denials');
const farmVisitDenials = createVisitDenials();
const { planFriendVisits, resolveOperationMode } = require('./friend-visit-planner');
const { createFriendScanScheduler } = require('./friend-scan-scheduler');
const { createFriendOpenIdSync, needsInitialMappingBootstrap } = require('./friend-open-id-sync');
const { getFriendStatus } = require('./friend-status');
const { FAST_FARMING_PROFILE } = require('./fast-farming-profile');
const { isFastFarmingActive: evaluateFastFarmingActive, isImmersiveFarmingActive: evaluateImmersiveFarmingActive, } = require('./fast-farming-mode');
const { IMMERSIVE_FARMING_LAND_IDS, isCachedGuardDog, isNonMutualFriendError } = require('./immersive-farming');
const { createSummaryBatches, findMissingSummaryGids } = require('./friend-summary-batching');
const { FriendWorkState, makeFriendWorkSignal } = require('./friend-work-state');
const { FriendRegistry } = require('../v4/friend-registry');
const { farmLocation } = require('../v4/farm-location');
const { getInteractRecords } = require('./interact');
const { getCareerInfoOrNull } = require('./career');
const { createScheduler } = require('./scheduler');
const { recordOperation } = require('./stats');
const { sellAllFruits } = require('./warehouse');
const { getStateDatabase } = require('../persistence/sqlite-state');
// ============ 内部状态 ============
let isCheckingFriends = false;
let lastGuardDogFullSummaryScanAt = 0;
let guardDogTargetRetryAt = 0;
let lastEmptyScanReason = '';
let fastSummaryConcurrency = FAST_FARMING_PROFILE.summaryMaxInFlight;
let fastSummarySuccessfulBatches = 0;
let fastSummaryThrottleMs = FAST_FARMING_PROFILE.summaryThrottleMs;
let fastSummaryThrottleSuccesses = 0;
const MAX_FAST_SUMMARY_CONCURRENCY = FAST_FARMING_PROFILE.summaryMaxInFlight;
const FAST_SUMMARY_PROMOTION_BATCHES = 8;
const FAST_SUMMARY_MIN_THROTTLE_MS = FAST_FARMING_PROFILE.summaryMinThrottleMs;
const FAST_SUMMARY_DEFAULT_THROTTLE_MS = FAST_FARMING_PROFILE.summaryThrottleMs;
const FAST_SUMMARY_BACKOFF_THROTTLE_MS = FAST_FARMING_PROFILE.summaryMaxThrottleMs;
// Normal friend RPCs return well below one second. In fast mode, abandon a
// stalled friend early so one bad response cannot pause the whole serial pass.
const FAST_FRIEND_ENTER_TIMEOUT_MS = FAST_FARMING_PROFILE.enterTimeoutMs;
const FAST_FRIEND_FARMING_TIMEOUT_MS = FAST_FARMING_PROFILE.farmingTimeoutMs;
const FAST_FRIEND_LEAVE_TIMEOUT_MS = FAST_FARMING_PROFILE.leaveTimeoutMs;
const guardDogHotGids = new Set();
const fastHelpHotGids = new Set();
const GUARD_DOG_FULL_SUMMARY_SCAN_INTERVAL_MS = 10 * 60 * 1000;
const DOG_DISCOVERY_STALE_MS = 20 * 60 * 1000;
const DOG_DISCOVERY_IDLE_BATCH_SIZE = 5;
const DOG_DISCOVERY_ACTIVE_BATCH_SIZE = 1;
const DOG_DISCOVERY_ACTIVE_INTERVAL_MS = 60 * 1000;
const DOG_DISCOVERY_ERROR_COOLDOWN_MS = 60 * 1000;
const DOG_DISCOVERY_STARTUP_DELAY_MS = 15 * 1000;
// Keep a short, bounded gap between two entered friend farms. The previous
// flow waited once after Harvest and again after Leave, which added up to
// 1-1.6 seconds even when both requests completed successfully.
const STEAL_FRIEND_GAP_MIN_MS = 200;
const STEAL_FRIEND_GAP_MAX_MS = 300;
let lastFullFriendSummaries = [];
let lastRollingDogDiscoveryAt = 0;
// Automatic help and stealing may fire on different schedules. Keep one
// short-lived full snapshot per account so both jobs can consume the same
// SyncAll response instead of issuing duplicate requests.
const FRIEND_SUMMARY_SNAPSHOT_TTL_MS = 1000;
let sharedFriendSummarySnapshot = null;
let sharedFriendSummaryInFlight = null;
const friendWorkState = new FriendWorkState();
const friendAccountId = String(process.env.FARM_ACCOUNT_ID || '').trim();
let friendStateDatabase = null;
let persistedFriendState = null;
let friendPersistTimer = null;
let pendingFriendPersistence = null;
let friendsListCache = null;
let friendsListCacheTime = 0;
let friendsListFetchStatus = null;
let friendsListRequestRevision = 0;
try {
    if (friendAccountId) {
        friendStateDatabase = getStateDatabase();
        persistedFriendState = friendStateDatabase.getState(friendAccountId, 'friend-list');
    }
}
catch {
    friendStateDatabase = null;
}
function flushFriendRegistryPersistence() {
    if (!friendStateDatabase || !friendAccountId)
        return;
    const pending = pendingFriendPersistence;
    pendingFriendPersistence = null;
    friendPersistTimer = null;
    if (!pending)
        return;
    try {
        friendStateDatabase.putState(friendAccountId, 'friend-list', pending.value, {
            source: pending.snapshot.source || 'FriendRegistry',
            complete: pending.snapshot.complete,
            observedAt: pending.snapshot.updatedAt || Date.now(),
        });
    }
    catch { }
}
function persistFriendRegistry(friends, snapshot) {
    if (!friendStateDatabase || !friendAccountId)
        return;
    pendingFriendPersistence = { friends, snapshot, value: { friends, snapshot } };
    const immediate = snapshot.complete === true
        || ['import', 'friend-removed'].includes(String(snapshot.source || ''));
    if (immediate) {
        if (friendPersistTimer)
            clearTimeout(friendPersistTimer);
        flushFriendRegistryPersistence();
        return;
    }
    if (!friendPersistTimer) {
        friendPersistTimer = setTimeout(flushFriendRegistryPersistence, 500);
        if (typeof friendPersistTimer.unref === 'function')
            friendPersistTimer.unref();
    }
}
const persistedFriendValue = persistedFriendState && persistedFriendState.value;
const persistedFriendSnapshot = persistedFriendValue && persistedFriendValue.snapshot;
const friendRegistry = new FriendRegistry({
    initialFriends: persistedFriendValue && Array.isArray(persistedFriendValue.friends)
        ? persistedFriendValue.friends
        : [],
    initialRevision: persistedFriendSnapshot && persistedFriendSnapshot.revision,
    initialUpdatedAt: persistedFriendSnapshot && persistedFriendSnapshot.updatedAt,
    initialSource: 'persistent-cache',
    initialComplete: persistedFriendState ? persistedFriendState.complete : false,
    onCommit: persistFriendRegistry,
});
if (friendRegistry.values().length > 0) {
    friendsListCache = friendRegistry.values();
    friendsListCacheTime = 0;
}
const friendOpenIdSync = createFriendOpenIdSync({
    accountId: process.env.FARM_ACCOUNT_ID || '',
    types,
    sendMsgAsync,
    delay: sleep,
    minRequestIntervalMs: 1000,
    requestTimeoutMs: 3000,
});
const friendProtocol = createFriendProtocolClient({ types, sendMsgAsync, toLong });
let syncAllConfirmed = false;
let syncAllStartLogged = false;
let lastSyncAllFallbackLogAt = 0;
function isFastFarmingActive(config = getConfigSnapshot().fastFarming || {}) {
    return evaluateFastFarmingActive(config);
}
function isImmersiveFarmingActive(config = getConfigSnapshot().fastFarming || {}) {
    return evaluateImmersiveFarmingActive(config);
}
function setFastSummaryThrottle(intervalMs) {
    fastSummaryThrottleMs = setMethodThrottleOverride('gamepb.friendpb.FriendService', 'GetGameFriends', intervalMs);
}
function recordFastSummarySuccess() {
    fastSummaryThrottleSuccesses++;
    if (fastSummaryThrottleSuccesses < 8 || fastSummaryThrottleMs <= FAST_SUMMARY_MIN_THROTTLE_MS)
        return;
    fastSummaryThrottleSuccesses = 0;
    setFastSummaryThrottle(Math.max(FAST_SUMMARY_MIN_THROTTLE_MS, fastSummaryThrottleMs - 20));
}
function recordFastSummaryPressure(error) {
    if (!isFastSummaryPressureError(error))
        return;
    fastSummaryThrottleSuccesses = 0;
    setFastSummaryThrottle(Math.min(FAST_SUMMARY_BACKOFF_THROTTLE_MS, Math.max(250, fastSummaryThrottleMs + 80)));
}
function isFastSummaryPressureError(error) {
    const code = parseRpcErrorCode(error);
    return isTransientNetworkError(error) || [1020012, 1020014, 1020015].includes(code);
}
let friendLoopRunning = false;
let externalSchedulerMode = false;
let lastResetDate = ''; // 上次重置日期 (YYYY-MM-DD)
const friendScheduler = createScheduler('friend');
const friendScanScheduler = createFriendScanScheduler(friendScheduler);
// 好友列表缓存
function getFriendsListCacheTtlMs() {
    const sec = Number(getFriendsListCacheTtlSec ? getFriendsListCacheTtlSec() : 0);
    if (!Number.isFinite(sec) || sec <= 0)
        return 180 * 1000;
    return Math.max(10 * 1000, sec * 1000);
}
const operationLimits = new Map();
// 面板重复点击保护：同一账号 worker 内，同一好友/操作只允许一个流程进入
// Enter → 操作 → Leave，后续调用共享同一个 Promise。
const friendOperationInFlight = new Map();
// 首轮尝试更大的实时摘要批次；返回不完整或遇到压力时立即补查并固定退回 50 人。
let fastSummaryBatchSize = FAST_FARMING_PROFILE.summaryProbeBatchSize;
let fastSummaryBatchSizeConfirmed = false;
let fastSummaryProtection = false;
let fastSummaryProtectedSuccesses = 0;
let fastSummaryFailureStreak = 0;
let fastSummaryRetryNotBefore = 0;
const DEFAULT_QQ_VISITOR_GID_SYNC_INTERVAL_MS = 10 * 60 * 1000;
const MIN_QQ_VISITOR_GID_SYNC_RETRY_MS = 30 * 1000;
const MAX_QQ_VISITOR_GID_SYNC_RETRY_MS = 2 * 60 * 1000;
const INVALID_KNOWN_FRIEND_GID_COOLDOWN_MS = 24 * 60 * 60 * 1000;
let canGetHelpExp = true;
let helpAutoDisabledByLimit = false;
let lastVisitorGidSyncAt = 0;
const invalidKnownFriendGidCooldownUntil = new Map();
const OP_NAMES = {
    10001: '收获',
    10002: '铲除',
    10003: '放草',
    10004: '放虫',
    10005: '除草',
    10006: '除虫',
    10007: '浇水',
    10008: '偷菜',
};
function friendWriteKey(method, friendGid, landIds = [], extra = '') {
    const ids = (Array.isArray(landIds) ? landIds : [landIds]).map(toNum).filter(Boolean).sort((a, b) => a - b).join(',');
    return `friend:${method}:${toNum(friendGid)}:${ids}${extra ? `:${extra}` : ''}`;
}
const FRIEND_DOG_NAMES = {
    90001: '田园犬',
    90002: '牧羊犬',
    90003: '斑点狗',
    90011: '柯基',
    90021: '护主犬',
    90031: '比熊犬',
};
function getFriendDogDisplayName(friend = {}) {
    const dogId = toNum(friend.dogId);
    if (dogId > 0) {
        return String(friend.dogName || FRIEND_DOG_NAMES[dogId] || `狗狗 ${dogId}`);
    }
    return '无狗';
}
function postToMaster(payload) {
    try {
        if (process.send) {
            process.send(payload);
            return true;
        }
        if (parentPort && typeof parentPort.postMessage === 'function') {
            parentPort.postMessage(payload);
            return true;
        }
    }
    catch { }
    return false;
}
function pruneInvalidKnownFriendGidCooldown(nowMs = Date.now()) {
    for (const [gid, until] of invalidKnownFriendGidCooldownUntil.entries()) {
        if (!gid || until <= nowMs)
            invalidKnownFriendGidCooldownUntil.delete(gid);
    }
}
function clearInvalidKnownFriendGidMarks(gids) {
    for (const gid of normalizeFriendGids(gids)) {
        invalidKnownFriendGidCooldownUntil.delete(gid);
    }
}
function markKnownFriendGidInvalid(friendGid, nowMs = Date.now()) {
    const gid = toNum(friendGid);
    if (!gid)
        return;
    invalidKnownFriendGidCooldownUntil.set(gid, nowMs + INVALID_KNOWN_FRIEND_GID_COOLDOWN_MS);
}
function getInvalidKnownFriendGidSet(nowMs = Date.now()) {
    pruneInvalidKnownFriendGidCooldown(nowMs);
    return new Set(invalidKnownFriendGidCooldownUntil.keys());
}
function getKnownFriendGidSyncIntervalMs() {
    const sec = Number(getKnownFriendGidSyncCooldownSec ? getKnownFriendGidSyncCooldownSec() : 0);
    if (!Number.isFinite(sec) || sec <= 0)
        return DEFAULT_QQ_VISITOR_GID_SYNC_INTERVAL_MS;
    return Math.max(30 * 1000, sec * 1000);
}
function getKnownFriendGidSyncRetryMs() {
    const intervalMs = getKnownFriendGidSyncIntervalMs();
    return Math.max(MIN_QQ_VISITOR_GID_SYNC_RETRY_MS, Math.min(intervalMs, MAX_QQ_VISITOR_GID_SYNC_RETRY_MS));
}
function normalizeFriendGids(values) {
    const normalized = [];
    for (const item of (Array.isArray(values) ? values : [])) {
        const value = toNum(item);
        if (value <= 0)
            continue;
        if (normalized.includes(value))
            continue;
        normalized.push(value);
    }
    return normalized;
}
function extractReplyFriends(reply) {
    if (Array.isArray(reply && reply.game_friends))
        return reply.game_friends;
    if (Array.isArray(reply && reply.gameFriends))
        return reply.gameFriends;
    return [];
}
function dedupeFriendsByGid(friends) {
    const result = [];
    const seen = new Set();
    for (const friend of (Array.isArray(friends) ? friends : [])) {
        const gid = toNum(friend && friend.gid);
        if (gid <= 0 || seen.has(gid))
            continue;
        seen.add(gid);
        result.push(friend);
    }
    return result;
}
function buildFriendReply(friends, fetchStatus = {}) {
    const list = dedupeFriendsByGid(friends);
    const reply = {
        game_friends: list,
        gameFriends: list,
    };
    Object.defineProperty(reply, '_fetchStatus', {
        value: {
            status: String(fetchStatus.status || 'success'),
            reason: String(fetchStatus.reason || ''),
            error: fetchStatus.error || null,
            requested: fetchStatus.requested,
            returned: fetchStatus.returned,
        },
        enumerable: false,
        configurable: true,
    });
    return reply;
}
function syncKnownFriendGidsFromFriends(friends) {
    friendOpenIdSync.recordFriends(friends);
    const fetchedGids = normalizeFriendGids((Array.isArray(friends) ? friends : []).map(friend => friend && friend.gid));
    if (fetchedGids.length === 0)
        return [];
    clearInvalidKnownFriendGidMarks(fetchedGids);
    const current = normalizeFriendGids(getKnownFriendGids());
    const merged = normalizeFriendGids([...current, ...fetchedGids]);
    if (merged.length === current.length && merged.every((gid, index) => gid === current[index])) {
        return merged;
    }
    applyConfigSnapshot({ knownFriendGids: merged }, { persist: false });
    const sent = postToMaster({
        type: 'known_friend_gids_sync',
        gids: merged,
    });
    if (!sent) {
        applyConfigSnapshot({ knownFriendGids: merged }, { persist: true });
    }
    return merged;
}
function getEffectiveKnownQqFriendGids() {
    const currentKnownGids = normalizeFriendGids(getKnownFriendGids());
    clearInvalidKnownFriendGidMarks(currentKnownGids);
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    const userState = getUserState();
    const selfGid = toNum(userState && userState.gid);
    const invalidGidSet = getInvalidKnownFriendGidSet();
    const blacklistSet = new Set(getFriendBlacklist(accountId));
    return normalizeFriendGids(currentKnownGids).filter(gid => gid !== selfGid && !invalidGidSet.has(gid) && !blacklistSet.has(gid));
}
async function syncKnownFriendGidsFromRecentVisitors(force = false) {
    const now = Date.now();
    const interval = lastVisitorGidSyncAt > 0 ? getKnownFriendGidSyncIntervalMs() : 0;
    if (!force && interval > 0 && now - lastVisitorGidSyncAt < interval) {
        return getEffectiveKnownQqFriendGids();
    }
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    try {
        const records = await getInteractRecords();
        const invalidGidSet = getInvalidKnownFriendGidSet(now);
        const visitorGids = normalizeFriendGids((Array.isArray(records) ? records : []).map(record => record && record.visitorGid)).filter(gid => !invalidGidSet.has(gid));
        lastVisitorGidSyncAt = now;
        if (visitorGids.length === 0) {
            return getEffectiveKnownQqFriendGids();
        }
        const merged = normalizeFriendGids([
            ...getKnownFriendGids(),
            ...visitorGids,
        ]);
        const current = normalizeFriendGids(getKnownFriendGids());
        const addedCount = merged.filter(gid => !current.includes(gid)).length;
        if (addedCount > 0) {
            applyConfigSnapshot({ knownFriendGids: merged }, { persist: false, accountId });
            const sent = postToMaster({
                type: 'known_friend_gids_sync',
                gids: merged,
            });
            if (!sent) {
                applyConfigSnapshot({ knownFriendGids: merged }, { persist: true, accountId });
            }
            log('好友', `已从最近访客自动补充 ${addedCount} 个 GID，当前已知好友 GID 共 ${merged.length} 个`, {
                module: 'friend',
                event: '访客补充好友GID',
                result: 'ok',
                addedFromVisitors: addedCount,
                totalKnownGids: merged.length,
            });
        }
        return normalizeFriendGids([
            ...merged,
            ...getFriendBlacklist(accountId),
        ]);
    }
    catch (e) {
        const retryMs = getKnownFriendGidSyncRetryMs();
        const intervalMs = getKnownFriendGidSyncIntervalMs();
        if (now - lastVisitorGidSyncAt >= retryMs) {
            lastVisitorGidSyncAt = now - (intervalMs - retryMs);
        }
        logWarn('好友', `同步最近访客 GID 失败: ${e.message}`, {
            module: 'friend',
            event: '同步好友GID',
            result: 'error',
        });
        return getEffectiveKnownQqFriendGids();
    }
}
function removeKnownFriendGid(friendGid, friendName, reason = '') {
    const gid = toNum(friendGid);
    if (!gid)
        return false;
    friendOpenIdSync.removeGid(gid);
    const current = normalizeFriendGids(getKnownFriendGids());
    const next = current.filter(item => item !== gid);
    markKnownFriendGidInvalid(gid);
    if (next.length !== current.length) {
        applyConfigSnapshot({ knownFriendGids: next }, { persist: false });
    }
    const sent = postToMaster({
        type: 'known_friend_gid_remove',
        gid,
        friendName: friendName || `GID:${gid}`,
        reason: String(reason || ''),
    });
    if (!sent && next.length !== current.length) {
        applyConfigSnapshot({ knownFriendGids: next }, { persist: true });
    }
    logWarn('好友', `检测到失效好友 GID，已自动移除: ${friendName || `GID:${gid}`}`, {
        module: 'friend',
        event: '检测失效好友GID',
        result: 'auto_removed',
        friendName: friendName || `GID:${gid}`,
        friendGid: gid,
        reason: String(reason || ''),
    });
    return true;
}
function isEnterFarmBannedError(error) {
    const message = String((error && error.message) || error || '');
    if (!message)
        return false;
    if (message.includes('网关退避') || message.includes('gateway busy'))
        return true;
    return message.includes('1002003');
}
function parseRpcErrorCode(error) {
    const message = String((error && error.message) || error || '');
    const match = message.match(/code=(\d+)/i);
    return match ? (Number.parseInt(match[1], 10) || 0) : 0;
}
function isTransientNetworkError(error) {
    if (error && (error.code === 'GATEWAY_BACKOFF' || error.code === 'GATEWAY_YIELD'))
        return true;
    const message = String((error && error.message) || error || '');
    if (!message)
        return false;
    return [
        '连接未打开',
        '请求超时',
        '请求已中断',
        '连接关闭',
        '连接已在加密途中关闭',
        'worker exited',
    ].some(keyword => message.includes(keyword));
}
function isInvalidFriendAccessError(error) {
    const message = String((error && error.message) || error || '');
    if (!message || isEnterFarmBannedError(error) || isTransientNetworkError(error)) {
        return false;
    }
    const lowerMessage = message.toLowerCase();
    const hasInvalidKeyword = [
        '无效',
        '不存在',
        '删除',
        '关系',
        'not found',
        'invalid',
        'not friend',
        'friend',
    ].some(keyword => lowerMessage.includes(keyword.toLowerCase()));
    return hasInvalidKeyword && parseRpcErrorCode(error) > 0;
}
function addFriendToBlacklist(friendGid, friendName, reason = '', options = {}) {
    const gid = toNum(friendGid);
    if (!gid)
        return false;
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    const currentList = getFriendBlacklist(accountId);
    const current = Array.isArray(currentList) ? currentList : [];
    if (current.includes(gid))
        return false;
    const sent = postToMaster({
        type: 'friend_blacklist_add',
        gid,
        friendName: friendName || `GID:${gid}`,
        reason: String(reason || ''),
    });
    if (!sent)
        return false;
    if (options.silent !== true) {
        logWarn('好友', `检测到封禁好友，已自动加入黑名单: ${friendName || `GID:${gid}`}`, {
            module: 'friend',
            event: '加黑名单',
            result: 'auto_blocked',
            friendName: friendName || `GID:${gid}`,
            friendGid: gid,
            reason: String(reason || ''),
        });
    }
    return true;
}
function excludeNonMutualFriend(friendGid, friendName, error, modeLabel) {
    const gid = toNum(friendGid);
    const displayName = String(friendName || '').trim() || `GID:${gid}`;
    const reason = String((error && error.message) || error || '');
    removeDogCacheEntry(gid, { flush: true });
    addFriendToBlacklist(gid, displayName, reason, { silent: true });
    logWarn('好友', `${modeLabel}发现非互加好友：${displayName}，已移出护主犬缓存并加入黑名单`, {
        module: 'friend', event: `${modeLabel}自动排除`, result: 'blacklisted',
        friendName: displayName, friendGid: gid, errorCode: 1005017,
    });
}
function handleFriendEnterError(friendGid, friendName, error) {
    const gid = toNum(friendGid);
    const displayName = String(friendName || '').trim() || `GID:${gid}`;
    const reason = String((error && error.message) || error || '');
    if (Number(error?.code) === 1002002 || parseRpcErrorCode(error) === 1002002) {
        if (farmVisitDenials.record(gid)) {
            logWarn('好友', `${displayName}：服务端拒绝本次拜访，自动巡查将在 10 分钟后重试`, {
                module: 'friend', event: '进入农场', result: 'skipped', friendGid: gid, errorCode: 1002002,
            });
        }
        return { handled: true, kind: 'visit_denied' };
    }
    if (isEnterFarmBannedError(error)) {
        addFriendToBlacklist(gid, displayName, reason);
        return { handled: true, kind: 'blacklist' };
    }
    if (isNonMutualFriendError(error)) {
        excludeNonMutualFriend(gid, displayName, error, '护主犬检测');
        return { handled: true, kind: 'non_mutual' };
    }
    if (isInvalidFriendAccessError(error)) {
        removeKnownFriendGid(gid, displayName, reason);
        return { handled: true, kind: 'invalid_removed' };
    }
    return { handled: false, kind: 'error' };
}
function enterFastSummaryProtection(error, batch, knownGidCount) {
    fastSummaryProtection = true;
    fastSummaryProtectedSuccesses = 0;
    fastSummaryFailureStreak += 1;
    fastSummaryConcurrency = 1;
    fastSummaryBatchSize = FAST_FARMING_PROFILE.summaryFallbackBatchSize;
    fastSummaryBatchSizeConfirmed = false;
    const cooldown = Math.min(FAST_FARMING_PROFILE.summaryFailureMaxCooldownMs, FAST_FARMING_PROFILE.summaryFailureCooldownMs * (2 ** Math.max(0, fastSummaryFailureStreak - 1)));
    fastSummaryRetryNotBefore = Date.now() + cooldown;
    logWarn('好友', `好友摘要本轮已停止，保留已获取结果；${cooldown / 1000}秒后保护性重试（批次${batch.length}，好友${knownGidCount}）`, {
        module: 'friend', event: '好友摘要保护', result: 'cooldown',
        batchSize: batch.length, knownGidCount, cooldownMs: cooldown,
        error: String((error && error.message) || error || ''),
    });
}
async function fetchQqFriendsByKnownGids(options = {}) {
    if (!types.GetGameFriendsRequest || !types.GetAllFriendsReply) {
        throw new Error('GetGameFriends 接口类型未加载');
    }
    const fastSummary = options.fastSummary === true;
    const requestedGids = Array.isArray(options.gids) ? options.gids : null;
    let knownGids = requestedGids
        ? normalizeFriendGids(requestedGids)
        : getEffectiveKnownQqFriendGids();
    const priorityGids = new Set(normalizeFriendGids(options.hotGids));
    if (priorityGids.size > 0) {
        knownGids = knownGids
            .map((gid, index) => ({ gid, index }))
            .sort((a, b) => Number(priorityGids.has(b.gid)) - Number(priorityGids.has(a.gid)) || a.index - b.index)
            .map(item => item.gid);
    }
    if (knownGids.length === 0) {
        return [];
    }
    if (fastSummary && Date.now() < fastSummaryRetryNotBefore) {
        return [];
    }
    const allFriends = [];
    const batches = createSummaryBatches(knownGids, fastSummaryBatchSize);
    let nextBatch = 0;
    const requestedConcurrency = Math.max(1, Math.min(MAX_FAST_SUMMARY_CONCURRENCY, Number(options.concurrency) || 2));
    const concurrency = Math.min(requestedConcurrency, fastSummaryConcurrency);
    let summaryScanAborted = false;
    async function requestBatch(current, retry = false) {
        if (summaryScanAborted)
            return;
        const i = current.index;
        const batch = current.batch;
        const body = types.GetGameFriendsRequest.encode(types.GetGameFriendsRequest.create({
            gids: batch.map(gid => toLong(gid)),
        })).finish();
        try {
            const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'GetGameFriends', body, FAST_FARMING_PROFILE.summaryRequestTimeoutMs, fastSummary ? {
                skipGlobalReconnect: true,
                shouldSkip: () => summaryScanAborted,
            } : undefined);
            const requested = new Set(batch);
            const batchFriends = extractReplyFriends(types.GetAllFriendsReply.decode(replyBody))
                .filter(friend => requested.has(toNum(friend && friend.gid)));
            allFriends.push(...batchFriends);
            const returnedGids = new Set(batchFriends.map(friend => toNum(friend && friend.gid)).filter(Boolean));
            const missingGids = batch.length > FAST_FARMING_PROFILE.summaryFallbackBatchSize
                ? findMissingSummaryGids(batch, returnedGids)
                : [];
            if (batch.length > FAST_FARMING_PROFILE.summaryFallbackBatchSize) {
                if (missingGids.length === 0) {
                    if (!fastSummaryBatchSizeConfirmed) {
                        fastSummaryBatchSizeConfirmed = true;
                        log('好友', `好友摘要接口已确认支持每批 ${fastSummaryBatchSize} 人`, {
                            module: 'friend', event: '好友摘要批次探测', result: 'promoted', batchSize: fastSummaryBatchSize,
                        });
                    }
                }
                else {
                    const shouldLogFallback = options.silentBatchFallback !== true
                        && (fastSummaryBatchSize !== FAST_FARMING_PROFILE.summaryFallbackBatchSize
                            || !fastSummaryBatchSizeConfirmed);
                    fastSummaryBatchSize = FAST_FARMING_PROFILE.summaryFallbackBatchSize;
                    fastSummaryBatchSizeConfirmed = true;
                    if (shouldLogFallback) {
                        log('好友', `好友摘要大批次返回不完整，已自动退回每批 ${fastSummaryBatchSize} 人并补查遗漏`, {
                            module: 'friend', event: '好友摘要批次探测', result: 'fallback',
                            requested: batch.length, returned: batchFriends.length, missing: missingGids.length,
                        });
                    }
                }
            }
            recordFastSummarySuccess();
            fastSummarySuccessfulBatches++;
            if (fastSummaryConcurrency === 1 && fastSummarySuccessfulBatches >= 5) {
                fastSummaryConcurrency = 2;
                fastSummarySuccessfulBatches = 0;
            }
            else if (fastSummaryConcurrency < MAX_FAST_SUMMARY_CONCURRENCY && fastSummarySuccessfulBatches >= FAST_SUMMARY_PROMOTION_BATCHES) {
                fastSummaryConcurrency++;
                fastSummarySuccessfulBatches = 0;
                log('好友', `好友摘要请求稳定，已自动提升至 ${fastSummaryConcurrency} 并发（约 ${fastSummaryConcurrency * fastSummaryBatchSize} 人/波）`, {
                    module: 'friend', event: '好友摘要自适应并发', result: 'promoted', concurrency: fastSummaryConcurrency,
                });
            }
            if (typeof options.onBatch === 'function') {
                options.onBatch(batchFriends, { batchIndex: current.batchIndex, batchCount: batches.length });
            }
            if (missingGids.length > 0) {
                const fallbackSize = FAST_FARMING_PROFILE.summaryFallbackBatchSize;
                for (let offset = 0; offset < missingGids.length; offset += fallbackSize) {
                    await requestBatch({
                        index: i + offset,
                        batchIndex: current.batchIndex,
                        batch: missingGids.slice(offset, offset + fallbackSize),
                    }, true);
                }
            }
        }
        catch (e) {
            if (summaryScanAborted)
                return;
            recordFastSummaryPressure(e);
            if (fastSummary) {
                summaryScanAborted = true;
                enterFastSummaryProtection(e, batch, knownGids.length);
                return;
            }
            if (batch.length > FAST_FARMING_PROFILE.summaryFallbackBatchSize) {
                fastSummaryBatchSize = FAST_FARMING_PROFILE.summaryFallbackBatchSize;
                fastSummaryBatchSizeConfirmed = true;
                fastSummaryConcurrency = Math.max(1, fastSummaryConcurrency - 1);
                fastSummarySuccessfulBatches = 0;
                const fallbackSize = FAST_FARMING_PROFILE.summaryFallbackBatchSize;
                for (let offset = 0; offset < batch.length; offset += fallbackSize) {
                    await requestBatch({
                        index: i + offset,
                        batchIndex: current.batchIndex,
                        batch: batch.slice(offset, offset + fallbackSize),
                    }, true);
                }
                return;
            }
            if (!retry && isFastSummaryPressureError(e)) {
                fastSummaryConcurrency = Math.max(1, fastSummaryConcurrency - 1);
                fastSummarySuccessfulBatches = 0;
                await randomDelay(300, 600);
                return requestBatch(current, true);
            }
            if (batch.length > 35) {
                fastSummaryConcurrency = 1;
                fastSummarySuccessfulBatches = 0;
                const middle = Math.ceil(batch.length / 2);
                await requestBatch({ index: i, batchIndex: current.batchIndex, batch: batch.slice(0, middle) }, true);
                await randomDelay(100, 200);
                await requestBatch({ index: i + middle, batchIndex: current.batchIndex, batch: batch.slice(middle) }, true);
                return;
            }
            logWarn('好友', `QQ 新好友接口分批请求失败(${i + 1}-${i + batch.length}/${knownGids.length}): ${e.message}`, {
                module: 'friend', event: '好友列表接口', result: 'error', method: 'GetGameFriends', batchSize: batch.length,
            });
        }
    }
    async function worker() {
        while (nextBatch < batches.length && !summaryScanAborted) {
            const current = batches[nextBatch++];
            if (current.index > 0)
                await randomDelay(50, 100);
            await requestBatch(current);
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, () => worker()));
    if (fastSummary && !summaryScanAborted) {
        fastSummaryFailureStreak = 0;
        fastSummaryRetryNotBefore = 0;
        if (fastSummaryProtection) {
            fastSummaryProtectedSuccesses += 1;
            if (fastSummaryProtectedSuccesses >= 2) {
                fastSummaryProtection = false;
                fastSummaryProtectedSuccesses = 0;
                fastSummaryBatchSize = FAST_FARMING_PROFILE.summaryProbeBatchSize;
                fastSummaryBatchSizeConfirmed = false;
                log('好友', `好友摘要保护性扫描连续成功，恢复每批 ${fastSummaryBatchSize} 人探测`, {
                    module: 'friend', event: '好友摘要保护', result: 'recovered', batchSize: fastSummaryBatchSize,
                });
            }
        }
    }
    return dedupeFriendsByGid(allFriends);
}
async function fetchQqFriendsByLegacyMethod() {
    return extractReplyFriends(await friendProtocol.getAll());
}
async function fetchWechatRanchFriendSummary() {
    const wechatRanchSyncTimeoutMs = 10000;
    const reply = await friendProtocol.getAll();
    const sourceFriends = dedupeFriendsByGid(extractReplyFriends(reply));
    const knownGids = normalizeFriendGids(sourceFriends.map(friend => friend && friend.gid));
    if (knownGids.length === 0) {
        return buildFriendReply([], { status: 'success', requested: 0 });
    }
    const sourceByGid = new Map(sourceFriends.map(friend => [toNum(friend.gid), friend]));
    const matched = new Map();
    const failures = [];
    const fallbackBatchSize = 100;
    const requestSummaryBatch = async (gids) => {
        try {
            const ranchReply = await friendProtocol.getRanchGameFriends(gids, {
                timeoutMs: wechatRanchSyncTimeoutMs,
                requestOptions: { skipGlobalReconnect: true },
            });
            const requested = new Set(gids);
            for (const friend of dedupeFriendsByGid(ranchReply?.friends || [])) {
                const gid = toNum(friend && friend.gid);
                if (requested.has(gid))
                    matched.set(gid, friend);
            }
        }
        catch (error) {
            failures.push(error);
        }
    };
    await requestSummaryBatch(knownGids);
    const missingGids = knownGids.filter(gid => !matched.has(gid));
    for (let offset = 0; offset < missingGids.length; offset += fallbackBatchSize) {
        await requestSummaryBatch(missingGids.slice(offset, offset + fallbackBatchSize));
    }
    const friends = [...matched.values()].map(summary => {
        const source = sourceByGid.get(toNum(summary.gid)) || {};
        return {
            ...source,
            ...summary,
            name: source.name || summary.name || '',
            remark: source.remark || summary.remark || '',
            avatar_url: source.avatar_url || summary.avatar_url || '',
        };
    });
    if (friends.length === 0) {
        const requestError = failures[0];
        const errorMessage = String(requestError?.message || 'GetGameFriends 未返回牧场好友摘要').replace(/[\r\n]+/g, ' ').slice(0, 240);
        logWarn('牧场', `微信牧场好友摘要失败：${errorMessage}`, {
            module: 'ranch', event: 'ranch_friend_summary_fetch', result: 'error',
            method: 'GetGameFriends', reason: requestError ? 'request_failed' : 'empty_response',
            error: errorMessage, requested: knownGids.length, returned: 0,
            failedRequests: failures.length, globalSceneId: 2,
            timeoutMs: wechatRanchSyncTimeoutMs,
        });
        return buildFriendReply([], {
            status: 'unavailable',
            reason: requestError ? 'request_failed' : 'empty_response',
            error: requestError,
            requested: knownGids.length,
        });
    }
    if (failures.length > 0) {
        logWarn('牧场', `微信牧场好友摘要补查请求失败 ${failures.length} 次`, {
            module: 'ranch', event: 'ranch_friend_summary_fetch', result: 'partial',
            method: 'GetGameFriends',
            failedRequests: failures.length, globalSceneId: 2,
        });
    }
    return buildFriendReply(friends, {
        status: friends.length === knownGids.length ? 'success' : 'partial',
        requested: knownGids.length,
    });
}
function inFriendQuietHours(now = null) {
    const cfg = getFriendQuietHours();
    if (!cfg || !cfg.enabled)
        return false;
    return isGameTimeInRange(cfg.start, cfg.end, now);
}
// ============ 好友 API ============
async function waitForFriendConnection(timeoutMs = 15000) {
    const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
    while (!isConnected() && Date.now() < deadline) {
        await sleep(250);
    }
    return isConnected();
}
function getFriendSummarySignature(gids) {
    return normalizeFriendGids(gids).sort((a, b) => a - b).join(',');
}
function cloneFriendSummary(friends) {
    return (Array.isArray(friends) ? friends : []).map(friend => ({
        ...friend,
        plant: friend && friend.plant && typeof friend.plant === 'object'
            ? { ...friend.plant }
            : friend && friend.plant,
    }));
}
function getReusableFriendSummary(targetGids, forceRefresh = false) {
    const snapshot = sharedFriendSummarySnapshot;
    if (forceRefresh || !snapshot)
        return null;
    if (snapshot.signature !== getFriendSummarySignature(targetGids))
        return null;
    if (Date.now() - snapshot.capturedAt > FRIEND_SUMMARY_SNAPSHOT_TTL_MS)
        return null;
    return cloneFriendSummary(snapshot.friends);
}
async function fetchSharedFriendSummaries(targetGids, forceRefresh = false) {
    const signature = getFriendSummarySignature(targetGids);
    const reusable = getReusableFriendSummary(targetGids, forceRefresh);
    if (reusable) {
        return {
            status: 'success',
            friends: reusable,
            requested: normalizeFriendGids(targetGids).length,
            returned: reusable.length,
            shared: true,
        };
    }
    // A help and a steal tick can become due together. Let the first request
    // finish, then reuse it when the friend set is still the same.
    if (sharedFriendSummaryInFlight) {
        await sharedFriendSummaryInFlight.catch(() => null);
        const afterWait = getReusableFriendSummary(targetGids, forceRefresh);
        if (afterWait) {
            return {
                status: 'success',
                friends: afterWait,
                requested: normalizeFriendGids(targetGids).length,
                returned: afterWait.length,
                shared: true,
            };
        }
    }
    const request = friendOpenIdSync.fetchSummaries({
        knownGids: targetGids,
        hydrateMissing: gids => fetchQqFriendsByKnownGids({
            gids,
            concurrency: 1,
            fastSummary: false,
        }),
    });
    sharedFriendSummaryInFlight = request;
    try {
        const result = await request;
        if (result.status === 'success') {
            sharedFriendSummarySnapshot = {
                signature,
                capturedAt: Date.now(),
                friends: cloneFriendSummary(result.friends),
            };
        }
        return result;
    }
    finally {
        if (sharedFriendSummaryInFlight === request)
            sharedFriendSummaryInFlight = null;
    }
}
async function getAllFriends(forceSync = false, options = {}) {
    if (!await waitForFriendConnection(15000)) {
        throw new Error('好友服务尚未连接，稍后自动重试');
    }
    const isQQ = CONFIG.platform === 'qq';
    if (isQQ) {
        const fastSummaryOnly = options.fastSummary === true;
        const syncSummary = options.syncSummary === true;
        const ranchSummary = options.ranchSummary === true;
        if (!Array.isArray(options.gids) && options.skipRecentVisitorsSync !== true) {
            await syncKnownFriendGidsFromRecentVisitors(forceSync);
        }
        const targetGids = Array.isArray(options.gids)
            ? normalizeFriendGids(options.gids)
            : getEffectiveKnownQqFriendGids();
        const summaryTargetCount = targetGids.length;
        if (ranchSummary && summaryTargetCount === 0) {
            return buildFriendReply([], { status: 'unavailable', reason: 'known_gids_empty' });
        }
        if (syncSummary && !Array.isArray(options.gids) && targetGids.length > 0) {
            if (!ranchSummary && !syncAllConfirmed && !syncAllStartLogged) {
                syncAllStartLogged = true;
                log('好友', '开始获取好友列表', {
                    module: 'friend',
                    event: '获取好友列表',
                    result: 'start',
                    requested: summaryTargetCount,
                });
            }
            // A scene owner must not await work started outside its barrier:
            // that work may still have RPCs waiting for this owner to finish.
            const shareSummary = !ranchSummary && options.shareSummary !== false;
            const syncResult = shareSummary
                ? await fetchSharedFriendSummaries(targetGids, forceSync)
                : await friendOpenIdSync.fetchSummaries({
                    knownGids: targetGids,
                    ...(ranchSummary ? { globalSceneId: 2, requireComplete: true, allowPartialMappings: true } : {}),
                    hydrateMissing: gids => fetchQqFriendsByKnownGids({
                        gids,
                        concurrency: 1,
                        fastSummary: false,
                    }),
                });
            const complete = syncResult.friends?.length === summaryTargetCount;
            if (ranchSummary) {
                if (syncResult.status === 'success' || (syncResult.status === 'incomplete' && syncResult.returned > 0)) {
                    return buildFriendReply(syncResult.friends, {
                        status: complete ? 'success' : 'partial', requested: summaryTargetCount,
                    });
                }
                return buildFriendReply([], { status: 'unavailable', reason: syncResult.reason || syncResult.status, error: syncResult.error });
            }
            if (syncResult.status === 'success') {
                syncKnownFriendGidsFromFriends(syncResult.friends);
                if (complete)
                    friendRegistry.replace(syncResult.friends, { source: 'SyncAll', complete: true });
                else
                    friendRegistry.upsert(syncResult.friends, { source: 'SyncAll', complete: false });
                if (typeof options.onBatch === 'function') {
                    await options.onBatch(syncResult.friends, {
                        batchIndex: 0,
                        batchCount: 1,
                        source: 'sync-all',
                    });
                }
                if (!syncAllConfirmed) {
                    syncAllConfirmed = true;
                    log('好友', `获取好友列表成功，共 ${syncResult.friends.length} 位好友`, {
                        module: 'friend', event: '获取好友列表', result: 'ok',
                        requested: syncResult.requested, returned: syncResult.returned,
                        transport: 'SyncAll',
                    });
                }
                return buildFriendReply(syncResult.friends, { status: complete ? 'success' : 'partial' });
            }
            const shouldLogFallback = Date.now() - lastSyncAllFallbackLogAt >= 30 * 1000;
            if (shouldLogFallback && ['failed', 'incomplete'].includes(syncResult.status)) {
                lastSyncAllFallbackLogAt = Date.now();
                logWarn('好友', `共享 SyncAll ${syncResult.status === 'incomplete' ? '返回不完整' : '请求失败'}，本轮跳过并等待下次重试`, {
                    module: 'friend', event: '好友摘要', result: 'retry',
                    reason: syncResult.reason,
                    requested: syncResult.requested,
                    returned: syncResult.returned,
                    error: String((syncResult.error && syncResult.error.message) || ''),
                });
            }
            if (!needsInitialMappingBootstrap(syncResult)) {
                // 已有缓存后只接受最新 SyncAll 结果。失败、冷却或补查异常时
                // 本轮不使用旧摘要执行务农，也不再触发原完整扫描。
                return buildFriendReply([], {
                    status: 'unavailable',
                    reason: syncResult.reason || syncResult.status,
                    error: syncResult.error,
                });
            }
        }
        // 快速模式仅在首次缺少大量 open_id 映射时使用一次原摘要流程建缓存。
        const knownGidOptions = syncSummary
            ? { ...options, fastSummary: false, silentBatchFallback: true }
            : options;
        const friendsFromKnownGids = await fetchQqFriendsByKnownGids(knownGidOptions);
        if (friendsFromKnownGids.length > 0) {
            syncKnownFriendGidsFromFriends(friendsFromKnownGids);
            if (syncSummary) {
                friendOpenIdSync.markHydrationResult(targetGids, friendsFromKnownGids);
            }
            return buildFriendReply(friendsFromKnownGids, {
                status: friendsFromKnownGids.length === summaryTargetCount ? 'success' : 'partial',
            });
        }
        if (Array.isArray(options.gids)) {
            return buildFriendReply([], { status: 'unavailable', reason: 'target_summary_empty', requested: summaryTargetCount });
        }
        if (fastSummaryOnly && summaryTargetCount > 0) {
            const fallbackFriends = Array.isArray(options.fallbackFriends) ? options.fallbackFriends : [];
            return buildFriendReply(fallbackFriends, {
                status: fallbackFriends.length > 0 ? 'stale' : 'unavailable',
                reason: fallbackFriends.length > 0 ? 'using_last_successful_summary' : 'summary_unavailable',
            });
        }
        try {
            const legacyFriends = dedupeFriendsByGid(await fetchQqFriendsByLegacyMethod());
            if (legacyFriends.length > 0) {
                syncKnownFriendGidsFromFriends(legacyFriends);
            }
            else if (getEffectiveKnownQqFriendGids().length === 0) {
                logWarn('好友', 'QQ 好友列表为空；若近期接口已切到 GetGameFriends，请先在好友页维护已知好友 GID 列表', {
                    module: 'friend',
                    event: '好友列表接口',
                    result: 'empty',
                });
            }
            return buildFriendReply(legacyFriends);
        }
        catch (e) {
            if (getEffectiveKnownQqFriendGids().length === 0) {
                throw new Error(`QQ 好友列表获取失败，请先在好友页维护已知好友 GID 列表。${e.message}`);
            }
            throw e;
        }
    }
    if (options.ranchSummary === true) {
        return fetchWechatRanchFriendSummary();
    }
    return friendProtocol.getAll();
}
async function acceptFriends(gids) {
    const reply = await friendProtocol.acceptFriends(gids);
    const friends = Array.isArray(reply && reply.friends) ? reply.friends : [];
    if (friends.length > 0)
        syncNewFriendGids(friends);
    return reply;
}
async function getApplications() {
    return friendProtocol.getApplications({ timeoutMs: 15000 });
}
async function enterFriendFarm(friendGid, options = {}) {
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : undefined;
    const requestOptions = options.background === true
        ? { lane: 'background', backgroundWaitMs: options.backgroundWaitMs }
        : {};
    const reply = await friendProtocol.enter(friendGid, { timeoutMs, requestOptions });
    farmVisitDenials.forget(friendGid);
    farmLocation.setFriend(friendGid, options.source || 'friend-enter');
    const dogInfo = updateDogCacheFromEnterReply(friendGid, options.friendName || '', reply, options.source || 'friend-enter');
    Object.defineProperty(reply, '_detectedDogInfo', {
        value: dogInfo,
        enumerable: false,
        configurable: true,
    });
    return reply;
}
async function leaveFriendFarm(friendGid, options = {}) {
    try {
        const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : undefined;
        const requestOptions = options.background === true
            ? { lane: 'background', backgroundWaitMs: options.backgroundWaitMs }
            : {};
        await friendProtocol.leave(friendGid, { timeoutMs, requestOptions });
        farmLocation.setHome(options.source || 'friend-leave');
        return true;
    }
    catch {
        farmLocation.setUnknown('friend-leave-failed');
        return false;
    }
}
/**
 * 检查是否需要重置每日限制 (0点刷新)
 */
function checkDailyReset() {
    const today = getTodayKey();
    if (lastResetDate !== today) {
        if (lastResetDate !== '') {
            log('系统', '跨日重置，清空操作限制缓存');
        }
        operationLimits.clear();
        canGetHelpExp = true;
        if (helpAutoDisabledByLimit) {
            helpAutoDisabledByLimit = false;
            log('好友', '新的一天已开始，自动恢复帮忙操作功能', {
                module: 'friend',
                event: '好友巡查循环',
                result: 'ok',
            });
        }
        lastResetDate = today;
    }
}
function autoDisableHelpByExpLimit() {
    if (!canGetHelpExp)
        return;
    canGetHelpExp = false;
    helpAutoDisabledByLimit = true;
    log('好友', '今日帮助经验已达上限，自动停止帮忙', {
        module: 'friend',
        event: '好友巡查循环',
        result: 'ok',
    });
}
/**
 * 更新操作限制状态
 */
function updateOperationLimits(limits) {
    if (!limits || limits.length === 0)
        return;
    checkDailyReset();
    for (const limit of limits) {
        const id = toNum(limit.id);
        if (id > 0) {
            const data = {
                dayTimes: toNum(limit.day_times),
                dayTimesLimit: toNum(limit.day_times_lt),
                dayExpTimes: toNum(limit.day_exp_times),
                dayExpTimesLimit: toNum(limit.day_ex_times_lt), // 协议字段名为 day_ex_times_lt
            };
            operationLimits.set(id, data);
        }
    }
}
function canGetExpByCandidates(opIds = []) {
    const ids = Array.isArray(opIds) ? opIds : [opIds];
    for (const id of ids) {
        if (canGetExp(toNum(id)))
            return true;
    }
    return false;
}
/**
 * 检查某操作是否还能获得经验
 */
function canGetExp(opId) {
    const limit = operationLimits.get(opId);
    if (!limit)
        return false; // 没有限制信息，保守起见不帮助（等待限制数据）
    if (limit.dayExpTimesLimit <= 0)
        return true; // 没有经验上限
    return limit.dayExpTimes < limit.dayExpTimesLimit;
}
/**
 * 检查某操作是否还有次数
 */
function canOperate(opId) {
    const limit = operationLimits.get(opId);
    if (!limit)
        return true;
    if (limit.dayTimesLimit <= 0)
        return true;
    return limit.dayTimes < limit.dayTimesLimit;
}
/**
 * 获取某操作剩余次数
 */
function getRemainingTimes(opId) {
    const limit = operationLimits.get(opId);
    if (!limit || limit.dayTimesLimit <= 0)
        return 999;
    return Math.max(0, limit.dayTimesLimit - limit.dayTimes);
}
/**
 * 获取操作限制详情 (供管理面板使用)
 */
function getOperationLimits() {
    const result = {};
    for (const id of [10001, 10002, 10003, 10004, 10005, 10006, 10007, 10008]) {
        const limit = operationLimits.get(id);
        if (limit) {
            result[id] = {
                name: OP_NAMES[id] || `#${id}`,
                ...limit,
                remaining: getRemainingTimes(id),
            };
        }
    }
    return result;
}
async function helpWater(friendGid, landIds, stopWhenExpLimit = false) {
    const beforeExp = toNum((getUserState() || {}).exp);
    const reply = await friendProtocol.plantAction('WaterLand', 'WaterLandRequest', 'WaterLandReply', friendGid, landIds, { requestOptions: { idempotencyKey: friendWriteKey('WaterLand', friendGid, landIds), idempotencyTtlMs: 8000 } });
    updateOperationLimits(reply.operation_limits);
    if (stopWhenExpLimit) {
        await sleep(200);
        const afterExp = toNum((getUserState() || {}).exp);
        if (afterExp <= beforeExp)
            autoDisableHelpByExpLimit();
    }
    return reply;
}
async function helpWeed(friendGid, landIds, stopWhenExpLimit = false) {
    const beforeExp = toNum((getUserState() || {}).exp);
    const reply = await friendProtocol.plantAction('WeedOut', 'WeedOutRequest', 'WeedOutReply', friendGid, landIds, { requestOptions: { idempotencyKey: friendWriteKey('WeedOut', friendGid, landIds), idempotencyTtlMs: 8000 } });
    updateOperationLimits(reply.operation_limits);
    if (stopWhenExpLimit) {
        await sleep(200);
        const afterExp = toNum((getUserState() || {}).exp);
        if (afterExp <= beforeExp)
            autoDisableHelpByExpLimit();
    }
    return reply;
}
async function helpInsecticide(friendGid, landIds, stopWhenExpLimit = false) {
    const beforeExp = toNum((getUserState() || {}).exp);
    const reply = await friendProtocol.plantAction('Insecticide', 'InsecticideRequest', 'InsecticideReply', friendGid, landIds, { requestOptions: { idempotencyKey: friendWriteKey('Insecticide', friendGid, landIds), idempotencyTtlMs: 8000 } });
    updateOperationLimits(reply.operation_limits);
    if (stopWhenExpLimit) {
        await sleep(200);
        const afterExp = toNum((getUserState() || {}).exp);
        if (afterExp <= beforeExp)
            autoDisableHelpByExpLimit();
    }
    return reply;
}
async function stealHarvest(friendGid, landIds) {
    const configuredMs = getConfiguredOperationDelayMs('steal');
    if (configuredMs > 0)
        await sleep(configuredMs);
    const reply = await friendProtocol.plantAction('Harvest', 'HarvestRequest', 'HarvestReply', friendGid, landIds, {
        extra: { is_all: true },
        requestOptions: { idempotencyKey: friendWriteKey('Harvest', friendGid, landIds), idempotencyTtlMs: 8000 },
    });
    updateOperationLimits(reply.operation_limits);
    return reply;
}
async function putPlantItems(friendGid, landIds, RequestType, ReplyType, method) {
    let ok = 0;
    const ids = Array.isArray(landIds) ? landIds : [];
    for (const landId of ids) {
        try {
            const body = RequestType.encode(RequestType.create({
                land_ids: [toLong(landId)],
                host_gid: toLong(friendGid),
            })).finish();
            const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', method, body, undefined, {
                idempotencyKey: friendWriteKey(method, friendGid, [landId]), idempotencyTtlMs: 8000,
            });
            const reply = ReplyType.decode(replyBody);
            updateOperationLimits(reply.operation_limits);
            ok++;
        }
        catch (e) {
            // 检查是否是次数已达上限的错误
            if (e.message && e.message.includes('1001046')) {
                // 放虫/放草次数已达上限，静默停止
                break; // 次数用完，立即停止
            }
            // 记录其他错误
            log('好友', `放虫/放草失败: landId=${landId}, 错误: ${e.message}`, { module: 'friend', event: '放虫放草失败', landId, error: e.message });
            await randomDelay(2000, 3500);
        }
        if (ok > 0) {
            await randomDelay(2000, 3500);
        }
    }
    return ok;
}
async function putPlantItemsDetailed(friendGid, landIds, RequestType, ReplyType, method, options = {}) {
    let ok = 0;
    const failed = [];
    const ids = Array.isArray(landIds) ? landIds : [];
    let delayMinMs = Math.max(0, Number(options.delayMinMs) || 300);
    let delayMaxMs = Math.max(0, Number(options.delayMaxMs) || 500);
    if (delayMinMs > delayMaxMs)
        [delayMinMs, delayMaxMs] = [delayMaxMs, delayMinMs];
    for (const landId of ids) {
        try {
            const body = RequestType.encode(RequestType.create({
                land_ids: [toLong(landId)],
                host_gid: toLong(friendGid),
            })).finish();
            const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', method, body, undefined, {
                idempotencyKey: friendWriteKey(method, friendGid, [landId]), idempotencyTtlMs: 8000,
            });
            const reply = ReplyType.decode(replyBody);
            updateOperationLimits(reply.operation_limits);
            ok++;
        }
        catch (e) {
            failed.push({ landId, reason: e && e.message ? e.message : '未知错误' });
        }
        if (ok > 0) {
            await randomDelay(delayMinMs, delayMaxMs);
        }
    }
    return { ok, failed };
}
async function putInsects(friendGid, landIds) {
    return putPlantItems(friendGid, landIds, types.PutInsectsRequest, types.PutInsectsReply, 'PutInsects');
}
async function putWeeds(friendGid, landIds) {
    return putPlantItems(friendGid, landIds, types.PutWeedsRequest, types.PutWeedsReply, 'PutWeeds');
}
async function putInsectsDetailed(friendGid, landIds, options = {}) {
    return putPlantItemsDetailed(friendGid, landIds, types.PutInsectsRequest, types.PutInsectsReply, 'PutInsects', options);
}
async function putWeedsDetailed(friendGid, landIds, options = {}) {
    return putPlantItemsDetailed(friendGid, landIds, types.PutWeedsRequest, types.PutWeedsReply, 'PutWeeds', options);
}
async function checkCanOperateRemote(friendGid, operationId) {
    if (!types.CheckCanOperateRequest || !types.CheckCanOperateReply) {
        return { canOperate: true, canStealNum: 0 };
    }
    try {
        const body = types.CheckCanOperateRequest.encode(types.CheckCanOperateRequest.create({
            host_gid: toLong(friendGid),
            operation_id: toLong(operationId),
        })).finish();
        const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'CheckCanOperate', body);
        const reply = types.CheckCanOperateReply.decode(replyBody);
        return {
            canOperate: !!reply.can_operate,
            canStealNum: toNum(reply.can_steal_num),
        };
    }
    catch {
        // 预检查失败时降级为不拦截，避免因协议抖动导致完全不操作
        return { canOperate: true, canStealNum: 0 };
    }
}
// ============ 好友土地分析 ============
function analyzeFriendLands(lands, myGid, friendName = '', options = {}) {
    const { plantBlacklist = null, allowGoldenFruitSteal = false } = options;
    const result = {
        stealable: [], // 可偷
        stealableInfo: [], // 可偷植物信息 { landId, plantId, name }
        needWater: [], // 需要浇水
        needWeed: [], // 需要除草
        needBug: [], // 需要除虫
        canPutWeed: [], // 可以放草
        canPutBug: [], // 可以放虫
    };
    const landsMap = buildLandMap(lands);
    for (const land of lands) {
        const id = toNum(land.id);
        if (isOccupiedSlaveLand(land, landsMap)) {
            continue;
        }
        const plant = land.plant;
        if (!plant || !plant.phases || plant.phases.length === 0) {
            continue;
        }
        const currentPhase = getCurrentPhase(plant.phases, false, `[${friendName}]土地#${id}`);
        if (!currentPhase) {
            continue;
        }
        const phaseVal = currentPhase.phase;
        if (phaseVal === PlantPhase.MATURE) {
            if (plant.stealable) {
                const plantId = toNum(plant.id);
                const plantName = getPlantName(plantId) || plant.name || '未知';
                // 获取种子ID用于黑名单检查（前端黑名单使用seedId）
                const plantCfg = getPlantById(plantId);
                const seedId = plantCfg ? toNum(plantCfg.seed_id) : 0;
                // 蔬菜黑名单过滤 - 使用seedId检查
                if (shouldSkipBlacklistedPlant({
                    seedId,
                    plant,
                    currentPhase,
                    plantBlacklist,
                    allowGoldenFruitSteal,
                })) {
                    // log('好友', `${friendName} 土地#${id}: ${plantName}(${plantId},种子${seedId}) 被蔬菜黑名单过滤跳过`,
                    //     {
                    //     module: 'friend', event: '蔬菜黑名单跳过', friendName, landId: id, plantId, seedId, plantName
                    // });
                    continue;
                }
                result.stealable.push(id);
                result.stealableInfo.push({ landId: id, plantId, name: plantName });
            }
            continue;
        }
        if (phaseVal === PlantPhase.DEAD)
            continue;
        // 帮助操作
        if (toNum(plant.dry_num) > 0)
            result.needWater.push(id);
        if (plant.weed_owners && plant.weed_owners.length > 0)
            result.needWeed.push(id);
        if (plant.insect_owners && plant.insect_owners.length > 0)
            result.needBug.push(id);
        // 捣乱操作: 检查是否可以放草/放虫
        // 条件: 植物未成熟 + 没有草/虫且我没放过 + 每块地最多2个草/虫
        if (phaseVal !== PlantPhase.MATURE) {
            const weedOwners = plant.weed_owners || [];
            const insectOwners = plant.insect_owners || [];
            const iAlreadyPutWeed = weedOwners.some(gid => toNum(gid) === myGid);
            const iAlreadyPutBug = insectOwners.some(gid => toNum(gid) === myGid);
            // 每块地最多2个草/虫，且我没放过
            if (weedOwners.length < 2 && !iAlreadyPutWeed) {
                result.canPutWeed.push(id);
            }
            if (insectOwners.length < 2 && !iAlreadyPutBug) {
                result.canPutBug.push(id);
            }
        }
    }
    return result;
}
/**
 * 获取好友列表 (供面板)
 */
async function getFriendsList(forceSync = false, options = {}) {
    let requestRevision = -1;
    try {
        // 检查缓存
        const now = Date.now();
        if (!forceSync && friendsListCache && (now - friendsListCacheTime) < getFriendsListCacheTtlMs()) {
            return friendsListCache;
        }
        requestRevision = ++friendsListRequestRevision;
        if (forceSync) {
            log('好友', '开始获取好友列表', { module: 'friend', event: '获取好友列表' });
        }
        // The imported open_id mapping is the authoritative QQ friend source.
        // Using the legacy GID-only endpoint here can return only the small
        // recent-friend subset even when hundreds of mappings are available.
        const reply = await getAllFriends(forceSync, { syncSummary: true, shareSummary: options.shareSummary });
        const fetchStatus = reply && reply._fetchStatus;
        if (fetchStatus && fetchStatus.status === 'unavailable') {
            throw new Error(`好友摘要暂不可用${fetchStatus.reason ? `（${fetchStatus.reason}）` : ''}`);
        }
        const friends = reply.game_friends || [];
        const state = getUserState();
        const result = friends
            .filter(f => toNum(f.gid) !== state.gid && f.name !== '小小农夫' && f.remark !== '小小农夫')
            .map(f => ({
            gid: toNum(f.gid),
            name: f.remark || f.name || `GID:${toNum(f.gid)}`,
            avatarUrl: String(f.avatar_url || '').trim(),
            level: toNum(f.level),
            gold: toNum(f.gold),
            ...getFriendStatus(f, getServerTimeSec()),
            plant: f.plant ? {
                steal_plant_num: toNum(f.plant.steal_plant_num),
                dry_num: toNum(f.plant.dry_num),
                weed_num: toNum(f.plant.weed_num),
                insect_num: toNum(f.plant.insect_num),
                stealNum: toNum(f.plant.steal_plant_num),
                dryNum: toNum(f.plant.dry_num),
                weedNum: toNum(f.plant.weed_num),
                insectNum: toNum(f.plant.insect_num),
            } : null,
        }))
            .sort((a, b) => {
            // 固定顺序：先按名称，再按 GID，避免刷新时顺序抖动
            const an = String(a.name || '');
            const bn = String(b.name || '');
            const byName = an.localeCompare(bn, 'zh-CN');
            if (byName !== 0)
                return byName;
            return Number(a.gid || 0) - Number(b.gid || 0);
        });
        if (requestRevision !== friendsListRequestRevision) {
            return friendsListCache || friendRegistry.values();
        }
        // 更新缓存
        friendsListCache = result;
        friendsListCacheTime = Date.now();
        friendsListFetchStatus = {
            ...(fetchStatus || { status: 'success' }),
            returned: result.length,
            warning: fetchStatus?.status && fetchStatus.status !== 'success'
                ? `好友资料返回不完整（${result.length}${fetchStatus.requested ? `/${fetchStatus.requested}` : ''} 位）`
                : '',
        };
        // 填充已缓存的护主犬信息
        try {
            const dogCache = loadDogCache();
            for (const f of result) {
                const d = dogCache[String(f.gid)];
                if (d) {
                    f.dogId = d.dogId || 0;
                    f.dogName = d.dogName || '';
                    f.dogLevel = d.dogLevel || 0;
                }
            }
        }
        catch (_) { }
        if (fetchStatus?.status === 'partial')
            friendRegistry.upsert(result, { source: 'friends-list', complete: false });
        else
            friendRegistry.replace(result, { source: 'friends-list', complete: true });
        if (forceSync) {
            log('好友', `获取好友列表成功，共 ${result.length} 位好友`, {
                module: 'friend', event: '获取好友列表', result: 'ok', count: result.length,
            });
        }
        return result;
    }
    catch (e) {
        if (typeof requestRevision === 'number' && requestRevision !== friendsListRequestRevision) {
            return friendsListCache || friendRegistry.values();
        }
        const expectedSummaryWait = /^好友摘要暂不可用（(?:failure_cooldown|response_incomplete)）$/.test(String(e && e.message || ''));
        if (!expectedSummaryWait) {
            log('好友', `获取好友列表失败: ${e.message}`, {
                module: 'friend',
                event: '获取好友列表',
                result: 'error',
                error: e.message,
            });
        }
        const fallback = friendsListCache && friendsListCache.length > 0
            ? friendsListCache
            : friendRegistry.values();
        friendsListFetchStatus = {
            status: fallback.length > 0 ? 'partial' : 'unavailable',
            returned: fallback.length,
            warning: String(e && e.message || e || '好友资料暂不可用'),
            stale: fallback.length > 0,
        };
        return Array.isArray(fallback) ? fallback : [];
    }
}
async function getFriendsListDetailed(forceSync = false, options = {}) {
    const data = await getFriendsList(forceSync, options);
    const status = friendsListFetchStatus || { status: 'unknown', returned: data.length };
    return {
        data,
        partial: status.status !== 'success',
        warning: status.warning || '',
        requested: Number(status.requested) || 0,
        returned: Number(status.returned) || data.length,
    };
}
/**
 * 获取指定好友的农田详情 (进入-获取-离开)
 */
async function getFriendLandsDetail(friendGid) {
    try {
        const enterReply = await enterFriendFarm(friendGid);
        const lands = enterReply.lands || [];
        const state = getUserState();
        const plantBlacklist = getPlantBlacklist(state.accountId);
        const analyzed = analyzeFriendLands(lands, state.gid, '', { plantBlacklist });
        await leaveFriendFarm(friendGid);
        // CareerInfoGet is independent of the farm visit. Query it after Leave
        // so a slow career response cannot keep the friend farm occupied.
        const career = await getCareerInfoOrNull(friendGid);
        const landsList = [];
        const nowSec = getServerTimeSec();
        const landsMap = buildLandMap(lands);
        for (const land of lands) {
            const id = toNum(land.id);
            const level = toNum(land.level);
            const unlocked = !!land.unlocked;
            const { sourceLand, occupiedByMaster, masterLandId, occupiedLandIds, } = getDisplayLandContext(land, landsMap);
            if (!unlocked) {
                landsList.push({
                    id,
                    unlocked: false,
                    status: 'locked',
                    plantName: '',
                    phaseName: '未解锁',
                    level,
                    needWater: false,
                    needWeed: false,
                    needBug: false,
                    occupiedByMaster: false,
                    masterLandId: 0,
                    occupiedLandIds: [],
                    plantSize: 1,
                });
                continue;
            }
            const plant = sourceLand && sourceLand.plant;
            if (!plant || !plant.phases || plant.phases.length === 0) {
                landsList.push({
                    id,
                    unlocked: true,
                    status: 'empty',
                    plantName: '',
                    phaseName: '空地',
                    level,
                    occupiedByMaster,
                    masterLandId,
                    occupiedLandIds,
                    plantSize: 1,
                });
                continue;
            }
            const currentPhase = getCurrentPhase(plant.phases, false, '');
            if (!currentPhase) {
                landsList.push({
                    id,
                    unlocked: true,
                    status: 'empty',
                    plantName: '',
                    phaseName: '',
                    level,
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
            const plantSize = Math.max(1, toNum(plantCfg && plantCfg.size) || 1);
            const totalSeason = Math.max(1, toNum(plantCfg && plantCfg.seasons) || 1);
            const currentSeasonRaw = toNum(plant.season);
            const currentSeason = currentSeasonRaw > 0 ? Math.min(currentSeasonRaw, totalSeason) : 1;
            const maturePhase = Array.isArray(plant.phases)
                ? plant.phases.find((p) => p && toNum(p.phase) === PlantPhase.MATURE)
                : null;
            const matureBegin = maturePhase ? toTimeSec(maturePhase.begin_time) : 0;
            const matureInSec = matureBegin > nowSec ? (matureBegin - nowSec) : 0;
            const actualGrowTime = toNum(plant.grow_sec);
            const totalGrowTime = actualGrowTime > 0 ? actualGrowTime : getPlantGrowTime(plantId);
            const phaseName = resolvePlantPhaseName(plantId, matureBegin > 0 ? matureInSec : null, actualGrowTime, phaseVal);
            let landStatus = 'growing';
            if (phaseVal === PlantPhase.MATURE)
                landStatus = plant.stealable ? 'stealable' : 'harvested';
            else if (phaseVal === PlantPhase.DEAD)
                landStatus = 'dead';
            // 提取变异信息
            const phaseMutants = (currentPhase?.mutants || []).map((m) => ({
                mutantTime: toNum(m.mutant_time),
                configId: toNum(m.mutant_config_id),
                weatherId: toNum(m.weather_id),
            }));
            let mutantConfigIds = (plant.mutant_config_ids || []).map((id) => toNum(id));
            if (mutantConfigIds.length === 0 && phaseMutants.length > 0) {
                mutantConfigIds = [...new Set(phaseMutants.map((m) => m.configId).filter(Boolean))];
            }
            const mutantEffects = getMutantEffectsByIds(mutantConfigIds).map((effect) => {
                const phaseMutant = phaseMutants.find((item) => item.configId === effect.id);
                if (!phaseMutant)
                    return effect;
                const etaSec = phaseMutant.mutantTime > nowSec ? phaseMutant.mutantTime - nowSec : 0;
                return { ...effect, ...phaseMutant, etaSec, pending: etaSec > 0 };
            });
            landsList.push({
                id,
                unlocked: true,
                status: landStatus,
                plantName,
                seedId,
                seedImage,
                phaseName,
                currentSeason,
                totalSeason,
                level,
                matureInSec,
                totalGrowTime,
                needWater: toNum(plant.dry_num) > 0,
                needWeed: (plant.weed_owners && plant.weed_owners.length > 0),
                needBug: (plant.insect_owners && plant.insect_owners.length > 0),
                occupiedByMaster,
                masterLandId,
                occupiedLandIds,
                plantSize,
                mutantConfigIds,
                phaseMutants,
                mutantEffects,
                mutants: mutantEffects,
            });
        }
        return {
            lands: landsList,
            summary: analyzed,
            career,
        };
    }
    catch {
        return { lands: [], summary: {}, career: null };
    }
}
async function runBatchWithFallback(ids, batchFn, singleFn) {
    const target = Array.isArray(ids) ? ids.filter(Boolean) : [];
    if (target.length === 0)
        return 0;
    try {
        await batchFn(target);
        return target.length;
    }
    catch {
        let ok = 0;
        for (const landId of target) {
            try {
                await singleFn([landId]);
                ok++;
            }
            catch { /* ignore */ }
            await sleep(100);
        }
        return ok;
    }
}
/**
 * 面板手动好友操作（单个好友）
 * opType: 'steal' | 'farm' | 'water' | 'weed' | 'bug' | 'bad'
 */
async function doFriendOperationUnlocked(friendGid, opType, options = {}) {
    const gid = toNum(friendGid);
    if (!gid)
        return { ok: false, message: '无效好友ID', opType };
    let enterReply;
    try {
        enterReply = await enterFriendFarm(gid, { friendName: `GID:${gid}`, source: 'manual-operation' });
    }
    catch (e) {
        const handled = handleFriendEnterError(gid, `GID:${gid}`, e);
        if (handled.handled && handled.kind === 'blacklist') {
            return { ok: true, opType, count: 0, message: '好友已自动加入黑名单' };
        }
        if (handled.handled && handled.kind === 'invalid_removed') {
            return { ok: true, opType, count: 0, message: '好友 GID 已失效，已自动移出已知列表' };
        }
        return { ok: false, message: `进入好友农场失败: ${e.message}`, opType };
    }
    try {
        const lands = enterReply.lands || [];
        const state = getUserState();
        const plantBlacklist = getPlantBlacklist(state.accountId);
        const status = analyzeFriendLands(lands, state.gid, '', { plantBlacklist });
        let count = 0;
        if (opType === 'steal') {
            if (!status.stealable.length)
                return { ok: true, opType, count: 0, message: '没有可偷取土地' };
            const precheck = await checkCanOperateRemote(gid, 10008);
            if (!precheck.canOperate)
                return { ok: true, opType, count: 0, message: 'Ta已经被偷的精光了QAQ' };
            const maxNum = precheck.canStealNum > 0 ? precheck.canStealNum : status.stealable.length;
            const target = status.stealable.slice(0, maxNum);
            count = await runBatchWithFallback(target, (ids) => stealHarvest(gid, ids), (ids) => stealHarvest(gid, ids));
            if (count > 0) {
                recordOperation('steal', count);
                try {
                    const ugid = process.env.FARM_ACCOUNT_ID;
                    if (ugid)
                        addCareerSteal(String(ugid), 1);
                }
                catch (_) { }
                // 手动偷取成功后立即尝试出售一次果实
                try {
                    await sellAllFruits();
                }
                catch (e) {
                    logWarn('仓库', `手动偷取后自动出售失败: ${e.message}`, {
                        module: 'warehouse',
                        event: '偷菜后出售',
                        result: 'error',
                        mode: 'manual',
                    });
                }
            }
            return { ok: true, opType, count, message: `偷取完成 ${count} 块` };
        }
        if (opType === 'farm') {
            const farmingLandIds = [...new Set([
                    ...status.needWeed,
                    ...status.needBug,
                    ...status.needWater,
                ])];
            if (farmingLandIds.length === 0) {
                return { ok: true, opType, count: 0, message: '没有需要务农的土地' };
            }
            const { farming } = require('./farm');
            const reply = await farming(farmingLandIds, gid);
            if (reply && reply.operation_limits)
                updateOperationLimits(reply.operation_limits);
            const weedCount = status.needWeed.length;
            const bugCount = status.needBug.length;
            const waterCount = status.needWater.length;
            if (weedCount > 0)
                recordOperation('helpWeed', weedCount);
            if (bugCount > 0)
                recordOperation('helpBug', bugCount);
            if (waterCount > 0)
                recordOperation('helpWater', waterCount);
            count = weedCount + bugCount + waterCount;
            return { ok: true, opType, count, weedCount, bugCount, waterCount, message: `一键务农完成：除草${weedCount}/除虫${bugCount}/浇水${waterCount}` };
        }
        if (opType === 'water') {
            if (!status.needWater.length)
                return { ok: true, opType, count: 0, message: '没有可浇水土地' };
            const precheck = await checkCanOperateRemote(gid, 10007);
            if (!precheck.canOperate)
                return { ok: true, opType, count: 0, message: '浇水失败，来晚一步，可惜' };
            count = await runBatchWithFallback(status.needWater, (ids) => helpWater(gid, ids), (ids) => helpWater(gid, ids));
            if (count > 0)
                recordOperation('helpWater', count);
            return { ok: true, opType, count, message: `浇水完成 ${count} 块` };
        }
        if (opType === 'weed') {
            if (!status.needWeed.length)
                return { ok: true, opType, count: 0, message: '没有可除草土地' };
            const precheck = await checkCanOperateRemote(gid, 10005);
            if (!precheck.canOperate)
                return { ok: true, opType, count: 0, message: '除草失败，来晚一步，可惜' };
            count = await runBatchWithFallback(status.needWeed, (ids) => helpWeed(gid, ids), (ids) => helpWeed(gid, ids));
            if (count > 0)
                recordOperation('helpWeed', count);
            return { ok: true, opType, count, message: `除草完成 ${count} 块` };
        }
        if (opType === 'bug') {
            if (!status.needBug.length)
                return { ok: true, opType, count: 0, message: '没有可除虫土地' };
            const precheck = await checkCanOperateRemote(gid, 10006);
            if (!precheck.canOperate)
                return { ok: true, opType, count: 0, message: '除虫失败，来晚一步，可惜' };
            count = await runBatchWithFallback(status.needBug, (ids) => helpInsecticide(gid, ids), (ids) => helpInsecticide(gid, ids));
            if (count > 0)
                recordOperation('helpBug', count);
            return { ok: true, opType, count, message: `除虫完成 ${count} 块` };
        }
        if (opType === 'bad') {
            let bugCount = 0;
            let weedCount = 0;
            if (!status.canPutBug.length && !status.canPutWeed.length) {
                return { ok: true, opType, count: 0, bugCount: 0, weedCount: 0, message: '没有可捣乱土地' };
            }
            const bugExhausted = status.canPutBug.length === 0 || getRemainingTimes(10004) <= 0;
            const weedExhausted = status.canPutWeed.length === 0 || getRemainingTimes(10003) <= 0;
            if (bugExhausted && weedExhausted) {
                return { ok: true, opType, count: 0, bugCount: 0, weedCount: 0, dailyExhausted: true, message: '今日放虫和放草次数已用完' };
            }
            // 手动捣乱不依赖预检查，逐块执行（与 terminal-farm-main 保持一致）
            let failDetails = [];
            if (status.canPutBug.length && getRemainingTimes(10004) > 0) {
                const detailDelay = {
                    delayMinMs: options.landDelayMinMs,
                    delayMaxMs: options.landDelayMaxMs,
                };
                const bugRet = await putInsectsDetailed(gid, status.canPutBug, detailDelay);
                bugCount = bugRet.ok;
                failDetails = failDetails.concat((bugRet.failed || []).map(f => `放虫#${f.landId}:${f.reason}`));
                if (bugCount > 0)
                    recordOperation('bug', bugCount);
            }
            if (status.canPutWeed.length && getRemainingTimes(10003) > 0) {
                const detailDelay = {
                    delayMinMs: options.landDelayMinMs,
                    delayMaxMs: options.landDelayMaxMs,
                };
                const weedRet = await putWeedsDetailed(gid, status.canPutWeed, detailDelay);
                weedCount = weedRet.ok;
                failDetails = failDetails.concat((weedRet.failed || []).map(f => `放草#${f.landId}:${f.reason}`));
                if (weedCount > 0)
                    recordOperation('weed', weedCount);
            }
            count = bugCount + weedCount;
            if (count <= 0) {
                const reasonPreview = failDetails.slice(0, 2).join(' | ');
                return {
                    ok: true,
                    opType,
                    count: 0,
                    bugCount,
                    weedCount,
                    message: reasonPreview ? `捣乱失败: ${reasonPreview}` : '捣乱失败或今日次数已用完'
                };
            }
            return { ok: true, opType, count, bugCount, weedCount, message: `捣乱完成 虫${bugCount}/草${weedCount}` };
        }
        return { ok: false, opType, count: 0, message: '未知操作类型' };
    }
    catch (e) {
        return { ok: false, opType, count: 0, message: e.message || '操作失败' };
    }
    finally {
        try {
            await leaveFriendFarm(gid);
        }
        catch { /* ignore */ }
    }
}
async function doFriendOperation(friendGid, opType, options = {}) {
    const gid = toNum(friendGid);
    const type = String(opType || '');
    if (!gid)
        return { ok: false, message: '无效好友ID', opType: type };
    const key = `${gid}:${type}`;
    const existing = friendOperationInFlight.get(key);
    if (existing)
        return existing;
    const task = doFriendOperationUnlocked(gid, type, options);
    friendOperationInFlight.set(key, task);
    try {
        return await task;
    }
    finally {
        if (friendOperationInFlight.get(key) === task)
            friendOperationInFlight.delete(key);
    }
}
// ============ 拜访好友 ============
async function visitFriend(friend, totalActions, myGid, accountId, opts = {}) {
    const { gid, name } = friend;
    if (farmVisitDenials.has(gid))
        return { acted: false, entered: false };
    let enterReply;
    try {
        enterReply = await enterFriendFarm(gid, { friendName: name, source: 'friend-visit' });
    }
    catch (e) {
        const handled = handleFriendEnterError(gid, name, e);
        if (handled.handled) {
            return { acted: false, entered: false };
        }
        logWarn('好友', `进入 ${name} 农场失败: ${e.message}`, {
            module: 'friend', event: '进入农场', result: 'error', friendName: name, friendGid: gid
        });
        return { acted: false, entered: false };
    }
    const lands = enterReply.lands || [];
    if (lands.length === 0) {
        await leaveFriendFarm(gid);
        return { acted: false, entered: true };
    }
    const plantBlacklist = getPlantBlacklist(accountId);
    const allowGoldenFruitSteal = isAutomationOn('friend_steal', accountId)
        && isAutomationOn('friend_steal_gold', accountId);
    const status = analyzeFriendLands(lands, myGid, name, {
        plantBlacklist,
        allowGoldenFruitSteal,
    });
    // 执行操作
    const actions = [];
    // 1. 帮助操作 (除草/除虫/浇水)
    const helpEnabled = !!isAutomationOn('friend_help');
    const stopWhenExpLimit = !!isAutomationOn('friend_help_exp_limit');
    if (!stopWhenExpLimit)
        canGetHelpExp = true;
    if (!helpEnabled) {
        // 自动帮忙关闭，直接跳过帮助操作
    }
    else if (stopWhenExpLimit && !canGetHelpExp) {
        // 今日已达到经验上限后停止帮忙
    }
    else {
        const helpOps = [
            { id: 10005, expIds: [10005, 10003], list: status.needWeed, fn: helpWeed, key: 'weed', name: '草', record: 'helpWeed' },
            { id: 10006, expIds: [10006, 10002], list: status.needBug, fn: helpInsecticide, key: 'bug', name: '虫', record: 'helpBug' },
            { id: 10007, expIds: [10007, 10001], list: status.needWater, fn: helpWater, key: 'water', name: '水', record: 'helpWater' }
        ];
        for (const op of helpOps) {
            const allowByExp = (!stopWhenExpLimit) || (canGetExpByCandidates(op.expIds) && canGetHelpExp);
            if (op.list.length > 0 && allowByExp) {
                const precheck = await checkCanOperateRemote(gid, op.id);
                if (precheck.canOperate) {
                    const count = await runBatchWithFallback(op.list, (ids) => op.fn(gid, ids, stopWhenExpLimit), (ids) => op.fn(gid, ids, stopWhenExpLimit));
                    if (count > 0) {
                        actions.push(`${op.name}${count}`);
                        totalActions[op.key] += count;
                        recordOperation(op.record, count);
                        await randomDelay(500, 800);
                    }
                }
            }
        }
    }
    // 2. 偷菜操作
    if (isAutomationOn('friend_steal') && status.stealable.length > 0) {
        const precheck = await checkCanOperateRemote(gid, 10008);
        if (precheck.canOperate) {
            const canStealNum = precheck.canStealNum > 0 ? precheck.canStealNum : status.stealable.length;
            const targetLands = status.stealable.slice(0, canStealNum);
            let ok = 0;
            const stolenPlants = [];
            // 尝试批量偷取
            try {
                await stealHarvest(gid, targetLands);
                ok = targetLands.length;
                targetLands.forEach(id => {
                    const info = status.stealableInfo.find(x => x.landId === id);
                    if (info)
                        stolenPlants.push(info.name);
                });
            }
            catch {
                // 批量失败，降级为单个
                for (const landId of targetLands) {
                    try {
                        await stealHarvest(gid, [landId]);
                        ok++;
                        const info = status.stealableInfo.find(x => x.landId === landId);
                        if (info)
                            stolenPlants.push(info.name);
                    }
                    catch { /* ignore */ }
                    await randomDelay(500, 800);
                }
            }
            if (ok > 0) {
                const plantNames = [...new Set(stolenPlants)].join('/');
                actions.push(`偷${ok}${plantNames ? `(${plantNames})` : ''}`);
                totalActions.steal += ok;
                recordOperation('steal', ok);
                try {
                    const ugid = process.env.FARM_ACCOUNT_ID;
                    if (ugid)
                        addCareerSteal(String(ugid), 1);
                }
                catch (_) { }
                await randomDelay(500, 800);
            }
        }
    }
    // 3. 捣乱操作 (放虫/放草)
    const autoBad = isAutomationOn('friend_bad');
    if (autoBad) {
        // 使用远程检查获取准确的剩余次数
        const bugCheck = await checkCanOperateRemote(gid, 10004);
        const weedCheck = await checkCanOperateRemote(gid, 10003);
        if (status.canPutBug.length > 0 && bugCheck.canOperate) {
            const remaining = getRemainingTimes(10004);
            const toProcess = status.canPutBug.slice(0, remaining);
            const ok = await putInsects(gid, toProcess);
            if (ok > 0) {
                actions.push(`放虫${ok}`);
                totalActions.putBug += ok;
            }
            await randomDelay(2000, 3500);
        }
        if (status.canPutWeed.length > 0 && weedCheck.canOperate) {
            const remaining = getRemainingTimes(10003);
            const toProcess = status.canPutWeed.slice(0, remaining);
            const ok = await putWeeds(gid, toProcess);
            if (ok > 0) {
                actions.push(`放草${ok}`);
                totalActions.putWeed += ok;
            }
            await randomDelay(2000, 3500);
        }
    }
    if (actions.length > 0 && !opts.silent) {
        log('好友', `${name}: ${actions.join('/')}`, {
            module: 'friend', event: '照顾好友', result: 'ok', friendName: name, friendGid: gid, actions
        });
    }
    await leaveFriendFarm(gid);
    return { acted: actions.length > 0, entered: true };
}
// ============ 仅偷菜 ============
async function visitFriendForSteal(friend, totalActions, myGid, accountId) {
    const { gid, name } = friend;
    if (farmVisitDenials.has(gid))
        return { acted: false, entered: false };
    let enterReply;
    try {
        enterReply = await enterFriendFarm(gid, { friendName: name, source: 'steal-enter' });
    }
    catch (e) {
        const handled = handleFriendEnterError(gid, name, e);
        if (handled.handled) {
            return { acted: false, entered: false };
        }
        logWarn('好友', `进入 ${name} 农场失败: ${e.message}`, {
            module: 'friend', event: '进入农场', result: 'error', friendName: name, friendGid: gid
        });
        return { acted: false, entered: false };
    }
    const detectedDog = enterReply._detectedDogInfo;
    if (detectedDog && detectedDog.dogChecked) {
        friend.dogId = detectedDog.dogId || 0;
        friend.dogName = detectedDog.dogName || '';
        friend.dogLevel = detectedDog.dogLevel || 0;
        friend.dogChecked = true;
    }
    const lands = enterReply.lands || [];
    if (lands.length === 0) {
        await leaveFriendFarm(gid);
        return { acted: false, entered: true };
    }
    const plantBlacklist = getPlantBlacklist(accountId);
    const status = analyzeFriendLands(lands, myGid, name, {
        plantBlacklist,
        allowGoldenFruitSteal: isAutomationOn('friend_steal_gold', accountId),
    });
    const actions = [];
    // 检查是否所有可偷蔬菜都被黑名单过滤了（只统计成熟的、可偷的植物）
    const hasStealableBeforeFilter = lands.some(land => {
        const plant = land.plant;
        if (!plant || !plant.phases || plant.phases.length === 0)
            return false;
        const currentPhase = getCurrentPhase(land.plant.phases, false);
        if (!currentPhase || currentPhase.phase !== PlantPhase.MATURE)
            return false;
        if (!plant.stealable)
            return false;
        const stealInfo = plant.steal_player;
        if (!stealInfo || stealInfo.length === 0)
            return true; // 无人偷过，可偷
        const mySteal = stealInfo.find(s => toNum(s.gid) === myGid);
        const stealCount = mySteal ? toNum(mySteal.num) : 0;
        const maxSteal = toNum(plant.steal_num, 2);
        return stealCount < maxSteal;
    });
    if (hasStealableBeforeFilter && status.stealable.length === 0) {
        // log('好友', `${name}: 跳过，所有可偷蔬菜都被黑名单过滤`, {
        //     module: 'friend', event: '偷菜全部过滤', friendName: name, friendGid: gid
        // });
        await leaveFriendFarm(gid);
        return { acted: false, entered: true };
    }
    // 只执行偷菜
    if (status.stealable.length > 0) {
        const precheck = await checkCanOperateRemote(gid, 10008);
        if (precheck.canOperate) {
            const canStealNum = precheck.canStealNum > 0 ? precheck.canStealNum : status.stealable.length;
            const targetLands = status.stealable.slice(0, canStealNum);
            let ok = 0;
            const stolenPlants = [];
            // 尝试批量偷取
            try {
                await stealHarvest(gid, targetLands);
                ok = targetLands.length;
                targetLands.forEach(id => {
                    const info = status.stealableInfo.find(x => x.landId === id);
                    if (info)
                        stolenPlants.push(info.name);
                });
            }
            catch {
                // 批量失败，降级为单个
                for (const landId of targetLands) {
                    try {
                        await stealHarvest(gid, [landId]);
                        ok++;
                        const info = status.stealableInfo.find(x => x.landId === landId);
                        if (info)
                            stolenPlants.push(info.name);
                    }
                    catch { /* ignore */ }
                    await randomDelay(500, 800);
                }
            }
            if (ok > 0) {
                const plantNames = [...new Set(stolenPlants)].join('/');
                actions.push(`偷${ok}${plantNames ? `(${plantNames})` : ''}`);
                totalActions.steal += ok;
                recordOperation('steal', ok);
                try {
                    const ugid = process.env.FARM_ACCOUNT_ID;
                    if (ugid)
                        addCareerSteal(String(ugid), 1);
                }
                catch (_) { }
            }
        }
    }
    if (actions.length > 0) {
        log('好友', `【${name}】${actions.join('/')} 当前宠物：${getFriendDogDisplayName(friend)}`, {
            module: 'friend', event: '偷好友菜', result: 'ok', friendName: name, friendGid: gid, actions,
            dogId: Number(friend.dogId || 0), dogName: getFriendDogDisplayName(friend),
        });
    }
    await leaveFriendFarm(gid);
    return { acted: actions.length > 0, entered: true };
}
// ============ 仅帮助 ============
async function visitFriendForImmersiveHelp(friend, totalActions) {
    const { gid, name } = friend;
    if (farmVisitDenials.has(gid))
        return { acted: false, entered: false };
    const dryNum = Math.max(0, toNum(friend.dryNum));
    const weedNum = Math.max(0, toNum(friend.weedNum));
    const insectNum = Math.max(0, toNum(friend.insectNum));
    let reply;
    try {
        reply = await farming(IMMERSIVE_FARMING_LAND_IDS, gid, {
            timeoutMs: FAST_FRIEND_FARMING_TIMEOUT_MS,
        });
    }
    catch (e) {
        if (Number(e?.code) === 1002002 || parseRpcErrorCode(e) === 1002002) {
            handleFriendEnterError(gid, name, e);
            return { acted: false, entered: false };
        }
        if (isNonMutualFriendError(e)) {
            excludeNonMutualFriend(gid, name, e, '沉浸式务农');
            return { acted: false, entered: false, blacklisted: true };
        }
        if (String(e.message).includes('1001057')) {
            return { acted: false, entered: false };
        }
        logWarn('好友', `沉浸式务农失败：${name}，${e.message}`, {
            module: 'friend', event: '沉浸式务农', result: 'error', friendName: name, friendGid: gid,
        });
        throw e;
    }
    if (reply.operation_limits)
        updateOperationLimits(reply.operation_limits);
    const actions = [];
    if (weedNum > 0) {
        actions.push(`草${weedNum}`);
        totalActions.weed += weedNum;
        recordOperation('helpWeed', weedNum);
    }
    if (insectNum > 0) {
        actions.push(`虫${insectNum}`);
        totalActions.bug += insectNum;
        recordOperation('helpBug', insectNum);
    }
    if (dryNum > 0) {
        actions.push(`水${dryNum}`);
        totalActions.water += dryNum;
        recordOperation('helpWater', dryNum);
    }
    if (actions.length > 0) {
        log('好友', `【${name}】${actions.join('/')} 当前宠物：${getFriendDogDisplayName(friend)}`, {
            module: 'friend', event: '沉浸式务农', result: 'ok', friendName: name, friendGid: gid, actions,
            dogId: Number(friend.dogId || 0), dogName: getFriendDogDisplayName(friend),
        });
    }
    return { acted: actions.length > 0, entered: false };
}
async function visitFriendForHelp(friend, totalActions, myGid, accountId) {
    const { gid, name } = friend;
    if (farmVisitDenials.has(gid))
        return { acted: false, entered: false };
    const fastMode = friend.fastFarming === true;
    if (friend.immersiveFarming === true) {
        return visitFriendForImmersiveHelp(friend, totalActions);
    }
    let enterReply;
    try {
        enterReply = await enterFriendFarm(gid, {
            friendName: name,
            source: 'help-enter',
            timeoutMs: fastMode ? FAST_FRIEND_ENTER_TIMEOUT_MS : undefined,
        });
    }
    catch (e) {
        if (fastMode && isNonMutualFriendError(e)) {
            excludeNonMutualFriend(gid, name, e, '极速务农');
            return { acted: false, entered: false, blacklisted: true };
        }
        const handled = handleFriendEnterError(gid, name, e);
        if (handled.handled) {
            return { acted: false, entered: false };
        }
        logWarn('好友', `进入 ${name} 农场失败: ${e.message}`, {
            module: 'friend', event: '进入农场', result: 'error', friendName: name, friendGid: gid
        });
        return { acted: false, entered: false };
    }
    const detectedDog = enterReply._detectedDogInfo;
    if (detectedDog && detectedDog.dogChecked) {
        friend.dogId = detectedDog.dogId || 0;
        friend.dogName = detectedDog.dogName || '';
        friend.dogLevel = detectedDog.dogLevel || 0;
        friend.dogChecked = true;
    }
    const lands = enterReply.lands || [];
    if (lands.length === 0) {
        await leaveFriendFarm(gid, {
            timeoutMs: fastMode ? FAST_FRIEND_LEAVE_TIMEOUT_MS : undefined,
        });
        return { acted: false, entered: true };
    }
    const status = analyzeFriendLands(lands, myGid, name, {});
    const farmingLandIds = [...new Set([
            ...status.needWeed,
            ...status.needBug,
            ...status.needWater,
        ])];
    const actions = [];
    if (farmingLandIds.length > 0) {
        try {
            const farmReply = await farming(farmingLandIds, gid, {
                timeoutMs: fastMode ? FAST_FRIEND_FARMING_TIMEOUT_MS : undefined,
            });
            if (farmReply.operation_limits) {
                updateOperationLimits(farmReply.operation_limits);
            }
            if (status.needWeed.length > 0) {
                actions.push(`草${status.needWeed.length}`);
                recordOperation('helpWeed', status.needWeed.length);
            }
            if (status.needBug.length > 0) {
                actions.push(`虫${status.needBug.length}`);
                recordOperation('helpBug', status.needBug.length);
            }
            if (status.needWater.length > 0) {
                actions.push(`水${status.needWater.length}`);
                recordOperation('helpWater', status.needWater.length);
            }
        }
        catch (e) {
            if (fastMode && isNonMutualFriendError(e)) {
                excludeNonMutualFriend(gid, name, e, '极速务农');
                try {
                    await leaveFriendFarm(gid, { timeoutMs: FAST_FRIEND_LEAVE_TIMEOUT_MS });
                }
                catch (_) { }
                return { acted: false, entered: true, blacklisted: true };
            }
            if (!String(e.message).includes('1001057')) {
                logWarn('好友', `Farming 失败: ${e.message}`);
            }
        }
    }
    if (actions.length > 0) {
        if (!fastMode)
            await randomDelay(300, 900);
        const dogId = Number(friend.dogId || 0);
        const dogName = getFriendDogDisplayName(friend);
        log('好友', `【${name}】${actions.join('/')} 当前宠物：${dogName}`, {
            module: 'friend', event: fastMode ? '极速务农' : '帮助好友', result: 'ok', friendName: name, friendGid: gid, actions,
            dogId, dogName,
        });
    }
    await leaveFriendFarm(gid, {
        timeoutMs: fastMode ? FAST_FRIEND_LEAVE_TIMEOUT_MS : undefined,
    });
    return { acted: actions.length > 0, entered: true };
}
// ============ 好友巡查主循环 ============
async function checkFriends(options = {}) {
    const state = getUserState();
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    const fastFarming = getConfigSnapshot(accountId).fastFarming || {};
    const standaloneFastHelp = !!options.onlyHelp && isFastFarmingActive(fastFarming);
    if (!isAutomationOn('friend') && !standaloneFastHelp)
        return false;
    const helpEnabled = !!isAutomationOn('friend_help');
    const stealEnabled = !!isAutomationOn('friend_steal');
    const badEnabled = !!isAutomationOn('friend_bad');
    const onlyHelp = options.onlyHelp || false;
    const onlySteal = options.onlySteal || false;
    const onlyBad = options.onlyBad || false;
    const ignoreExpLimit = options.ignoreExpLimit || false;
    const operationMode = resolveOperationMode({
        onlyHelp, onlySteal, onlyBad, helpEnabled, stealEnabled, badEnabled,
    });
    const effectiveHelpEnabled = operationMode.helpEnabled;
    const effectiveStealEnabled = operationMode.stealEnabled;
    const effectiveBadEnabled = operationMode.badEnabled;
    const fastActive = effectiveHelpEnabled && isFastFarmingActive(fastFarming);
    const immersiveActive = fastActive && isImmersiveFarmingActive(fastFarming);
    const hasAnyFriendOp = effectiveHelpEnabled || effectiveStealEnabled || effectiveBadEnabled;
    if (isCheckingFriends || !state.gid || !hasAnyFriendOp)
        return false;
    if (inFriendQuietHours())
        return false;
    isCheckingFriends = true;
    checkDailyReset();
    try {
        const guardDogOnlyScanEnabled = !!isAutomationOn('friend_help_exp_limit');
        const onlyGuardDog = guardDogOnlyScanEnabled;
        const dogCacheBeforeScan = guardDogOnlyScanEnabled ? loadDogCache() : {};
        const guardDogSummaryGids = guardDogOnlyScanEnabled
            ? Object.entries(dogCacheBeforeScan)
                .filter(([, info]) => Number(info && info.dogId) === 90021)
                .map(([gid]) => toNum(gid))
                .filter(Boolean)
                .sort((a, b) => Number(guardDogHotGids.has(b)) - Number(guardDogHotGids.has(a)))
            : [];
        const summaryScanNow = Date.now();
        const guardDogFastMode = fastActive && guardDogOnlyScanEnabled && !immersiveActive;
        const guardDogFullSummaryDue = fastActive && guardDogOnlyScanEnabled
            && (lastFullFriendSummaries.length === 0
                || summaryScanNow - lastGuardDogFullSummaryScanAt >= GUARD_DOG_FULL_SUMMARY_SCAN_INTERVAL_MS);
        let guardDogTargetedScan = CONFIG.platform === 'qq' && fastActive
            && guardDogOnlyScanEnabled
            && !guardDogFullSummaryDue
            && summaryScanNow >= guardDogTargetRetryAt
            && guardDogSummaryGids.length > 0
            && lastFullFriendSummaries.length > 0;
        const dogDiscoveryCacheScan = guardDogFastMode
            && !guardDogFullSummaryDue
            && guardDogSummaryGids.length === 0
            && lastFullFriendSummaries.length > 0;
        const totalActions = { steal: 0, water: 0, weed: 0, bug: 0, putBug: 0, putWeed: 0 };
        let friendFarmEntered = false;
        const blacklist = new Set(getFriendBlacklist(accountId));
        const streamedHelpGids = new Set();
        let streamedHelpChain = Promise.resolve();
        const useStreamingFastHelp = fastActive
            && effectiveHelpEnabled && !effectiveStealEnabled && !effectiveBadEnabled
            && !dogDiscoveryCacheScan;
        function queueStreamingFastHelpBatch(batchFriends) {
            const targets = [];
            for (const friend of batchFriends) {
                const gid = toNum(friend && friend.gid);
                if (!gid || blacklist.has(gid) || farmVisitDenials.has(gid) || streamedHelpGids.has(gid))
                    continue;
                const plant = friend.plant;
                const dryNum = plant ? toNum(plant.dry_num) : 0;
                const weedNum = plant ? toNum(plant.weed_num) : 0;
                const insectNum = plant ? toNum(plant.insect_num) : 0;
                if (dryNum <= 0 && weedNum <= 0 && insectNum <= 0) {
                    guardDogHotGids.delete(gid);
                    fastHelpHotGids.delete(gid);
                    continue;
                }
                const cachedDog = dogCacheBeforeScan[String(gid)] || {};
                const dogId = Number(cachedDog.dogId || 0);
                if (onlyGuardDog && (immersiveActive
                    ? !isCachedGuardDog(dogCacheBeforeScan, gid)
                    : dogId !== 90021))
                    continue;
                const workSignal = makeFriendWorkSignal('help', { dryNum, weedNum, insectNum });
                const decision = friendWorkState.shouldVisit(gid, 'help', {
                    signal: workSignal,
                    fast: fastActive,
                });
                if (!decision.allowed)
                    continue;
                streamedHelpGids.add(gid);
                targets.push({
                    gid,
                    name: friend.remark || friend.name || `GID:${gid}`,
                    dryNum, weedNum, insectNum,
                    dogId,
                    fastFarming: fastActive,
                    immersiveFarming: immersiveActive,
                    _workSignal: workSignal,
                });
            }
            targets.sort((a, b) => (b.dryNum + b.weedNum + b.insectNum) - (a.dryNum + a.weedNum + a.insectNum));
            if (targets.length === 0)
                return;
            streamedHelpChain = streamedHelpChain.then(async () => {
                for (let i = 0; i < targets.length; i++) {
                    const target = targets[i];
                    try {
                        const outcome = await visitFriendForHelp(target, totalActions, state.gid, state.accountId);
                        if (outcome && outcome.entered === true)
                            friendFarmEntered = true;
                        friendWorkState.record(target.gid, 'help', {
                            signal: target._workSignal,
                            fast: fastActive,
                            entered: outcome && outcome.entered === true,
                            acted: outcome && outcome.acted === true,
                        });
                        if (outcome && outcome.acted === true) {
                            fastHelpHotGids.add(target.gid);
                            if (target.dogId === 90021)
                                guardDogHotGids.add(target.gid);
                        }
                    }
                    catch {
                        friendWorkState.record(target.gid, 'help', {
                            signal: target._workSignal,
                            fast: fastActive,
                            entered: false,
                            failed: true,
                        });
                    }
                }
            });
        }
        let friends;
        if (dogDiscoveryCacheScan) {
            // 尚未发现护主犬时复用最近一次完整摘要，只做滚动入场识别；
            // 避免每秒都重新请求全部 500/1000 名好友。
            friends = lastFullFriendSummaries.map(friend => ({ ...friend }));
        }
        else {
            const summaryOptions = {
                // 摘要扫描与串行务农同时推进；批次大小和并发会按服务器实际返回自动回退。
                concurrency: MAX_FAST_SUMMARY_CONCURRENCY,
                fastSummary: fastActive,
                // Normal help and stealing now share the same SyncAll snapshot.
                // The fast flag still controls the old GetGameFriends fallback
                // and fast action behavior during initial cache hydration.
                syncSummary: effectiveHelpEnabled || effectiveStealEnabled,
                hotGids: [...fastHelpHotGids],
                ...(useStreamingFastHelp ? { onBatch: queueStreamingFastHelpBatch } : {}),
            };
            let friendsReply = await getAllFriends(false, guardDogTargetedScan
                ? { ...summaryOptions, gids: guardDogSummaryGids } : summaryOptions);
            if (guardDogTargetedScan && friendsReply._fetchStatus?.reason === 'target_summary_empty') {
                // 定向回包不能证明好友名单为空。暂时复用农场共享的完整查询，避免每轮重复两次请求。
                guardDogTargetRetryAt = Date.now() + 60_000;
                guardDogTargetedScan = false;
                friendsReply = await getAllFriends(false, summaryOptions);
            }
            if (useStreamingFastHelp)
                await streamedHelpChain;
            const fetchStatus = friendsReply && friendsReply._fetchStatus;
            if (fetchStatus && fetchStatus.status === 'unavailable') {
                const now = Date.now();
                if (now - lastSyncAllFallbackLogAt >= 30 * 1000) {
                    lastSyncAllFallbackLogAt = now;
                    logWarn('好友', `好友摘要暂不可用，本轮跳过（${fetchStatus.reason || 'request_failed'}）`, {
                        module: 'friend', event: '好友扫描', result: 'deferred',
                        reason: fetchStatus.reason || 'request_failed',
                        error: fetchStatus.error && fetchStatus.error.message ? fetchStatus.error.message : undefined,
                    });
                }
                return false;
            }
            friends = extractReplyFriends(friendsReply);
        }
        if (!dogDiscoveryCacheScan && !guardDogTargetedScan && friends.length > 0) {
            lastFullFriendSummaries = friends.map(friend => ({ ...friend }));
            if (fastActive && guardDogOnlyScanEnabled)
                lastGuardDogFullSummaryScanAt = summaryScanNow;
        }
        else if (guardDogTargetedScan && lastFullFriendSummaries.length > 0) {
            const latestByGid = new Map(friends.map(friend => [toNum(friend && friend.gid), friend]));
            lastFullFriendSummaries = lastFullFriendSummaries.map((friend) => {
                const latest = latestByGid.get(toNum(friend && friend.gid));
                return latest ? { ...friend, ...latest } : friend;
            });
        }
        // 注入护主犬缓存
        try {
            const dogCache = loadDogCache();
            for (const f of friends) {
                const d = dogCache[String(f.gid)];
                if (d) {
                    f.dogId = d.dogId || 0;
                    f.dogName = d.dogName || '';
                    f.dogLevel = d.dogLevel || 0;
                }
            }
        }
        catch (_) { }
        const summaryCount = friends.length;
        friends = friends.filter(friend => !farmVisitDenials.has(toNum(friend.gid)));
        // 构建护主犬集合
        const guardDogGidSet = new Set();
        for (const f of friends) {
            if (Number(f.dogId) === 90021) {
                guardDogGidSet.add(Number(f.gid));
            }
        }
        let emptyReason = '';
        if (!friends.length)
            emptyReason = summaryCount ? '本轮好友均在拜访冷却中' : '本轮好友列表未返回记录';
        else if (immersiveActive && onlyGuardDog && !friends.some(f => isCachedGuardDog(dogCacheBeforeScan, toNum(f.gid)))) {
            emptyReason = '本轮名单中没有已确认的护主犬好友，沉浸式务农等待宠物信息更新';
        }
        if (emptyReason && emptyReason !== lastEmptyScanReason) {
            log('好友', emptyReason, { module: 'friend', event: '好友扫描', result: 'skipped' });
        }
        lastEmptyScanReason = emptyReason;
        if (!friends.length) {
            return false;
        }
        const visitPlan = planFriendVisits(friends, {
            ownGid: toNum(state.gid),
            blacklist,
            streamedHelpGids,
            helpEnabled: effectiveHelpEnabled,
            stealEnabled: effectiveStealEnabled,
            badEnabled: effectiveBadEnabled,
            onlyGuardDog,
            immersiveActive,
            guardDogGids: guardDogGidSet,
            dogCache: dogCacheBeforeScan,
            workState: friendWorkState,
            makeSignal: makeFriendWorkSignal,
            fastActive,
            onNoHelpNeeded: gid => fastHelpHotGids.delete(gid),
        });
        const stealFriends = visitPlan.steal;
        const helpFriends = visitPlan.help;
        const plannedBadFriends = visitPlan.bad;
        const skippedByWorkState = visitPlan.skipped;
        // 第二阶段：批量偷菜
        if (stealFriends.length > 0 && effectiveStealEnabled) {
            // log('好友', `开始批量偷菜，共 ${stealFriends.length} 个好友有可偷`, {
            //     module: 'friend', event: '开始批量偷菜', count: stealFriends.length
            // });
            for (const friend of stealFriends) {
                if (!canOperate(10008))
                    break; // 偷菜次数用完
                try {
                    friendFarmEntered = true;
                    const outcome = await visitFriendForSteal(friend, totalActions, state.gid, state.accountId);
                    friendWorkState.record(friend.gid, 'steal', {
                        signal: friend._workSignal,
                        entered: outcome && outcome.entered === true,
                        acted: outcome && outcome.acted === true,
                    });
                }
                catch {
                    friendWorkState.record(friend.gid, 'steal', {
                        signal: friend._workSignal,
                        entered: false,
                        failed: true,
                    });
                }
                // Leave completes the current farm visit. Keep one short gap
                // before the next friend instead of adding another delay
                // inside visitFriendForSteal after Harvest.
                await randomDelay(STEAL_FRIEND_GAP_MIN_MS, STEAL_FRIEND_GAP_MAX_MS);
            }
        }
        // 偷菜后自动出售
        if (totalActions.steal > 0) {
            try {
                await sellAllFruits();
            }
            catch {
                // ignore
            }
        }
        // 第三阶段：批量帮助
        if (helpFriends.length > 0 && effectiveHelpEnabled) {
            // log('好友', `开始批量帮助，共 ${helpFriends.length} 个好友需要帮助`);
            for (let i = 0; i < helpFriends.length; i++) {
                const friend = helpFriends[i];
                try {
                    friend.fastFarming = fastActive;
                    friend.immersiveFarming = immersiveActive;
                    const outcome = await visitFriendForHelp(friend, totalActions, state.gid, state.accountId);
                    if (outcome && outcome.entered === true)
                        friendFarmEntered = true;
                    if (outcome && outcome.blacklisted === true)
                        blacklist.add(toNum(friend.gid));
                    friendWorkState.record(friend.gid, 'help', {
                        signal: friend._workSignal,
                        fast: fastActive,
                        entered: outcome && outcome.entered === true,
                        acted: outcome && outcome.acted === true,
                    });
                    if (fastActive) {
                        if (outcome && outcome.acted === true)
                            fastHelpHotGids.add(friend.gid);
                    }
                }
                catch (e) {
                    friendWorkState.record(friend.gid, 'help', {
                        signal: friend._workSignal,
                        fast: fastActive,
                        entered: false,
                        failed: true,
                    });
                    log('好友', `批量帮助第 ${i + 1} 个好友失败: ${friend.name}, 错误: ${e.message}`, { module: 'friend', event: '批量帮助失败', index: i + 1, friendName: friend.name, error: e.message });
                }
                if (i < helpFriends.length - 1) {
                    if (!fastActive) {
                        await randomDelay(100, 300);
                    }
                }
            }
            // log('好友', '批量帮助循环结束');
        }
        // 第四阶段：批量捣乱（放虫放草）
        if (effectiveBadEnabled) {
            // log('好友', '开始自动放虫放草');
            // Fewer than three targets simply means there is no disturbance pass.
            // Do not return from the whole patrol: help/steal may already have run,
            // and fast-mode dog discovery still needs its chance to execute.
            const topBadFriends = plannedBadFriends.length >= 3 ? plannedBadFriends.slice(0, 5) : [];
            if (topBadFriends.length > 0) {
                // log('好友', `找到 ${topBadFriends.length} 个可捣乱的好友`);
                for (let i = 0; i < topBadFriends.length; i++) {
                    const friend = topBadFriends[i];
                    // 虫+草达到100次硬限制
                    if (totalActions.putBug + totalActions.putWeed >= 100) {
                        // 放虫放草已达100次硬限制，静默停止
                        break;
                    }
                    // 检查是否还有捣乱次数
                    const canPutBug = canOperate(10004);
                    const canPutWeed = canOperate(10003);
                    if (!canPutBug && !canPutWeed) {
                        // log('好友', `放虫放草次数已用完，停止执行`);
                        break;
                    }
                    try {
                        friendFarmEntered = true;
                        await visitFriend(friend, totalActions, state.gid, state.accountId, { silent: true });
                        friend._visited = true;
                    }
                    catch (e) {
                        // 单个好友失败不影响整体
                    }
                    await randomDelay(800, 1500);
                }
                const badCount = topBadFriends.filter(f => f._visited).length;
                if (totalActions.putBug > 0 || totalActions.putWeed > 0) {
                    log('好友', `捣乱完成: ${badCount}个好友 放虫${totalActions.putBug}/放草${totalActions.putWeed}`, { module: 'friend', event: '捣乱完成', putBug: totalActions.putBug, putWeed: totalActions.putWeed, friendCount: badCount });
                }
            }
        }
        const acted = (totalActions.weed + totalActions.bug + totalActions.water + totalActions.steal) > 0;
        const discoveryNow = Date.now();
        const activeHelpActivity = friendFarmEntered || acted;
        const activeDiscoveryDue = activeHelpActivity
            && discoveryNow - lastRollingDogDiscoveryAt >= DOG_DISCOVERY_ACTIVE_INTERVAL_MS;
        if (guardDogOnlyScanEnabled && fastActive && !immersiveActive && (!activeHelpActivity || activeDiscoveryDue)) {
            const discoveryFriends = lastFullFriendSummaries.length > 0 ? lastFullFriendSummaries : friends;
            const discovery = await runRollingDogDiscovery(discoveryFriends, {
                limit: activeHelpActivity ? DOG_DISCOVERY_ACTIVE_BATCH_SIZE : DOG_DISCOVERY_IDLE_BATCH_SIZE,
                blacklist,
                enterTimeoutMs: FAST_FRIEND_ENTER_TIMEOUT_MS,
                leaveTimeoutMs: FAST_FRIEND_LEAVE_TIMEOUT_MS,
            });
            if (!discovery.coolingDown)
                lastRollingDogDiscoveryAt = discoveryNow;
            if (discovery.entered)
                friendFarmEntered = true;
        }
        return options.reportActivity ? {
            acted,
            enteredFarm: friendFarmEntered,
            skippedByWorkState,
            workState: friendWorkState.snapshot(),
        } : acted;
    }
    catch (err) {
        logWarn('好友', `巡查异常: ${err.message}`);
        return false;
    }
    finally {
        // Last-resort Enter/Leave pairing for patrol failures.
        const location = farmLocation.snapshot();
        if (location.kind === 'friend' && location.friendGid > 0) {
            try {
                await leaveFriendFarm(location.friendGid, { source: 'friend-check-finally' });
            }
            catch {
                farmLocation.setUnknown('friend-check-finally-failed');
            }
        }
        isCheckingFriends = false;
    }
}
/**
 * 好友巡查循环 - 本次完成后等待指定秒数再开始下次
 */
async function friendCheckLoop() {
    if (externalSchedulerMode)
        return;
    if (!friendLoopRunning)
        return;
    await checkFriends();
    if (!friendLoopRunning)
        return;
    friendScanScheduler.schedulePatrol(CONFIG.friendCheckInterval, () => friendCheckLoop());
}
function startFriendCheckLoop(options = {}) {
    if (friendLoopRunning)
        return;
    externalSchedulerMode = !!options.externalScheduler;
    friendLoopRunning = true;
    // 注册操作限制更新回调，从农场检查中获取限制信息
    setOperationLimitsCallback(updateOperationLimits);
    // 监听好友申请推送 (微信同玩)
    networkEvents.on('friendApplicationReceived', onFriendApplicationReceived);
    networkEvents.on('friendAdded', onFriendAdded);
    if (!externalSchedulerMode) {
        // 延迟 5 秒后启动循环，等待登录和首次农场检查完成
        friendScanScheduler.schedulePatrol(5000, () => friendCheckLoop());
    }
    if (!externalSchedulerMode) {
        friendScanScheduler.scheduleApplicationBootstrap(3000, () => checkAndAcceptApplications());
    }
}
function stopFriendCheckLoop() {
    friendLoopRunning = false;
    externalSchedulerMode = false;
    invalidKnownFriendGidCooldownUntil.clear();
    guardDogHotGids.clear();
    fastHelpHotGids.clear();
    lastFullFriendSummaries = [];
    lastGuardDogFullSummaryScanAt = 0;
    guardDogTargetRetryAt = 0;
    lastEmptyScanReason = '';
    sharedFriendSummarySnapshot = null;
    sharedFriendSummaryInFlight = null;
    fastSummaryConcurrency = FAST_FARMING_PROFILE.summaryMaxInFlight;
    fastSummaryBatchSize = FAST_FARMING_PROFILE.summaryProbeBatchSize;
    fastSummaryBatchSizeConfirmed = false;
    fastSummaryProtection = false;
    fastSummaryProtectedSuccesses = 0;
    fastSummaryFailureStreak = 0;
    fastSummaryRetryNotBefore = 0;
    fastSummarySuccessfulBatches = 0;
    fastSummaryThrottleSuccesses = 0;
    setFastSummaryThrottle(FAST_SUMMARY_DEFAULT_THROTTLE_MS);
    resetDogDiscoveryCooldown();
    lastRollingDogDiscoveryAt = 0;
    friendWorkState.clear();
    networkEvents.off('friendApplicationReceived', onFriendApplicationReceived);
    networkEvents.off('friendAdded', onFriendAdded);
    friendOpenIdSync.resetRuntime();
    syncAllConfirmed = false;
    syncAllStartLogged = false;
    lastSyncAllFallbackLogAt = 0;
    flushDogCache();
    if (friendPersistTimer) {
        clearTimeout(friendPersistTimer);
        friendPersistTimer = null;
    }
    flushFriendRegistryPersistence();
    friendScanScheduler.clearAll();
}
function refreshFriendCheckLoop(delayMs = 200) {
    if (!friendLoopRunning || externalSchedulerMode)
        return;
    friendScanScheduler.schedulePatrol(delayMs, () => friendCheckLoop());
}
// ============ 自动同意好友申请 (微信同玩) ============
/**
 * 处理服务器推送的好友申请
 */
function onFriendApplicationReceived(applications) {
    friendOpenIdSync.recordFriends(applications);
    friendRegistry.upsert(applications, { source: 'friend-application' });
    if (isImmersiveFarmingActive())
        return;
    const autoAccept = isAutomationOn('auto_accept_friend');
    if (!autoAccept)
        return;
    const minLevel = Number(getAutomation().accept_friend_min_level) || 0;
    // 带等级的详细日志
    const detailLog = applications.map(a => `${a.name || `GID:${toNum(a.gid)}`}(Lv.${a.level || '?'})`).join(', ');
    const filtered = minLevel > 0
        ? applications.filter(a => Number(a.level) >= minLevel)
        : applications;
    if (filtered.length === 0) {
        log('申请', `收到 ${applications.length} 个申请但等级未达标(>=${minLevel}): ${detailLog}`);
        return;
    }
    const filteredDetail = filtered.map(a => `${a.name || `GID:${toNum(a.gid)}`}(Lv.${a.level || '?'})`).join(', ');
    log('申请', `自动同意 ${filtered.length}/${applications.length} 个好友: ${filteredDetail}`);
    const gids = filtered.map(a => toNum(a.gid));
    // 先录入 knownFriendGids，再同意（避免同意后获取列表不及时导致重复操作）
    syncNewFriendGids(filtered);
    acceptFriendsWithRetry(gids);
}
function onFriendAdded(friends) {
    const list = Array.isArray(friends) ? friends : [];
    if (list.length === 0)
        return;
    syncNewFriendGids(list);
    friendRegistry.upsert(list, { source: 'friend-added' });
    clearFriendsListCache();
}
/**
 * 检查并同意所有待处理的好友申请
 */
async function checkAndAcceptApplications() {
    if (isImmersiveFarmingActive())
        return;
    const autoAccept = isAutomationOn('auto_accept_friend');
    if (!autoAccept)
        return;
    try {
        const reply = await getApplications();
        const applications = reply.applications || [];
        if (applications.length === 0)
            return;
        friendOpenIdSync.recordFriends(applications);
        const minLevel = Number(getAutomation().accept_friend_min_level) || 0;
        const detailLog = applications.map(a => `${a.name || `GID:${toNum(a.gid)}`}(Lv.${a.level || '?'})`).join(', ');
        const filtered = minLevel > 0
            ? applications.filter(a => Number(a.level) >= minLevel)
            : applications;
        if (filtered.length === 0) {
            log('好友申请', `${applications.length}个未达到${minLevel}级要求，请在好友申请列表查看`);
            return;
        }
        const filteredDetail = filtered.map(a => `${a.name || `GID:${toNum(a.gid)}`}(Lv.${a.level || '?'})`).join(', ');
        log('申请', `自动同意 ${filtered.length}/${applications.length} 个待处理申请: ${filteredDetail}`);
        // 先录入再同意
        syncNewFriendGids(filtered);
        const gids = filtered.map(a => toNum(a.gid));
        await acceptFriendsWithRetry(gids);
    }
    catch {
        // 静默失败，可能是 QQ 平台不支持
    }
}
/**
 * 将新好友 GID 录入 knownFriendGids，防止机器人不认识他们
 */
function syncNewFriendGids(applications) {
    friendOpenIdSync.recordFriends(applications);
    const newGids = normalizeFriendGids(applications.map(a => toNum(a.gid)));
    if (newGids.length === 0)
        return;
    const current = normalizeFriendGids(getKnownFriendGids());
    const merged = normalizeFriendGids([...current, ...newGids]);
    if (merged.length === current.length)
        return;
    applyConfigSnapshot({ knownFriendGids: merged }, { persist: false });
    const sent = postToMaster({
        type: 'known_friend_gids_sync',
        gids: merged,
    });
    if (!sent) {
        applyConfigSnapshot({ knownFriendGids: merged }, { persist: true });
    }
    log('申请', `已将 ${newGids.length} 个新好友加入已知列表，共 ${merged.length} 个`);
}
/**
 * 同意好友申请 (带重试)
 */
async function acceptFriendsWithRetry(gids) {
    if (gids.length === 0)
        return;
    try {
        const reply = await acceptFriends(gids);
        const friends = reply.friends || [];
        if (friends.length > 0) {
            const names = friends.map(f => f.name || f.remark || `GID:${toNum(f.gid)}`).join(', ');
            log('申请', `已同意 ${friends.length} 人: ${names}`);
        }
    }
    catch (e) {
        logWarn('申请', `同意失败: ${e.message}`);
    }
}
// ============ 启动时执行一次放虫放草 ============
let badExecutedOnStartup = false;
async function runBadOnceOnStartup() {
    if (badExecutedOnStartup) {
        // log('好友', '启动时放虫放草已执行过，跳过', { module: 'friend', event: '启动放虫放草跳过' });
        return;
    }
    const autoBadEnabled = isAutomationOn('friend_bad');
    if (!autoBadEnabled) {
        //  log('好友', '放虫放草功能未开启，跳过', { module: 'friend', event: '放虫放草未开启' });
        return;
    }
    const state = getUserState();
    if (!state.gid) {
        log('好友', '用户未登录，无法执行放虫放草', { module: 'friend', event: '放虫放草未登录' });
        return;
    }
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    // log('好友', '========== 启动时放虫放草开始 ==========');
    try {
        const friendsReply = await getAllFriends();
        const friends = extractReplyFriends(friendsReply);
        if (friends.length === 0) {
            log('好友', '没有好友，放虫放草结束', { module: 'friend', event: '没有游戏好友' });
            return;
        }
        const blacklist = new Set(getFriendBlacklist(accountId));
        const badFriends = [];
        const visitedGids = new Set();
        // 筛选可捣乱的好友（排除成熟植物的好友）
        for (const f of friends) {
            const gid = toNum(f.gid);
            if (gid === state.gid)
                continue;
            if (visitedGids.has(gid))
                continue;
            if (blacklist.has(gid) || farmVisitDenials.has(gid))
                continue;
            const name = f.remark || f.name || `GID:${gid}`;
            const p = f.plant;
            const stealNum = p ? toNum(p.steal_plant_num) : 0;
            const dryNum = p ? toNum(p.dry_num) : 0;
            const weedNum = p ? toNum(p.weed_num) : 0;
            const insectNum = p ? toNum(p.insect_num) : 0;
            // 只有没有可偷、可帮助的好友才考虑捣乱
            if (stealNum === 0 && dryNum === 0 && weedNum === 0 && insectNum === 0) {
                const level = toNum(f.level);
                badFriends.push({ gid, name, level });
            }
            visitedGids.add(gid);
        }
        // 按等级降序排序，优先处理等级高的好友
        badFriends.sort((a, b) => b.level - a.level);
        // 只取等级最高的前20个
        const topBadFriends = badFriends.slice(0, 20);
        // log('好友', `找到 ${badFriends.length} 个可捣乱的好友，处理等级最高的前${topBadFriends.length}个`);
        const totalActions = { steal: 0, water: 0, weed: 0, bug: 0, putBug: 0, putWeed: 0 };
        let processedCount = 0;
        for (let i = 0; i < topBadFriends.length; i++) {
            const friend = topBadFriends[i];
            // 检查是否还有捣乱次数
            const canPutBug = canOperate(10004);
            const canPutWeed = canOperate(10003);
            if (!canPutBug && !canPutWeed) {
                // log('好友', `放虫放草次数已用完，停止执行。已处理 ${processedCount} 个好友`);
                break;
            }
            // log('好友', `启动时放虫放草 ${i + 1}/${topBadFriends.length}: ${friend.name} (等级${friend.level})`);
            try {
                // 使用 visitFriend 函数，类似 V1 版本逻辑
                await visitFriend(friend, totalActions, state.gid);
                processedCount++;
            }
            catch (e) {
                log('好友', `放虫放草失败: ${friend.name}, 错误: ${e.message}`, { module: 'friend', event: '放虫放草失败', friendName: friend.name, error: e.message });
            }
            await randomDelay(2000, 3500);
        }
        badExecutedOnStartup = true;
        const summary = [];
        if (totalActions.putBug > 0)
            summary.push(`放虫${totalActions.putBug}`);
        if (totalActions.putWeed > 0)
            summary.push(`放草${totalActions.putWeed}`);
        // log('好友', `========== 启动时放虫放草结束 ========== 处理${processedCount}人`);
    }
    catch (err) {
        logWarn('好友', `启动时放虫放草异常: ${err.message}`);
    }
}
// 检查帮助经验是否已达上限（用于外部判断是否需要执行帮助巡查）
function isHelpExpLimitReached() {
    return helpAutoDisabledByLimit;
}
function clearFriendsListCache() {
    friendsListRequestRevision += 1;
    friendsListCache = null;
    friendsListCacheTime = 0;
    friendsListFetchStatus = null;
}
if (typeof networkEvents?.on === 'function') {
    networkEvents.on('connectionClosed', clearFriendsListCache);
    networkEvents.on('connectionTerminal', clearFriendsListCache);
    networkEvents.on('kickout', clearFriendsListCache);
}
async function getRanchFriendSummary() {
    const reply = await getAllFriends(false, {
        syncSummary: true,
        shareSummary: false,
        ranchSummary: true,
        skipRecentVisitorsSync: true,
    });
    const status = reply && reply._fetchStatus;
    if (status && status.status === 'unavailable') {
        throw new Error(`牧场好友摘要暂不可用${status.reason ? `（${status.reason}）` : ''}`);
    }
    const state = getUserState();
    const rows = reply.game_friends || [];
    const friends = rows
        .filter(friend => toNum(friend && friend.gid) !== state.gid
        && friend && friend.name !== '小小农夫' && friend.remark !== '小小农夫')
        .map(friend => {
        const raw = friend.big_farm_status || friend.bigFarmStatus || null;
        return {
            gid: toNum(friend.gid),
            name: friend.remark || friend.name || `GID:${toNum(friend.gid)}`,
            avatarUrl: String(friend.avatar_url || '').trim(),
                // Generic GameFriend.level/gold are farm profile values. The
                // ranch friend summary does not provide verified ranch balance fields.
                ranchProfileAvailable: false,
                ...getFriendStatus(friend, getServerTimeSec()),
            ranchStatus: raw ? {
                canSteal: raw.can_steal === true || raw.canSteal === true,
                canMidwife: raw.can_midwife === true || raw.canMidwife === true,
                canHelp: raw.can_help === true || raw.canHelp === true,
                stealLotCount: toNum(raw.steal_lot_count ?? raw.stealLotCount),
                midwifeCount: toNum(raw.midwife_count ?? raw.midwifeCount),
                helpCount: toNum(raw.help_count ?? raw.helpCount),
            } : null,
        };
    });
    return { friends, requested: status?.requested ?? rows.length, returned: rows.length };
}
function normalizeImportedFriendRecords(records) {
    const byGid = new Map();
    for (const friend of (Array.isArray(records) ? records : [])) {
        const gid = toNum(friend && friend.gid);
        const openId = String(friend && (friend.open_id || friend.openId) || '').trim();
        if (!gid || !openId)
            continue;
        byGid.set(gid, { ...friend, gid, open_id: openId });
    }
    return [...byGid.values()];
}
async function importFriendRecords(records) {
    const friends = normalizeImportedFriendRecords(records);
    if (friends.length === 0) {
        return { ok: false, importedCount: 0, mappedCount: friendOpenIdSync.snapshot().mappings };
    }
    const mapping = friendOpenIdSync.recordFriends(friends);
    syncKnownFriendGidsFromFriends(friends);
    friendRegistry.upsert(friends, { source: 'import' });
    clearFriendsListCache();
    return {
        ok: true,
        importedCount: friends.length,
        mappedCount: mapping.total,
        gids: friends.map(friend => friend.gid),
    };
}
async function syncFriendsByOpenIds(openIds, options = {}) {
    const values = [...new Set((Array.isArray(openIds) ? openIds : [])
            .map(value => String(value || '').trim())
            .filter(Boolean))];
    if (values.length === 0)
        return { ok: false, importedCount: 0, mappedCount: 0 };
    if (!await waitForFriendConnection(15000)) {
        throw new Error('好友服务尚未连接，稍后自动重试');
    }
    const requestType = types.SyncAllRequest || types.SyncAllFriendsRequest;
    const replyType = types.SyncAllReply || types.SyncAllFriendsReply;
    if (!requestType || !replyType)
        throw new Error('SyncAll 接口类型未加载');
    const body = requestType.encode(requestType.create({ open_ids: values })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'SyncAll', body, FAST_FARMING_PROFILE.summaryRequestTimeoutMs, { skipGlobalReconnect: true });
    const reply = replyType.decode(replyBody);
    const friends = dedupeFriendsByGid(extractReplyFriends(reply));
    if (options && options.replace === true) {
        // 只有拿到完整且非空的 OpenID 响应才覆盖，避免接口短暂异常清空旧列表。
        if (friends.length === 0)
            throw new Error('SyncAll 未返回有效好友，保留原好友列表');
        const mapping = friendOpenIdSync.recordFriends(friends);
        syncKnownFriendGidsFromFriends(friends);
        const accountId = process.env.FARM_ACCOUNT_ID || '';
        const latestGids = normalizeFriendGids(friends.map(friend => friend && friend.gid));
        if (latestGids.length > 0) {
            // OpenID 接口返回的是完整好友快照：覆盖该账号的已知 GID，
            // 但不触碰 friendBlacklist/friendBlacklistNames。
            applyConfigSnapshot({ knownFriendGids: latestGids }, { persist: true, accountId });
            clearInvalidKnownFriendGidMarks(latestGids);
        }
        friendsListCache = null;
        friendsListCacheTime = 0;
        friendRegistry.replace(friends, { source: 'napcat-open-data', complete: true });
        return {
            ok: true,
            importedCount: friends.length,
            mappedCount: mapping.total,
            gids: friends.map(friend => toNum(friend.gid)).filter(Boolean),
            friends,
            replaced: true,
        };
    }
    return { ...await importFriendRecords(friends), friends };
}
function getFriendWorkStateSnapshot() {
    return {
        ...friendWorkState.snapshot(),
        summaryThrottleMs: fastSummaryThrottleMs,
        summaryConcurrency: fastSummaryConcurrency,
        summaryBatchSize: fastSummaryBatchSize,
        summaryProtection: fastSummaryProtection,
        summaryRetryInMs: Math.max(0, fastSummaryRetryNotBefore - Date.now()),
        hotFriends: fastHelpHotGids.size,
    };
}
function getFriendRegistrySnapshot(options = {}) {
    const snapshot = friendRegistry.snapshot();
    return options.includeFriends === false
        ? snapshot
        : { ...snapshot, friends: friendRegistry.values() };
}
// ============ 护主犬检测与缓存 ============
const { loadDogCache, flushDogCache, removeDogCacheEntry, updateDogCacheFromEnterReply, getFriendDogInfo, runRollingDogDiscovery, fetchFriendsDogInfo, resetDogDiscoveryCooldown, } = createFriendDogCache({
    friendScheduler,
    guardDogHotGids,
    enterFriendFarm,
    leaveFriendFarm,
    getFriendsList,
    getRanchFriendSummary,
    getFriendsListCache: () => friendsListCache,
    isFastFarmingActive: () => isFastFarmingActive() && !isImmersiveFarmingActive(),
    isTransientNetworkError,
    handleFriendEnterError,
    isFriendVisitDenied: gid => farmVisitDenials.has(gid),
    discoveryStaleMs: DOG_DISCOVERY_STALE_MS,
    discoveryIdleBatchSize: DOG_DISCOVERY_IDLE_BATCH_SIZE,
    discoveryErrorCooldownMs: DOG_DISCOVERY_ERROR_COOLDOWN_MS,
    discoveryStartupDelayMs: DOG_DISCOVERY_STARTUP_DELAY_MS,
});
module.exports = {
    checkFriends, startFriendCheckLoop, stopFriendCheckLoop,
    refreshFriendCheckLoop,
    acceptFriends,
    checkAndAcceptApplications,
    getApplications,
    runBadOnceOnStartup,
    isHelpExpLimitReached,
    getOperationLimits,
    getFriendsList,
    getFriendsListDetailed,
    isFriendsListPartial: () => friendsListFetchStatus?.status !== 'success',
    getFriendLandsDetail,
    doFriendOperation,
    clearFriendsListCache,
    importFriendRecords,
    syncFriendsByOpenIds,
    getFriendWorkStateSnapshot,
    getFriendRegistrySnapshot,
    getFriendDogInfo,
    fetchFriendsDogInfo,
    getAllFriends,
    getRanchFriendSummary,
    extractReplyFriends,
    enterFriendFarm,
    leaveFriendFarm,
    analyzeFriendLands,
    stealHarvest,
    isFastFarmingActive,
    isImmersiveFarmingActive,
};
