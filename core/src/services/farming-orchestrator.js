"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
const { CONFIG, PlantPhase } = require('../config/config');
const { getUserState, getWs, isConnected, networkEvents } = require('../utils/network');
const { toNum, toTimeSec, getServerTimeMs, getServerTimeSec, log, logWarn, randomDelay } = require('../utils/utils');
const { isAutomationOn, getAutomation, getPrioritize2x2Crops, getAccountConfigSnapshot } = require('../models/store');
const { recordOperation } = require('./stats');
const { createScheduler } = require('./scheduler');
const { getAllLands: readAllLands, harvest, farming, removePlant, unlockLand, upgradeLand, fertilize, NORMAL_FERTILIZER_ID, ORGANIC_FERTILIZER_ID } = require('./farm-api');
const { analyzeLands, buildLandMap, getCurrentPhase, isOccupiedSlaveLand, resolveRemovableHarvestedLands } = require('./farm-land-analyzer');
const { runFertilizerByConfig } = require('./farm-fertilizer');
const { autoPlantEmptyLands, expandRemoved2x2Lands } = require('./planting-service');
const { startFertilizerBuyCheckTimer, stopFertilizerBuyCheckTimer } = require('./farm-scheduler');
const { ownLandState } = require('../v4/land-state-store');
const { farmLocation } = require('../v4/farm-location');
const { getConfiguredOperationDelayMs } = require('../utils/operation-delay');
// ─── 状态标记 ───
let isCheckingFarm = false;
let isFirstFarmCheck = true;
let farmLoopRunning = false;
let externalSchedulerMode = false;
let lastPushTime = 0;
let lastActionablePushKey = '';
let lastActionablePushAt = 0;
let shouldRefresh2x2Plan = true;
let instantHarvestTimer = null;
let instantHarvestRefreshTimer = null;
let instantHarvestRunning = false;
let instantHarvestGeneration = 0;
let ownHarvestSnapshot = null;
// Serialize all own-farm operations within this account worker. This prevents
// instant harvest, scheduled scans, and manual actions from using stale land state concurrently.
let farmOperationTail = Promise.resolve();
function withFarmOperationLock(task) {
    const run = farmOperationTail.then(task, task);
    farmOperationTail = run.catch(() => { });
    return run;
}
function runAfterFarmOperations(task) {
    return withFarmOperationLock(task);
}
const farmScheduler = createScheduler('farm');
async function getAllLands() {
    const socket = getWs();
    const before = farmLocation.snapshot();
    const reply = await readAllLands();
    const after = farmLocation.snapshot();
    if (socket && socket === getWs() && before.kind === 'home' && after.revision === before.revision
        && getUserState().globalSceneId === 1 && Array.isArray(reply?.lands)) {
        ownHarvestSnapshot = { socket, lands: buildLandMap(reply.lands) };
    }
    return reply;
}
function isOwnFarmHarvestDue(sinceServerMs) {
    if (!ownHarvestSnapshot || ownHarvestSnapshot.socket !== getWs())
        return false;
    const { lands } = ownHarvestSnapshot;
    const serverNow = getServerTimeMs();
    for (const land of lands.values()) {
        const phases = land?.plant?.phases;
        if (!land.unlocked || !Array.isArray(phases) || isOccupiedSlaveLand(land, lands))
            continue;
        const phase = getCurrentPhase(phases);
        if (toNum(phase?.phase) !== PlantPhase.MATURE)
            continue;
        const matureAt = toTimeSec(phase.begin_time) * 1000;
        if (matureAt > sinceServerMs && matureAt <= serverNow)
            return true;
    }
    return false;
}
const HARVEST_MERGE_WINDOW_MS = 60_000;
const HARVEST_CLUSTER_WINDOW_MS = 20_000;
const HARVEST_QUIET_WINDOW_MS = 2_500;
const HARVEST_STABLE_CHECK_MS = 500;
const HARVEST_SERVER_GUARD_MS = 400;
function getInstantHarvestConfig() {
    const accountId = String(getUserState().accountId || process.env.FARM_ACCOUNT_ID || '');
    const cfg = getAccountConfigSnapshot(accountId).instantHarvest || {};
    return {
        enabled: cfg.enabled === true,
        leadMs: Math.max(0, Math.min(5000, Number(cfg.leadMs) || 1000)),
        retryCount: Math.max(0, Math.min(5, Number(cfg.retryCount) || 3)),
        retryIntervalMs: Math.max(300, Math.min(3000, Number(cfg.retryIntervalMs) || 600)),
    };
}
function clearInstantHarvestSchedule() {
    instantHarvestGeneration++;
    if (instantHarvestTimer)
        clearTimeout(instantHarvestTimer);
    instantHarvestTimer = null;
}
function requestInstantHarvestRefresh() {
    if (!getInstantHarvestConfig().enabled || !isConnected())
        return;
    if (instantHarvestRefreshTimer)
        clearTimeout(instantHarvestRefreshTimer);
    instantHarvestRefreshTimer = setTimeout(() => {
        instantHarvestRefreshTimer = null;
        withFarmOperationLock(async () => {
            if (!getInstantHarvestConfig().enabled || !isConnected())
                return;
            try {
                const reply = await getAllLands();
                if (Array.isArray(reply && reply.lands))
                    scheduleInstantHarvest(reply.lands);
            }
            catch (err) {
                if (!isTransientNetworkError(err))
                    logWarn('秒收获', `刷新成熟计划失败: ${err.message}`);
            }
        }).catch(() => { });
    }, 500);
}
function getNextMatureAtMs(lands) {
    const now = getServerTimeMs();
    let next = Infinity;
    let hasMature = false;
    for (const land of (Array.isArray(lands) ? lands : [])) {
        if (!land || !land.unlocked || !land.plant || !Array.isArray(land.plant.phases))
            continue;
        const phase = land.plant.phases.find(p => toNum(p && p.phase) === PlantPhase.MATURE);
        const at = phase ? toTimeSec(phase.begin_time) * 1000 : 0;
        if (at > 0 && at <= now)
            hasMature = true;
        if (at > now)
            next = Math.min(next, at);
    }
    if (hasMature)
        return now;
    return Number.isFinite(next) ? next : 0;
}
async function runInstantHarvestUnlocked() {
    try {
        const cfg = getInstantHarvestConfig();
        const reply = await getAllLands();
        let lands = Array.isArray(reply && reply.lands) ? reply.lands : [];
        // 定时器会按“提前量”提前唤醒，但绝不在成熟前发送有效收获；
        // 等到预计成熟点再刷新一次，避免提前量大于补收窗口时漏掉首批。
        const matureAt = getNextMatureAtMs(lands);
        const currentAnalysis = analyzeLands(lands, false);
        if (currentAnalysis.harvestable.length === 0 && matureAt > getServerTimeMs()) {
            await new Promise(resolve => setTimeout(resolve, Math.min(10000, matureAt - getServerTimeMs())));
            if (!getInstantHarvestConfig().enabled || !isConnected())
                return;
            const readyReply = await getAllLands();
            lands = Array.isArray(readyReply && readyReply.lands) ? readyReply.lands : lands;
        }
        const harvestOnce = async () => {
            const analysis = analyzeLands(lands, false);
            const ids = [...new Set(analysis.harvestable.map(toNum).filter(Boolean))];
            if (!ids.length)
                return false;
            const harvestResult = await harvest(ids);
            recordOperation('harvest', ids.length);
            log('收获', `秒收获 ${ids.length} 块土地`, { module: 'farm', event: '秒收获', result: 'ok', count: ids.length, landIds: ids });
            networkEvents.emit('farmHarvested', { count: ids.length, landIds: ids, opType: 'harvest' });
            return { landIds: ids, harvestResult };
        };
        const firstBatch = await harvestOnce();
        if (firstBatch) {
            await processHarvestedBatchForMultiSeason(firstBatch.landIds, firstBatch.harvestResult, '秒收获');
        }
        for (let i = 0; i < cfg.retryCount; i++) {
            await new Promise(resolve => setTimeout(resolve, cfg.retryIntervalMs));
            if (!getInstantHarvestConfig().enabled || !isConnected())
                break;
            const refreshed = await getAllLands();
            lands = Array.isArray(refreshed && refreshed.lands) ? refreshed.lands : lands;
            const batch = await harvestOnce();
            if (!batch)
                break;
            await processHarvestedBatchForMultiSeason(batch.landIds, batch.harvestResult, '秒收获补收');
        }
        scheduleInstantHarvest(lands);
    }
    catch (err) {
        if (!isTransientNetworkError(err))
            logWarn('秒收获', `执行失败: ${err.message}`);
    }
}
async function runInstantHarvest() {
    if (instantHarvestRunning || !getInstantHarvestConfig().enabled || !isConnected())
        return;
    instantHarvestRunning = true;
    try {
        return await withFarmOperationLock(() => runInstantHarvestUnlocked());
    }
    finally {
        instantHarvestRunning = false;
    }
}
function scheduleInstantHarvest(lands) {
    clearInstantHarvestSchedule();
    const cfg = getInstantHarvestConfig();
    if (!cfg.enabled || !Array.isArray(lands) || !lands.length)
        return;
    const nextAt = getNextMatureAtMs(lands);
    const delay = nextAt ? Math.max(0, nextAt - getServerTimeMs() - cfg.leadMs) : 1000;
    const generation = instantHarvestGeneration;
    instantHarvestTimer = setTimeout(() => {
        if (generation === instantHarvestGeneration)
            runInstantHarvest();
    }, Math.max(50, delay));
}
function getNearestMatureInSeconds(lands) {
    const serverTime = getServerTimeSec();
    let nearest = Infinity;
    for (const land of (Array.isArray(lands) ? lands : [])) {
        const phases = land && land.plant && land.plant.phases;
        if (!Array.isArray(phases))
            continue;
        const maturePhase = phases.find(phase => toNum(phase && phase.phase) === PlantPhase.MATURE);
        const matureTime = maturePhase ? toTimeSec(maturePhase.begin_time) : 0;
        if (matureTime > serverTime)
            nearest = Math.min(nearest, matureTime - serverTime);
    }
    return Number.isFinite(nearest) ? nearest : null;
}
async function harvestAndClearMatureLands(lands, eventName, opType = 'all') {
    const currentAnalysis = analyzeLands(lands, false);
    const landIds = [...new Set(currentAnalysis.harvestable.map(toNum).filter(Boolean))];
    if (landIds.length === 0)
        return { lands, harvested: [], growing: [] };
    const result = await harvest(landIds);
    recordOperation('harvest', landIds.length);
    log('收获', `${eventName} ${landIds.length} 块土地`, {
        module: 'farm', event: eventName, result: 'ok', count: landIds.length, landIds
    });
    networkEvents.emit('farmHarvested', { count: landIds.length, landIds, opType });
    const classified = await resolveRemovableHarvestedLands(landIds, result);
    if (classified.removable.length > 0) {
        await removePlant(classified.removable);
        log('铲除', `已立即铲除 ${classified.removable.length} 块 (${classified.removable.join(',')})`, {
            module: 'farm', event: '铲除植物', result: 'ok', count: classified.removable.length
        });
    }
    const refreshedReply = await getAllLands();
    return {
        lands: Array.isArray(refreshedReply && refreshedReply.lands) ? refreshedReply.lands : lands,
        harvested: landIds,
        growing: classified.growing || []
    };
}
// ─── 辅助函数 ───
/** 判断是否为临时性网络错误 */
function isTransientNetworkError(err) {
    if (err && (err.code === 'GATEWAY_BACKOFF' || err.code === 'GATEWAY_YIELD'))
        return true;
    const msg = String(err && err.message || '');
    if (!msg)
        return false;
    if (msg.includes('网关退避') || msg.includes('gateway busy'))
        return true;
    return [
        '连接未打开', '请求超时', '请求已中断',
        '连接关闭', '发送失败', '请求队列已满'
    ].some(pattern => msg.includes(pattern));
}
/**
 * 对已经确认进入下一季的地块执行一次多季补肥。
 * 多季补肥属于收获后的后处理，不应扩大到其它地块。
 */
async function runMultiSeasonFertilizerForLands(landIds, source = '收获后') {
    const ids = [...new Set((Array.isArray(landIds) ? landIds : [])
            .map(toNum).filter(Boolean))];
    if (ids.length === 0 || !isAutomationOn('fertilizer_multi_season')) {
        return { normal: 0, organic: 0 };
    }
    const mode = String((getAutomation() || {}).fertilizer || 'none').trim().toLowerCase();
    if (mode === 'none' || mode === 'final_normal') {
        return { normal: 0, organic: 0 };
    }
    log('施肥', `检测到多季作物进入后续季，准备执行多季补肥，目标地块 ${ids.length} 块`, {
        module: 'farm', event: '多季节施肥', result: 'trigger',
        source, count: ids.length, landIds: ids
    });
    try {
        return await runFertilizerByConfig(ids, { reason: 'multi_season' });
    }
    catch (err) {
        logWarn('施肥', `多季补肥执行失败: ${err.message}`, {
            module: 'farm', event: '多季节施肥', result: 'error', source, landIds: ids
        });
        return { normal: 0, organic: 0 };
    }
}
/** 秒收获没有经过普通巡田的 harvestBatches，需要在这里补做状态确认。 */
async function processHarvestedBatchForMultiSeason(landIds, harvestResult, source) {
    if (!isAutomationOn('fertilizer_multi_season'))
        return;
    try {
        const classified = await resolveRemovableHarvestedLands(landIds, harvestResult);
        if (classified.unknown && classified.unknown.length > 0) {
            logWarn('施肥', `多季补肥暂缓：${classified.unknown.length} 块土地收获后状态未确认，交由下一轮巡田处理`, {
                module: 'farm', event: '多季节施肥', result: 'deferred', source, landIds: classified.unknown
            });
            return;
        }
        await runMultiSeasonFertilizerForLands(classified.growing, source);
    }
    catch (err) {
        if (!isTransientNetworkError(err)) {
            logWarn('施肥', `多季补肥状态确认失败: ${err.message}`, {
                module: 'farm', event: '多季节施肥', result: 'error', source
            });
        }
    }
}
// ─── 核心巡田逻辑 ───
/**
 * 检查并执行农场操作
 * @returns {boolean} 是否有需要执行的操作
 */
async function checkFarm() {
    const userState = getUserState();
    if (isCheckingFarm || !userState.gid || !isAutomationOn('farm') || !isConnected()) {
        return false;
    }
    isCheckingFarm = true;
    try {
        const result = await runFarmOperation('all');
        isFirstFarmCheck = false;
        return !!(result && result.hadWork);
    }
    catch (err) {
        if (!isTransientNetworkError(err)) {
            logWarn('巡田', `检查失败: ${err.message}`);
        }
        return false;
    }
    finally {
        isCheckingFarm = false;
    }
}
/**
 * 执行农场操作
 * @param {string} opType - 操作类型：'all' | 'harvest' | 'plant' | 'clear' | 'upgrade' | 'removeAll'
 */
async function runFarmOperationUnlocked(opType, requestedLandIds = []) {
    const landsReply = await getAllLands();
    if (!landsReply.lands || landsReply.lands.length === 0) {
        if (opType !== 'all')
            log('农场', '没有土地数据');
        return { hadWork: false, actions: [] };
    }
    let lands = landsReply.lands;
    const socialEventItemIds = [...new Set((landsReply.social_events || [])
            .map(event => toNum(event && event.item_id))
            .filter(itemId => itemId === 5005))];
    ownLandState.merge(lands, 'full-snapshot');
    scheduleInstantHarvest(lands);
    const analysis = analyzeLands(lands, isFirstFarmCheck);
    if (opType === 'fertilizeAllNormal' || opType === 'fertilizeAll') {
        const requested = new Set((Array.isArray(requestedLandIds) ? requestedLandIds : []).map(toNum).filter(Boolean));
        const targetIds = (requested.size > 0
            ? analysis.growing.filter(id => requested.has(toNum(id)))
            : analysis.growing).map(toNum);
        const fertilizerId = opType === 'fertilizeAll'
            ? ORGANIC_FERTILIZER_ID
            : NORMAL_FERTILIZER_ID;
        const count = targetIds.length > 0 ? await fertilize(targetIds, fertilizerId) : 0;
        const label = opType === 'fertilizeAll' ? '有机肥' : '无机肥';
        if (count > 0)
            recordOperation('fertilize', count);
        return {
            hadWork: count > 0,
            count,
            actions: count > 0 ? [`施${label}${count}`] : []
        };
    }
    if (opType === 'removeAll') {
        const plantedLandIds = [...new Set([
                ...analysis.growing,
                ...analysis.harvestable,
                ...analysis.dead,
            ].map(toNum).filter(Boolean))];
        if (plantedLandIds.length === 0) {
            return { hadWork: false, count: 0, actions: [] };
        }
        await removePlant(plantedLandIds);
        log('铲除', `一键铲除完成 ${plantedLandIds.length} 块土地`, {
            module: 'farm', event: '一键铲除作物', result: 'ok',
            count: plantedLandIds.length, landIds: plantedLandIds
        });
        return {
            hadWork: true,
            count: plantedLandIds.length,
            actions: [`铲除${plantedLandIds.length}`]
        };
    }
    const labels = [];
    // 构建状态标签
    if (analysis.harvestable.length)
        labels.push(`收:${analysis.harvestable.length}`);
    if (analysis.needWeed.length)
        labels.push(`草:${analysis.needWeed.length}`);
    if (analysis.needBug.length)
        labels.push(`虫:${analysis.needBug.length}`);
    if (analysis.needWater.length)
        labels.push(`水:${analysis.needWater.length}`);
    if (analysis.dead.length)
        labels.push(`枯:${analysis.dead.length}`);
    if (analysis.empty.length)
        labels.push(`空:${analysis.empty.length}`);
    if (analysis.unlockable.length)
        labels.push(`解:${analysis.unlockable.length}`);
    if (analysis.upgradable.length)
        labels.push(`升:${analysis.upgradable.length}`);
    labels.push(`长:${analysis.growing.length}`);
    const actions = [];
    // ── 一键务农（浇水/除草/除虫）──
    if (opType === 'all' || opType === 'clear') {
        const skipOwnWeedBug = opType === 'all' && isAutomationOn('skip_own_weed_bug');
        let farmingLandIds = [...new Set([
                ...analysis.needWeed,
                ...analysis.needBug,
                ...analysis.needWater,
                ...(analysis.needInteractionCleanup || []),
            ])];
        if (socialEventItemIds.length > 0 && farmingLandIds.length === 0) {
            const fallbackLandId = analysis.growing[0] || analysis.harvestable[0] || analysis.dead[0] || 0;
            if (fallbackLandId > 0)
                farmingLandIds = [fallbackLandId];
        }
        if (farmingLandIds.length > 0 && !skipOwnWeedBug) {
            try {
                await farming(farmingLandIds, 0, { socialEventItemIds });
                const parts = [];
                if (analysis.needWeed.length > 0)
                    parts.push(`草${analysis.needWeed.length}`);
                if (analysis.needBug.length > 0)
                    parts.push(`虫${analysis.needBug.length}`);
                if (analysis.needWater.length > 0)
                    parts.push(`水${analysis.needWater.length}`);
                actions.push(`一键务农${parts.join('/')}`);
                if ((analysis.needInteractionCleanup || []).length > 0) {
                    parts.push(`道具${analysis.needInteractionCleanup.length}`);
                }
                recordOperation('farming', farmingLandIds.length);
                // 清理后马上采用新的服务端快照；field_40 仅是历史，不能恢复状态。
                const refreshedReply = await getAllLands();
                if (Array.isArray(refreshedReply && refreshedReply.lands)) {
                    lands = refreshedReply.lands;
                    ownLandState.merge(lands, 'after-farming-cleanup');
                }
            }
            catch (err) {
                logWarn('一键务农', err.message);
            }
        }
    }
    // ── 收获 ──
    let harvestedLands = [];
    let harvestResult = null;
    const harvestBatches = [];
    let removeResult = null;
    if (opType === 'all' || opType === 'harvest') {
        if (analysis.harvestable.length > 0) {
            try {
                harvestResult = await harvest(analysis.harvestable);
                log('收获', `收获完成 ${analysis.harvestable.length} 块土地`, {
                    module: 'farm', event: '收获作物', result: 'ok',
                    count: analysis.harvestable.length, landIds: [...analysis.harvestable]
                });
                actions.push(`收获${analysis.harvestable.length}`);
                recordOperation('harvest', analysis.harvestable.length);
                harvestedLands = [...analysis.harvestable];
                harvestBatches.push({ landIds: [...analysis.harvestable], result: harvestResult });
                networkEvents.emit('farmHarvested', {
                    count: analysis.harvestable.length,
                    landIds: [...analysis.harvestable],
                    opType
                });
            }
            catch (err) {
                logWarn('收获', err.message, { module: 'farm', event: '收获作物', result: 'error' });
            }
        }
        // V3 收获事务：没有固定批数，只按土地状态是否收敛决定结束。
        if (opType === 'all' && harvestedLands.length > 0) {
            const mergeStartedAt = Date.now();
            let lastStateChangedAt = Date.now();
            let pass = 0;
            while (Date.now() - mergeStartedAt < HARVEST_MERGE_WINDOW_MS) {
                const remainingMs = HARVEST_MERGE_WINDOW_MS - (Date.now() - mergeStartedAt);
                const nearestMatureInSec = getNearestMatureInSeconds(lands);
                const nextMatureMs = nearestMatureInSec === null ? Infinity : nearestMatureInSec * 1000;
                if (nextMatureMs > HARVEST_CLUSTER_WINDOW_MS &&
                    Date.now() - lastStateChangedAt >= HARVEST_QUIET_WINDOW_MS)
                    break;
                const delayMs = nearestMatureInSec === null
                    ? HARVEST_STABLE_CHECK_MS
                    : Math.max(200, Math.min(remainingMs, nextMatureMs + HARVEST_SERVER_GUARD_MS));
                await randomDelay(delayMs, delayMs);
                const refreshedReply = await getAllLands();
                if (!Array.isArray(refreshedReply && refreshedReply.lands))
                    break;
                lands = refreshedReply.lands;
                ownLandState.merge(lands, 'harvest-transaction');
                const refreshedAnalysis = analyzeLands(lands, false);
                const harvestedSet = new Set(harvestedLands.map(toNum));
                const newlyHarvestable = refreshedAnalysis.harvestable.filter(id => !harvestedSet.has(toNum(id)));
                if (newlyHarvestable.length === 0) {
                    continue;
                }
                try {
                    lastStateChangedAt = Date.now();
                    pass++;
                    const extraHarvestResult = await harvest(newlyHarvestable);
                    harvestedLands.push(...newlyHarvestable);
                    harvestBatches.push({ landIds: [...newlyHarvestable], result: extraHarvestResult });
                    actions.push(`追加收获${newlyHarvestable.length}`);
                    recordOperation('harvest', newlyHarvestable.length);
                    log('收获', `相邻成熟追加收获 ${newlyHarvestable.length} 块土地`, {
                        module: 'farm', event: '相邻成熟合并收获', result: 'ok',
                        count: newlyHarvestable.length, landIds: [...newlyHarvestable], pass
                    });
                    networkEvents.emit('farmHarvested', {
                        count: newlyHarvestable.length,
                        landIds: [...newlyHarvestable],
                        opType
                    });
                }
                catch (err) {
                    logWarn('收获', `相邻成熟追加收获失败: ${err.message}`, {
                        module: 'farm', event: '相邻成熟合并收获', result: 'error'
                    });
                    break;
                }
            }
        }
    }
    // ── 种植 ──
    if (opType === 'all' || opType === 'plant') {
        let emptyLands = [...new Set(analysis.empty)];
        let deadLands = [...new Set(analysis.dead)];
        // 收获后检查可铲除的地块
        if (opType === 'all' && harvestedLands.length > 0) {
            await randomDelay(200, 800);
            const removable = [];
            const growing = [];
            const unknown = [];
            let fallbackRemoved = 0;
            for (const batch of harvestBatches) {
                const batchResult = await resolveRemovableHarvestedLands(batch.landIds, batch.result);
                removable.push(...batchResult.removable);
                growing.push(...batchResult.growing);
                unknown.push(...(batchResult.unknown || []));
                fallbackRemoved += batchResult.fallbackRemoved || 0;
            }
            removeResult = {
                removable: [...new Set(removable)],
                growing: [...new Set(growing)],
                unknown: [...new Set(unknown)],
                fallbackRemoved
            };
            deadLands = [...new Set([...deadLands, ...removeResult.removable])];
        }
        if (opType === 'all' && removeResult && removeResult.unknown.length > 0) {
            shouldRefresh2x2Plan = true;
            logWarn('收获', `V3 收获事务仍有 ${removeResult.unknown.length} 块土地未确认，本轮禁止铲种`, {
                module: 'farm', event: 'V3收获事务待确认', result: 'deferred', landIds: removeResult.unknown
            });
            return { hadWork: actions.length > 0, actions, pendingHarvestConfirmation: removeResult.unknown };
        }
        // 铲除与种植分离：单季作物收完后立即铲除，种植延迟只作用于播种。
        if (opType === 'all' && deadLands.length > 0) {
            try {
                const removedLandIds = [...deadLands];
                await removePlant(removedLandIds);
                emptyLands = expandRemoved2x2Lands(emptyLands, removedLandIds, lands);
                deadLands = [];
                log('铲除', `已立即铲除 ${removedLandIds.length} 块 (${removedLandIds.join(',')})`, {
                    module: 'farm', event: '铲除植物', result: 'ok', count: removedLandIds.length
                });
                actions.push(`铲除${removedLandIds.length}`);
                const clearedReply = await getAllLands();
                if (Array.isArray(clearedReply && clearedReply.lands)) {
                    lands = clearedReply.lands;
                    ownLandState.merge(lands, 'after-clear');
                    const clearedAnalysis = analyzeLands(lands, false);
                    emptyLands = [...new Set(clearedAnalysis.empty)];
                }
            }
            catch (err) {
                // 保留待铲列表，种植阶段会再尝试一次，避免短暂请求失败后土地一直闲置。
                logWarn('铲除', `立即批量铲除失败，种植前将重试: ${err.message}`, {
                    module: 'farm', event: '铲除植物', result: 'error'
                });
            }
        }
        const shouldRefresh2x2 = shouldRefresh2x2Plan && getPrioritize2x2Crops();
        if (deadLands.length > 0 || emptyLands.length > 0 || shouldRefresh2x2) {
            try {
                let totalLands = deadLands.length + emptyLands.length;
                if (opType === 'all' && harvestedLands.length > 0 && totalLands > 0) {
                    const delaySeconds = 0;
                    if (delaySeconds > 0) {
                        log('种植', `收获后延迟种植：等待 ${delaySeconds} 秒`, {
                            module: 'farm', event: '种植延迟', result: 'waiting', delaySeconds
                        });
                        const plantingDeadline = Date.now() + delaySeconds * 1000;
                        while (Date.now() < plantingDeadline) {
                            const remainingMs = plantingDeadline - Date.now();
                            const nearestMatureInSec = getNearestMatureInSeconds(lands);
                            const waitMs = nearestMatureInSec !== null && nearestMatureInSec * 1000 < remainingMs
                                ? Math.min(remainingMs, Math.max(250, nearestMatureInSec * 1000 + HARVEST_SERVER_GUARD_MS))
                                : remainingMs;
                            await randomDelay(waitMs, waitMs);
                            try {
                                const guarded = await harvestAndClearMatureLands(lands, '种植延迟期间追加收获', opType);
                                lands = guarded.lands;
                                if (guarded.harvested.length > 0) {
                                    harvestedLands.push(...guarded.harvested);
                                    actions.push(`延迟期间收获${guarded.harvested.length}`);
                                    if (!removeResult)
                                        removeResult = { removable: [], growing: [], fallbackRemoved: 0 };
                                    removeResult.growing = [...new Set([...removeResult.growing, ...guarded.growing])];
                                }
                            }
                            catch (err) {
                                logWarn('收获', `种植延迟期间守护失败: ${err.message}`, {
                                    module: 'farm', event: '种植延迟收获守护', result: 'error'
                                });
                            }
                        }
                    }
                    // 播种前最终复查，覆盖服务器时间偏差和最后一刻成熟的地块。
                    try {
                        const configuredPlantDelayMs = getConfiguredOperationDelayMs('plant');
                        if (configuredPlantDelayMs !== null && configuredPlantDelayMs > 0) {
                            await randomDelay(configuredPlantDelayMs, configuredPlantDelayMs);
                        }
                        const finalGuard = await harvestAndClearMatureLands(lands, '种植前最终收获', opType);
                        lands = finalGuard.lands;
                        if (finalGuard.harvested.length > 0) {
                            harvestedLands.push(...finalGuard.harvested);
                            actions.push(`种植前收获${finalGuard.harvested.length}`);
                            if (!removeResult)
                                removeResult = { removable: [], growing: [], fallbackRemoved: 0 };
                            removeResult.growing = [...new Set([...removeResult.growing, ...finalGuard.growing])];
                        }
                    }
                    catch (err) {
                        logWarn('收获', `种植前最终复查失败: ${err.message}`, {
                            module: 'farm', event: '种植前最终收获', result: 'error'
                        });
                    }
                    const finalReply = await getAllLands();
                    if (Array.isArray(finalReply && finalReply.lands))
                        lands = finalReply.lands;
                    const finalAnalysis = analyzeLands(lands, false);
                    emptyLands = [...new Set(finalAnalysis.empty)];
                    deadLands = [...new Set(finalAnalysis.dead)];
                    totalLands = deadLands.length + emptyLands.length;
                }
                await autoPlantEmptyLands(deadLands, emptyLands, lands);
                if (totalLands > 0) {
                    actions.push(`种植${totalLands}`);
                    recordOperation('plant', totalLands);
                }
            }
            catch (err) {
                logWarn('种植', err.message);
            }
            finally {
                shouldRefresh2x2Plan = false;
            }
        }
    }
    // ── 多季作物补肥 ──
    if (opType === 'all' && removeResult && Array.isArray(removeResult.growing) &&
        removeResult.growing.length > 0) {
        await runMultiSeasonFertilizerForLands(removeResult.growing, '自动巡田');
    }
    // ── 土地升级/解锁 ──
    const shouldUpgrade = opType === 'all' && isAutomationOn('land_upgrade');
    if (shouldUpgrade || opType === 'upgrade') {
        // 解锁土地
        if (analysis.unlockable.length > 0) {
            let unlockedCount = 0;
            for (const landId of analysis.unlockable) {
                try {
                    await unlockLand(landId, false);
                    log('解锁', `土地#${landId} 解锁成功`, {
                        module: 'farm', event: '解锁土地', result: 'ok', landId
                    });
                    unlockedCount++;
                }
                catch (err) {
                    logWarn('解锁', `土地#${landId} 解锁失败: ${err.message}`, {
                        module: 'farm', event: '解锁土地', result: 'error', landId
                    });
                }
                await randomDelay(200, 500);
            }
            if (unlockedCount > 0)
                actions.push(`解锁${unlockedCount}`);
        }
        // 升级土地
        if (analysis.upgradable.length > 0) {
            let upgradedCount = 0;
            for (const landId of analysis.upgradable) {
                try {
                    const result = await upgradeLand(landId);
                    const newLevel = result.land ? toNum(result.land.level) : '?';
                    log('升级', `土地#${landId} 升级成功 → 等级${newLevel}`, {
                        module: 'farm', event: '升级土地', result: 'ok', landId, level: newLevel
                    });
                    upgradedCount++;
                }
                catch (err) {
                    log('升级', `土地#${landId} 升级失败: ${err.message}`, {
                        module: 'farm', event: '升级土地', result: 'error', landId
                    });
                }
                await randomDelay(200, 500);
            }
            if (upgradedCount > 0) {
                actions.push(`升级${upgradedCount}`);
                recordOperation('upgrade', upgradedCount);
            }
        }
    }
    // ── 智能施肥（巡田时触发）──
    if (opType === 'all') {
        const fertilizerMode = getAutomation().fertilizer || 'none';
        if (fertilizerMode === 'smart' || fertilizerMode === 'smart_only' || fertilizerMode === 'smart_organic' || fertilizerMode === 'smart_normal' ||
            fertilizerMode === 'final_normal' || fertilizerMode === 'final_organic') {
            try {
                const fertResult = await runFertilizerByConfig([], { skipNormal: true });
                if (fertResult.organic > 0)
                    actions.push(`有机肥${fertResult.organic}`);
                else if (fertResult.normal > 0)
                    actions.push(`普通肥${fertResult.normal}`);
            }
            catch (err) {
                logWarn('施肥', `巡田时施肥失败: ${err.message}`);
            }
        }
    }
    // ── 日志输出 ──
    const summary = actions.length > 0 ? ` → ${actions.join('/')}` : '';
    if (actions.length > 0) {
        log('农场', `[${labels.join(' ')}]${summary}`, {
            module: 'farm', event: '农场循环', opType, actions
        });
    }
    return { hadWork: actions.length > 0, actions };
}
async function runFarmOperation(opType, requestedLandIds = []) {
    return withFarmOperationLock(() => runFarmOperationUnlocked(opType, requestedLandIds));
}
// ── 定时巡田循环 ──
function scheduleNextFarmCheck(intervalMs = CONFIG.farmCheckInterval) {
    if (externalSchedulerMode)
        return;
    if (!farmLoopRunning)
        return;
    farmScheduler.setTimeoutTask('farm_check_loop', Math.max(0, intervalMs), async () => {
        if (!farmLoopRunning)
            return;
        await checkFarm();
        if (!farmLoopRunning)
            return;
        scheduleNextFarmCheck(CONFIG.farmCheckInterval);
    });
}
function startFarmCheckLoop(options = {}) {
    if (farmLoopRunning)
        return;
    externalSchedulerMode = !!options.externalScheduler;
    farmLoopRunning = true;
    shouldRefresh2x2Plan = true;
    networkEvents.on('landsChanged', onLandsChangedPush);
    if (!externalSchedulerMode) {
        scheduleNextFarmCheck(1000); // 1 秒后首次检查
        startFertilizerBuyCheckTimer();
    }
}
function stopInstantHarvestScheduler() {
    clearInstantHarvestSchedule();
    if (instantHarvestRefreshTimer)
        clearTimeout(instantHarvestRefreshTimer);
    instantHarvestRefreshTimer = null;
}
/** 收到地块变化推送时的响应 */
function shouldInterruptIdleForLandPush(lands) {
    if (!Array.isArray(lands) || lands.length === 0)
        return false;
    try {
        const pushed = analyzeLands(lands, false);
        if (pushed.harvestable.length > 0 || pushed.empty.length > 0 || pushed.dead.length > 0) {
            return true;
        }
        return isAutomationOn('land_upgrade') &&
            (pushed.unlockable.length > 0 || pushed.upgradable.length > 0);
    }
    catch (_) {
        // Unknown partial pushes must not interrupt entertainment. Maturity
        // reservations and the regular farm scan remain as fallbacks.
        return false;
    }
}
function getActionableLandPushKey(lands) {
    if (!Array.isArray(lands) || lands.length === 0)
        return '';
    try {
        const pushed = analyzeLands(lands, false);
        const parts = [];
        const append = (prefix, ids) => {
            const values = [...new Set((ids || []).map(toNum).filter(Boolean))].sort((a, b) => a - b);
            if (values.length > 0)
                parts.push(`${prefix}:${values.join(',')}`);
        };
        append('H', pushed.harvestable);
        append('D', pushed.dead);
        if (isAutomationOn('land_upgrade')) {
            append('U', pushed.unlockable);
            append('G', pushed.upgradable);
        }
        return parts.join('|');
    }
    catch (_) {
        return '';
    }
}
function onLandsChangedPush(lands, meta = {}) {
    if (!isAutomationOn('farm_push'))
        return;
    const hostGid = Number(meta.hostGid) || 0;
    const ownGid = Number(getUserState().gid) || 0;
    const { isIdleEntertainmentAway } = require('./idle-entertainment');
    const idleAway = isIdleEntertainmentAway();
    if (hostGid === 0) {
        // 好友农场驻留期间忽略匿名推送；自家成熟时间预约和正常巡田继续兜底。
        const { isIdleEntertainmentAway } = require('./idle-entertainment');
        if (idleAway)
            return;
    }
    else if (ownGid <= 0 || hostGid !== ownGid) {
        // 只有明确属于当前账号的推送才允许触发立即回家检查。
        return;
    }
    ownLandState.merge(lands, 'push');
    // Pushes may contain only changed fields. Refresh from a complete snapshot
    // so the per-land maturity schedule never loses untouched lands.
    requestInstantHarvestRefresh();
    // 生长阶段、浇水、除草、除虫等普通变化只更新状态仓库，交给正常巡田。
    // 只有明确成熟、枯死或可升级状态才提交紧急自家任务；推送常是
    // 不完整土地对象，不能把缺少 plant 字段误判为空地。
    const actionableKey = getActionableLandPushKey(lands);
    if (!actionableKey)
        return;
    if (idleAway && !shouldInterruptIdleForLandPush(lands))
        return;
    shouldRefresh2x2Plan = true;
    if (isCheckingFarm)
        return;
    const now = Date.now();
    if (now - lastPushTime < 500)
        return; // 500ms 去抖
    if (actionableKey === lastActionablePushKey && now - lastActionablePushAt < 5 * 60 * 1000)
        return;
    lastPushTime = now;
    lastActionablePushKey = actionableKey;
    lastActionablePushAt = now;
    log('农场', `收到推送: ${lands.length}块土地变化，检查中...`, {
        module: 'farm', event: '土地推送通知', result: 'trigger_check', count: lands.length
    });
    // V4 turns an actionable push into a high-priority account-runtime event.
    networkEvents.emit('v4:own-farm-urgent', { source: 'land-push', count: lands.length });
}
function stopFarmCheckLoop() {
    farmLoopRunning = false;
    ownHarvestSnapshot = null;
    externalSchedulerMode = false;
    farmScheduler.clearAll();
    stopInstantHarvestScheduler();
    networkEvents.removeListener('landsChanged', onLandsChangedPush);
    stopFertilizerBuyCheckTimer();
}
function refreshFarmCheckLoop(delayMs = 0) {
    if (!farmLoopRunning)
        return;
    shouldRefresh2x2Plan = true;
    scheduleNextFarmCheck(delayMs);
}
module.exports = {
    checkFarm,
    isOwnFarmHarvestDue,
    runFarmOperation,
    runAfterFarmOperations,
    startFarmCheckLoop,
    stopInstantHarvestScheduler,
    scheduleInstantHarvest,
    stopFarmCheckLoop,
    refreshFarmCheckLoop
};
