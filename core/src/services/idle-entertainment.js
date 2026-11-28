const { getConfigSnapshot, getFriendBlacklist, isAutomationOn } = require('../models/store');
const { isConnected, networkEvents } = require('../utils/network');
const { log, logWarn } = require('../utils/utils');
const { getLandsDetail } = require('./farm');
const { enterFriendFarm, getFriendsList, leaveFriendFarm, isFastFarmingActive } = require('./friend');
const { buildRandomFriendDeck, randomStayDurationMs } = require('./random-friend-targets');
const { createScheduler } = require('./scheduler');

const scheduler = createScheduler('idle-entertainment');
let running = false;
let busy = false;
let suspended = false;
let atFriendGid = 0;
let earliestMatureAt = 0;
let lastCalibrationAt = 0;
let homeUntil = 0;
let awaitingOwnHarvest = false;
let awaitingOwnHarvestSince = 0;
let expectedOwnMatureAt = 0;
let lastAwaitingProbeAt = 0;
let actionableCooldownUntil = 0;
let lastOwnFarmRequestAt = 0;
let harvestListener = null;
let loginListener = null;
let lastState = '';
let lastKeepAliveAt = 0;
let activeTarget = null;
let targetStayUntil = 0;
let lastTargetGid = 0;
let randomTargetQueue = [];
let enteringTargetGid = 0;
const targetFailureCooldownUntil = new Map();
const KEEP_ALIVE_INTERVAL_MS = 5000;
const TARGET_FAILURE_COOLDOWN_MS = 30 * 60 * 1000;

function config() {
    return getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').idleEntertainment || {};
}

function setState(state, message) {
    if (state === lastState) return;
    lastState = state;
    if (message) log('好友', message, { module: 'friend', event: '随机好友挂机', state });
}

function retireActiveTarget() {
    if (activeTarget && activeTarget.gid > 0) lastTargetGid = activeTarget.gid;
    activeTarget = null;
    targetStayUntil = 0;
}

function resetRandomTargets() {
    retireActiveTarget();
    randomTargetQueue = [];
    enteringTargetGid = 0;
    targetFailureCooldownUntil.clear();
}

function pruneTargetFailureCooldowns(now = Date.now()) {
    for (const [gid, until] of targetFailureCooldownUntil.entries()) {
        if (until <= now) targetFailureCooldownUntil.delete(gid);
    }
}

async function selectNextRandomTarget(now) {
    pruneTargetFailureCooldowns(now);
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    const friends = await getFriendsList(false);
    const blacklist = new Set(getFriendBlacklist(accountId));
    const availableByGid = new Map((Array.isArray(friends) ? friends : [])
        .filter(friend => Number(friend && friend.gid) > 0 && !blacklist.has(Number(friend.gid)))
        .map(friend => [Number(friend.gid), friend]));

    randomTargetQueue = randomTargetQueue.filter((friend) => {
        const cooldownUntil = Number(targetFailureCooldownUntil.get(friend.gid)) || 0;
        return availableByGid.has(friend.gid) && cooldownUntil <= now;
    });
    if (randomTargetQueue.length === 0) {
        randomTargetQueue = buildRandomFriendDeck(friends, {
            blacklist,
            cooldowns: targetFailureCooldownUntil,
            now,
            lastGid: lastTargetGid,
        });
    }

    const target = randomTargetQueue.shift() || null;
    if (!target) return null;
    activeTarget = target;
    targetStayUntil = now + randomStayDurationMs();
    return target;
}

function requestOwnFarmCheck(source = 'idle-entertainment') {
    const now = Date.now();
    if (now - lastOwnFarmRequestAt < 1000) return;
    lastOwnFarmRequestAt = now;
    networkEvents.emit('v4:own-farm-urgent', { source });
}

function startPostHarvestWait(cfg, now = Date.now()) {
    retireActiveTarget();
    homeUntil = now + Math.max(1, Number(cfg.stayHomeAfterHarvestMinutes) || 3) * 60000;
    awaitingOwnHarvest = false;
    awaitingOwnHarvestSince = 0;
    expectedOwnMatureAt = 0;
    lastAwaitingProbeAt = 0;
    earliestMatureAt = 0;
    lastCalibrationAt = 0;
}

async function returnHome(reason = '') {
    const gid = atFriendGid;
    atFriendGid = 0;
    lastKeepAliveAt = 0;
    if (gid > 0) await leaveFriendFarm(gid);
    if (reason && gid > 0) setState(`home:${reason}`, `已返回自家农场（${reason}）`);
}

async function calibrateOwnFarm(now) {
    const detail = await getLandsDetail();
    const lands = Array.isArray(detail && detail.lands) ? detail.lands : [];
    const skipOwnWeedBug = isAutomationOn('skip_own_weed_bug');
    const growing = lands
        .filter(land => land && land.status === 'growing' && Number(land.matureInSec) > 0)
        .map(land => Number(land.matureInSec));
    const harvestable = lands.some(land => land && land.status === 'harvestable');
    // 与自家巡田执行逻辑保持一致：开启“不除自己草虫”后，虫草类状态
    // 不再把娱乐模式召回自家，避免回家后又没有可执行操作而长期滞留。
    const actionable = lands.some(land => land && (
        land.status === 'dead'
        || land.status === 'empty'
        || (!skipOwnWeedBug && (land.needWater || land.needWeed || land.needBug))
    ));
    earliestMatureAt = growing.length ? now + Math.min(...growing) * 1000 : 0;
    lastCalibrationAt = now;
    return { harvestable, actionable, hasGrowing: growing.length > 0 };
}

async function pauseIdleEntertainment(reason = '为其他任务让路', options = {}) {
    suspended = true;
    for (let i = 0; i < 80 && busy; i += 1) {
        await new Promise(resolve => setTimeout(resolve, 25));
    }
    const wasAway = atFriendGid > 0;
    if (options.returnHome !== false && wasAway) await returnHome(reason);
    if (!wasAway && options.homeMessage) {
        setState(`home:${reason}`, options.homeMessage);
    }
}

function resumeIdleEntertainment() {
    suspended = false;
}

function resetIdleEntertainmentRotation() {
    resetRandomTargets();
    lastState = '';
}

function isIdleEntertainmentAway() {
    return running && !suspended && config().enabled === true && atFriendGid > 0;
}

// 其他好友任务实际进入过农场并已离开后，当前位置已经回到自家。
// 这里只校正内部位置，不重复发送离开请求或输出“返回自家”日志。
function markIdleEntertainmentDisplaced() {
    atFriendGid = 0;
    lastKeepAliveAt = 0;
    lastState = '';
}

async function tick() {
    if (!running || busy || suspended) return;
    busy = true;
    try {
        const cfg = config();
        if (cfg.enabled !== true || !isConnected()) {
            await returnHome(cfg.enabled === true ? '' : '功能已关闭');
            earliestMatureAt = 0;
            if (cfg.enabled !== true) {
                resetRandomTargets();
                awaitingOwnHarvest = false;
                awaitingOwnHarvestSince = 0;
                expectedOwnMatureAt = 0;
                lastAwaitingProbeAt = 0;
                actionableCooldownUntil = 0;
                homeUntil = 0;
            }
            return;
        }
        // 极速务农期间随机挂机必须保持在自家；任务引擎之外再做一层保护。
        if (isFastFarmingActive(getConfigSnapshot(process.env.FARM_ACCOUNT_ID || '').fastFarming || {})) {
            await returnHome('极速务农运行中');
            return;
        }
        const now = Date.now();
        if (homeUntil > now) {
            await returnHome('收获后等待中');
            return;
        }
        // 成熟前一旦回家，就锁定在自家直到真正收到收获完成事件。
        // 避免服务器在成熟前几秒暂时返回 matureInSec=0，导致被误判为无作物并再次出门。
        if (awaitingOwnHarvest) {
            await returnHome('等待自家作物收获');
            // 收获推送偶尔可能缺失。超过预计成熟时间后重新核对土地：
            // 已进入下一季/重新种植，或连续处于无生长状态，都视为收获事务已完成，
            // 从当前时刻启动“收获后在家”计时，避免永久卡在自家。
            const expectedAt = expectedOwnMatureAt || awaitingOwnHarvestSince;
            if (now >= expectedAt + 5000 && now - lastAwaitingProbeAt >= 2000) {
                lastAwaitingProbeAt = now;
                const probe = await calibrateOwnFarm(now);
                if (probe.harvestable) {
                    requestOwnFarmCheck('idle-entertainment-harvest-retry');
                } else {
                    const enteredNextCycle = probe.hasGrowing && earliestMatureAt > now + 60000;
                    const noGrowingCrop = !probe.hasGrowing;
                    if (enteredNextCycle || noGrowingCrop) {
                        startPostHarvestWait(cfg, now);
                        setState('home:harvest-confirmed-fallback', '已确认自家收获完成，开始在家等待');
                    }
                }
            }
            return;
        }
        let farm = null;
        if (!lastCalibrationAt || (atFriendGid <= 0 && now - lastCalibrationAt >= 30000) || (earliestMatureAt && now >= earliestMatureAt - 10000)) {
            farm = await calibrateOwnFarm(now);
        }
        const returnBeforeMs = Math.max(1, Number(cfg.returnBeforeMinutes) || 1) * 60000;
        if ((farm && farm.harvestable) || (earliestMatureAt > 0 && now >= earliestMatureAt - returnBeforeMs)) {
            awaitingOwnHarvest = true;
            awaitingOwnHarvestSince = now;
            expectedOwnMatureAt = earliestMatureAt || now;
            lastAwaitingProbeAt = 0;
            retireActiveTarget();
            await returnHome('自家农场需要处理');
            requestOwnFarmCheck('idle-entertainment-harvest');
            return;
        }
        if (farm && farm.actionable && now >= actionableCooldownUntil) {
            retireActiveTarget();
            await returnHome('自家农场需要处理');
            lastCalibrationAt = 0;
            // 自家事务会立即以最高优先级执行；一分钟内即使仍有无法处理的
            // 空地/枯地/虫草，也不再无限阻止随机好友挂机。
            actionableCooldownUntil = now + 60000;
            requestOwnFarmCheck('idle-entertainment-actionable');
            return;
        }
        // 自家没有生长中的作物时也可以随机前往好友农场；有任务或新状态时其他调度会先让挂机模式回家。
        const blacklist = new Set(getFriendBlacklist(process.env.FARM_ACCOUNT_ID || ''));
        if (activeTarget && (targetStayUntil <= now || blacklist.has(activeTarget.gid))) {
            const reason = blacklist.has(activeTarget.gid) ? '目标已加入黑名单' : '随机驻留时间结束';
            await returnHome(reason);
            retireActiveTarget();
        }
        const target = activeTarget || await selectNextRandomTarget(now);
        if (!target) {
            await returnHome();
            setState('home:no-random-friends', '暂无可用好友，暂留自家农场');
            return;
        }
        const targetGid = target.gid;
        const needsEnter = atFriendGid !== targetGid || farm !== null;
        const needsKeepAlive = !needsEnter && now - lastKeepAliveAt >= KEEP_ALIVE_INTERVAL_MS;
        if (needsEnter) {
            if (atFriendGid > 0) await returnHome();
            enteringTargetGid = targetGid;
            const enterReply = await enterFriendFarm(targetGid);
            const friendLands = Array.isArray(enterReply && enterReply.lands) ? enterReply.lands : [];
            if (friendLands.length === 0) {
                throw new Error('进入请求已返回，但未取得好友土地数据');
            }
            atFriendGid = targetGid;
            enteringTargetGid = 0;
            lastKeepAliveAt = now;
            if (suspended || config().enabled !== true) {
                await returnHome('功能已关闭');
                return;
            }
            const stayMinutes = Math.max(30, Math.round((targetStayUntil - now) / 60000));
            setState(`friend:${targetGid}`, `已前往好友 ${target.name} 的农场，预计驻留 ${stayMinutes} 分钟`);
        } else if (needsKeepAlive) {
            // 每 5 秒静默确认目标农场，修正服务器无日志返回自家的情况。
            enteringTargetGid = targetGid;
            await enterFriendFarm(targetGid);
            enteringTargetGid = 0;
            lastKeepAliveAt = now;
        }
    } catch (err) {
        if (enteringTargetGid > 0) {
            targetFailureCooldownUntil.set(enteringTargetGid, Date.now() + TARGET_FAILURE_COOLDOWN_MS);
            lastTargetGid = enteringTargetGid;
            atFriendGid = 0;
            lastKeepAliveAt = 0;
            retireActiveTarget();
            randomTargetQueue = randomTargetQueue.filter(friend => friend.gid !== enteringTargetGid);
        }
        if (!suspended && config().enabled === true) {
            logWarn('好友', `执行失败：${err.message}`, { module: 'friend', event: '随机好友挂机', result: 'error' });
        }
        enteringTargetGid = 0;
    } finally {
        busy = false;
    }
}

function startIdleEntertainmentScheduler(options = {}) {
    if (running) return;
    running = true;
    harvestListener = () => {
        const cfg = config();
        if (cfg.enabled !== true) return;
        startPostHarvestWait(cfg);
    };
    networkEvents.on('farmHarvested', harvestListener);
    loginListener = () => {
        // 登录或重连后旧位置不可再信任，由下一次 500ms 检查重新校正。
        atFriendGid = 0;
        lastKeepAliveAt = 0;
        retireActiveTarget();
        lastState = '';
    };
    networkEvents.on('loginSuccess', loginListener);
    if (!options.externalScheduler) {
        scheduler.setIntervalTask('tick', 500, tick, { preventOverlap: true, runImmediately: true });
    }
}

async function stopIdleEntertainmentScheduler() {
    running = false;
    scheduler.clearAll();
    if (harvestListener) networkEvents.off('farmHarvested', harvestListener);
    if (loginListener) networkEvents.off('loginSuccess', loginListener);
    harvestListener = null;
    loginListener = null;
    await returnHome();
    earliestMatureAt = 0;
    lastCalibrationAt = 0;
    homeUntil = 0;
    awaitingOwnHarvest = false;
    awaitingOwnHarvestSince = 0;
    expectedOwnMatureAt = 0;
    lastAwaitingProbeAt = 0;
    actionableCooldownUntil = 0;
    lastOwnFarmRequestAt = 0;
    lastKeepAliveAt = 0;
    resetRandomTargets();
    suspended = false;
    lastState = '';
}

async function restartIdleEntertainmentScheduler() {
    await stopIdleEntertainmentScheduler();
    startIdleEntertainmentScheduler({ externalScheduler: true });
}

module.exports = {
    startIdleEntertainmentScheduler,
    stopIdleEntertainmentScheduler,
    restartIdleEntertainmentScheduler,
    pauseIdleEntertainment,
    resumeIdleEntertainment,
    resetIdleEntertainmentRotation,
    isIdleEntertainmentAway,
    markIdleEntertainmentDisplaced,
    runIdleEntertainmentTick: tick,
};
