"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
const path = require('node:path');
const { getDataDir } = require('../config/runtime-paths');
const { isConnected, getProtocolGatewaySnapshot } = require('../utils/network');
const { toNum, log, randomDelay } = require('../utils/utils');
const { parseBriefDogInfo, selectDogDiscoveryCandidates } = require('./friend-dog-info');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');
function createFriendDogCache({ friendScheduler, guardDogHotGids, enterFriendFarm, leaveFriendFarm, getFriendsList, getFriendsListCache, isConnected: connectionCheck = isConnected, isFastFarmingActive, isTransientNetworkError, handleFriendEnterError, isFriendVisitDenied, discoveryStaleMs, discoveryIdleBatchSize, discoveryErrorCooldownMs, discoveryStartupDelayMs = 0, }) {
    // ============ 护主犬检测 ============
    let dogCacheMemory = null;
    let dogCacheDirty = false;
    let dogDiscoveryCooldownUntil = Date.now() + Math.max(0, Number(discoveryStartupDelayMs) || 0);
    // 护主犬检测与极速务农共用网关，采用可控的串行间隔避免挤压心跳。
    // 手动刷新可以更快，后台巡检留出更大的请求间隔。
    const MANUAL_FRIEND_GAP_MS = 500;
    const BACKGROUND_FRIEND_GAP_MS = 800;
    const BACKGROUND_BATCH_SIZE = 5;
    const ERROR_COOLDOWN_CAP_MS = 30 * 60 * 1000;
    const INITIAL_ERROR_COOLDOWN_MS = Math.max(1000, Number(discoveryErrorCooldownMs) || 60 * 1000);
    const ADAPTIVE_BATCH_MIN = 3;
    const ADAPTIVE_BATCH_MAX = 20;
    let adaptiveDiscoveryBatchSize = Math.max(ADAPTIVE_BATCH_MIN, Math.min(ADAPTIVE_BATCH_MAX, Number(discoveryIdleBatchSize) || BACKGROUND_BATCH_SIZE));
    let adaptiveSuccessStreak = 0;
    let discoveryFailureStreak = 0;
    function isGatewayIdleForDogDiscovery() {
        try {
            const snapshot = getProtocolGatewaySnapshot();
            const lanes = snapshot && snapshot.bus && snapshot.bus.lanes ? snapshot.bus.lanes : {};
            return ['control', 'read', 'write'].every((name) => {
                const lane = lanes[name] || {};
                return (!lane.active || lane.active.length === 0) && (!lane.queue || lane.queue.length === 0);
            });
        }
        catch {
            return false;
        }
    }
    function getDogCacheFile() {
        const aid = process.env.FARM_ACCOUNT_ID || 'default';
        return path.join(getDataDir(), 'dogs', `${aid}.json`);
    }
    function loadDogCache() {
        if (dogCacheMemory)
            return dogCacheMemory;
        try {
            const f = getDogCacheFile();
            dogCacheMemory = readJsonFile(f, () => ({}));
            return dogCacheMemory;
        }
        catch (_) { }
        dogCacheMemory = {};
        return dogCacheMemory;
    }
    function flushDogCache() {
        if (!dogCacheDirty || !dogCacheMemory)
            return;
        try {
            writeJsonFileAtomic(getDogCacheFile(), dogCacheMemory);
            dogCacheDirty = false;
        }
        catch (_) { }
    }
    function scheduleDogCacheFlush(delayMs = 750) {
        if (friendScheduler.has('dog_cache_flush'))
            return;
        friendScheduler.setTimeoutTask('dog_cache_flush', Math.max(0, Number(delayMs) || 0), flushDogCache);
    }
    function saveDogCacheEntry(gid, info, options = {}) {
        const id = toNum(gid);
        if (!id || !info || info.dogChecked !== true)
            return null;
        const cache = loadDogCache();
        const previous = cache[String(id)] || null;
        cache[String(id)] = {
            dogId: Number(info.dogId) || 0,
            dogName: String(info.dogName || ''),
            dogLevel: Number(info.dogLevel) || 0,
            dogChecked: true,
            friendName: String(options.friendName || (previous && previous.friendName) || ''),
            source: String(options.source || 'unknown'),
            updatedAt: Date.now(),
        };
        dogCacheDirty = true;
        scheduleDogCacheFlush();
        return previous;
    }
    function removeDogCacheEntry(gid, options = {}) {
        const id = toNum(gid);
        if (!id)
            return false;
        const cache = loadDogCache();
        const key = String(id);
        const existed = Object.prototype.hasOwnProperty.call(cache, key);
        const wasHot = guardDogHotGids.delete(id);
        if (existed) {
            delete cache[key];
            dogCacheDirty = true;
            if (options.flush === true)
                flushDogCache();
            else
                scheduleDogCacheFlush();
        }
        return existed || wasHot;
    }
    function updateDogCacheFromEnterReply(friendGid, friendName, enterReply, source = 'friend-enter') {
        const gid = toNum(friendGid);
        if (!gid || !enterReply)
            return { dogId: 0, dogName: '', dogLevel: 0, dogChecked: false };
        const info = parseBriefDogInfo(enterReply.brief_dog_info);
        if (!info.dogChecked)
            return info;
        const previous = saveDogCacheEntry(gid, info, { friendName, source });
        const wasGuardDog = Number(previous && previous.dogId) === 90021;
        const isGuardDog = Number(info.dogId) === 90021;
        const displayName = String(friendName || (previous && previous.friendName) || `GID:${gid}`);
        if (isGuardDog) {
            guardDogHotGids.add(gid);
            if (!wasGuardDog) {
                log('好友', `【${displayName}】当前宠物为护主犬，已加入护主犬列表`, {
                    module: 'friend',
                    event: '动态更新护主犬缓存',
                    result: 'added',
                    friendName: displayName,
                    friendGid: gid,
                    dogId: info.dogId,
                    source,
                });
            }
        }
        else {
            guardDogHotGids.delete(gid);
            if (wasGuardDog) {
                log('好友', `【${displayName}】已不再携带护主犬，已移出护主犬列表`, {
                    module: 'friend',
                    event: '动态更新护主犬缓存',
                    result: 'removed',
                    friendName: displayName,
                    friendGid: gid,
                    dogId: info.dogId,
                    source,
                });
            }
        }
        return info;
    }
    function logDogDetectionSummary(records, failCount = 0) {
        const list = Array.isArray(records) ? records : [];
        const guardDogCount = list.filter(item => Number(item && item.dogId) === 90021).length;
        const noDogCount = list.filter(item => item && item.dogChecked === true && Number(item.dogId || 0) <= 0).length;
        log('好友', `获取好友狗狗信息完成：共 ${list.length} 个好友，护主犬 ${guardDogCount} 个，无狗 ${noDogCount} 个`, {
            module: 'friend',
            event: '获取好友狗狗信息',
            result: 'ok',
            count: list.length,
            dogCount: guardDogCount,
            noDogCount,
            failCount: Number(failCount) || 0,
        });
    }
    async function getFriendDogInfo(friendGid, options = {}) {
        const gid = toNum(friendGid);
        if (!gid)
            return { dogId: 0, dogName: '', dogLevel: 0 };
        // 先查缓存
        const cache = loadDogCache();
        const cached = cache[String(gid)];
        if (!options.force && cached && cached.dogChecked === true)
            return cached;
        try {
            const enterReply = await enterFriendFarm(gid, {
                friendName: options.friendName || '',
                source: options.source || 'dog-info',
                timeoutMs: options.enterTimeoutMs,
                background: options.background === true,
                backgroundWaitMs: options.backgroundWaitMs,
            });
            try {
                await leaveFriendFarm(gid, {
                    timeoutMs: options.leaveTimeoutMs,
                    background: options.background === true,
                    backgroundWaitMs: options.backgroundWaitMs,
                });
            }
            catch (_) { }
            return enterReply._detectedDogInfo || {
                dogId: 0,
                dogName: '',
                dogLevel: 0,
                dogChecked: false,
            };
        }
        catch (e) {
            const errorMessage = e && e.message ? e.message : String(e);
            let accessStatus = 'error';
            let errorCode = 0;
            const codeMatch = errorMessage.match(/code=(\d+)/i);
            if (codeMatch)
                errorCode = Number.parseInt(codeMatch[1], 10) || 0;
            if (typeof handleFriendEnterError === 'function' && !isTransientNetworkError(errorMessage)) {
                try {
                    const handled = handleFriendEnterError(gid, options.friendName || `GID:${gid}`, e);
                    if (handled && handled.kind === 'blacklist')
                        accessStatus = 'banned';
                    else if (handled && handled.kind === 'non_mutual')
                        accessStatus = 'non_friend';
                    else if (handled && handled.kind === 'invalid_removed')
                        accessStatus = 'relation_error';
                }
                catch (_) { /* relation classification must not break dog detection */ }
            }
            return {
                dogId: 0,
                dogName: '',
                dogLevel: 0,
                dogChecked: false,
                accessStatus,
                errorCode,
                error: errorMessage,
            };
        }
    }
    async function runRollingDogDiscovery(friends, options = {}) {
        const now = Date.now();
        if (now < dogDiscoveryCooldownUntil || !connectionCheck()) {
            return { checked: 0, entered: false, coolingDown: now < dogDiscoveryCooldownUntil };
        }
        if (!isGatewayIdleForDogDiscovery()) {
            return { checked: 0, entered: false, coolingDown: false, deferred: true };
        }
        const eligibleFriends = friends.filter(friend => !isFriendVisitDenied?.(friend && friend.gid));
        const candidates = selectDogDiscoveryCandidates(eligibleFriends, loadDogCache(), {
            now,
            staleMs: discoveryStaleMs,
            // 连接稳定时逐步扩大本轮检测配额；网关繁忙时在下方立即缩小。
            limit: Number(options.limit) || adaptiveDiscoveryBatchSize,
            blacklist: options.blacklist,
        });
        let checked = 0;
        let entered = false;
        let pressured = false;
        for (const friend of candidates) {
            const gid = toNum(friend && friend.gid);
            if (!gid)
                continue;
            const info = await getFriendDogInfo(gid, {
                force: true,
                friendName: friend.remark || friend.name || `GID:${gid}`,
                source: 'rolling-discovery',
                enterTimeoutMs: options.enterTimeoutMs,
                leaveTimeoutMs: options.leaveTimeoutMs,
                background: true,
                backgroundWaitMs: 8000,
            });
            entered = true;
            if (info.dogChecked) {
                checked++;
                discoveryFailureStreak = 0;
                adaptiveSuccessStreak++;
                if (adaptiveSuccessStreak >= 8) {
                    adaptiveDiscoveryBatchSize = Math.min(ADAPTIVE_BATCH_MAX, adaptiveDiscoveryBatchSize + 1);
                    adaptiveSuccessStreak = 0;
                }
            }
            else if (isTransientNetworkError(info.error || '') || Number(info.errorCode) === 1000034) {
                pressured = true;
                discoveryFailureStreak++;
                adaptiveSuccessStreak = 0;
                adaptiveDiscoveryBatchSize = Math.max(ADAPTIVE_BATCH_MIN, Math.ceil(adaptiveDiscoveryBatchSize / 2));
                const cooldownMs = Math.min(ERROR_COOLDOWN_CAP_MS, INITIAL_ERROR_COOLDOWN_MS * (2 ** Math.max(0, discoveryFailureStreak - 1)));
                dogDiscoveryCooldownUntil = Date.now() + cooldownMs;
                break;
            }
            await randomDelay(BACKGROUND_FRIEND_GAP_MS, BACKGROUND_FRIEND_GAP_MS);
        }
        // 没有发生压力且本轮全部完成时，小步提升下一轮配额；不在一次调用中
        // 突然并发进入大量好友，仍保持 Enter/Leave 串行和固定安全间隔。
        if (checked > 0 && !pressured) {
            adaptiveDiscoveryBatchSize = Math.min(ADAPTIVE_BATCH_MAX, adaptiveDiscoveryBatchSize + 1);
        }
        return { checked, entered, coolingDown: false };
    }
    // ============ 批量护主犬检测 ============
    let _dogInfoFetching = false;
    function persistAllDogInfo(friends) {
        if (!Array.isArray(friends))
            return;
        for (const f of friends) {
            if (!f || !f.gid)
                continue;
            if (f.dogChecked === true || Number(f.dogId) > 0) {
                saveDogCacheEntry(f.gid, {
                    dogId: f.dogId || 0,
                    dogName: f.dogName || '',
                    dogLevel: f.dogLevel || 0,
                    dogChecked: true,
                }, {
                    friendName: f.name || '',
                    source: 'bulk-dog-info',
                });
            }
        }
    }
    function applyDogCache() {
        if (!Array.isArray(getFriendsListCache()))
            return;
        const cache = loadDogCache();
        for (const f of getFriendsListCache()) {
            if (!f || !f.gid)
                continue;
            const d = cache[String(f.gid)];
            if (d && d.dogChecked === true) {
                f.dogId = d.dogId || 0;
                f.dogName = d.dogName || '';
                f.dogLevel = d.dogLevel || 0;
                f.dogChecked = true;
            }
        }
    }
    async function fetchFriendsDogInfo(options = {}) {
        if (_dogInfoFetching)
            throw new Error('好友护主犬信息正在获取中');
        _dogInfoFetching = true;
        const forceAll = options.forceAll === true;
        try {
            // 先刷新好友列表
            try {
                await getFriendsList(true);
            }
            catch (_) { }
            let friends = [];
            if (Array.isArray(getFriendsListCache()) && getFriendsListCache().length > 0) {
                friends = getFriendsListCache();
            }
            if (friends.length === 0) {
                return { ok: true, friends: [], failCount: 0 };
            }
            const dogCache = loadDogCache();
            const hasLocalCache = Object.keys(dogCache).length > 0;
            const needQueryGids = new Set();
            for (const f of friends) {
                if (!f || !f.gid)
                    continue;
                const cached = dogCache[String(f.gid)];
                if (forceAll || !cached || cached.dogChecked !== true)
                    needQueryGids.add(String(f.gid));
            }
            if (hasLocalCache)
                applyDogCache();
            if (needQueryGids.size === 0) {
                const cachedResults = friends.map(f => ({ gid: f.gid, name: f.name, dogId: f.dogId || 0, dogName: f.dogName || '', dogLevel: f.dogLevel || 0, hasDog: Number(f.dogId) === 90021, dogChecked: true, dogStatus: Number(f.dogId) === 90021 ? 'guard_dog' : 'none', accessStatus: 'ok' }));
                logDogDetectionSummary(cachedResults, 0);
                return { ok: true, friends: cachedResults, failCount: 0 };
            }
            const TIMEOUT_MS = 15000;
            const results = [];
            let failCount = 0;
            let interruptedByFastFarming = false;
            for (const friend of friends) {
                if (forceAll && isFastFarmingActive()) {
                    interruptedByFastFarming = true;
                    log('好友', '极速务农已生效，暂停完整护主犬刷新并优先开始巡田', {
                        module: 'friend',
                        event: '护主犬刷新让路',
                        result: 'interrupted',
                        checked: results.length,
                        total: friends.length,
                    });
                    break;
                }
                const gidStr = String(friend.gid);
                if (hasLocalCache && !needQueryGids.has(gidStr)) {
                    results.push({ gid: friend.gid, name: friend.name || '', dogId: friend.dogId || 0, dogName: friend.dogName || '', dogLevel: friend.dogLevel || 0, hasDog: Number(friend.dogId) === 90021, dogChecked: true });
                    continue;
                }
                try {
                    const info = await Promise.race([
                        getFriendDogInfo(friend.gid, {
                            force: forceAll,
                            friendName: friend.remark || friend.name || '',
                            source: forceAll ? 'manual-full-refresh' : 'manual-query',
                        }),
                        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)),
                    ]);
                    if (!info.dogChecked) {
                        failCount++;
                        results.push({
                            gid: friend.gid,
                            name: friend.name || '',
                            dogId: 0,
                            dogLevel: 0,
                            dogName: '',
                            hasDog: false,
                            dogChecked: false,
                            dogStatus: info.accessStatus === 'banned' ? 'banned'
                                : info.accessStatus === 'non_friend' ? 'non_friend'
                                    : info.accessStatus === 'relation_error' ? 'relation_error' : 'error',
                            accessStatus: info.accessStatus || 'error',
                            errorCode: Number(info.errorCode) || 0,
                            error: info.error || '',
                        });
                        continue;
                    }
                    results.push({ gid: friend.gid, name: friend.name || '', dogId: info.dogId || 0, dogName: info.dogName || '', dogLevel: info.dogLevel || 0, hasDog: info.dogId === 90021, dogChecked: true, dogStatus: info.dogId === 90021 ? 'guard_dog' : 'none', accessStatus: 'ok' });
                }
                catch (e) {
                    failCount++;
                    const errorMessage = e && e.message ? e.message : String(e);
                    const codeMatch = errorMessage.match(/code=(\d+)/i);
                    const errorCode = codeMatch ? (Number.parseInt(codeMatch[1], 10) || 0) : 0;
                    results.push({ gid: friend.gid, name: friend.name || '', dogId: 0, dogLevel: 0, dogName: '', hasDog: false, dogChecked: false, dogStatus: 'error', accessStatus: 'error', errorCode, error: errorMessage });
                }
                // 手动全量刷新保持较快的安全节奏，避免大量 Enter/Leave 挤压心跳。
                await new Promise(r => setTimeout(r, MANUAL_FRIEND_GAP_MS));
            }
            // 写回缓存
            if (Array.isArray(getFriendsListCache())) {
                const resultMap = new Map(results.map(r => [r.gid, r]));
                for (const f of getFriendsListCache()) {
                    const di = resultMap.get(f.gid);
                    if (di) {
                        f.dogId = di.dogId || 0;
                        f.dogName = di.dogName || '';
                        f.dogLevel = di.dogLevel || 0;
                        f.dogChecked = di.dogChecked === true;
                        f.dogStatus = di.dogStatus || (di.dogChecked ? (Number(di.dogId) === 90021 ? 'guard_dog' : 'none') : 'error');
                        f.accessStatus = di.accessStatus || '';
                    }
                }
                if (forceAll && !interruptedByFastFarming) {
                    const now = Date.now();
                    const refreshedCache = {};
                    for (const item of results) {
                        if (!item.dogChecked)
                            continue;
                        refreshedCache[String(item.gid)] = {
                            dogId: item.dogId || 0,
                            dogName: item.dogName || '',
                            dogLevel: item.dogLevel || 0,
                            dogChecked: true,
                            friendName: item.name || '',
                            source: 'manual-full-refresh',
                            updatedAt: now,
                        };
                    }
                    dogCacheMemory = refreshedCache;
                    dogCacheDirty = true;
                    flushDogCache();
                }
                else {
                    // 中断时只合并本轮结果，不能用不完整结果覆盖已有缓存。
                    persistAllDogInfo(getFriendsListCache());
                }
            }
            // 检测可能会被极速务农中断，或单个好友请求失败；这些情况只代表犬只
            // 状态未知，不能把好友本身从列表中移除。返回完整好友集合，已检测结果
            // 覆盖对应字段，未完成的好友保留原资料并标记为未确认。
            const resultMap = new Map(results.map(item => [String(item.gid), item]));
            const completeResults = friends.map(friend => {
                const key = String(friend.gid);
                const detected = resultMap.get(key);
                if (detected)
                    return detected;
                const cached = dogCache[key];
                return {
                    gid: friend.gid,
                    name: friend.name || '',
                    dogId: Number(friend.dogId || (cached && cached.dogId) || 0),
                    dogName: String(friend.dogName || (cached && cached.dogName) || ''),
                    dogLevel: Number(friend.dogLevel || (cached && cached.dogLevel) || 0),
                    hasDog: Number(friend.dogId || (cached && cached.dogId) || 0) === 90021,
                    dogChecked: Boolean(friend.dogChecked === true || (cached && cached.dogChecked === true)),
                    dogStatus: String(friend.dogStatus || '') || (Number(friend.dogId || (cached && cached.dogId) || 0) === 90021 ? 'guard_dog' : 'none'),
                    accessStatus: String(friend.accessStatus || ''),
                };
            });
            logDogDetectionSummary(completeResults, failCount);
            return { ok: true, friends: completeResults, failCount, forceAll, interruptedByFastFarming };
        }
        finally {
            _dogInfoFetching = false;
        }
    }
    function resetDogDiscoveryCooldown() {
        dogDiscoveryCooldownUntil = Date.now() + Math.max(0, Number(discoveryStartupDelayMs) || 0);
        discoveryFailureStreak = 0;
        adaptiveSuccessStreak = 0;
        adaptiveDiscoveryBatchSize = Math.max(ADAPTIVE_BATCH_MIN, Math.min(ADAPTIVE_BATCH_MAX, Number(discoveryIdleBatchSize) || BACKGROUND_BATCH_SIZE));
    }
    return {
        loadDogCache,
        flushDogCache,
        removeDogCacheEntry,
        updateDogCacheFromEnterReply,
        getFriendDogInfo,
        runRollingDogDiscovery,
        fetchFriendsDogInfo,
        resetDogDiscoveryCooldown,
    };
}
module.exports = { createFriendDogCache };
