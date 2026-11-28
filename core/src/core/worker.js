"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
const process = require('node:process');
/**
 * 子进程 Worker - 负责运行单个账号的挂机逻辑
 */
const { parentPort, workerData } = require('node:worker_threads');
const { createApiOperationKey, isQueuedAccountMutation, requiresLiveAccountSession, shouldCancelQueuedBusinessCommand, } = require('../v4/api-operation-policy');
// Worker thread 不会像 fork 子进程一样自动带上账号环境变量。
// 必须在加载任何按账号初始化的业务模块前完成注入。
if (parentPort && workerData && workerData.accountId && !process.env.FARM_ACCOUNT_ID) {
    process.env.FARM_ACCOUNT_ID = String(workerData.accountId);
}
// 头像框装备状态
let _equippedFrameId = 0;
let _equippedNameplateId = 0;
const { CONFIG, updateRuntimeConfig } = require('../config/config');
const { getLevelExpProgress } = require('../config/gameConfig');
const { getAutomation, getPreferredSeed, getConfigSnapshot, applyConfigSnapshot, getFertilizerBuyType, getFertilizerBuyCount } = require('../models/store');
const { checkAndClaimEmails } = require('../services/email');
const { getEmailDailyState } = require('../services/email');
const { checkFarm, isOwnFarmHarvestDue, startFarmCheckLoop, stopFarmCheckLoop, stopInstantHarvestScheduler, refreshFarmCheckLoop, getLandsDetail, getAvailableSeeds, runFarmOperation, runFertilizerByConfig, runAfterFarmOperations } = require('../services/farm');
const { FAST_FARMING_PROFILE } = require('../services/fast-farming-profile');
const { checkFriends, startFriendCheckLoop, stopFriendCheckLoop, refreshFriendCheckLoop, runBadOnceOnStartup, checkAndAcceptApplications, isHelpExpLimitReached, getFriendsList, getFriendLandsDetail, doFriendOperation, isFastFarmingActive, isImmersiveFarmingActive } = require('../services/friend');
const { startIdleEntertainmentScheduler, stopIdleEntertainmentScheduler, pauseIdleEntertainment, resumeIdleEntertainment, resetIdleEntertainmentRotation, isIdleEntertainmentAway, markIdleEntertainmentDisplaced, runIdleEntertainmentTick } = require('../services/idle-entertainment');
const { getInteractRecords } = require('../services/interact');
const { processInviteCodes } = require('../services/invite');
const { autoBuyOrganicFertilizer, autoBuyFertilizer, checkAndBuyFertilizerBoth, buyFreeGifts, buySvipDailyFreeGift, getFreeGiftDailyState } = require('../services/mall');
const { performDailyMonthCardGift, getMonthCardDailyState } = require('../services/monthcard');
const { performDailyVipGift, getVipDailyState } = require('../services/qqvip');
const { getActiveMysteryShop, buyMysteryShopGoods } = require('../services/mystery-shop');
const { autoClaimDailySeed } = require('../services/qingniang-activity');
const { createScheduler, getSchedulerRegistrySnapshot } = require('../services/scheduler');
const { checkFertilizerBuyOnce } = require('../services/farm-scheduler');
const { AccountRuntime } = require('../v4/account-runtime');
const { createAccountStateStore } = require('../v4/persistent-state-store');
const { getStateDatabase } = require('../persistence/sqlite-state');
const { createStatusPublisher, persistStatusSnapshot } = require('../runtime/status-publisher');
const { ownLandState } = require('../v4/land-state-store');
const { farmLocation } = require('../v4/farm-location');
const { performDailyShare, getShareDailyState } = require('../services/share');
const { setInitialValues, resetSessionGains, recordOperation, initStatsWithPersistence, saveStats } = require('../services/stats');
const { initStatusBar, setStatusPlatform, statusData } = require('../services/status');
const { setRecordGoldExpHook } = require('../services/status');
const { cleanupTaskSystem, checkAndClaimTasks, getTaskClaimDailyState, getTaskDailyStateLikeApp, getGrowthTaskStateLikeApp } = require('../services/task');
const { sellAllFruits, getBag, getBagItems, openFertilizerGiftPacksSilently } = require('../services/warehouse');
const { connect, cleanup, getWs, getUserState, isConnected, getProtocolGatewaySnapshot, getConnectionDiagnostics, networkEvents } = require('../utils/network');
const { loadProto } = require('../utils/proto');
const { setLogHook, log, logWarn, toNum, getServerTimeMs } = require('../utils/utils');
const { formatLocalDateTime24, getTodayKey, isGameTimeInRange } = require('../utils/date-utils');
const { getAvatarFrameId, isAvatarFrameItem, isNameplateItem, resolveAvatarFrameImage, resolveNameplateImage, } = require('../utils/appearance-assets');
const { getResourcePath } = require('../config/runtime-paths');
const { getNapCatFriendOpenIds } = require('../services/napcat-friend-openid');
const { runWithRequestClass } = require('../utils/request-context');
const { getCareerInfo } = require('../services/career');
const { runExclusiveAutomationTask } = require('../services/automation-lock');
const ranch = require('../services/ranch');
const ranchAutomation = require('../services/ranch/automation');
const ranchFriendAutomation = require('../services/ranch/friend-automation');
networkEvents.on('ranchTaskInfoNotify', () => require('../services/ranch/daily').markTasksChanged());
const { getGatewayLoad } = require('../utils/network');
const { getGatewayBusinessBlockReason, isGatewayHealthyForBusiness, nextBusinessBackoffMs } = require('../utils/low-priority-gate');
const { refreshActivityWindows } = require('../services/activity-windows');
const { getPetScheduleSlot, getPetScheduleNextDelayMs } = require('../services/pet-schedule');
const businessBackoffMs = { farm: 0, friend: 0 };
const RANCH_FRIEND_FARM_GRACE_MS = 3000;
function getBusinessScheduleAt(scheduleKey) {
    if (scheduleKey === 'farm')
        return Number(nextFarmRunAt || 0);
    if (scheduleKey === 'help')
        return Number(nextHelpRunAt || 0);
    if (scheduleKey === 'steal')
        return Number(nextStealRunAt || 0);
    if (scheduleKey === 'bad')
        return Number(nextBadRunAt || 0);
    return 0;
}
function getBusinessBackoffDelayMs(scheduleKey) {
    return Math.max(0, getBusinessScheduleAt(scheduleKey) - Date.now());
}
function guardBusinessGateway(kind, scheduleKey, label, urgent = false) {
    // AccountRuntime calls interval() independently from these legacy schedule
    // timestamps. Keep the guard idempotent so a backoff cannot be extended or
    // logged again on every fast-mode tick.
    if ((!urgent || businessBackoffMs[kind] > 0) && getBusinessBackoffDelayMs(scheduleKey) > 0)
        return false;
    const load = getGatewayLoad();
    const reason = getGatewayBusinessBlockReason(load);
    if (!reason) {
        if (businessBackoffMs[kind] > 0) {
            log('网络', `网关已恢复，${label}任务恢复正常间隔`, { module: 'network', event: 'gateway_recovered', task: kind });
            businessBackoffMs[kind] = 0;
        }
        return true;
    }
    businessBackoffMs[kind] = nextBusinessBackoffMs(businessBackoffMs[kind]);
    const nextAt = Date.now() + businessBackoffMs[kind];
    if (scheduleKey === 'farm')
        nextFarmRunAt = nextAt;
    else if (scheduleKey === 'help')
        nextHelpRunAt = nextAt;
    else if (scheduleKey === 'steal')
        nextStealRunAt = nextAt;
    else if (scheduleKey === 'bad')
        nextBadRunAt = nextAt;
    logWarn('网络', `${label}任务退避 ${Math.round(businessBackoffMs[kind] / 1000)}s（${reason}）`, {
        module: 'network', event: 'gateway_backoff', task: kind, backoffMs: businessBackoffMs[kind],
        reason, lastInboundAgeMs: load?.lastInboundAgeMs,
        heartbeatMisses: load?.heartbeatMisses, consecutiveRequestTimeouts: load?.consecutiveRequestTimeouts,
    });
    return false;
}
function sendToMaster(payload) {
    if (process.send) {
        process.send(payload);
        return;
    }
    if (parentPort) {
        parentPort.postMessage(payload);
    }
}
function onMasterMessage(handler) {
    if (process.send) {
        process.on('message', handler);
    }
    if (parentPort) {
        parentPort.on('message', handler);
    }
}
function exitWorker(code = 0) {
    if (parentPort) {
        try {
            parentPort.close();
        }
        catch { }
        return;
    }
    process.exit(code);
}
// 捕获日志发送给主进程
setLogHook((tag, msg, isWarn, meta) => {
    sendToMaster({
        type: 'log',
        data: {
            time: formatLocalDateTime24(),
            tag,
            msg,
            isWarn,
            meta: meta || {},
        }
    });
});
// 捕获金币经验变化
setRecordGoldExpHook((gold, exp) => {
    // 更新内部统计
    const { recordGoldExp } = require('../services/stats');
    recordGoldExp(gold, exp);
    // 发送给主进程
    sendToMaster({ type: 'stat_update', data: { gold, exp } });
});
let isRunning = false;
let loginReady = false;
let loginInitializationTail = Promise.resolve();
let loginInitializationGeneration = 0;
let appliedConfigRevision = 0;
let farmTaskRunning = false;
let nextFarmRunAt = 0;
const statusPublisher = createStatusPublisher({ publish: publishStatus });
let onSellGain = null;
let onFarmHarvested = null;
let harvestSellRunning = false;
let harvestSellPending = false;
let collectionAutoContinuationTimer = null;
let collectionAutoProgress = { activated: 0, upgraded: 0 };
let scheduledBadRunning = false;
let scheduledBadNextRunAt = 0;
let scheduledBadFailures = 0;
let scheduledBadExhaustedDate = '';
let onWsError = null;
let onConnectionClosed = null;
let onConnectionSummary = null;
let onConnectionTerminal = null;
let onTsdkFatalRuntime = null;
let activeAccountLoginType = '';
let activeAccountUin = '';
let wsErrorHandledAt = 0;
let lastDailyRunDate = '';
let startupBadCompleted = false;
// 每次账号成功登录生成新的会话标识，供前端区分“返回页面”和“重新登录”。
let loginSessionId = '';
const workerScheduler = createScheduler('worker');
let accountRuntime = null;
let onV4FarmUrgent = null;
let v4FriendStateRevision = -1;
let v4LandStateRevision = -1;
let v4LocationStateRevision = -1;
let mysteryShopState = {
    checkedAt: 0,
    offer: null,
    autoBuyEnabled: false,
    autoBuyResult: 'idle',
    error: '',
};
function setMysteryShopState(patch = {}) {
    mysteryShopState = {
        ...mysteryShopState,
        ...patch,
        checkedAt: Number(patch.checkedAt || Date.now()),
    };
    syncStatus();
}
function requestIdleEntertainmentRestore(reason = 'friend-task-finished') {
    if (!accountRuntime || !accountRuntime.running)
        return;
    if (isImmersiveFarmingRunning())
        return;
    const cfg = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').idleEntertainment || {};
    if (cfg.enabled !== true)
        return;
    // 高于下一轮普通/极速好友帮助，低于自家农场和定时捣乱。
    // 确保好友任务 Leave 回家后先恢复挂机位置，不被高频帮助任务长期饿死。
    accountRuntime.trigger('leisure', { priority: 650, reason });
}
function isImmersiveFarmingRunning(now = null) {
    const config = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').fastFarming || {};
    return isImmersiveFarmingActive(config, now);
}
function isNowInTimeRange(start, end, now = null) {
    return isGameTimeInRange(start, end, now);
}
function getPetSchedule() {
    return getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').petSchedule || { enabled: false, slots: [] };
}
async function runPetSchedule() {
    const schedule = getPetSchedule();
    const slot = getPetScheduleSlot(schedule);
    if (!slot)
        return false;
    const targetDogId = Number(slot.dogId) || 0;
    if (!targetDogId)
        return false;
    try {
        const { getDogInfo } = require('../services/dog');
        const { types } = require('../utils/proto');
        const reply = types.GetDogInfoReply.decode(await getDogInfo());
        const currentDogId = Number(reply.current_dog_id || 0);
        if (currentDogId === targetDogId)
            return false;
        const target = (reply.dogs || []).find(dog => Number(dog.id) === targetDogId);
        if (!target || Number(target.owned) !== 1) {
            log('宠物', `时间段切换跳过：${targetDogId} 尚未激活`, { module: 'dog', event: 'pet_schedule', result: 'skip', dogId: targetDogId });
            return false;
        }
        const body = types.DeployDogRequest.encode(types.DeployDogRequest.create({ dog_id: targetDogId })).finish();
        const { meta } = await require('../utils/network').sendMsgAsync('gamepb.dogpb.DogService', 'DeployDog', body, 15000);
        if (Number(meta?.error_code || 0) !== 0)
            throw new Error(meta?.error_message || '宠物切换失败');
        log('宠物', `已按时间段切换为${target.name || `宠物 ${targetDogId}`}`, { module: 'dog', event: 'pet_schedule', result: 'success', dogId: targetDogId });
        return true;
    }
    catch (error) {
        log('宠物', `时间段切换失败：${String(error?.message || error)}`, { module: 'dog', event: 'pet_schedule', result: 'error', dogId: targetDogId });
        return false;
    }
}
async function runDogSkillGiftAutoClaim() {
    if (!loginReady || !isConnected() || isImmersiveFarmingRunning() || getAutomation().auto_claim_skill_gifts !== true)
        return false;
    try {
        const { autoClaimDogSkillGifts } = require('../services/dog-skill-gifts-auto');
        const result = await runExclusiveAutomationTask('dog-skill-gift-auto', () => autoClaimDogSkillGifts());
        if (result?.claimed) {
            log('宠物', `护主犬技能奖励自动领取成功${result.pending ? `：${result.pending} 份` : ''}`, {
                module: 'dog', event: 'dog_skill_gift_auto_claim', result: 'success', count: result.pending || 0,
            });
        }
        return !!result?.claimed;
    }
    catch (error) {
        log('宠物', `护主犬技能奖励自动领取失败：${String(error?.message || error)}`, {
            module: 'dog', event: 'dog_skill_gift_auto_claim', result: 'error',
        });
        return false;
    }
}
function isFriendAutomationScheduleActive(type, now = null) {
    const schedule = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').friendAutomationSchedule || {};
    const item = schedule[type] || {};
    if (item.enabled !== true)
        return true;
    return isNowInTimeRange(item.start, item.end, now);
}
function disableScheduledBad(reason) {
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    const current = getConfigSnapshot(accountId).scheduledBad || {};
    applyConfigSnapshot({ scheduledBad: { ...current, enabled: false } }, { persist: false, accountId });
    sendToMaster({ type: 'scheduled_bad_disable', reason });
    log('好友', `指定好友定时捣乱已自动关闭：${reason}`, { module: 'friend', event: '定时指定捣乱', result: 'disabled' });
}
async function runScheduledBadTick() {
    if (!isRunning || !loginReady)
        return;
    if (isImmersiveFarmingRunning())
        return;
    const cfg = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').scheduledBad || {};
    if (!cfg.enabled || !cfg.friendGid || !isNowInTimeRange(cfg.start, cfg.end))
        return;
    const today = getTodayKey();
    if (scheduledBadExhaustedDate === today || scheduledBadRunning || Date.now() < scheduledBadNextRunAt)
        return;
    if (farmTaskRunning || helpTaskRunning || stealTaskRunning || badTaskRunning)
        return;
    scheduledBadRunning = true;
    await pauseIdleEntertainment('指定好友定时捣乱');
    try {
        const result = await doFriendOperation(cfg.friendGid, 'bad', {
            landDelayMinMs: 150,
            landDelayMaxMs: 300,
        });
        const message = String(result?.message || '');
        if (result?.dailyExhausted) {
            scheduledBadExhaustedDate = today;
            scheduledBadFailures = 0;
            log('好友', '指定好友定时捣乱：今日放虫和放草次数已用完，次日自动恢复', { module: 'friend', event: '定时指定捣乱', result: 'daily_done' });
            return;
        }
        if (/黑名单|GID\s*已失效|无效好友|禁止进入|不是好友|好友已删除|blacklist|forbidden|not.?friend/i.test(message)) {
            disableScheduledBad(message || '好友不可用');
            return;
        }
        if (!result || result.ok === false) {
            scheduledBadFailures += 1;
            if (scheduledBadFailures >= 3)
                disableScheduledBad('连续执行失败3次');
            else
                scheduledBadNextRunAt = Date.now() + 3000;
            return;
        }
        scheduledBadFailures = 0;
        if (Number(result.count) > 0) {
            scheduledBadNextRunAt = Date.now() + 100;
            log('好友', `${cfg.friendName || `GID:${cfg.friendGid}`}：${message}`, { module: 'friend', event: '定时指定捣乱', result: 'ok' });
        }
        else {
            scheduledBadNextRunAt = Date.now() + Math.max(10, Number(cfg.retrySeconds) || 10) * 1000;
        }
    }
    finally {
        scheduledBadRunning = false;
        resumeIdleEntertainment();
        requestIdleEntertainmentRestore('scheduled-bad-finished');
    }
}
function isDailyRoutineEnabled(_auto) {
    // 每日任务默认启用，不再检查开关
    return true;
}
async function runDailyRoutines(force = false) {
    if (!loginReady)
        return;
    if (isImmersiveFarmingRunning())
        return false;
    const generation = loginInitializationGeneration;
    const steps = [
        ['qingniang', () => autoClaimDailySeed(force)],
        ['email', () => checkAndClaimEmails(force)],
        ['share', () => performDailyShare(force)],
        ['monthcard', () => performDailyMonthCardGift(force)],
        ['free-gifts', () => buyFreeGifts(force)],
        ['svip-daily-free-gift', () => buySvipDailyFreeGift(force)],
        ['vip-gifts', () => performDailyVipGift(force)],
        ['tasks', () => checkAndClaimTasks()],
    ];
    await runExclusiveAutomationTask('startup-daily-routines', async () => {
        for (const [name, action] of steps) {
            if (!isRunning || !loginReady || generation !== loginInitializationGeneration)
                break;
            try {
                await runWithRequestClass('farm', async () => {
                    await new Promise((resolve, reject) => {
                        const timer = setTimeout(() => reject(new Error('启动步骤超时')), 30000);
                        Promise.resolve().then(action).then(value => {
                            clearTimeout(timer);
                            resolve(value);
                        }, error => {
                            clearTimeout(timer);
                            reject(error);
                        });
                    });
                });
            }
            catch (error) {
                log('系统', `每日启动步骤 ${name} 失败，继续执行后续步骤: ${error.message}`, {
                    module: 'system', event: '每日任务', result: 'error', step: name,
                });
            }
        }
    });
    return true;
}
function normalizeIntervalRangeSec(minSec, maxSec, fallbackSec) {
    const fallback = Math.max(1, Number.parseInt(fallbackSec, 10) || 1);
    let min = Math.max(1, Number.parseInt(minSec, 10) || fallback);
    let max = Math.max(1, Number.parseInt(maxSec, 10) || fallback);
    if (min > max)
        [min, max] = [max, min];
    return { min, max };
}
function applyIntervalsToRuntime(intervals) {
    const data = (intervals && typeof intervals === 'object') ? intervals : {};
    const farmLegacy = Math.max(1, Number.parseInt(data.farm, 10) || 2);
    const farmRange = normalizeIntervalRangeSec(data.farmMin, data.farmMax, farmLegacy);
    CONFIG.farmCheckIntervalMin = farmRange.min * 1000;
    CONFIG.farmCheckIntervalMax = farmRange.max * 1000;
    CONFIG.farmCheckInterval = CONFIG.farmCheckIntervalMin;
    // 帮助和偷菜的独立间隔
    const helpRange = normalizeIntervalRangeSec(data.helpMin, data.helpMax, 1);
    CONFIG.helpCheckIntervalMin = helpRange.min * 1000;
    CONFIG.helpCheckIntervalMax = helpRange.max * 1000;
    const stealRange = normalizeIntervalRangeSec(data.stealMin, data.stealMax, 2);
    CONFIG.stealCheckIntervalMin = stealRange.min * 1000;
    CONFIG.stealCheckIntervalMax = stealRange.max * 1000;
}
function randomIntervalMs(minMs, maxMs) {
    const minSec = Math.max(1, Math.floor(Math.max(1000, Number(minMs) || 1000) / 1000));
    const maxSec = Math.max(minSec, Math.floor(Math.max(1000, Number(maxMs) || minSec * 1000) / 1000));
    if (maxSec === minSec)
        return minSec * 1000;
    const sec = minSec + Math.floor(Math.random() * (maxSec - minSec + 1));
    return sec * 1000;
}
async function runFarmTick(auto, context = {}) {
    return runWithRequestClass('farm', () => runExclusiveAutomationTask('own-farm', () => runFarmTickUnlocked(auto, context)));
}
async function runFarmTickUnlocked(auto, context = {}) {
    if (isImmersiveFarmingRunning())
        return false;
    if (farmTaskRunning)
        return;
    const harvestUrgent = context.reason === 'harvest-due' || context.reason === 'land-push';
    if (!guardBusinessGateway('farm', 'farm', '农场', harvestUrgent))
        return false;
    const farmMs = randomIntervalMs(CONFIG.farmCheckIntervalMin || CONFIG.farmCheckInterval || 2000, CONFIG.farmCheckIntervalMax || CONFIG.farmCheckInterval || 2000);
    // 驻留好友时使用娱乐模式已校准的成熟时间；普通农场轮询不能反复把视角拉回自家。
    const urgentOwnFarm = String(context.reason || '') !== 'schedule';
    if (isIdleEntertainmentAway() && !urgentOwnFarm) {
        nextFarmRunAt = Date.now() + farmMs;
        return;
    }
    farmTaskRunning = true;
    let hadFarmWork = false;
    try {
        await pauseIdleEntertainment('自家农场巡查');
        if (auto.farm) {
            context.onFarmCheckStarted?.();
            hadFarmWork = !!(await checkFarm());
        }
        if (auto.task)
            await checkAndClaimTasks();
        if (auto.email)
            await checkAndClaimEmails();
        if (auto.fertilizer_gift)
            await openFertilizerGiftPacksSilently();
    }
    catch {
        // ignore
    }
    finally {
        resumeIdleEntertainment();
        // 自家收获、种植、土地升级和任务领奖都可能把服务器位置留在自家。
        // 娱乐 tick 会自行判断“成熟前等待”和“收获后在家”锁；锁已结束时再恢复指定好友。
        requestIdleEntertainmentRestore('own-farm-finished');
        nextFarmRunAt = Date.now() + farmMs;
        farmTaskRunning = false;
    }
    return hadFarmWork;
}
// ============ 帮助巡查（独立调度） ============
let helpTaskRunning = false;
let nextHelpRunAt = 0;
async function runHelpTick(auto) {
    return runWithRequestClass('friend', () => runExclusiveAutomationTask('friend-help', () => runHelpTickUnlocked(auto)));
}
async function runHelpTickUnlocked(auto) {
    if (helpTaskRunning) {
        return;
    }
    if (!guardBusinessGateway('friend', 'help', '好友帮助'))
        return false;
    const fastConfig = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').fastFarming || {};
    const fastActive = isFastFarmingActive(fastConfig);
    const immersiveActive = isImmersiveFarmingActive(fastConfig);
    // 极速务农是可独立启用的完整好友帮助模式，不再依赖“自动好友互动/自动帮忙”。
    const normalHelpActive = !!auto.friend_help && isFriendAutomationScheduleActive('help');
    if (!normalHelpActive && !fastActive) {
        nextHelpRunAt = Date.now() + randomIntervalMs(CONFIG.helpCheckIntervalMin || 10000, CONFIG.helpCheckIntervalMax || 10000);
        return;
    }
    // 检查是否开启了经验满帮护主犬
    const stopWhenExpLimit = !!auto.friend_help_exp_limit;
    if (stopWhenExpLimit && isHelpExpLimitReached()) {
        // 开关已打开：帮助巡查照常执行，checkFriends 中已过滤只帮护主犬
    }
    helpTaskRunning = true;
    const helpMs = fastActive
        ? FAST_FARMING_PROFILE.scanIntervalMs
        : randomIntervalMs(CONFIG.helpCheckIntervalMin || 10000, CONFIG.helpCheckIntervalMax || 10000);
    //log('系统', `帮助巡查开始执行，下次间隔 ${helpMs}ms`, { module: 'system', event: '帮助巡查', result: 'start', intervalMs: helpMs });
    let displacedEntertainment = false;
    try {
        // 摘要扫描本身不会切换农场，先只暂停娱乐 tick，不强制返回自家。
        // 只有帮助流程实际进入过其他好友农场，才校正位置并让娱乐模式重新前往指定好友。
        await pauseIdleEntertainment(immersiveActive ? '沉浸式务农' : (fastActive ? '极速务农' : '好友帮助'), immersiveActive ? { returnHome: false } : (fastActive ? {} : { returnHome: false }));
        const helpResult = await checkFriends({ onlyHelp: true, reportActivity: true });
        if (helpResult && helpResult.enteredFarm) {
            markIdleEntertainmentDisplaced();
            displacedEntertainment = true;
        }
        return !!(helpResult && helpResult.acted);
    }
    catch (e) {
        log('系统', `帮助巡查执行失败: ${e.message}`, { module: 'system', event: '帮助巡查', result: 'error' });
        throw e;
    }
    finally {
        resumeIdleEntertainment();
        if (displacedEntertainment)
            requestIdleEntertainmentRestore('friend-help-finished');
        nextHelpRunAt = Date.now() + helpMs;
        helpTaskRunning = false;
        // log('系统', `帮助巡查执行完成，下次执行时间: ${new Date(nextHelpRunAt).toISOString()}`, { module: 'system', event: '帮助巡查', result: 'done', nextRunAt: nextHelpRunAt });
    }
}
// ============ 偷菜巡查（独立调度） ============
let stealTaskRunning = false;
let nextStealRunAt = 0;
async function runStealTick(auto) {
    return runWithRequestClass('friend', () => runExclusiveAutomationTask('friend-steal', () => runStealTickUnlocked(auto)));
}
async function runStealTickUnlocked(auto) {
    if (isImmersiveFarmingRunning())
        return false;
    if (stealTaskRunning) {
        //log('系统', '偷菜巡查跳过：正在执行中', { module: 'system', event: '偷菜巡查', result: 'skipped', reason: 'running' });
        return;
    }
    if (!auto.friend_steal || !isFriendAutomationScheduleActive('steal')) {
        // log('系统', '偷菜巡查跳过：功能未开启', { module: 'system', event: '偷菜巡查', result: 'skipped', reason: 'disabled' });
        return;
    }
    if (!guardBusinessGateway('friend', 'steal', '好友偷菜'))
        return false;
    stealTaskRunning = true;
    const stealMs = randomIntervalMs(CONFIG.stealCheckIntervalMin || 10000, CONFIG.stealCheckIntervalMax || 10000);
    let displacedEntertainment = false;
    try {
        await pauseIdleEntertainment('好友偷菜', { returnHome: false });
        const stealResult = await checkFriends({ onlySteal: true, reportActivity: true });
        if (stealResult && stealResult.enteredFarm) {
            markIdleEntertainmentDisplaced();
            displacedEntertainment = true;
        }
    }
    catch (e) {
        log('系统', `偷菜巡查执行失败: ${e.message}`, { module: 'system', event: '偷菜巡查', result: 'error' });
    }
    finally {
        resumeIdleEntertainment();
        if (displacedEntertainment)
            requestIdleEntertainmentRestore('friend-steal-finished');
        nextStealRunAt = Date.now() + stealMs;
        stealTaskRunning = false;
    }
}
// ============ 捣乱巡查（独立调度） ============
let badTaskRunning = false;
let nextBadRunAt = 0;
async function runBadTick(auto) {
    return runWithRequestClass('friend', () => runExclusiveAutomationTask('friend-bad', () => runBadTickUnlocked(auto)));
}
async function runBadTickUnlocked(auto) {
    if (isImmersiveFarmingRunning())
        return false;
    if (badTaskRunning)
        return;
    if (!auto.friend_bad)
        return;
    if (!guardBusinessGateway('friend', 'bad', '好友捣乱'))
        return false;
    badTaskRunning = true;
    const badMs = randomIntervalMs(CONFIG.stealCheckIntervalMin || 10000, CONFIG.stealCheckIntervalMax || 10000);
    let displacedEntertainment = false;
    try {
        await pauseIdleEntertainment('好友捣乱', { returnHome: false });
        const badResult = await checkFriends({ onlyBad: true, reportActivity: true });
        if (badResult && badResult.enteredFarm) {
            markIdleEntertainmentDisplaced();
            displacedEntertainment = true;
        }
    }
    catch (e) {
        log('系统', `捣乱巡查执行失败: ${e.message}`, { module: 'system', event: '捣乱巡查', result: 'error' });
    }
    finally {
        resumeIdleEntertainment();
        if (displacedEntertainment)
            requestIdleEntertainmentRestore('friend-bad-finished');
        nextBadRunAt = Date.now() + badMs;
        badTaskRunning = false;
    }
}
function getFastHelpIntervalMs() {
    const fastConfig = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').fastFarming || {};
    if (!isFastFarmingActive(fastConfig)) {
        return randomIntervalMs(CONFIG.helpCheckIntervalMin || 10000, CONFIG.helpCheckIntervalMax || 10000);
    }
    return FAST_FARMING_PROFILE.scanIntervalMs;
}
async function runMysteryShopCheck() {
    const autoBuyEnabled = !!getAutomation().mystery_shop_auto_buy;
    let offer;
    try {
        offer = await getActiveMysteryShop();
    }
    catch (error) {
        setMysteryShopState({
            offer: null,
            autoBuyEnabled,
            autoBuyResult: 'error',
            error: error.message,
        });
        throw error;
    }
    if (!offer || !offer.active || offer.purchased || Number(offer.npcId) <= 0) {
        setMysteryShopState({ offer: offer || null, autoBuyEnabled, autoBuyResult: 'idle', error: '' });
        // 三小时轮询属于后台维护；没有商品时不写业务运行日志，避免日志被
        // 大量“无商品”记录淹没。状态仍会通过 mysteryShopState 提供给面板。
        return false;
    }
    if (!autoBuyEnabled) {
        setMysteryShopState({ offer, autoBuyEnabled: false, autoBuyResult: 'available', error: '' });
        // 用户只希望运行日志显示实际购买成功；商品状态仍保留在面板中。
        return true;
    }
    const configuredCurrencies = getAutomation().mystery_shop_auto_buy_currencies;
    const allowedCurrencies = Array.isArray(configuredCurrencies)
        ? configuredCurrencies.map(Number).filter(value => value > 0)
        : [1001, 1002, 1005];
    if (!allowedCurrencies.includes(Number(offer.currencyId))) {
        const message = `${offer.currencyName}未启用自动购买`;
        setMysteryShopState({ offer, autoBuyEnabled: true, autoBuyResult: 'skipped', error: message });
        return false;
    }
    try {
        const result = await buyMysteryShopGoods(offer.npcId);
        const count = Number(result?.reward?.count || offer.itemCount || 0);
        setMysteryShopState({
            offer: { ...offer, active: false, purchased: true },
            autoBuyEnabled: true,
            autoBuyResult: 'success',
            error: '',
        });
        log('神秘商人', `自动购买成功：${offer.itemName} × ${count}，花费 ${offer.price} ${offer.currencyName}`, {
            module: 'mystery_shop', event: '自动购买', result: 'success',
            itemId: offer.itemId, count, price: offer.price, currencyId: offer.currencyId,
        });
        return true;
    }
    catch (error) {
        setMysteryShopState({
            offer,
            autoBuyEnabled: true,
            autoBuyResult: 'error',
            error: error.message,
        });
        log('神秘商人', `自动购买失败：${error.message}`, {
            module: 'mystery_shop', event: '自动购买', result: 'error',
            itemId: offer.itemId, npcId: offer.npcId,
        });
        return false;
    }
}
async function runSeasonActivityAutoClaim() {
    if (!loginReady || !isConnected())
        return false;
    try {
        const { autoClaimSeasonRewards } = require('../services/season-activity/service');
        return await autoClaimSeasonRewards();
    }
    catch (error) {
        const message = String((error && error.message) || '未知错误');
        const inactive = message.includes('没有可用')
            || message.includes('尚未开始')
            || message.includes('已经结束');
        log('活动', inactive
            ? `千星游记自动领取跳过：${message}`
            : `千星游记自动领取失败：${message}`, {
            module: 'system',
            event: 'season_reward_auto_claim',
            result: inactive ? 'skip' : 'error',
        });
        return false;
    }
}
async function runStargazingAutoClaim() {
    if (!loginReady || !isConnected())
        return false;
    try {
        const { autoClaimStargazingRewards } = require('../services/season-activity/service');
        return await autoClaimStargazingRewards();
    }
    catch (error) {
        const message = String((error && error.message) || '未知错误');
        const inactive = message.includes('没有观星礼录')
            || message.includes('尚未开始')
            || message.includes('已经结束');
        log('活动', inactive
            ? `观星礼录自动领取跳过：${message}`
            : `观星礼录自动领取失败：${message}`, {
            module: 'system',
            event: 'stargazing_reward_auto_claim',
            result: inactive ? 'skip' : 'error',
        });
        return false;
    }
}
async function runSolarCalendarV2Auto() {
    if (!loginReady || !isConnected())
        return false;
    const automation = getAutomation();
    const flags = {
        claimEvents: automation.solar_calendar_claim_events === true,
        claimSeasons: automation.solar_calendar_claim_seasons === true,
        answerQuiz: automation.solar_calendar_answer_quiz === true,
    };
    if (!flags.claimEvents && !flags.claimSeasons && !flags.answerQuiz)
        return false;
    try {
        const { autoClaimSolarCalendar } = require('../services/solar-calendar-v2');
        return await runExclusiveAutomationTask('solar-calendar-v2', () => autoClaimSolarCalendar(flags));
    }
    catch (error) {
        log('活动', `节令日历 V2 自动任务失败：${String(error && error.message || error)}`, {
            module: 'activity', event: 'solar_calendar_auto', result: 'error',
        });
        return false;
    }
}
async function runMugeAutoClaim() {
    if (!loginReady || !isConnected() || getAutomation().muge_auto_claim_rewards !== true)
        return false;
    try {
        const { autoClaimMugeRewards } = require('../services/muge-activity');
        const changed = await runExclusiveAutomationTask('muge-auto-claim', () => autoClaimMugeRewards());
        if (changed) {
            log('活动', '牧歌初启可领取奖励已自动领取', {
                module: 'activity', event: 'muge_auto_claim', result: 'success',
            });
        }
        return changed;
    }
    catch (error) {
        log('活动', `牧歌初启自动领取失败：${String(error && error.message || error)}`, {
            module: 'activity', event: 'muge_auto_claim', result: 'error',
        });
        return false;
    }
}
async function runYishuHuanfuAuto() {
    if (!loginReady || !isConnected())
        return false;
    const automation = getAutomation();
    if (!automation.yishu_claim_seed && !automation.yishu_share
        && !automation.yishu_auto_sell && !automation.yishu_claim_commission)
        return false;
    try {
        return await runExclusiveAutomationTask('yishuhuanfu-auto', () => (require('../services/yishuhuanfu').runYishuHuanfuAutomation(automation)));
    }
    catch (error) {
        log('活动', `以薯换福自动任务失败：${String(error && error.message || error)}`, {
            module: 'activity', event: 'yishu_auto', result: 'error',
        });
        return false;
    }
}
/* retired activity workers intentionally removed from the runtime scheduler */
/* async function runSolarTermsAutoClaim() {
    if (!loginReady || !isConnected()) return false;
    try {
        const { autoClaimSolarTerms } = require('../services/season-activity/service');
        // autoClaimSolarTerms deliberately stays quiet when there is nothing
        // to claim; successful claims are logged by the write service.
        return await autoClaimSolarTerms();
    } catch (error) {
        const message = String((error && error.message) || '未知错误');
        const inactive = message.includes('没有可领取')
            || message.includes('尚未开始')
            || message.includes('已经结束')
            || message.includes('不存在');
        if (!inactive) {
            log('活动', `节令小礼自动领取失败：${message}`, {
                module: 'system',
                event: 'solar_term_auto_claim',
                result: 'error',
            });
        }
        return false;
    }
}

async function runPetDiaryAutoTasks() {
    if (!loginReady || !isConnected()) return false;
    try {
        const automation = getAutomation();
        const result = await require('../services/activity-center').runPetDiaryAutomation(automation);
        const completed = Array.isArray(result?.completed) ? result.completed : [];
        const grouped = new Map();
        for (const entry of completed) {
            const action = String(entry?.action || '');
            if (!grouped.has(action)) grouped.set(action, { count: 0, rewards: new Map() });
            const summary = grouped.get(action);
            summary.count += 1;
            for (const reward of (Array.isArray(entry?.rewards) ? entry.rewards : [])) {
                const id = String(reward?.id || reward?.name || '0');
                const current = summary.rewards.get(id) || { name: String(reward?.name || `道具 ${id}`), count: 0n };
                try { current.count += BigInt(String(reward?.count || '0')); } catch (_) {}
                summary.rewards.set(id, current);
            }
        }
        const labels = {
            seeds: '自动领取种子礼包',
            story: '爪印手记自动领取',
            claimDog: '自动领取永久比熊',
            openTreasure: '自动领取护送奖励',
            compensation: '自动领取被夺补偿',
            feed: '幼年期自动投喂',
            draw: '成年后自动寻宝',
        };
        for (const [action, summary] of grouped) {
            const rewards = [...summary.rewards.values()]
                .filter(item => item.count > 0n)
                .map(item => `${item.name} ×${item.count.toString()}`)
                .join('、');
            const times = summary.count > 1 ? `（${summary.count} 次）` : '';
            log('活动', `${labels[action] || '萌宠自动操作'}成功${times}${rewards ? `：${rewards}` : ''}`, {
                module: 'activity', event: `pet_diary_auto_${action || 'unknown'}`, result: 'success', count: summary.count,
            });
        }
        const errors = Array.isArray(result?.errors) ? result.errors : [];
        if (errors.length) {
            const message = errors.map(item => item?.message).filter(Boolean).slice(0, 2).join('；');
            log('活动', `萌宠成长日记自动任务失败：${message || '未知错误'}`, {
                module: 'activity', event: 'pet_diary_auto', result: 'error',
            });
        }
        return completed.length > 0;
    } catch (error) {
        const message = String((error && error.message) || '未知错误');
        const inactive = /没有|不存在|结束|尚未开始|未开启/.test(message);
        if (!inactive) {
            log('活动', `萌宠成长日记自动任务失败：${message}`, {
                module: 'activity', event: 'pet_diary_auto', result: 'error',
            });
        }
        return false;
    }
} */
function resolveV4Mode() {
    const fast = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').fastFarming || {};
    if (isImmersiveFarmingActive(fast))
        return 'immersive';
    if (isFastFarmingActive(fast))
        return 'fast';
    return 'normal';
}
function scheduleCollectionAutoContinuation(delayMs, reason, runtime = accountRuntime) {
    if (collectionAutoContinuationTimer)
        clearTimeout(collectionAutoContinuationTimer);
    collectionAutoContinuationTimer = setTimeout(() => {
        collectionAutoContinuationTimer = null;
        if (runtime === accountRuntime && runtime?.running)
            runtime.trigger('collections-auto', { reason });
    }, delayMs);
    collectionAutoContinuationTimer.unref?.();
}
function startV4Runtime() {
    if (accountRuntime && accountRuntime.running)
        return;
    collectionAutoProgress = { activated: 0, upgraded: 0 };
    v4FriendStateRevision = -1;
    v4LandStateRevision = -1;
    v4LocationStateRevision = -1;
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    let lastFarmCheckServerMs = 0;
    accountRuntime = new AccountRuntime({
        accountId,
        state: createAccountStateStore(accountId),
        getMode: resolveV4Mode,
    });
    accountRuntime.register({
        key: 'ranch-routine', label: '牧场巡查', priority: 450, initialDelay: 15000,
        modes: ['normal', 'fast'],
        enabled: () => loginReady && isConnected() && !isImmersiveFarmingRunning() && !ranchAutomation.getRoutineState().doneToday,
        interval: () => Math.max(1000, (ranchAutomation.getRoutineState().nextCheckAt || Date.now() + 30000) - Date.now()),
        run: () => runExclusiveAutomationTask('ranch-routine', () => ranchAutomation.run({
            farmDeadline: () => getAutomation().farm ? accountRuntime?.jobs.get('own-farm')?.nextAt || Infinity : Infinity,
        })),
    });
    accountRuntime.register({
        key: 'ranch-friend', label: '好友巡查', priority: 430, initialDelay: 20000,
        modes: ['normal', 'fast', 'immersive'],
        enabled: () => loginReady && isConnected() && ranchFriendAutomation.actionsForTask('all', undefined, ranchFriendAutomation.isRanchExpLimitReached()).size > 0,
        interval: () => ranchAutomation.getFriendTaskIntervalMs('clean'),
        recordHistory: ({ output, result }) => result !== 'ok' || output === true,
        run: async () => {
            const runtime = accountRuntime;
            const socket = getWs();
            const manualPending = () => runtime.commands.hasQueuedGroup('automation', 'manual-api');
            const getOwnFarm = () => {
                const ownFarm = runtime.jobs.get('own-farm');
                return runtime.mode !== 'immersive' && ownFarm?.enabled() ? ownFarm : null;
            };
            const harvestDue = () => Boolean(getOwnFarm()
                && !(businessBackoffMs.farm > 0 && getBusinessBackoffDelayMs('farm') > 0)
                && isOwnFarmHarvestDue(lastFarmCheckServerMs));
            const urgentFarmPending = () => {
                const ownFarm = getOwnFarm();
                return ownFarm && runtime.commands.hasQueuedCommandAbove('automation', 'own-farm', ownFarm.priority);
            };
            const farmDueAt = () => getOwnFarm()?.nextAt || Infinity;
            const yieldReason = () => {
                if (urgentFarmPending())
                    return 'urgent-farm';
                if (harvestDue())
                    return 'harvest-due';
                if (manualPending())
                    return 'manual';
                if (Date.now() >= farmDueAt() + RANCH_FRIEND_FARM_GRACE_MS)
                    return 'farm-grace-expired';
                return null;
            };
            const result = await ranchFriendAutomation.run('all', { yieldReason });
            if (runtime !== accountRuntime || !runtime.running || !loginReady || !isConnected() || socket !== getWs())
                return result;
            // A finished or interrupted visit no longer needs its grace period.
            const farmDue = Date.now() >= farmDueAt();
            const urgentPending = urgentFarmPending();
            const harvestPending = !urgentPending && harvestDue();
            if (harvestPending)
                runtime.trigger('own-farm', { priority: 1000, reason: 'harvest-due' });
            else if (farmDue && !getOwnFarm()?.queued)
                runtime.trigger('own-farm', { reason: 'schedule' });
            if (ranchFriendAutomation.hasPendingContinuation() && (urgentPending || harvestPending || farmDue || manualPending())) {
                runtime.trigger('ranch-friend', { reason: 'resume-after-yield' });
            }
            return result;
        },
    });
    accountRuntime.register({
        key: 'own-farm', label: '自家农场事务', priority: 900, initialDelay: 250,
        modes: ['normal', 'fast'],
        enabled: () => loginReady && !isImmersiveFarmingRunning() && !!getAutomation().farm,
        interval: () => Math.max(getBusinessBackoffDelayMs('farm'), randomIntervalMs(CONFIG.farmCheckIntervalMin || CONFIG.farmCheckInterval || 2000, CONFIG.farmCheckIntervalMax || CONFIG.farmCheckInterval || 2000)),
        recordHistory: ({ output, result }) => result !== 'ok' || output === true,
        run: context => runFarmTick(getAutomation(), {
            ...context,
            onFarmCheckStarted: () => { lastFarmCheckServerMs = getServerTimeMs(); },
        }),
    });
    accountRuntime.register({
        key: 'sell-after-harvest',
        label: '收获后自动出售',
        priority: 850,
        initialDelay: 24 * 60 * 60 * 1000,
        interval: 24 * 60 * 60 * 1000,
        recordHistory: false,
        showSchedule: false,
        showActive: false,
        enabled: () => loginReady && harvestSellPending && !!getAutomation().sell,
        run: async () => {
            if (harvestSellRunning)
                return false;
            harvestSellPending = false;
            harvestSellRunning = true;
            try {
                await runAfterFarmOperations(() => sellAllFruits());
                return true;
            }
            finally {
                harvestSellRunning = false;
            }
        },
    });
    accountRuntime.register({
        key: 'scheduled-bad', label: '指定好友定时捣乱', priority: 700, initialDelay: 1000,
        modes: ['normal', 'fast'],
        enabled: () => {
            const cfg = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').scheduledBad || {};
            return loginReady && !isImmersiveFarmingRunning() && cfg.enabled === true && Number(cfg.friendGid) > 0 &&
                isNowInTimeRange(cfg.start, cfg.end);
        },
        interval: 1000,
        run: runScheduledBadTick,
    });
    accountRuntime.register({
        key: 'friend-help', label: '好友帮助/极速务农', priority: 600, initialDelay: 1200,
        modes: ['normal', 'fast', 'immersive'],
        enabled: () => {
            const auto = getAutomation();
            const fast = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').fastFarming || {};
            return loginReady && ((auto.friend_help && isFriendAutomationScheduleActive('help')) || isFastFarmingActive(fast));
        },
        interval: () => Math.max(getBusinessBackoffDelayMs('help'), getFastHelpIntervalMs()),
        recordHistory: ({ output, result }) => result !== 'ok' || output === true,
        run: () => runHelpTick(getAutomation()),
    });
    accountRuntime.register({
        key: 'friend-steal', label: '好友偷菜', priority: 500, initialDelay: 1800,
        modes: ['normal', 'fast'],
        enabled: () => loginReady && !isImmersiveFarmingRunning() && !!getAutomation().friend_steal && isFriendAutomationScheduleActive('steal'),
        interval: () => Math.max(getBusinessBackoffDelayMs('steal'), randomIntervalMs(CONFIG.stealCheckIntervalMin || 10000, CONFIG.stealCheckIntervalMax || 10000)),
        run: () => runStealTick(getAutomation()),
    });
    accountRuntime.register({
        key: 'friend-bad', label: '普通好友捣乱', priority: 400, initialDelay: 2200,
        modes: ['normal', 'fast'],
        enabled: () => loginReady && !isImmersiveFarmingRunning() && !!getAutomation().friend_bad,
        interval: () => Math.max(getBusinessBackoffDelayMs('bad'), randomIntervalMs(CONFIG.stealCheckIntervalMin || 10000, CONFIG.stealCheckIntervalMax || 30000)),
        run: () => runBadTick(getAutomation()),
    });
    accountRuntime.register({
        key: 'mystery-shop-check',
        label: '神秘商店检测',
        priority: 300,
        modes: ['normal', 'fast'],
        initialDelay: 2500,
        enabled: () => loginReady && !isImmersiveFarmingRunning(),
        interval: 3 * 60 * 60 * 1000,
        retryInterval: 3 * 60 * 60 * 1000,
        // 无商品/未启用购买时不在任务历史中制造噪声；失败仍保留，便于排查。
        recordHistory: ({ output, result }) => result !== 'ok' || output === true,
        run: runMysteryShopCheck,
    });
    accountRuntime.register({
        key: 'season-activity-auto-claim',
        label: '千星游记自动领取',
        priority: 250,
        modes: ['normal', 'fast'],
        initialDelay: 15000,
        enabled: () => loginReady && !isImmersiveFarmingRunning() && isConnected() && !!getAutomation().season_activity_auto_claim,
        interval: 10 * 60 * 1000,
        retryInterval: 10 * 60 * 1000,
        recordHistory: ({ output, result }) => result !== 'ok' || output === true,
        run: runSeasonActivityAutoClaim,
    });
    accountRuntime.register({
        key: 'solar-calendar-v2-auto',
        label: '节令日历 V2 自动任务',
        group: 'maintenance',
        priority: 245,
        modes: ['normal', 'fast'],
        initialDelay: 20000,
        interval: 30 * 60 * 1000,
        retryInterval: 30 * 60 * 1000,
        enabled: () => {
            const automation = getAutomation();
            return loginReady && !isImmersiveFarmingRunning() && isConnected()
                && (automation.solar_calendar_claim_events === true
                    || automation.solar_calendar_claim_seasons === true
                    || automation.solar_calendar_answer_quiz === true);
        },
        recordHistory: false,
        run: runSolarCalendarV2Auto,
    });
    accountRuntime.register({
        key: 'muge-auto-claim',
        label: '牧歌初启自动领取',
        group: 'maintenance',
        priority: 244,
        modes: ['normal', 'fast'],
        initialDelay: 25000,
        interval: 30 * 60 * 1000,
        retryInterval: 30 * 60 * 1000,
        enabled: () => loginReady && !isImmersiveFarmingRunning() && isConnected()
            && getAutomation().muge_auto_claim_rewards === true,
        recordHistory: false,
        run: runMugeAutoClaim,
    });
    accountRuntime.register({
        key: 'yishuhuanfu-auto',
        label: '以薯换福自动任务',
        group: 'maintenance',
        priority: 243,
        modes: ['normal', 'fast'],
        initialDelay: 260000,
        interval: 10 * 60 * 1000,
        retryInterval: 10 * 60 * 1000,
        enabled: () => {
            const automation = getAutomation();
            return loginReady && !isImmersiveFarmingRunning() && isConnected()
                && (automation.yishu_claim_seed === true || automation.yishu_share === true
                    || automation.yishu_auto_sell === true || automation.yishu_claim_commission === true);
        },
        recordHistory: false,
        run: runYishuHuanfuAuto,
    });
    accountRuntime.register({
        key: 'stargazing-auto-claim',
        label: '观星礼录自动领取',
        priority: 240,
        modes: ['normal', 'fast'],
        initialDelay: 20000,
        enabled: () => {
            const { isStargazingAutoClaimDoneToday } = require('../services/season-activity/service');
            return loginReady
                && !isImmersiveFarmingRunning()
                && isConnected()
                && !!getAutomation().season_activity_stargazing_auto_claim
                && !isStargazingAutoClaimDoneToday();
        },
        interval: 10 * 60 * 1000,
        retryInterval: 10 * 60 * 1000,
        recordHistory: ({ output, result }) => result !== 'ok' || output === true,
        run: runStargazingAutoClaim,
    });
    accountRuntime.register({
        key: 'leisure', label: '随机好友挂机', priority: 100, initialDelay: 3000,
        modes: ['normal'],
        enabled: () => {
            const cfg = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').idleEntertainment || {};
            const fast = getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').fastFarming || {};
            return loginReady
                && cfg.enabled === true
                && !isFastFarmingActive(fast);
        },
        // 500ms 只检查恢复状态；真正的驻留请求由娱乐模块按 5 秒发送。
        interval: 500,
        recordHistory: false,
        showSchedule: false,
        showActive: false,
        run: runIdleEntertainmentTick,
    });
    accountRuntime.register({
        key: 'daily-routines',
        label: '每日任务',
        group: 'maintenance',
        priority: 220,
        modes: ['normal', 'fast'],
        initialDelay: 50,
        interval: 30000,
        recordHistory: false,
        showSchedule: false,
        showActive: false,
        enabled: () => loginReady && getTodayKey() !== lastDailyRunDate,
        run: async () => {
            const ran = await runDailyRoutines(true);
            if (ran)
                lastDailyRunDate = getTodayKey();
            return ran;
        },
    });
    accountRuntime.register({
        key: 'qingniang-daily-seed-retry',
        label: '青酿每日种子检查',
        group: 'maintenance',
        priority: 210,
        modes: ['normal', 'fast'],
        initialDelay: 5 * 60 * 1000,
        interval: 5 * 60 * 1000,
        recordHistory: false,
        showSchedule: false,
        showActive: false,
        enabled: () => loginReady,
        run: () => autoClaimDailySeed(false),
    });
    accountRuntime.register({
        key: 'friend-applications',
        label: '好友申请同步',
        group: 'maintenance',
        priority: 230,
        modes: ['normal', 'fast'],
        initialDelay: 3000,
        interval: 10 * 60 * 1000,
        recordHistory: false,
        showSchedule: false,
        showActive: false,
        enabled: () => loginReady,
        run: checkAndAcceptApplications,
    });
    accountRuntime.register({
        key: 'fertilizer-auto-buy',
        label: '化肥自动购买检查',
        group: 'maintenance',
        priority: 280,
        modes: ['normal', 'fast'],
        initialDelay: () => Math.max(1, Number(getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').fertilizerBuyCheckIntervalMinutes) || 30) * 60000,
        interval: () => Math.max(1, Number(getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').fertilizerBuyCheckIntervalMinutes) || 30) * 60000,
        recordHistory: false,
        showSchedule: false,
        enabled: () => {
            const auto = getAutomation();
            return loginReady && (auto.fertilizer_buy_organic === true || auto.fertilizer_buy_normal === true);
        },
        run: checkFertilizerBuyOnce,
    });
    accountRuntime.register({
        key: 'startup-bad-once',
        label: '启动好友捣乱',
        group: 'maintenance',
        priority: 390,
        modes: ['normal', 'fast'],
        initialDelay: 10000,
        interval: 24 * 60 * 60 * 1000,
        recordHistory: false,
        showSchedule: false,
        enabled: () => loginReady && !startupBadCompleted,
        run: async () => {
            startupBadCompleted = true;
            return runBadOnceOnStartup();
        },
    });
    accountRuntime.register({
        key: 'status-sync',
        label: '运行状态同步',
        group: 'control',
        priority: 1100,
        modes: ['normal', 'fast', 'immersive'],
        initialDelay: 0,
        interval: 3000,
        recordHistory: false,
        showSchedule: false,
        showActive: false,
        enabled: () => isRunning,
        run: statusPublisher.schedule,
    });
    accountRuntime.register({
        key: 'pet-schedule',
        label: '宠物时间段切换',
        group: 'maintenance',
        priority: 850,
        modes: ['normal', 'fast'],
        initialDelay: 5000,
        interval: () => getPetScheduleNextDelayMs(getPetSchedule()),
        recordHistory: false,
        showSchedule: false,
        showActive: false,
        enabled: () => loginReady && isConnected() && getPetSchedule().enabled === true,
        run: runPetSchedule,
    });
    accountRuntime.register({
        key: 'dog-skill-gift-auto',
        label: '护主犬技能奖励自动领取',
        group: 'maintenance',
        priority: 285,
        modes: ['normal', 'fast'],
        initialDelay: 5000,
        interval: 5 * 60 * 1000,
        retryInterval: 5 * 60 * 1000,
        enabled: () => {
            const automation = getAutomation();
            const { isDogSkillGiftClaimWindow, isDogSkillGiftDoneToday } = require('../services/dog-skill-gifts-auto');
            const accountId = process.env.FARM_ACCOUNT_ID || '';
            return loginReady && !isImmersiveFarmingRunning() && isConnected()
                && automation.auto_claim_skill_gifts === true
                && isDogSkillGiftClaimWindow()
                && !isDogSkillGiftDoneToday(accountId);
        },
        recordHistory: false,
        showSchedule: false,
        showActive: false,
        run: runDogSkillGiftAutoClaim,
    });
    accountRuntime.register({
        key: 'collections-auto',
        label: '藏品自动激活与升星',
        group: 'maintenance',
        priority: 35,
        modes: ['normal', 'fast'],
        initialDelay: 60000,
        interval: 15 * 60 * 1000,
        retryInterval: 15 * 60 * 1000,
        recordHistory: false,
        showSchedule: false,
        enabled: () => loginReady && isConnected(),
        run: async () => {
            const runtime = accountRuntime;
            const { runCollectionAutoStep } = require('../services/collection-auto');
            const { getCollectionsSnapshot, operateCollections } = require('../services/collections');
            const result = await runExclusiveAutomationTask('collections-auto', () => runCollectionAutoStep({
                getSnapshot: options => getCollectionsSnapshot(options),
                upgrade: input => operateCollections('upgrade', input),
                shouldYield: () => {
                    if (runtime !== accountRuntime || !runtime?.running)
                        return true;
                    if (runtime.commands.hasQueuedCommandAbove('automation', 'collections-auto', 35)
                        || runtime.commands.hasQueuedGroup('automation', 'manual-api'))
                        return true;
                    const ownFarm = runtime.jobs.get('own-farm');
                    return Boolean(ownFarm?.enabled() && ownFarm.nextAt <= Date.now());
                },
            }));
            if (result.changed) {
                if (result.item.from === 0)
                    collectionAutoProgress.activated++;
                else
                    collectionAutoProgress.upgraded++;
                if (runtime === accountRuntime && runtime?.running)
                    scheduleCollectionAutoContinuation(1000, 'continue-after-verified-operation', runtime);
            }
            else if (result.stopped) {
                const progress = collectionAutoProgress;
                collectionAutoProgress = { activated: 0, upgraded: 0 };
                const summary = progress.activated || progress.upgraded
                    ? `（本轮已激活 ${progress.activated} 款、升星 ${progress.upgraded} 次）`
                    : '';
                logWarn('藏品', `自动处理已暂停${summary}：${result.error}`, {
                    module: 'collections', event: 'collection_auto_paused',
                    collectionId: result.item?.id, code: result.code,
                });
            }
            else if (result.exhausted && (collectionAutoProgress.activated || collectionAutoProgress.upgraded)) {
                const progress = collectionAutoProgress;
                collectionAutoProgress = { activated: 0, upgraded: 0 };
                log('藏品', `自动处理完成：激活 ${progress.activated} 款，升星 ${progress.upgraded} 次`, {
                    module: 'collections', event: 'collection_auto_completed',
                    activated: progress.activated, upgraded: progress.upgraded,
                });
            }
            else if (result.yielded && runtime === accountRuntime && runtime?.running) {
                scheduleCollectionAutoContinuation(3000, 'resume-after-priority-task', runtime);
            }
            return result.changed;
        },
    });
    onV4FarmUrgent = (payload = {}) => {
        if (isImmersiveFarmingRunning())
            return;
        if (accountRuntime)
            accountRuntime.trigger('own-farm', {
                priority: 1000,
                reason: String(payload.source || 'land-push'),
            });
    };
    networkEvents.on('v4:own-farm-urgent', onV4FarmUrgent);
    accountRuntime.on('changed', statusPublisher.schedule);
    accountRuntime.start();
}
function stopV4Runtime() {
    statusPublisher.cancel();
    if (collectionAutoContinuationTimer)
        clearTimeout(collectionAutoContinuationTimer);
    collectionAutoContinuationTimer = null;
    collectionAutoProgress = { activated: 0, upgraded: 0 };
    stopInstantHarvestScheduler();
    if (onV4FarmUrgent)
        networkEvents.off('v4:own-farm-urgent', onV4FarmUrgent);
    onV4FarmUrgent = null;
    if (accountRuntime) {
        accountRuntime.removeAllListeners();
        accountRuntime.stop();
    }
    accountRuntime = null;
    v4FriendStateRevision = -1;
    v4LandStateRevision = -1;
    v4LocationStateRevision = -1;
}
function applyRuntimeConfig(snapshot, syncNow = false) {
    const prevAuto = getAutomation();
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    const previousConfig = getConfigSnapshot(accountId);
    applyConfigSnapshot(snapshot || {}, { persist: false, accountId });
    const nextConfig = getConfigSnapshot(accountId);
    const changedRanchKeys = Object.keys(nextConfig.automation).filter(key => key.startsWith('ranch_')
        && JSON.stringify(nextConfig.automation[key]) !== JSON.stringify(previousConfig.automation[key]));
    const homeRoutineKeys = new Set([
        'ranch_patrol', 'ranch_harvest', 'ranch_produce', 'ranch_buy', 'ranch_upgrade', 'ranch_sell', 'ranch_grass',
        'ranch_grass_buy', 'ranch_fill_cans', 'ranch_feed_normal', 'ranch_feed_organic', 'ranch_clean', 'ranch_task',
        'ranch_share', 'ranch_daily_benefit', 'ranch_market_organic', 'ranch_market_organic_reserve', 'ranch_grass_threshold_percent',
        'ranch_check_interval_seconds', 'ranch_patrol_min_seconds', 'ranch_patrol_max_seconds', 'ranch_coop_first_strategy', 'ranch_coop_second_strategy',
        'ranch_shed_first_strategy', 'ranch_shed_second_strategy', 'ranch_coop_cub_priority', 'ranch_shed_cub_priority',
        'ranch_coop_animal', 'ranch_shed_animal',
    ]);
    if (changedRanchKeys.some(key => homeRoutineKeys.has(key))) {
        ranchAutomation.resetSchedule();
        if (accountRuntime?.running)
            accountRuntime.trigger('ranch-routine', { reason: 'config-changed' });
    }
    if (changedRanchKeys.some(key => ['ranch_check_interval_seconds', 'ranch_friend_clean', 'ranch_friend_clean_min_seconds', 'ranch_friend_clean_max_seconds', 'ranch_friend_produce', 'ranch_friend_steal', 'ranch_friend_steal_min_seconds', 'ranch_friend_steal_max_seconds'].includes(key))) {
        if (accountRuntime?.running)
            accountRuntime.trigger('ranch-friend', { reason: 'config-changed' });
    }
    if (changedRanchKeys.some(key => ['ranch_stroke', 'ranch_friend_mosquito'].includes(key))) {
        if (accountRuntime?.running)
            accountRuntime.trigger('ranch-friend', { reason: 'config-changed' });
    }
    const rev = Number((snapshot || {}).__revision || 0);
    if (rev > 0)
        appliedConfigRevision = rev;
    // 优先使用本次下发的间隔，避免 worker 内部 store 漂移导致回退默认值
    const incomingIntervals = (snapshot && snapshot.intervals && typeof snapshot.intervals === 'object')
        ? snapshot.intervals
        : null;
    if (incomingIntervals) {
        applyIntervalsToRuntime(incomingIntervals);
    }
    if (loginReady) {
        const farmAutomationKeys = [
            'farm', 'farm_push', 'land_upgrade', 'skip_own_weed_bug',
            'fertilizer', 'fertilizer_land_types', 'fertilizer_multi_season',
            'fertilizer_smart_seconds', 'auto_radish', 'radish_daily_limit',
        ];
        const farmConfigView = config => ({
            plantingStrategy: config.plantingStrategy,
            bagPriorityLandTypes: config.bagPriorityLandTypes,
            landTypeFallbackStrategy: config.landTypeFallbackStrategy,
            landTypeSeedConfig: config.landTypeSeedConfig,
            preferredSeedId: config.preferredSeedId,
            bagSeedPriority: config.bagSeedPriority,
            bagSeedSeparateByLand: config.bagSeedSeparateByLand,
            bagSeedPriorityByLand: config.bagSeedPriorityByLand,
            bagSeedFallbackStrategy: config.bagSeedFallbackStrategy,
            prioritize2x2Crops: config.prioritize2x2Crops,
            operationDelayEnabled: config.operationDelayEnabled,
            plantDelayMs: config.plantDelayMs,
            fertilizeDelayMs: config.fertilizeDelayMs,
            harvestDelayMs: config.harvestDelayMs,
            stealDelayMs: config.stealDelayMs,
            instantHarvest: config.instantHarvest,
            intervals: config.intervals,
            automation: Object.fromEntries(farmAutomationKeys.map(key => [key, config.automation && config.automation[key]])),
        });
        const farmConfigChanged = JSON.stringify(farmConfigView(previousConfig)) !== JSON.stringify(farmConfigView(nextConfig));
        if (farmConfigChanged)
            refreshFarmCheckLoop(200);
        const instantWasEnabled = previousConfig.instantHarvest?.enabled === true;
        const instantEnabledNow = nextConfig.instantHarvest?.enabled === true;
        if (instantWasEnabled && !instantEnabledNow)
            stopInstantHarvestScheduler();
        refreshFriendCheckLoop(200);
        const wasFastActive = isFastFarmingActive(previousConfig.fastFarming || {});
        const fastActiveNow = isFastFarmingActive(nextConfig.fastFarming || {});
        const immersiveActiveNow = isImmersiveFarmingActive(nextConfig.fastFarming || {});
        const fastConfigChanged = JSON.stringify(previousConfig.fastFarming || {}) !== JSON.stringify(nextConfig.fastFarming || {});
        if (!wasFastActive && fastActiveNow) {
            // 极速由关闭转为开启时，立即回自家并保持娱乐暂停。
            pauseIdleEntertainment(immersiveActiveNow ? '沉浸式务农已开启' : '极速务农已开启', immersiveActiveNow ? { returnHome: false } : {}).catch((e) => {
                log('好友', `极速务农开启时暂停随机好友挂机失败：${e.message}`, {
                    module: 'friend', event: '随机好友挂机', result: 'error',
                });
            });
        }
        else if (wasFastActive && !fastActiveNow) {
            resumeIdleEntertainment();
            if (accountRuntime)
                accountRuntime.trigger('leisure', { priority: 650, reason: 'fast-farming-ended' });
        }
        if (fastActiveNow && fastConfigChanged) {
            // 保存或开启极速后立即跑首轮，避免继续等待普通帮助周期。
            if (accountRuntime)
                accountRuntime.trigger('friend-help', { priority: 650, reason: 'config-changed' });
            log('系统', wasFastActive ? '极速务农配置已更新，即将重新巡田' : '极速务农已启动，即将开始好友巡田', {
                module: 'system', event: '极速务农', result: 'scheduled',
            });
        }
        if (accountRuntime)
            accountRuntime.setMode(resolveV4Mode(), 'config-changed');
        if (farmConfigChanged && accountRuntime && !immersiveActiveNow)
            accountRuntime.trigger('own-farm', { priority: 950, reason: 'config-changed' });
        const idleChanged = JSON.stringify(previousConfig.idleEntertainment || {}) !== JSON.stringify(nextConfig.idleEntertainment || {});
        if (idleChanged) {
            const wasIdleEnabled = previousConfig.idleEntertainment?.enabled === true;
            const idleEnabledNow = nextConfig.idleEntertainment?.enabled === true;
            if (!wasIdleEnabled && idleEnabledNow) {
                resetIdleEntertainmentRotation();
                resumeIdleEntertainment();
                if (accountRuntime)
                    accountRuntime.trigger('leisure', { priority: 650, reason: 'random-friend-idling-enabled' });
            }
            else if (wasIdleEnabled && !idleEnabledNow) {
                pauseIdleEntertainment('功能已关闭', {
                    homeMessage: '已关闭，当前位于自家农场',
                })
                    .catch((e) => {
                    log('好友', `关闭随机好友挂机失败：${e.message}`, { module: 'friend', event: '随机好友挂机', result: 'error' });
                })
                    .finally(resetIdleEntertainmentRotation);
            }
        }
        const petScheduleChanged = JSON.stringify(previousConfig.petSchedule || {}) !== JSON.stringify(nextConfig.petSchedule || {});
        if (petScheduleChanged && accountRuntime && nextConfig.petSchedule?.enabled === true) {
            accountRuntime.trigger('pet-schedule', { priority: 310, reason: 'config-changed' });
        }
        // 保存设置后若“自动处理日常”开启，则立即执行一次
        const hasAutomationPayload = !!(snapshot && snapshot.automation && typeof snapshot.automation === 'object');
        if (hasAutomationPayload) {
            const nextAuto = getAutomation();
            const wasFertilizerAutoBuyEnabled = prevAuto.fertilizer_buy_organic === true
                || prevAuto.fertilizer_buy_normal === true;
            const fertilizerAutoBuyEnabled = nextAuto.fertilizer_buy_organic === true
                || nextAuto.fertilizer_buy_normal === true;
            const fertilizerAutoBuyConfigChanged = JSON.stringify({
                organic: previousConfig.fertilizerBuyOrganicCount,
                organicThreshold: previousConfig.fertilizerBuyOrganicThresholdHours,
                normal: previousConfig.fertilizerBuyNormalCount,
                normalThreshold: previousConfig.fertilizerBuyNormalThresholdHours,
                interval: previousConfig.fertilizerBuyCheckIntervalMinutes,
            }) !== JSON.stringify({
                organic: nextConfig.fertilizerBuyOrganicCount,
                organicThreshold: nextConfig.fertilizerBuyOrganicThresholdHours,
                normal: nextConfig.fertilizerBuyNormalCount,
                normalThreshold: nextConfig.fertilizerBuyNormalThresholdHours,
                interval: nextConfig.fertilizerBuyCheckIntervalMinutes,
            });
            if (fertilizerAutoBuyEnabled
                && (!wasFertilizerAutoBuyEnabled || fertilizerAutoBuyConfigChanged)
                && accountRuntime
                && !immersiveActiveNow) {
                accountRuntime.trigger('fertilizer-auto-buy', {
                    priority: 280,
                    reason: 'auto-buy-config-changed',
                });
            }
            if (!immersiveActiveNow && !prevAuto.mystery_shop_auto_buy && nextAuto.mystery_shop_auto_buy && accountRuntime) {
                accountRuntime.trigger('mystery-shop-check', {
                    priority: 350,
                    reason: 'auto-buy-enabled',
                });
            }
            if (!immersiveActiveNow && !prevAuto.season_activity_auto_claim && nextAuto.season_activity_auto_claim && accountRuntime) {
                accountRuntime.trigger('season-activity-auto-claim', {
                    priority: 325,
                    reason: 'auto-claim-enabled',
                });
            }
            if (!prevAuto.season_activity_stargazing_auto_claim
                && nextAuto.season_activity_stargazing_auto_claim
                && accountRuntime
                && !immersiveActiveNow) {
                accountRuntime.trigger('stargazing-auto-claim', {
                    priority: 320,
                    reason: 'auto-claim-enabled',
                });
            }
            if (!prevAuto.auto_claim_skill_gifts
                && nextAuto.auto_claim_skill_gifts === true
                && accountRuntime
                && !immersiveActiveNow) {
                accountRuntime.trigger('dog-skill-gift-auto', {
                    priority: 330,
                    reason: 'auto-claim-enabled',
                });
            }
            const wasEnabled = isDailyRoutineEnabled(prevAuto);
            const nowEnabled = isDailyRoutineEnabled(nextAuto);
            if (!wasEnabled && nowEnabled) {
                // 自动控制由统一保存接口一次下发，仅在关闭转开启时触发。
                if (accountRuntime)
                    accountRuntime.trigger('daily-routines', {
                        priority: 260,
                        reason: 'automation-enabled',
                    });
            }
            const prevFertilizerMode = String(prevAuto && prevAuto.fertilizer ? prevAuto.fertilizer : '').toLowerCase();
            const nextFertilizerMode = String(nextAuto && nextAuto.fertilizer ? nextAuto.fertilizer : '').toLowerCase();
            const fertilizerChanged = prevFertilizerMode !== nextFertilizerMode;
            // if (fertilizerChanged && (nextFertilizerMode === 'both' || nextFertilizerMode === 'organic')) {
            if (fertilizerChanged && (nextFertilizerMode === 'both' || nextFertilizerMode === 'organic' || nextFertilizerMode === 'smart')) {
                // 施肥策略变化时只触发一次自家农场检查。
                if (accountRuntime)
                    accountRuntime.trigger('own-farm', {
                        priority: 940,
                        reason: 'fertilizer-config-changed',
                    });
            }
        }
    }
    if (syncNow)
        syncStatus();
}
// 接收主进程指令
onMasterMessage(async (msg) => {
    try {
        if (msg.type === 'start') {
            await startBot(msg.config);
        }
        else if (msg.type === 'stop') {
            await stopBot();
        }
        else if (msg.type === 'api_call') {
            handleApiCall(msg);
        }
        else if (msg.type === 'config_sync') {
            applyRuntimeConfig(msg.config || {}, true);
        }
        else if (msg.type === 'force_sync') {
            // 主进程收到 /api/status 请求时主动让子进程同步一次最新状态
            // 避免前端拿到的数据是上次定时同步(3s周期)留下的旧快照
            syncStatus();
            if (msg && msg.id)
                sendToMaster({ type: 'force_sync_done', id: msg.id });
        }
    }
    catch (e) {
        const errorMessage = String(e?.message || e || 'unknown error');
        const fatalTsdk = /memory access out of bounds|TSDK memory out of bounds|TSDK aborted|table index out of bounds/i.test(errorMessage);
        sendToMaster({
            type: 'error',
            error: errorMessage,
            ...(fatalTsdk ? { code: 'TSDK_FATAL_RUNTIME' } : {}),
        });
    }
});
async function startBot(config) {
    if (isRunning)
        return;
    isRunning = true;
    const { code, platform, systemConfig } = config;
    activeAccountLoginType = String(config.loginType || '').trim().toLowerCase();
    activeAccountUin = String(config.uin || config.qq || '').trim();
    updateRuntimeConfig(systemConfig || {});
    CONFIG.platform = platform || 'qq';
    // 注意：间隔配置由 applyIntervalsToRuntime 统一处理，不要在这里覆盖
    await loadProto();
    log('系统', '正在连接服务器...');
    // 加载保存的配置
    applyRuntimeConfig(getConfigSnapshot(), false);
    initStatusBar();
    setStatusPlatform(CONFIG.platform);
    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    onWsError = (payload) => {
        if ((Number(payload?.code) || 0) !== 400)
            return;
        const now = Date.now();
        if (now - wsErrorHandledAt < 4000)
            return;
        wsErrorHandledAt = now;
        log('系统', '连接被拒绝，可能需要更新 Code');
        sendToMaster({
            type: 'ws_error',
            code: 400,
            message: payload?.message || '',
        });
        if (isRunning) {
            workerScheduler.setTimeoutTask('ws_error_cleanup', 1000, () => {
                if (isRunning)
                    cleanup();
            });
        }
    };
    networkEvents.on('ws_error', onWsError);
    if (onConnectionClosed) {
        networkEvents.off('connectionClosed', onConnectionClosed);
    }
    onConnectionClosed = () => {
        loginInitializationGeneration += 1;
        loginReady = false;
        accountRuntime?.commands.cancelWhere(shouldCancelQueuedBusinessCommand, '连接已切换，排队中的业务任务未执行');
        syncStatus();
    };
    networkEvents.on('connectionClosed', onConnectionClosed);
    if (onConnectionTerminal)
        networkEvents.off('connectionTerminal', onConnectionTerminal);
    onConnectionTerminal = payload => {
        if (!isRunning)
            return;
        const source = String(payload?.source || 'ws_close');
        const code = Number(payload?.code) || 0;
        const reason = String(payload?.reason || '连接已断开');
        const phase = String(payload?.phase || 'unknown');
        log('系统', `连接已断开，停止当前会话并等待新的 Code (source=${source}, code=${code}, phase=${phase})`, {
            module: 'network', event: 'connection_terminal', result: 'stop',
            source, disconnectCode: code, reason, phase, diagnostics: payload?.diagnostics || null,
        });
        saveStats();
        isRunning = false;
        loginReady = false;
        loginInitializationGeneration += 1;
        stopV4Runtime();
        stopFarmCheckLoop();
        stopFriendCheckLoop();
        stopIdleEntertainmentScheduler().catch(() => { });
        cleanupTaskSystem();
        workerScheduler.clearAll();
        sendToMaster({
            type: 'account_disconnected',
            source,
            code,
            reason,
            phase,
            diagnostics: payload?.diagnostics || null,
            connectionId: Number(payload?.connectionId) || 0,
            at: Number(payload?.at) || Date.now(),
        });
        setTimeout(() => exitWorker(0), 300);
    };
    networkEvents.on('connectionTerminal', onConnectionTerminal);
    if (onConnectionSummary)
        networkEvents.off('connectionSummary', onConnectionSummary);
    onConnectionSummary = payload => {
        const summary = payload && payload.summary ? payload.summary : getConnectionDiagnostics();
        log('网络', `连接摘要（${payload?.reason || 'connection'}）`, {
            module: 'network', event: 'connection_summary', result: 'diagnostic', connection_summary: summary,
        });
        syncStatus();
    };
    networkEvents.on('connectionSummary', onConnectionSummary);
    if (onTsdkFatalRuntime)
        networkEvents.off('tsdkFatalRuntime', onTsdkFatalRuntime);
    onTsdkFatalRuntime = detail => {
        if (!isRunning)
            return;
        sendToMaster({
            type: 'error',
            code: 'TSDK_FATAL_RUNTIME',
            error: String(detail?.message || 'TSDK fatal runtime error'),
            at: Number(detail?.at) || Date.now(),
        });
    };
    networkEvents.on('tsdkFatalRuntime', onTsdkFatalRuntime);
    networkEvents.on('kickout', onKickout);
    const initializeAfterLogin = async (generation = loginInitializationGeneration) => {
        if (!isRunning || generation !== loginInitializationGeneration)
            return;
        loginReady = false;
        // 握手已完成，业务初始化仍在执行；及时让主进程知道会话存活。
        syncStatus();
        lastDailyRunDate = '';
        startupBadCompleted = false;
        harvestSellPending = false;
        loginSessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        if (onSellGain) {
            networkEvents.off('sell', onSellGain);
        }
        onSellGain = (deltaGold) => {
            const delta = Number(deltaGold || 0);
            if (!Number.isFinite(delta) || delta <= 0)
                return;
            recordOperation('sell', 1);
            try {
                const { recordSellGold } = require('../services/stats');
                recordSellGold(delta);
            }
            catch (_) { }
        };
        networkEvents.on('sell', onSellGain);
        if (onFarmHarvested) {
            networkEvents.off('farmHarvested', onFarmHarvested);
        }
        onFarmHarvested = () => {
            if (!getAutomation().sell)
                return;
            harvestSellPending = true;
            if (accountRuntime)
                accountRuntime.trigger('sell-after-harvest', {
                    priority: 850,
                    reason: 'harvest-finished',
                });
        };
        networkEvents.on('farmHarvested', onFarmHarvested);
        // 登录后主动拉一次背包，初始化点券/钻石/金豆豆数量
        // 该请求必须排在活动时间握手之后，避免登录时 ActivityService.List
        // 与 Bag/农场初始化并发占用同一条网关连接。
        await refreshActivityWindows().catch((error) => {
            logWarn('仓库', `活动时间初始化延后: ${error?.message || error}`);
        });
        if (!isRunning || generation !== loginInitializationGeneration)
            return;
        try {
            const bagReply = await getBag();
            if (!isRunning || generation !== loginInitializationGeneration)
                return;
            const items = getBagItems(bagReply);
            let coupon = 0;
            let diamond = 0;
            let goldBean = 0;
            for (const it of (items || [])) {
                const itemId = toNum(it && it.id);
                if (itemId === 1002)
                    coupon = toNum(it.count);
                else if (itemId === 1004)
                    diamond = toNum(it.count);
                else if (itemId === 1005)
                    goldBean = toNum(it.count);
            }
            const state = getUserState();
            state.coupon = Math.max(0, coupon);
            state.diamond = Math.max(0, diamond);
            state.goldBean = Math.max(0, goldBean);
        }
        catch {
            // ignore
        }
        if (!isRunning || generation !== loginInitializationGeneration)
            return;
        // 登录成功后，以当前金币/经验/点券作为统计基线，并清空会话增量
        const latest = getUserState();
        const accountId = process.env.FARM_ACCOUNT_ID || '';
        initStatsWithPersistence(accountId, Number(latest.gold || 0), Number(latest.exp || 0), Number(latest.coupon || 0));
        // 同步平台信息
        try {
            const accCfg = require('../models/store').getAccountConfigSnapshot(accountId);
            if (accCfg && accCfg.platform)
                latest.platform = accCfg.platform;
        }
        catch (_) { }
        resetSessionGains();
        // 登录成功后启动各模块
        if (!isImmersiveFarmingRunning())
            await processInviteCodes().catch(() => { });
        if (!isRunning || generation !== loginInitializationGeneration)
            return;
        if (!isImmersiveFarmingRunning() && getAutomation().fertilizer_gift) {
            await openFertilizerGiftPacksSilently().catch(() => 0);
        }
        if (!isRunning || generation !== loginInitializationGeneration)
            return;
        loginReady = true;
        startFarmCheckLoop({ externalScheduler: true });
        startFriendCheckLoop({ externalScheduler: true });
        startV4Runtime();
        startIdleEntertainmentScheduler({ externalScheduler: true });
        // QQ NapCat 登录成功后后台同步完整好友列表；WS 掉线自动重连也会
        // 重新进入此回调，因此会再次刷新。失败只记录日志，保留旧列表。
        if (CONFIG.platform === 'qq' && activeAccountLoginType.includes('napcat')) {
            void runWithRequestClass('background', async () => {
                try {
                    const uin = activeAccountUin || String(process.env.FARM_ACCOUNT_ID || '').trim();
                    const openIdResult = await getNapCatFriendOpenIds(uin);
                    const openIds = Array.isArray(openIdResult?.openIds) ? openIdResult.openIds : [];
                    if (!openIds.length)
                        throw new Error('QQ 好友 OpenID 为空');
                    const result = await require('../services/friend').syncFriendsByOpenIds(openIds, { replace: true });
                    log('好友', `登录后已自动同步 ${result.importedCount || 0} 位好友`, {
                        module: 'friend', event: 'NapCat 自动同步好友', result: 'ok',
                        openIdCount: openIds.length, friendCount: result.importedCount || 0,
                    });
                }
                catch (error) {
                    log('好友', `自动同步好友失败，保留原列表: ${error.message}`, {
                        module: 'friend', event: 'NapCat 自动同步好友', result: 'error',
                    });
                }
            });
        }
        // 立即发送一次状态
        syncStatus();
    };
    const onLoginSuccess = () => {
        // 自动重连可能在上一轮初始化尚未收尾时再次登录；按账号串行执行，
        // 避免 Bag、每日任务、好友同步和农场巡查同时挤入网关。
        const generation = ++loginInitializationGeneration;
        const init = () => initializeAfterLogin(generation);
        const queued = loginInitializationTail.then(init, init);
        const run = queued.catch((error) => {
            if (generation !== loginInitializationGeneration || !isRunning)
                return;
            loginReady = false;
            log('系统', `登录初始化失败，停止当前会话: ${error.message}`, {
                module: 'system', event: '登录初始化', result: 'error',
            });
            throw error;
        });
        loginInitializationTail = run;
        return run;
    };
    connect(code, onLoginSuccess);
    // 先发布 connecting 阶段；正常周期状态同步仍由 V4 统一调度。
    syncStatus();
    // V4 owns all account automation scheduling.
}
async function stopBot() {
    if (!isRunning)
        return exitWorker(0);
    saveStats();
    isRunning = false;
    loginReady = false;
    loginInitializationGeneration += 1;
    stopV4Runtime();
    networkEvents.off('kickout', onKickout);
    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    if (onConnectionClosed) {
        networkEvents.off('connectionClosed', onConnectionClosed);
        onConnectionClosed = null;
    }
    if (onConnectionTerminal) {
        networkEvents.off('connectionTerminal', onConnectionTerminal);
        onConnectionTerminal = null;
    }
    if (onConnectionSummary) {
        networkEvents.off('connectionSummary', onConnectionSummary);
        onConnectionSummary = null;
    }
    if (onTsdkFatalRuntime) {
        networkEvents.off('tsdkFatalRuntime', onTsdkFatalRuntime);
        onTsdkFatalRuntime = null;
    }
    if (onSellGain) {
        networkEvents.off('sell', onSellGain);
        onSellGain = null;
    }
    if (onFarmHarvested) {
        networkEvents.off('farmHarvested', onFarmHarvested);
        onFarmHarvested = null;
    }
    stopFarmCheckLoop();
    stopFriendCheckLoop();
    cleanup('停止账号');
    await stopIdleEntertainmentScheduler();
    cleanupTaskSystem();
    workerScheduler.clearAll();
    cleanup();
    const ws = getWs();
    if (ws)
        ws.close();
    exitWorker(0);
}
function onKickout(payload) {
    const reason = payload && payload.reason ? payload.reason : '未知';
    const summary = payload && payload.connection_summary ? payload.connection_summary : getConnectionDiagnostics();
    log('系统', `检测到踢下线，准备自动停止账号。原因: ${reason}`, {
        module: 'network',
        event: 'kickout',
        result: 'stop',
        connection_summary: summary,
    });
    sendToMaster({ type: 'account_kicked', reason, connection_summary: summary });
    workerScheduler.setTimeoutTask('kickout_stop', 200, () => {
        stopBot().catch(() => exitWorker(0));
    });
}
// 所有会修改游戏或账号运行状态的面板操作与自动任务共享账号队列。
async function handleApiCall(msg) {
    const method = String(msg?.method || '');
    if (!isQueuedAccountMutation(method)) {
        const response = await executeApiCall(msg);
        sendToMaster({ type: 'api_response', id: msg.id, ...response });
        return;
    }
    const requireSession = requiresLiveAccountSession(method);
    if (requireSession && (!isRunning || !loginReady || !isConnected())) {
        sendToMaster({ type: 'api_response', id: msg.id, error: '账号当前未就绪，操作未执行' });
        return;
    }
    const runtime = accountRuntime;
    if (!runtime?.running) {
        if (requireSession) {
            sendToMaster({ type: 'api_response', id: msg.id, error: '账号任务队列尚未就绪，操作未执行' });
            return;
        }
        const response = await executeApiCall(msg);
        sendToMaster({ type: 'api_response', id: msg.id, ...response });
        return;
    }
    const sessionGeneration = loginInitializationGeneration;
    try {
        const response = await runtime.commands.enqueue({
            lane: 'automation',
            key: `manual-api:${method}`,
            dedupeKey: createApiOperationKey(method, msg.args, runtime.accountId, sessionGeneration),
            label: `手动操作：${method}`,
            priority: 950,
            reason: 'manual-api',
            group: 'manual-api',
            deadlineAt: Date.now() + 4 * 60 * 1000,
            meta: { method, accountId: runtime.accountId, sessionGeneration },
            execute: async ({ signal }) => {
                if (signal.aborted)
                    throw new Error('操作已取消，尚未执行');
                if (requireSession && (sessionGeneration !== loginInitializationGeneration
                    || !isRunning || !loginReady || !isConnected())) {
                    throw new Error('账号会话已变化，排队中的操作未执行');
                }
                return executeApiCall(msg);
            },
        });
        sendToMaster({ type: 'api_response', id: msg.id, ...response });
    }
    catch (error) {
        sendToMaster({
            type: 'api_response',
            id: msg.id,
            error: String(error?.message || error || '操作未执行'),
        });
    }
}
// 处理 Admin 面板 API 的实际业务分发。
async function executeApiCall(msg) {
    // Protect whole farm mutations and friend visits. Ordinary page reads keep
    // their existing concurrency and wait only while the scene gate is closed.
    const method = String(msg?.method);
    if (method !== 'operateRanch' && (isQueuedAccountMutation(method)
        || ['getFriendLands', 'getFriendDogInfo', 'fetchFriendsDogInfo', 'getFriendInteractionItems'].includes(method))) {
        return runExclusiveAutomationTask('farm-panel', () => executeApiCallUnlocked(msg));
    }
    return executeApiCallUnlocked(msg);
}
async function executeApiCallUnlocked(msg) {
    const { id, method, args } = msg;
    let result = null;
    let error = null;
    let errorDetails = null;
    try {
        switch (method) {
            case 'getRanchState':
                result = await ranch.getRanchState(args[0], args[1], args[2] ?? undefined);
                break;
            case 'prepareRanchAction':
                result = await ranch.prepareRanchAction(...args);
                break;
            case 'operateRanch':
                result = await ranch.operateRanch(...args);
                if (result?.status === 'confirmed')
                    log('牧场', result.notice || '牧场操作已完成', { module: 'ranch', event: '手动操作', result: 'ok' });
                break;
            case 'getLands':
                result = await getLandsDetail();
                break;
            case 'getFriends':
                result = args[1] === true
                    ? await require('../services/friend').getFriendsListDetailed(args[0] === true)
                    : await getFriendsList(args[0] === true);
                break;
            case 'getFriendRegistry':
                result = require('../services/friend').getFriendRegistrySnapshot();
                break;
            case 'clearFriendsCache':
                require('../services/friend').clearFriendsListCache();
                result = { ok: true };
                break;
            case 'importFriendRecords':
                result = await require('../services/friend').importFriendRecords(args[0]);
                break;
            case 'syncFriendsByOpenIds':
                result = await require('../services/friend').syncFriendsByOpenIds(args[0], args[1] || {});
                break;
            case 'getInteractRecords':
                result = await getInteractRecords();
                break;
            case 'getFriendLands':
                result = await getFriendLandsDetail(args[0] ?? undefined);
                break;
            case 'doFriendOp':
                result = await doFriendOperation(args[0], args[1]);
                break;
            case 'getFriendInteractionItems':
                result = await require('../services/friend-interaction-items').getFriendInteractionItems();
                break;
            case 'getSelfInteractionItems':
                result = await require('../services/friend-interaction-items').getSelfInteractionItems();
                break;
            case 'useFriendInteractionItemBatch':
                result = await require('../services/friend-interaction-items').useFriendInteractionItemBatch(args[0], args[1], args[2]);
                break;
            case 'useSelfInteractionItemBatch':
                result = await require('../services/friend-interaction-items').useSelfInteractionItemBatch(args[0], args[1]);
                break;
            case 'useFriendFarmInteractionItem':
                result = await require('../services/friend-interaction-items').useFriendFarmInteractionItem(args[0], args[1]);
                break;
            case 'getFriendApplications': {
                const { sendMsgAsync: _faSend } = require('../utils/network');
                const body = Buffer.from([0x08, 0x02, 0x20, 0x92, 0x01, 0x28, 0x92, 0x01]);
                const { body: faBody } = await _faSend('gamepb.friendpb.FriendService', 'GetApplications', body, 15000);
                // 手动解析响应（同 xm1）
                const entries = [];
                let ei = 0;
                while (ei < faBody.length) {
                    const etag = faBody[ei];
                    ei++;
                    const efn = etag >> 3;
                    const ewt = etag & 0x7;
                    if (efn === 1 && ewt === 2) {
                        let el = 0;
                        let es = 0;
                        while (true) {
                            const b = faBody[ei];
                            el |= (b & 0x7F) << es;
                            es += 7;
                            ei++;
                            if (!(b & 0x80))
                                break;
                        }
                        const eBuf = faBody.slice(ei, ei + el);
                        ei += el;
                        const entry = {};
                        let ni = 0;
                        while (ni < eBuf.length) {
                            const nt = eBuf[ni];
                            ni++;
                            const nfn = nt >> 3;
                            const nwt = nt & 0x7;
                            if (nfn === 1 && nwt === 0) {
                                let v = 0;
                                let vs = 0;
                                while (true) {
                                    const b = eBuf[ni];
                                    v |= (b & 0x7F) << vs;
                                    vs += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                entry.gid = v;
                            }
                            else if (nfn === 2 && nwt === 0) {
                                let v = 0;
                                let vs = 0;
                                while (true) {
                                    const b = eBuf[ni];
                                    v |= (b & 0x7F) << vs;
                                    vs += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                entry.time_at = v;
                            }
                            else if (nfn === 3 && nwt === 2) {
                                let nl = 0;
                                let ns = 0;
                                while (true) {
                                    const b = eBuf[ni];
                                    nl |= (b & 0x7F) << ns;
                                    ns += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                entry.open_id = eBuf.slice(ni, ni + nl).toString('utf-8');
                                ni += nl;
                            }
                            else if (nfn === 4 && nwt === 2) {
                                let nl = 0;
                                let ns = 0;
                                while (true) {
                                    const b = eBuf[ni];
                                    nl |= (b & 0x7F) << ns;
                                    ns += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                entry.nick = eBuf.slice(ni, ni + nl).toString('utf-8');
                                ni += nl;
                            }
                            else if (nfn === 5 && nwt === 2) {
                                let nl = 0;
                                let ns = 0;
                                while (true) {
                                    const b = eBuf[ni];
                                    nl |= (b & 0x7F) << ns;
                                    ns += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                entry.avatar = eBuf.slice(ni, ni + nl).toString('utf-8');
                                ni += nl;
                            }
                            else if (nfn === 6 && nwt === 0) {
                                let v = 0;
                                let vs = 0;
                                while (true) {
                                    const b = eBuf[ni];
                                    v |= (b & 0x7F) << vs;
                                    vs += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                entry.level = v;
                            }
                            else if (nwt === 0) {
                                while (true) {
                                    const b = eBuf[ni];
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                            }
                            else if (nwt === 2) {
                                let nl = 0;
                                let ns = 0;
                                while (true) {
                                    const b = eBuf[ni];
                                    nl |= (b & 0x7F) << ns;
                                    ns += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                ni += nl;
                            }
                            else
                                ni++;
                        }
                        if (entry.nick)
                            entries.push(entry);
                    }
                    else if (ewt === 2) {
                        let el = 0;
                        let es = 0;
                        while (true) {
                            const b = faBody[ei];
                            el |= (b & 0x7F) << es;
                            es += 7;
                            ei++;
                            if (!(b & 0x80))
                                break;
                        }
                        ei += el;
                    }
                    else if (ewt === 0) {
                        while (true) {
                            const b = faBody[ei];
                            ei++;
                            if (!(b & 0x80))
                                break;
                        }
                    }
                    else
                        ei++;
                }
                result = { ok: true, data: { entries, total: entries.length } };
                break;
            }
            case 'agreeFriendApplication': {
                const gid = Number(args[0]);
                if (!gid) {
                    result = { ok: false, error: '缺少GID' };
                    break;
                }
                try {
                    const { acceptFriends: _af, clearFriendsListCache: _clearCache } = require('../services/friend');
                    const reply = await _af([gid]);
                    _clearCache();
                    result = { ok: true, data: reply };
                }
                catch (e) {
                    result = { ok: false, error: e.message || '同意失败' };
                }
                break;
            }
            case 'rejectFriendApplication': {
                const gid = Number(args[0]);
                if (!gid) {
                    result = { ok: false, error: '缺少GID' };
                    break;
                }
                try {
                    const { types: _rrTypes } = require('../utils/proto');
                    const { toLong } = require('../utils/utils');
                    const { sendMsgAsync: _rrSend } = require('../utils/network');
                    const methods = ['RefuseFriends', 'RejectFriends', 'DeleteFriends'];
                    let lastErr = '';
                    for (const method of methods) {
                        try {
                            const rBody = _rrTypes.AcceptFriendsRequest.encode(_rrTypes.AcceptFriendsRequest.create({
                                friend_gids: [toLong(gid)],
                            })).finish();
                            const { body: rrBody } = await _rrSend('gamepb.friendpb.FriendService', method, rBody, 10000);
                            result = { ok: true, data: { method, hex: rrBody.toString('hex') } };
                            lastErr = '';
                            break;
                        }
                        catch (e) {
                            lastErr = e.message;
                        }
                    }
                    if (lastErr)
                        result = { ok: false, error: lastErr };
                }
                catch (e) {
                    result = { ok: false, error: e.message || '拒绝失败' };
                }
                break;
            }
            case 'getSeeds':
                result = await getAvailableSeeds();
                break;
            case 'getBag':
                result = await require('../services/warehouse').getBagDetail();
                break;
            case 'getBagSeeds':
                // 设置页每次打开都读取实时背包，避免 30 秒缓存漏掉刚获得的活动种子。
                result = await require('../services/warehouse').getBagSeeds(true);
                break;
            case 'useItem': {
                const { useItem: _useItem } = require('../services/warehouse');
                const itemId = Number(args[0]) || 0;
                const count = Math.max(1, Number(args[1]) || 1);
                result = await _useItem(itemId, count, []);
                break;
            }
            case 'sellItems': {
                const { sellItems: _sell } = require('../services/warehouse');
                const sellList = Array.isArray(args[0]) ? args[0] : [];
                const sellResult = await _sell(sellList.map(it => ({ id: it.id, count: it.count, uid: it.uid || 0 })));
                // 统计出售金币
                try {
                    let goldEarned = 0;
                    const getItems = sellResult && sellResult.get_items;
                    if (Array.isArray(getItems)) {
                        for (const r of getItems) {
                            if (Number(r.id) === 1001)
                                goldEarned += Number(r.count || 0);
                        }
                    }
                    if (goldEarned > 0) {
                        const { recordSellGold, recordOperation } = require('../services/stats');
                        recordOperation('sell', 1);
                        recordSellGold(goldEarned);
                    }
                }
                catch (_) { }
                result = sellResult;
                break;
            }
            case 'setAutomation': {
                const payload = args && args[0] ? args[0] : {};
                applyRuntimeConfig({ automation: { [payload.key]: payload.value } }, true);
                result = getAutomation();
                break;
            }
            case 'doFarmOp':
                result = await runFarmOperation(args[0], args[1]); // opType, landIds
                break;
            case 'buyFertilizer': {
                const fertilizerType = args[0] || 'organic';
                const fertilizerCount = Number(args[1]) || 0;
                result = await autoBuyFertilizer(true, fertilizerType, fertilizerCount);
                break;
            }
            case 'checkAndBuyFertilizer': {
                const options = args[0] || {};
                result = await checkAndBuyFertilizerBoth(options);
                break;
            }
            case 'getAnalytics': {
                const { getPlantRankings } = require('../services/analytics');
                result = getPlantRankings(args[0]); // sortBy
                break;
            }
            case 'getBulletinList': {
                const { getBulletinList } = require('../services/bulletin');
                result = await getBulletinList(args[0], args[1]);
                break;
            }
            case 'getBulletinDetail': {
                const { getBulletinDetail } = require('../services/bulletin');
                result = await getBulletinDetail(args[0]);
                break;
            }
            case 'getMsgBoardProfile': {
                const { getMsgBoardProfile } = require('../services/msgboard');
                result = await getMsgBoardProfile(args[0] || getUserState().gid);
                break;
            }
            case 'postMsgBoardMessage': {
                const { postMsgBoardMessage } = require('../services/msgboard');
                result = await postMsgBoardMessage(args[0], args[1] || getUserState().gid);
                break;
            }
            case 'setMsgBoardProfile': {
                const { setMsgBoardProfile } = require('../services/msgboard');
                result = await setMsgBoardProfile(args[0], args[1] || getUserState().gid);
                break;
            }
            case 'postMsgBoardReply': {
                const { postMsgBoardReply } = require('../services/msgboard');
                result = await postMsgBoardReply(args[0], args[1], args[2], args[3] || getUserState().gid);
                break;
            }
            case 'getDailyGiftOverview':
                result = await getDailyGiftOverview();
                break;
            case 'getSchedulers':
                result = {
                    version: 4,
                    accountRuntime: accountRuntime ? accountRuntime.snapshot() : null,
                    protocol: getProtocolGatewaySnapshot(),
                    infrastructure: getSchedulerRegistrySnapshot(),
                };
                break;
            case 'getCareerInfo':
                try {
                    const career = await getCareerInfo(getUserState().gid);
                    result = { ok: true, ...career };
                }
                catch (e) {
                    result = { ok: false, error: e.message };
                }
                break;
            case 'getAvatarFrames': {
                const { sendMsgAsync: _sendMsg } = require('../utils/network');
                try {
                    const { types: avatarTypes } = require('../utils/proto');
                    const replies = [];
                    // type=1 头像框、type=2 铭牌；空请求只会返回默认类型，无法识别铭牌。
                    for (const appearanceType of [1, 2]) {
                        try {
                            const requestBody = avatarTypes.AvatarFramesOwnedRequest.encode(avatarTypes.AvatarFramesOwnedRequest.create({ type: appearanceType })).finish();
                            replies.push(await _sendMsg('gamepb.avatarframepb.AvatarFrameService', 'AvatarFramesOwned', requestBody));
                        }
                        catch (_) { }
                    }
                    if (!replies.length)
                        throw new Error('头像框/铭牌拥有列表获取失败');
                    const ownedIds = [];
                    const frameCountMap = {};
                    const addOwnedAppearance = (rawId, rawCount = 1) => {
                        const id = toNum(rawId);
                        if (id <= 0)
                            return;
                        const count = Math.max(1, toNum(rawCount) || 0);
                        if (!ownedIds.includes(id))
                            ownedIds.push(id);
                        frameCountMap[id] = Math.max(frameCountMap[id] || 0, count);
                    };
                    // 优先使用生成的 protobuf 解码，兼容字段顺序和 int64 返回类型变化。
                    for (const reply of replies) {
                        try {
                            const decoded = avatarTypes.AvatarFramesOwnedReply.decode(reply.body);
                            for (const frame of (decoded.frames || [])) {
                                addOwnedAppearance(frame.frame_cfg_id, frame.count);
                            }
                        }
                        catch (_) { }
                    }
                    // 兼容部分旧服返回的裸 repeated message（没有可直接解码的外层结构）。
                    for (const reply of replies) {
                        const buf = reply.body;
                        let pos = 0;
                        while (pos < buf.length) {
                            const tag = buf[pos];
                            if ((tag & 0x07) !== 2)
                                break;
                            pos++;
                            let len = 0;
                            let shift = 0;
                            while (pos < buf.length) {
                                const b = buf[pos++];
                                len |= (b & 0x7F) << shift;
                                if (!(b & 0x80))
                                    break;
                                shift += 7;
                            }
                            const end = pos + len;
                            let fid = 0;
                            let cnt = 1;
                            while (pos < end) {
                                const ftag = buf[pos++];
                                const fnum = ftag >>> 3;
                                let val = 0;
                                let vshift = 0;
                                while (pos < end) {
                                    const b = buf[pos++];
                                    val |= (b & 0x7F) << vshift;
                                    if (!(b & 0x80))
                                        break;
                                    vshift += 7;
                                }
                                if (fnum === 1)
                                    fid = val;
                                else if (fnum === 4)
                                    cnt = val;
                            }
                            if (fid)
                                addOwnedAppearance(fid, cnt);
                            pos = end;
                        }
                    }
                    // 铭牌有些版本会作为背包物品返回，而不是出现在 AvatarFramesOwned。
                    // 合并背包中的 401xxx 铭牌，避免已拥有/已佩戴的铭牌显示为未拥有。
                    try {
                        const bagReply = await getBag();
                        const bagItems = getBagItems(bagReply);
                        for (const bagItem of bagItems || []) {
                            const itemId = toNum(bagItem?.id);
                            const count = toNum(bagItem?.count);
                            if (itemId >= 401000 && itemId < 402000)
                                addOwnedAppearance(itemId, count);
                        }
                        // 某些版本会把 Item 放在额外嵌套字段中，递归寻找明确的 ID 字段。
                        const visited = new Set();
                        const scanBag = (value) => {
                            if (!value || typeof value !== 'object' || visited.has(value))
                                return;
                            visited.add(value);
                            if (Array.isArray(value)) {
                                for (const item of value)
                                    scanBag(item);
                                return;
                            }
                            for (const [key, nested] of Object.entries(value)) {
                                if (['id', 'item_id', 'itemId', 'frame_cfg_id', 'target_id'].includes(key)) {
                                    const candidate = toNum(nested);
                                    if (candidate >= 401000 && candidate < 402000) {
                                        addOwnedAppearance(candidate, value.count);
                                    }
                                }
                                if (nested && typeof nested === 'object')
                                    scanBag(nested);
                            }
                        };
                        scanBag(bagReply);
                    }
                    catch (_) { }
                    let itemInfo = [];
                    let frameMap = {};
                    try {
                        itemInfo = require('../gameConfig/ItemInfo.json');
                    }
                    catch (_) { }
                    try {
                        frameMap = require('../gameConfig/avatarFrameMap.json');
                    }
                    catch (_) { }
                    const allFrames = [];
                    const allNameplates = [];
                    // 确保 frameMap 中包含新映射的帧
                    if (!frameMap['2151'])
                        frameMap['2151'] = 2102;
                    if (!frameMap['2152'])
                        frameMap['2152'] = 2101;
                    if (!frameMap['2153'])
                        frameMap['2153'] = 2103;
                    if (!frameMap['2154'])
                        frameMap['2154'] = 2104;
                    // 服务器有些版本返回物品 ID（例如 2103），有些版本返回头像框配置 ID（例如 2153）。
                    // 建立双向别名，避免同一个已拥有头像框因 ID 口径不同被显示为未拥有。
                    const ownedSet = new Set(ownedIds.map(String));
                    for (const [frameId, itemId] of Object.entries(frameMap)) {
                        const frameKey = String(frameId);
                        const itemKey = String(itemId);
                        if (ownedSet.has(itemKey)) {
                            ownedSet.add(frameKey);
                            frameCountMap[frameKey] = Math.max(frameCountMap[frameKey] || 0, frameCountMap[itemKey] || 1);
                        }
                        else if (ownedSet.has(frameKey)) {
                            ownedSet.add(itemKey);
                            frameCountMap[itemKey] = Math.max(frameCountMap[itemKey] || 0, frameCountMap[frameKey] || 1);
                        }
                    }
                    const duanwuFrameAliases = ['103', '2103', '2153'];
                    const ownedDuanwuAlias = duanwuFrameAliases.find(id => ownedSet.has(id));
                    if (ownedDuanwuAlias) {
                        const aliasCount = Math.max(1, frameCountMap[ownedDuanwuAlias] || 0);
                        for (const aliasId of duanwuFrameAliases) {
                            ownedSet.add(aliasId);
                            frameCountMap[aliasId] = Math.max(frameCountMap[aliasId] || 0, aliasCount);
                        }
                    }
                    const secondDuanwuAliases = ['104', '2104', '2154'];
                    const ownedSecondDuanwuAlias = secondDuanwuAliases.find(id => ownedSet.has(id));
                    if (ownedSecondDuanwuAlias) {
                        const aliasCount = Math.max(1, frameCountMap[ownedSecondDuanwuAlias] || 0);
                        for (const aliasId of secondDuanwuAliases) {
                            ownedSet.add(aliasId);
                            frameCountMap[aliasId] = Math.max(frameCountMap[aliasId] || 0, aliasCount);
                        }
                    }
                    // 头像框名称/说明覆写（ItemInfo.json 中的占位名替换为实际游戏名称）
                    const frameMeta = {
                        2151: { name: '枕水听荷头像框', desc: '荷风游记系列活动获取，使用后获得头像框。' },
                        2152: { name: '绿荫闲庭头像框', desc: '荷风游记系列活动获取，使用后获得头像框。' },
                        2153: { name: '甜粽子头像框', desc: '粽香大比拼活动获取。', image: '/game-config/seed_images_named/seed_images/2153.png' },
                        2154: { name: '咸粽子头像框', desc: '粽香大比拼活动获取。', image: '/game-config/seed_images_named/seed_images/2154.png' },
                    };
                    // 头像框图片映射（item_id -> image path）
                    const frameImageMap = {
                        2101: '/game-config/seed_images_named/seed_images/2101.png',
                        2102: '/game-config/seed_images_named/seed_images/2102.png',
                        2103: '/game-config/seed_images_named/seed_images/2103.png',
                        2110: '/game-config/seed_images_named/seed_images/2110.png',
                        2120: '/game-config/seed_images_named/seed_images/2120.png',
                        2130: '/game-config/seed_images_named/seed_images/2130.png',
                        2131: '/game-config/seed_images_named/seed_images/2131.png',
                        2140: '/game-config/seed_images_named/seed_images/2140.png',
                        2141: '/game-config/seed_images_named/seed_images/2141.png',
                        2150: '/game-config/seed_images_named/seed_images/2150.png',
                        2157: '/game-config/seed_images_named/seed_images/2157.png',
                    };
                    const frameImageDir = getResourcePath('gameConfig', 'seed_images_named', 'seed_images');
                    for (const item of itemInfo) {
                        if (isNameplateItem(item)) {
                            const nameplateId = Number(item.id) || 0;
                            const owned = ownedSet.has(String(nameplateId));
                            allNameplates.push({
                                id: nameplateId,
                                itemId: nameplateId,
                                frameId: nameplateId,
                                name: item.name || '',
                                desc: item.desc || '',
                                image: resolveNameplateImage(item, frameImageDir),
                                owned,
                                count: owned ? (frameCountMap[nameplateId] || 1) : 0,
                                equipped: false,
                            });
                            continue;
                        }
                        if (!isAvatarFrameItem(item))
                            continue;
                        const frameId = getAvatarFrameId(item, frameMap);
                        if (!frameId)
                            continue;
                        const owned = ownedSet.has(String(frameId));
                        const meta = frameMeta[frameId] || {};
                        const image = resolveAvatarFrameImage(item, frameImageDir, meta.image || frameImageMap[item.id] || '');
                        allFrames.push({
                            id: item.id,
                            itemId: item.id,
                            frameId,
                            name: meta.name || item.name || '',
                            desc: meta.desc || item.desc || '',
                            image,
                            owned,
                            count: owned ? (frameCountMap[frameId] || 1) : 0,
                            equipped: false,
                        });
                    }
                    // 添加没有item条目的特殊头像框
                    for (const [fid, meta] of Object.entries(frameMeta)) {
                        const frameId = Number(fid);
                        if (!allFrames.find(f => f.frameId === frameId)) {
                            const owned = ownedSet.has(String(frameId));
                            allFrames.push({
                                id: meta.id || frameId,
                                itemId: meta.itemId || frameId,
                                frameId,
                                name: meta.name || '',
                                desc: meta.desc || '',
                                image: meta.image || '',
                                owned,
                                count: owned ? (frameCountMap[frameId] || 1) : 0,
                                equipped: false,
                            });
                        }
                    }
                    // 确保 101（默认框）在 owned 列表中
                    if (ownedIds.length > 0 && !ownedIds.includes(101)) {
                        ownedIds.unshift(101);
                    }
                    // 确定当前装备的头像框和铭牌
                    // 优先从服务端推送获取（Login/BasicNotify）
                    try {
                        const appearanceState = require('../utils/network').getUserState();
                        const serverFrame = appearanceState.equippedFrameId || 0;
                        const serverNameplate = appearanceState.equippedNameplateId || 0;
                        if (serverFrame)
                            _equippedFrameId = serverFrame;
                        if (serverNameplate)
                            _equippedNameplateId = serverNameplate;
                    }
                    catch (_) { }
                    // 如果都没有，选 count 最高的
                    if (!_equippedFrameId) {
                        let bestFrame = null;
                        let bestCount = 0;
                        for (const f of allFrames) {
                            if (f.frameId !== 101 && f.owned && f.count > bestCount) {
                                bestCount = f.count;
                                bestFrame = f.frameId;
                            }
                        }
                        if (bestFrame)
                            _equippedFrameId = bestFrame;
                    }
                    const eqFrameId = _equippedFrameId || null;
                    for (const f of allFrames) {
                        if (eqFrameId && f.frameId === eqFrameId) {
                            f.equipped = true;
                            f.owned = true;
                            f.count = Math.max(1, f.count || 0);
                        }
                    }
                    const eqNameplateId = _equippedNameplateId || null;
                    for (const nameplate of allNameplates) {
                        if (eqNameplateId && nameplate.frameId === eqNameplateId) {
                            nameplate.equipped = true;
                            // 当前已佩戴即代表账号已经拥有，兼容服务端拥有列表缺失的情况。
                            nameplate.owned = true;
                            nameplate.count = Math.max(1, nameplate.count || 0);
                        }
                    }
                    result = {
                        frames: allFrames,
                        nameplates: allNameplates,
                        owned: ownedIds,
                        equippedFrameId: eqFrameId,
                        equippedNameplateId: eqNameplateId,
                    };
                }
                catch (e) {
                    result = { error: e.message, frames: [], nameplates: [], owned: [] };
                }
                break;
            }
            case 'equipAvatarFrame': {
                const { sendMsgAsync } = require('../utils/network');
                const { types: _t } = require('../utils/proto');
                try {
                    const fid = Number(args[0]) || 0;
                    const body = _t.UpdateEquipReq.encode(_t.UpdateEquipReq.create({
                        from_frame_cfg_id: _equippedFrameId || 101,
                        to_frame_cfg_id: fid,
                    })).finish();
                    await sendMsgAsync('gamepb.avatarframepb.AvatarFrameService', 'UpdateEquip', body);
                    _equippedFrameId = fid;
                    // 同步到 network userState
                    try {
                        require('../utils/network').getUserState().equippedFrameId = fid;
                    }
                    catch (_) { }
                    result = { ok: true, equippedFrameId: fid };
                }
                catch (e) {
                    result = { ok: false, error: e.message || String(e) };
                }
                break;
            }
            case 'equipNameplate': {
                const { sendMsgAsync } = require('../utils/network');
                const { types: _t } = require('../utils/proto');
                try {
                    const nameplateId = Number(args[0]) || 0;
                    if (nameplateId < 401000 || nameplateId >= 402000) {
                        throw new Error('无效的铭牌ID');
                    }
                    const body = _t.NameplateEquipRequest.encode(_t.NameplateEquipRequest.create({
                        frame_cfg_id: nameplateId,
                    })).finish();
                    await sendMsgAsync('gamepb.avatarframepb.AvatarFrameService', 'Equip', body);
                    _equippedNameplateId = nameplateId;
                    try {
                        require('../utils/network').getUserState().equippedNameplateId = nameplateId;
                    }
                    catch (_) { }
                    result = { ok: true, equippedNameplateId: nameplateId };
                }
                catch (e) {
                    result = { ok: false, error: e.message || String(e) };
                }
                break;
            }
            case 'unequipNameplate': {
                const { sendMsgAsync } = require('../utils/network');
                const { types: _t } = require('../utils/proto');
                try {
                    const nameplateId = Number(args[0]) || _equippedNameplateId || 0;
                    if (nameplateId < 401000 || nameplateId >= 402000) {
                        throw new Error('无效的铭牌ID');
                    }
                    const body = _t.NameplateEquipRequest.encode(_t.NameplateEquipRequest.create({
                        frame_cfg_id: nameplateId,
                    })).finish();
                    await sendMsgAsync('gamepb.avatarframepb.AvatarFrameService', 'Unequip', body);
                    _equippedNameplateId = 0;
                    try {
                        require('../utils/network').getUserState().equippedNameplateId = 0;
                    }
                    catch (_) { }
                    result = { ok: true, equippedNameplateId: 0 };
                }
                catch (e) {
                    result = { ok: false, error: e.message || String(e) };
                }
                break;
            }
            case 'unequipAvatarFrame': {
                const { sendMsgAsync: _su } = require('../utils/network');
                const { types: _t } = require('../utils/proto');
                try {
                    const fid = Number(args[0]) || 0;
                    const req = _t.UnequipRequest.create({
                        frame: _t.AvatarFrameOwned.create({ frame_cfg_id: fid })
                    });
                    const body = _t.UnequipRequest.encode(req).finish();
                    await _su('gamepb.avatarframepb.AvatarFrameService', 'Unequip', body);
                    _equippedFrameId = 0;
                    try {
                        require('../utils/network').getUserState().equippedFrameId = 0;
                    }
                    catch (_) { }
                    result = { ok: true };
                }
                catch (e) {
                    result = { ok: false, error: e.message };
                }
                break;
            }
            case 'getOwnedSkins': {
                const { types: _t } = require('../utils/proto');
                const { sendMsgAsync: _sm } = require('../utils/network');
                let ownedIds = [];
                let equipped = [];
                let ownedLoaded = false;
                let equippedLoaded = false;
                try {
                    const { parseOwnedSkinSnapshot } = require('../services/skin');
                    const ownedReply = _t.SkinsOwnedReply.decode((await _sm('gamepb.skinpb.SkinService', 'SkinsOwned', _t.SkinsOwnedRequest.encode({}).finish(), 15000)).body);
                    const snapshot = parseOwnedSkinSnapshot(ownedReply.pairs);
                    ownedIds = snapshot.ownedIds;
                    ownedLoaded = snapshot.loaded;
                }
                catch (e) {
                    console.error('[装扮] 获取已拥有装扮失败:', e.message);
                }
                try {
                    const eqReply = _t.SkinsEquippedReply.decode((await _sm('gamepb.skinpb.SkinService', 'SkinsEquipped', _t.SkinsEquippedRequest.encode({}).finish(), 10000)).body);
                    equipped = (eqReply.pairs || []).map(p => {
                        const skinId = Number(p.id);
                        return { slot: Math.floor(skinId / 1000) % 10, skinId };
                    });
                    equippedLoaded = true;
                }
                catch (e) { }
                result = { ownedIds, equipped, ownedLoaded, equippedLoaded };
                break;
            }
            case 'equipSkin': {
                const { equipSkin } = require('../services/skin');
                result = await equipSkin(process.env.FARM_ACCOUNT_ID || '', args[0], args[1]);
                break;
            }
            case 'getFriendDogInfo': {
                const { getFriendDogInfo } = require('../services/friend');
                result = await getFriendDogInfo(args[0]);
                break;
            }
            case 'fetchFriendsDogInfo': {
                const wasRunning = !!(accountRuntime && accountRuntime.running);
                if (wasRunning) {
                    stopV4Runtime();
                    stopFriendCheckLoop();
                    stopFarmCheckLoop();
                }
                try {
                    const { fetchFriendsDogInfo } = require('../services/friend');
                    // 管理页手动按钮始终忽略旧缓存并重新检查全部好友。
                    result = await fetchFriendsDogInfo({ forceAll: true, source: 'manual' });
                }
                finally {
                    if (wasRunning) {
                        startFarmCheckLoop({ externalScheduler: true });
                        startFriendCheckLoop({ externalScheduler: true });
                        startV4Runtime();
                    }
                }
                break;
            }
            case 'getIllustratedList': {
                const { getIllustratedList } = require('../services/illustrated');
                result = await getIllustratedList(args[0], args[1], args[2]);
                break;
            }
            case 'getCollectionsSnapshot': {
                const { getCollectionsSnapshot } = require('../services/collections');
                result = { ok: true, data: await getCollectionsSnapshot() };
                break;
            }
            case 'operateCollections': {
                const { operateCollections } = require('../services/collections');
                result = await operateCollections(args[0], args[1] || {});
                break;
            }
            case 'lockItems': {
                const { lockItems } = require('../services/warehouse');
                const reply = await lockItems(Array.isArray(args[0]) ? args[0] : []);
                result = { ok: true, data: reply };
                break;
            }
            case 'unlockItems': {
                const { unlockItems } = require('../services/warehouse');
                const reply = await unlockItems(Array.isArray(args[0]) ? args[0] : []);
                result = { ok: true, data: reply };
                break;
            }
            case 'buyIllustratedSeed': {
                const { buyShopGoods } = require('../services/shop');
                result = await buyShopGoods(args[0], 1);
                break;
            }
            case 'buyAllIllustratedSeeds': {
                const { buyAllIllustratedSeeds } = require('../services/illustrated');
                result = await buyAllIllustratedSeeds(args[0]);
                break;
            }
            case 'claimIllustratedRewards': {
                const { claimIllustratedRewards } = require('../services/illustrated');
                result = await claimIllustratedRewards();
                break;
            }
            case 'getDogInfo': {
                // Use one normalized snapshot for the API. It keeps the
                // legacy fields consumed by DogView while exposing the full
                // pet state (skills, inventory, rarity and timers).
                const { getPetInfo } = require('../services/pets');
                result = { ok: true, data: await getPetInfo() };
                break;
                /* Legacy inline decoder retained below for reference. */
                const { sendMsgAsync: _dogSend } = require('../utils/network');
                const { parseDogSkillStates, parseDogClaimableGifts } = require('../services/dog-info');
                const { body: dogBody } = await _dogSend('gamepb.dogpb.DogService', 'GetDogInfo', Buffer.alloc(0), 15000);
                const dogList = [];
                const foods = [];
                let deployedId = 0;
                let foodSeconds = 0;
                let protectSeconds = 0;
                let di = 0;
                while (di < dogBody.length) {
                    const dtag = dogBody[di];
                    di++;
                    const dfn = dtag >> 3;
                    const dwt = dtag & 0x7;
                    if (dfn === 1 && dwt === 2) {
                        let dl = 0;
                        let ds = 0;
                        while (true) {
                            const b = dogBody[di];
                            dl |= (b & 0x7F) << ds;
                            ds += 7;
                            di++;
                            if (!(b & 0x80))
                                break;
                        }
                        const dBuf = dogBody.slice(di, di + dl);
                        let ni = 0;
                        let id = 0;
                        let name = '?';
                        let level = 0;
                        let field6 = 0;
                        let hasField7 = false;
                        while (ni < dBuf.length) {
                            const nt = dBuf[ni];
                            ni++;
                            const nfn = nt >> 3;
                            const nwt = nt & 0x7;
                            if (nfn === 1 && nwt === 0) {
                                let v = 0;
                                let vs = 0;
                                while (true) {
                                    const b = dBuf[ni];
                                    v |= (b & 0x7F) << vs;
                                    vs += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                id = v;
                            }
                            else if (nfn === 2 && nwt === 2) {
                                let nl = 0;
                                let ns = 0;
                                while (true) {
                                    const b = dBuf[ni];
                                    nl |= (b & 0x7F) << ns;
                                    ns += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                name = dBuf.slice(ni, ni + nl).toString('utf-8');
                                ni += nl;
                            }
                            else if (nfn === 3 && nwt === 0) {
                                let v = 0;
                                let vs = 0;
                                while (true) {
                                    const b = dBuf[ni];
                                    v |= (b & 0x7F) << vs;
                                    vs += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                level = v;
                            }
                            else if (nfn === 6 && nwt === 0) {
                                let v = 0;
                                let vs = 0;
                                while (true) {
                                    const b = dBuf[ni];
                                    v |= (b & 0x7F) << vs;
                                    vs += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                field6 = v;
                            }
                            else if (nfn === 7 && nwt === 0) {
                                let v = 0;
                                let vs = 0;
                                while (true) {
                                    const b = dBuf[ni];
                                    v |= (b & 0x7F) << vs;
                                    vs += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                hasField7 = v === 1;
                            }
                            else if (nfn === 7) {
                                hasField7 = true;
                                ni++;
                            }
                            else if (nwt === 0) {
                                while (true) {
                                    const b = dBuf[ni];
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                            }
                            else if (nwt === 2) {
                                let nl = 0;
                                let ns = 0;
                                while (true) {
                                    const b = dBuf[ni];
                                    nl |= (b & 0x7F) << ns;
                                    ns += 7;
                                    ni++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                ni += nl;
                            }
                            else
                                ni++;
                        }
                        dogList.push({ id, name, level, field_6: field6, owned: hasField7 ? 1 : 0, activatable: !hasField7 && field6 === 1 });
                        di += dl;
                    }
                    else if (dfn === 2 && dwt === 0) {
                        deployedId = 0;
                        let ds = 0;
                        while (true) {
                            const b = dogBody[di];
                            deployedId |= (b & 0x7F) << ds;
                            ds += 7;
                            di++;
                            if (!(b & 0x80))
                                break;
                        }
                    }
                    else if (dfn === 3 && dwt === 0) {
                        foodSeconds = 0;
                        let ds = 0;
                        while (true) {
                            const b = dogBody[di];
                            foodSeconds |= (b & 0x7F) << ds;
                            ds += 7;
                            di++;
                            if (!(b & 0x80))
                                break;
                        }
                    }
                    else if (dfn === 4 && dwt === 0) {
                        protectSeconds = 0;
                        let ds = 0;
                        while (true) {
                            const b = dogBody[di];
                            protectSeconds |= (b & 0x7F) << ds;
                            ds += 7;
                            di++;
                            if (!(b & 0x80))
                                break;
                        }
                    }
                    else if (dfn === 5 && dwt === 2) {
                        let fl = 0;
                        let fs2 = 0;
                        while (true) {
                            const b = dogBody[di];
                            fl |= (b & 0x7F) << fs2;
                            fs2 += 7;
                            di++;
                            if (!(b & 0x80))
                                break;
                        }
                        const fBuf = dogBody.slice(di, di + fl);
                        let fi = 0;
                        let fid = 0;
                        let fcnt = 0;
                        while (fi < fBuf.length) {
                            const ft = fBuf[fi];
                            fi++;
                            const ffn = ft >> 3;
                            const fwt = ft & 0x7;
                            if (ffn === 1 && fwt === 0) {
                                let v = 0;
                                let vs = 0;
                                while (true) {
                                    const b = fBuf[fi];
                                    v |= (b & 0x7F) << vs;
                                    vs += 7;
                                    fi++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                fid = v;
                            }
                            else if (ffn === 2 && fwt === 0) {
                                let v = 0;
                                let vs = 0;
                                while (true) {
                                    const b = fBuf[fi];
                                    v |= (b & 0x7F) << vs;
                                    vs += 7;
                                    fi++;
                                    if (!(b & 0x80))
                                        break;
                                }
                                fcnt = v;
                            }
                            else if (fwt === 0) {
                                while (true) {
                                    const b = fBuf[fi];
                                    fi++;
                                    if (!(b & 0x80))
                                        break;
                                }
                            }
                            else
                                fi++;
                        }
                        if (fid > 0)
                            foods.push({ id: fid, count: fcnt });
                        di += fl;
                    }
                    else if (dwt === 2) {
                        let dl = 0;
                        let ds = 0;
                        while (true) {
                            const b = dogBody[di];
                            dl |= (b & 0x7F) << ds;
                            ds += 7;
                            di++;
                            if (!(b & 0x80))
                                break;
                        }
                        di += dl;
                    }
                    else if (dwt === 0) {
                        while (true) {
                            const b = dogBody[di];
                            di++;
                            if (!(b & 0x80))
                                break;
                        }
                    }
                    else
                        di++;
                }
                try {
                    const { getBag, getBagItems } = require('../services/warehouse');
                    const bag = await getBag();
                    const cardCounts = new Map();
                    for (const item of getBagItems(bag)) {
                        const itemId = Number(item && item.id) || 0;
                        const count = Number(item && item.count) || 0;
                        if (itemId > 0 && count > 0 && item?.locked !== true && Number(item?.locked) !== 1)
                            cardCounts.set(itemId, (cardCounts.get(itemId) || 0) + count);
                    }
                    for (const dog of dogList)
                        dog.activatable = Number(dog.owned) !== 1 && (Number(dog.field_6) === 1 || (cardCounts.get(Number(dog.id)) || 0) > 0);
                }
                catch (_) { /* 背包读取失败时保留协议字段，激活接口仍会再次校验。 */ }
                try {
                    const itemCfg = require('../gameConfig/ItemInfo.json');
                    for (const d of dogList) {
                        const cfg = itemCfg.find(c => c.id === d.id);
                        if (cfg) {
                            d.desc = cfg.desc || '';
                            d.rarity = cfg.rarity || 0;
                            d.price = cfg.price;
                            d.effectDesc = cfg.effectDesc;
                        }
                    }
                }
                catch (_) { }
                const skillStates = parseDogSkillStates(dogBody);
                const claimableGifts = parseDogClaimableGifts(dogBody);
                result = { ok: true, data: { dogs: dogList, deployedId, foodSeconds, protectSeconds, foods, skillStates, claimableGifts } };
                break;
            }
            case 'deployDog': {
                const { sendMsgAsync: _ddSend } = require('../utils/network');
                const dogId = Number(args[0]) || 0;
                if (dogId <= 0)
                    throw new Error('缺少宠物 ID');
                const { types: _ddTypes } = require('../utils/proto');
                const body = _ddTypes.DeployDogRequest.encode(_ddTypes.DeployDogRequest.create({ dog_id: dogId })).finish();
                const { meta } = await _ddSend('gamepb.dogpb.DogService', 'DeployDog', body, 15000);
                if (Number(meta?.error_code || 0) !== 0)
                    throw new Error(meta?.error_message || '宠物切换失败');
                result = { ok: true };
                break;
            }
            case 'withdrawDog': {
                await require('../utils/network').sendMsgAsync('gamepb.dogpb.DogService', 'WithdrawDog', Buffer.alloc(0), 15000);
                result = { ok: true };
                break;
            }
            case 'addDogFood': {
                const { encodeAddDogFoodRequest, normalizeDogFoodRequest } = require('../services/dog-food');
                const request = normalizeDogFoodRequest(args[0], args[1]);
                if (!request.ok) {
                    result = request;
                    break;
                }
                try {
                    const body = encodeAddDogFoodRequest(request.foodId, request.count);
                    const { meta } = await require('../utils/network').sendMsgAsync('gamepb.dogpb.DogService', 'AddFood', body, 15000);
                    result = { ok: Number(meta.error_code) === 0, error: meta.error_message || '' };
                }
                catch (e) {
                    result = { ok: false, error: e.message };
                }
                break;
            }
            case 'activateDog': {
                const { activateDog: _activateDog } = require('../services/dog');
                result = await _activateDog(args[0]);
                break;
            }
            case 'renameDog': {
                const { setDogCustomName } = require('../services/dog');
                result = await setDogCustomName(args[0], args[1]);
                break;
            }
            case 'equipDogSkin': {
                const { equipDogSkin } = require('../services/dog');
                result = await equipDogSkin(args[0], args[1]);
                break;
            }
            case 'claimDogSkillGifts': {
                try {
                    const { claimSkillGifts } = require('../services/dog');
                    await claimSkillGifts();
                    // Push 通知会自动检测 itemId 101351 变化并记录，这里不重复计数
                    result = { ok: true, data: {} };
                }
                catch (e) {
                    result = { ok: false, error: e.message };
                }
                break;
            }
            case 'getDogProtectLogs': {
                const { sendMsgAsync: _plSend } = require('../utils/network');
                try {
                    const ev = v => { const b = []; while (v > 0x7F) {
                        b.push((v & 0x7F) | 0x80);
                        v >>>= 7;
                    } b.push(v & 0x7F); return b; };
                    const { body: plBody } = await _plSend('gamepb.dogpb.DogService', 'GetProtectLogs', Buffer.from([0x10, ...ev(100)]), 15000);
                    const logs = [];
                    let li = 0;
                    while (li < plBody.length) {
                        const ltag = plBody[li];
                        li++;
                        const lfn = ltag >> 3;
                        const lwt = ltag & 0x7;
                        if (lfn === 1 && lwt === 2) {
                            let ll = 0;
                            let ls = 0;
                            while (true) {
                                const b = plBody[li];
                                ll |= (b & 0x7F) << ls;
                                ls += 7;
                                li++;
                                if (!(b & 0x80))
                                    break;
                            }
                            const entry = {};
                            let ei = 0;
                            const eBuf = plBody.slice(li, li + ll);
                            while (ei < eBuf.length) {
                                const et = eBuf[ei];
                                ei++;
                                const efn = et >> 3;
                                const ewt = et & 0x7;
                                if (efn === 1 && ewt === 0) {
                                    let v = 0;
                                    let vs = 0;
                                    while (true) {
                                        const b = eBuf[ei];
                                        v |= (b & 0x7F) << vs;
                                        vs += 7;
                                        ei++;
                                        if (!(b & 0x80))
                                            break;
                                    }
                                    entry.status = v;
                                }
                                else if (efn === 2 && ewt === 2) {
                                    let nl = 0;
                                    let ns = 0;
                                    while (true) {
                                        const b = eBuf[ei];
                                        nl |= (b & 0x7F) << ns;
                                        ns += 7;
                                        ei++;
                                        if (!(b & 0x80))
                                            break;
                                    }
                                    entry.name = eBuf.slice(ei, ei + nl).toString('utf-8');
                                    ei += nl;
                                }
                                else if (efn === 3 && ewt === 2) {
                                    let nl = 0;
                                    let ns = 0;
                                    while (true) {
                                        const b = eBuf[ei];
                                        nl |= (b & 0x7F) << ns;
                                        ns += 7;
                                        ei++;
                                        if (!(b & 0x80))
                                            break;
                                    }
                                    entry.avatar = eBuf.slice(ei, ei + nl).toString('utf-8');
                                    ei += nl;
                                }
                                else if (efn === 5 && ewt === 0) {
                                    let v = 0;
                                    let vs = 0;
                                    while (true) {
                                        const b = eBuf[ei];
                                        v |= (b & 0x7F) << vs;
                                        vs += 7;
                                        ei++;
                                        if (!(b & 0x80))
                                            break;
                                    }
                                    entry.gold = v;
                                }
                                else if (efn === 6 && ewt === 0) {
                                    let v = 0;
                                    let vs = 0;
                                    while (true) {
                                        const b = eBuf[ei];
                                        v |= (b & 0x7F) << vs;
                                        vs += 7;
                                        ei++;
                                        if (!(b & 0x80))
                                            break;
                                    }
                                    entry.timestamp = v;
                                }
                                else if (efn === 7 && ewt === 0) {
                                    let v = 0;
                                    let vs = 0;
                                    while (true) {
                                        const b = eBuf[ei];
                                        v |= (b & 0x7F) << vs;
                                        vs += 7;
                                        ei++;
                                        if (!(b & 0x80))
                                            break;
                                    }
                                    entry.duration = v;
                                }
                                else {
                                    if (ewt === 0) {
                                        while (true) {
                                            const b = eBuf[ei];
                                            ei++;
                                            if (!(b & 0x80))
                                                break;
                                        }
                                    }
                                    else if (ewt === 2) {
                                        let nl = 0;
                                        let ns = 0;
                                        while (true) {
                                            const b = eBuf[ei];
                                            nl |= (b & 0x7F) << ns;
                                            ns += 7;
                                            ei++;
                                            if (!(b & 0x80))
                                                break;
                                        }
                                        ei += nl;
                                    }
                                    else
                                        ei++;
                                }
                            }
                            if (entry.name)
                                logs.push(entry);
                            li += ll;
                        }
                        else if (lwt === 2) {
                            let dl = 0;
                            let ds = 0;
                            while (true) {
                                const b = plBody[li];
                                dl |= (b & 0x7F) << ds;
                                ds += 7;
                                li++;
                                if (!(b & 0x80))
                                    break;
                            }
                            li += dl;
                        }
                        else if (lwt === 0) {
                            while (true) {
                                const b = plBody[li];
                                li++;
                                if (!(b & 0x80))
                                    break;
                            }
                        }
                        else
                            li++;
                    }
                    result = { ok: true, data: { logs } };
                }
                catch (e) {
                    result = { ok: false, error: e.message };
                }
                break;
            }
            case 'getShopGoods': {
                const { getShopGoods: _shopGoods } = require('../services/shop');
                result = await _shopGoods(args[0]);
                break;
            }
            case 'getDiamondBalance': {
                const { getDiamondBalance: _getDiamondBalance } = require('../services/pay');
                result = { balance: await _getDiamondBalance() };
                break;
            }
            case 'getMonthCardOverview': {
                const { getMonthCardOverview: _getMonthCardOverview } = require('../services/monthcard');
                result = await _getMonthCardOverview();
                break;
            }
            case 'buyShopGoods': {
                const { buyShopGoods: _buyGoods } = require('../services/shop');
                result = await _buyGoods(args[0], args[1]);
                break;
            }
            case 'buyMallGoods': {
                const { buyMallGoods: _buyM } = require('../services/shop');
                result = await _buyM(args[0], args[1], args[2] || null, args[3] || 0);
                break;
            }
            case 'getMysteryShop': {
                const { getActiveMysteryShop } = require('../services/mystery-shop');
                result = await getActiveMysteryShop();
                const autoBuyEnabled = !!getAutomation().mystery_shop_auto_buy;
                const previousAutoBuyResult = String(mysteryShopState.autoBuyResult || '');
                setMysteryShopState({
                    offer: result || null,
                    autoBuyEnabled,
                    autoBuyResult: result?.active && !result?.purchased
                        ? (autoBuyEnabled
                            ? (['error', 'skipped'].includes(previousAutoBuyResult) ? previousAutoBuyResult : 'pending')
                            : 'available')
                        : 'idle',
                    error: ['error', 'skipped'].includes(previousAutoBuyResult) ? mysteryShopState.error : '',
                });
                break;
            }
            case 'buyMysteryShopGoods': {
                const { buyMysteryShopGoods: _buyMystery } = require('../services/mystery-shop');
                result = await _buyMystery(args[0]);
                setMysteryShopState({
                    offer: mysteryShopState.offer
                        ? { ...mysteryShopState.offer, active: false, purchased: true }
                        : null,
                    autoBuyResult: 'manual-success',
                    error: '',
                });
                break;
            }
            case 'abandonMysteryShop': {
                const { abandonMysteryShop: _abandonMystery } = require('../services/mystery-shop');
                result = await _abandonMystery();
                setMysteryShopState({ offer: null, autoBuyResult: 'dismissed', error: '' });
                break;
            }
            case 'getActivityCenterOverview': {
                const { getActivityCenterOverview } = require('../services/activity-center');
                result = await getActivityCenterOverview();
                break;
            }
            case 'getYishuHuanfuActivity':
                result = await require('../services/yishuhuanfu').getYishuHuanfuActivity();
                break;
            case 'queryYishuHuanfuShop':
                result = await require('../services/yishuhuanfu').queryYishuHuanfuShop(args[0] ?? null);
                break;
            case 'scanYishuHuanfuFriendShops':
                result = await require('../services/yishuhuanfu').scanYishuHuanfuFriendShops(args[0] || {});
                break;
            case 'queryYishuHuanfuCatalog':
                result = await require('../services/yishuhuanfu').queryYishuHuanfuCatalog();
                break;
            case 'queryYishuHuanfuRecords':
                result = await require('../services/yishuhuanfu').queryYishuHuanfuRecords();
                break;
            case 'claimYishuHuanfuSeeds':
                result = await require('../services/yishuhuanfu').claimYishuHuanfuSeeds();
                break;
            case 'shareYishuHuanfuShop':
                result = await require('../services/yishuhuanfu').shareYishuHuanfuShop();
                break;
            case 'sellYishuHuanfuSweetPotato':
                result = await require('../services/yishuhuanfu').sellYishuHuanfuSweetPotato(args[0] ?? null, args[1] ?? null);
                break;
            case 'claimYishuHuanfuCommission':
                result = await require('../services/yishuhuanfu').claimYishuHuanfuCommission();
                break;
            case 'exchangeYishuHuanfuGoods':
                result = await require('../services/yishuhuanfu').exchangeYishuHuanfuGoods(args[0], args[1] ?? 1);
                break;
            case 'getAutumnActivity': {
                const { getAutumnActivity } = require('../services/autumn-activities');
                result = await getAutumnActivity(String(args[0] || 'wish'));
                break;
            }
            case 'operateAutumnActivity': {
                const { operateAutumnActivity } = require('../services/autumn-activities');
                result = await operateAutumnActivity(String(args[0] || 'wish'), String(args[1] || ''), args[2] || {});
                break;
            }
            case 'getMugeActivity': {
                result = await require('../services/muge-activity').getMugeActivity();
                break;
            }
            case 'operateMugeActivity': {
                result = await require('../services/muge-activity').operateMugeActivity(args[0], args[1] || {});
                break;
            }
            case 'getPetDiary': {
                result = await require('../services/activity-center').getPetDiary();
                break;
            }
            case 'operatePetDiary': {
                result = await require('../services/activity-center').operatePetDiary(args[0], args[1] || {});
                break;
            }
            case 'getPetDiaryRecords': {
                result = await require('../services/activity-center').getPetDiaryRecords(args[0]);
                break;
            }
            case 'getPetDiaryFriend': {
                result = await require('../services/activity-center').getPetDiaryFriend(args[0]);
                break;
            }
            case 'getZongxiangCompetitionOverview': {
                const { getOverview } = require('../services/zongxiang-competition/service');
                result = await getOverview();
                break;
            }
            case 'selectZongxiangCamp': {
                const { selectCamp } = require('../services/zongxiang-competition/service');
                result = await selectCamp(args[0]);
                break;
            }
            case 'submitZongxiangCheer': {
                const { submitAllCheer } = require('../services/zongxiang-competition/service');
                result = await submitAllCheer(args[0]);
                break;
            }
            case 'claimZongxiangReward': {
                const { claimReward } = require('../services/zongxiang-competition/service');
                result = await claimReward(args[0]);
                break;
            }
            case 'getSeasonActivityOverview': {
                const { getOverview } = require('../services/season-activity/service');
                result = await getOverview();
                break;
            }
            case 'getActivityListOverview': {
                const { getActivityListOverview } = require('../services/season-activity/service');
                result = await getActivityListOverview();
                break;
            }
            case 'getSolarTermsOverview': {
                const { getSolarTermsOverview } = require('../services/season-activity/service');
                result = await getSolarTermsOverview();
                break;
            }
            case 'claimSolarTerm': {
                const { claimSolarTerm } = require('../services/season-activity/service');
                result = await claimSolarTerm(args[0]);
                break;
            }
            case 'getSolarCalendarV2': {
                const { getSolarCalendar } = require('../services/solar-calendar-v2');
                result = await getSolarCalendar();
                break;
            }
            case 'operateSolarCalendarV2': {
                const { operateSolarCalendar } = require('../services/solar-calendar-v2');
                result = await operateSolarCalendar(args[0], args[1] || {});
                break;
            }
            case 'claimSeasonActivityRewards': {
                const { claimSeasonRewards } = require('../services/season-activity/service');
                result = await claimSeasonRewards();
                break;
            }
            case 'claimStargazingRewards': {
                const { claimStargazingRewards } = require('../services/season-activity/service');
                result = await claimStargazingRewards();
                break;
            }
            case 'buyActivityShopGoods': {
                const { buyActivityShopGoods } = require('../services/season-activity/service');
                result = await buyActivityShopGoods(args[0], args[1], args[2]);
                break;
            }
            case 'getQingniangOverview': {
                const { getOverview } = require('../services/qingniang-activity');
                result = await getOverview();
                break;
            }
            case 'claimQingniangDailySeed': {
                const { claimDailySeed } = require('../services/qingniang-activity');
                result = await claimDailySeed();
                break;
            }
            case 'performQingniangBrew': {
                const { performBrew } = require('../services/qingniang-activity');
                result = await performBrew(args[0] || {});
                break;
            }
            case 'sellQingniangBrew': {
                const { sell } = require('../services/qingniang-activity');
                result = await sell(args[0] || {});
                break;
            }
            default:
                error = 'Unknown method';
        }
    }
    catch (e) {
        error = e.message;
        errorDetails = { code: e.code, outcomeUnknown: e.outcomeUnknown === true };
    }
    return { result, error, errorDetails };
}
async function getDailyGiftOverview() {
    const auto = getAutomation() || {};
    const task = getTaskDailyStateLikeApp
        ? await getTaskDailyStateLikeApp()
        : (getTaskClaimDailyState ? getTaskClaimDailyState() : { doneToday: false, lastClaimAt: 0 });
    const growthTask = getGrowthTaskStateLikeApp
        ? await getGrowthTaskStateLikeApp()
        : { doneToday: false, completedCount: 0, totalCount: 0, tasks: [] };
    const email = getEmailDailyState ? getEmailDailyState() : { doneToday: false, lastCheckAt: 0 };
    const free = getFreeGiftDailyState ? getFreeGiftDailyState() : { doneToday: false, lastClaimAt: 0 };
    const share = getShareDailyState ? getShareDailyState() : { doneToday: false, lastClaimAt: 0 };
    const vip = getVipDailyState ? getVipDailyState() : { doneToday: false, lastClaimAt: 0 };
    const month = getMonthCardDailyState ? getMonthCardDailyState() : { doneToday: false, lastClaimAt: 0 };
    return {
        date: getTodayKey(),
        growth: {
            key: 'growth_task',
            label: '成长任务',
            doneToday: !!growthTask.doneToday,
            completedCount: Number(growthTask.completedCount || 0),
            totalCount: Number(growthTask.totalCount || 0),
            tasks: Array.isArray(growthTask.tasks) ? growthTask.tasks : [],
        },
        gifts: [
            {
                key: 'task_claim',
                label: '每日任务',
                enabled: !!auto.task,
                doneToday: !!task.doneToday,
                lastAt: Number(task.lastClaimAt || 0),
                completedCount: Number(task.completedCount || 0),
                totalCount: Number(task.totalCount || 3),
            },
            // 以下功能默认启用，enabled 固定为 true
            { key: 'email_rewards', label: '邮箱奖励', enabled: true, doneToday: !!email.doneToday, lastAt: Number(email.lastCheckAt || 0) },
            { key: 'mall_free_gifts', label: '商城免费礼包', enabled: true, doneToday: !!free.doneToday, lastAt: Number(free.lastClaimAt || 0) },
            { key: 'daily_share', label: '分享礼包', enabled: true, doneToday: !!share.doneToday, lastAt: Number(share.lastClaimAt || 0) },
            {
                key: 'vip_daily_gift',
                label: '会员礼包',
                enabled: true,
                doneToday: !!vip.doneToday,
                lastAt: Number(vip.lastClaimAt || vip.lastCheckAt || 0),
                hasGift: Object.prototype.hasOwnProperty.call(vip, 'hasGift') ? !!vip.hasGift : undefined,
                canClaim: Object.prototype.hasOwnProperty.call(vip, 'canClaim') ? !!vip.canClaim : undefined,
                result: vip.result || '',
            },
            {
                key: 'month_card_gift',
                label: '月卡礼包',
                enabled: true,
                doneToday: !!month.doneToday,
                lastAt: Number(month.lastClaimAt || month.lastCheckAt || 0),
                hasCard: Object.prototype.hasOwnProperty.call(month, 'hasCard') ? !!month.hasCard : undefined,
                hasClaimable: Object.prototype.hasOwnProperty.call(month, 'hasClaimable') ? !!month.hasClaimable : undefined,
                result: month.result || '',
            },
        ],
    };
}
function syncStatus() {
    statusPublisher.flush();
}
function publishStatus() {
    if (!process.send && !parentPort)
        return;
    const userState = getUserState();
    const ws = getWs();
    const connected = !!(loginReady && ws && ws.readyState === 1);
    let expProgress = null;
    const level = (userState.level ?? statusData.level ?? 0);
    const exp = (userState.exp ?? statusData.exp ?? 0);
    if (level > 0 && exp >= 0) {
        expProgress = getLevelExpProgress(level, exp);
    }
    const limits = require('../services/friend').getOperationLimits();
    const fullStats = require('../services/stats').getStats(statusData, userState, connected, limits);
    const nowMs = Date.now();
    const farmRemainSec = Math.max(0, Math.ceil((Number(nextFarmRunAt || 0) - nowMs) / 1000));
    const helpRemainSec = Math.max(0, Math.ceil((Number(nextHelpRunAt || 0) - nowMs) / 1000));
    const stealRemainSec = Math.max(0, Math.ceil((Number(nextStealRunAt || 0) - nowMs) / 1000));
    const badRemainSec = Math.max(0, Math.ceil((Number(nextBadRunAt || 0) - nowMs) / 1000));
    fullStats.nextChecks = {
        farmRemainSec,
        helpRemainSec,
        stealRemainSec,
        badRemainSec,
        friendRemainSec: Math.max(helpRemainSec, stealRemainSec, badRemainSec),
    };
    const ranchStatistics = require('../services/ranch/statistics');
    fullStats.ranch = {
        statistics: ranchStatistics.snapshot(), revision: ranchStatistics.getRevision(),
        viewRevision: ranchStatistics.getViewRevision(), routine: ranchAutomation.getRoutineState(),
    };
    fullStats.automation = getAutomation();
    const friendService = require('../services/friend');
    const friendRegistry = friendService.getFriendRegistrySnapshot({ includeFriends: false });
    const landState = ownLandState.snapshot();
    const locationState = farmLocation.snapshot();
    if (accountRuntime) {
        if (friendRegistry.revision !== v4FriendStateRevision) {
            v4FriendStateRevision = friendRegistry.revision;
            accountRuntime.state.update('friends', friendService.getFriendRegistrySnapshot(), {
                source: friendRegistry.source || 'FriendRegistry',
                complete: friendRegistry.complete,
            });
        }
        if (landState.revision !== v4LandStateRevision) {
            v4LandStateRevision = landState.revision;
            accountRuntime.state.update('lands', landState, { source: 'LandStateStore', complete: true });
        }
        if (locationState.revision !== v4LocationStateRevision) {
            v4LocationStateRevision = locationState.revision;
            accountRuntime.state.update('location', locationState, {
                source: locationState.source || 'FarmLocation',
                complete: locationState.kind !== 'unknown',
            });
        }
    }
    fullStats.v4 = accountRuntime ? accountRuntime.snapshot() : {
        version: 4, running: false, mode: 'normal', active: null, queue: [], jobs: [], history: []
    };
    fullStats.v4.landState = landState;
    fullStats.v4.location = locationState;
    fullStats.v4.friendRegistry = friendRegistry;
    fullStats.v4.friendWork = require('../services/friend').getFriendWorkStateSnapshot();
    fullStats.v4.ranchFriendPatrol = ranchFriendAutomation.getPatrolMetrics();
    fullStats.v4.protocol = getProtocolGatewaySnapshot();
    fullStats.connectionDiagnostics = getConnectionDiagnostics();
    fullStats.mysteryShop = mysteryShopState;
    fullStats.preferredSeed = getPreferredSeed();
    fullStats.levelProgress = expProgress;
    fullStats.serverTimeMs = getServerTimeMs();
    fullStats.loginSessionId = loginSessionId;
    fullStats.configRevision = appliedConfigRevision;
    // SQLite may wait on other account writers. Keep that wait off the HTTP thread.
    let database = null;
    try {
        database = getStateDatabase();
    }
    catch { }
    const data = persistStatusSnapshot(database, process.env.FARM_ACCOUNT_ID, fullStats);
    sendToMaster({ type: 'status_sync', data });
}
