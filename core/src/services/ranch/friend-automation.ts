export {};

const { getAutomation, getFriendBlacklist } = require('../../models/store');
const { getRanchFriendSummary } = require('../friend');
const { createVisitDenials } = require('../friend-visit-denials');
const ranchVisitDenials = createVisitDenials();

function isVisitDenied(error: any): boolean {
    return Number(error?.code) === 1002002 || /code=1002002/i.test(String(error?.message || ''));
}
const network = require('../../utils/network');
const interactions = require('./friends');
const { inScene } = require('./transport');
const { hasWaitingSceneRequests } = require('../game-scene-gate');
const { hasWaitingAutomationTasks } = require('../automation-lock');
const statistics = require('./statistics');
const daily = require('./daily');
const { log } = require('../../utils/utils');
const { getTodayKey } = require('../../utils/date-utils');
const { createAccountStateStore } = require('../../v4/persistent-state-store');

const CONTINUATION_DELAY_MS = 1000;
const NOT_FRIEND_ERROR_CODE = 1045216;
const cursors: Record<string, number> = { all: 0, clean: 0, steal: 0 };
let lastRanchSummaryFallbackLogAt = 0;
let lastQuotaErrorAt = 0;
let lastRanchSummarySuccessLogAt = 0;
let ranchSnapshotSocket: any = null;
let ranchSnapshotAt = 0;
let ranchSnapshot: any = null;
let ranchSnapshotInFlight: Promise<any> | null = null;
let ranchSnapshotProcessed = new Map<string, Set<string>>();
let ranchEntryVerifiedAt = new Map<string, number>();
let continuationPending = false;
const RANCH_FRIEND_SUMMARY_TTL_MS = 15_000;
const RANCH_EXP_ITEM_ID = 1102;
const RANCH_CLEAN_EXP_LIMIT_DOMAIN = 'ranch-friend-clean-exp-limit';
const ranchCleaningStateStores = new Map<string, any>();
let ranchCleaningExpStatusCache: { accountId: string; dateKey: string; exhausted: boolean } | null = null;

type YieldReason = 'urgent-farm' | 'harvest-due' | 'manual' | 'farm-grace-expired' | 'scene-queue' | 'automation-lock';
type PatrolMetrics = {
    startedAt: number;
    visited: number;
    confirmedFriends: number;
    sceneSwitches: number;
    yields: Partial<Record<YieldReason, number>>;
    firstTen: null | { elapsedMs: number; sceneSwitches: number; confirmedFriends: number; yields: PatrolMetrics['yields'] };
};
let activePatrol: PatrolMetrics | null = null;
let lastPatrol: (PatrolMetrics & { elapsedMs: number; result: string }) | null = null;
let lastTen: (NonNullable<PatrolMetrics['firstTen']> & { startedAt: number }) | null = null;

async function loadRanchFriendSnapshot(continueCurrentPass = false): Promise<any> {
    const socket = network.getWs();
    if (socket !== ranchSnapshotSocket) {
        ranchSnapshotSocket = socket;
        ranchSnapshotAt = 0;
        ranchSnapshot = null;
        ranchSnapshotInFlight = null;
        ranchSnapshotProcessed = new Map();
        ranchEntryVerifiedAt = new Map();
        activePatrol = null;
        lastPatrol = null;
        lastTen = null;
    }
    if (ranchSnapshot && (continueCurrentPass || Date.now() - ranchSnapshotAt < RANCH_FRIEND_SUMMARY_TTL_MS)) return ranchSnapshot;
    if (ranchSnapshotInFlight) return ranchSnapshotInFlight;
    const request = (async () => {
        try {
            const { friends, requested, returned } = await getRanchFriendSummary();
            if (network.getWs() !== socket) throw new Error('账号连接已变化');
            const summaryCount = friends.filter((friend: any) => friend.ranchStatus).length;
            if ((summaryCount > 0 || returned < requested) && Date.now() - lastRanchSummarySuccessLogAt >= 5 * 60_000) {
                lastRanchSummarySuccessLogAt = Date.now();
                log('牧场', `好友名单匹配 ${returned}/${requested} 位，其中 ${summaryCount} 位带牧场状态摘要`, {
                    module: 'ranch', event: 'ranch_friend_summary', result: returned === requested ? 'ok' : 'partial',
                    requested, returned, summaryCount,
                });
            }
            return { friends, summaryAvailable: summaryCount > 0, error: null };
        } catch (error: any) {
            if (network.getWs() !== socket) throw error;
            return { friends: [], summaryAvailable: false, error };
        }
    })();
    ranchSnapshotInFlight = request;
    try {
        const result = await request;
        if (network.getWs() !== socket || ranchSnapshotSocket !== socket) return { friends: [], summaryAvailable: false, error: new Error('账号连接已变化') };
        ranchSnapshot = result;
        ranchSnapshotAt = Date.now();
        ranchSnapshotProcessed = new Map();
        return ranchSnapshot;
    } finally {
        if (ranchSnapshotInFlight === request) ranchSnapshotInFlight = null;
    }
}

function hasRanchSummaryCandidate(friend: any, task: string, actions: Set<string>): boolean {
    const status = friend?.ranchStatus;
    if (!status) return false;
    if (task === 'clean') return status.canHelp === true || Number(status.helpCount) > 0;
    if (task === 'steal') return status.canSteal === true || Number(status.stealLotCount) > 0;
    if (task === 'all') return actions.has('cleanFriend') && (status.canHelp === true || Number(status.helpCount) > 0)
        || actions.has('friendProduce') && (status.canMidwife === true || Number(status.midwifeCount) > 0)
        || actions.has('steal') && (status.canSteal === true || Number(status.stealLotCount) > 0);
    return false;
}

function addFriendToBlacklist(gid: number, name: string, reason: string): boolean {
    try {
        if (typeof process.send !== 'function') return false;
        process.send({ type: 'friend_blacklist_add', gid, friendName: name, reason });
        return true;
    } catch {
        return false;
    }
}

function actionsForTask(task: string, automation = getAutomation(), ranchCleaningBlocked = false): Set<string> {
    let actions: Set<string>;
    if (task === 'all') actions = new Set([
        ...(automation.ranch_friend_clean ? ['cleanFriend'] : []),
        ...(automation.ranch_friend_produce ? ['friendProduce'] : []),
        ...(automation.ranch_friend_steal ? ['steal'] : []),
        ...(automation.ranch_stroke ? ['stroke'] : []),
        ...(automation.ranch_friend_mosquito ? ['putMosquito'] : []),
    ]);
    else if (task === 'clean') actions = automation.ranch_friend_clean ? new Set(['cleanFriend']) : new Set();
    else if (task === 'steal') actions = automation.ranch_friend_steal ? new Set(['steal']) : new Set();
    else actions = new Set();
    // This switch tracks today's ranch friend-cleaning XP rewards, not cumulative level XP.
    if (automation.ranch_friend_exp_limit_poop && ranchCleaningBlocked)
        actions.delete('cleanFriend');
    return actions;
}

function currentRanchCleaningAccountId(): string {
    const user = typeof network.getUserState === 'function' ? network.getUserState() || {} : {};
    const configuredId = typeof process !== 'undefined' ? process.env?.FARM_ACCOUNT_ID : '';
    return String(configuredId || user.accountId || user.gid || '').trim();
}

function ranchCleaningStateStore(accountId: string): any {
    if (!accountId) return null;
    if (!ranchCleaningStateStores.has(accountId))
        ranchCleaningStateStores.set(accountId, createAccountStateStore(accountId));
    return ranchCleaningStateStores.get(accountId);
}

function isRanchDailyCleaningExpLimitReached(): boolean {
    const accountId = currentRanchCleaningAccountId();
    const dateKey = getTodayKey();
    if (ranchCleaningExpStatusCache?.accountId === accountId && ranchCleaningExpStatusCache.dateKey === dateKey)
        return ranchCleaningExpStatusCache.exhausted;
    const saved = ranchCleaningStateStore(accountId)?.get(RANCH_CLEAN_EXP_LIMIT_DOMAIN);
    const exhausted = saved?.dateKey === dateKey && saved?.exhausted === true;
    ranchCleaningExpStatusCache = { accountId, dateKey, exhausted };
    return exhausted;
}

function markRanchDailyCleaningExpLimitReached(): boolean {
    if (isRanchDailyCleaningExpLimitReached()) return false;
    const accountId = currentRanchCleaningAccountId();
    const dateKey = getTodayKey();
    ranchCleaningExpStatusCache = { accountId, dateKey, exhausted: true };
    try {
        ranchCleaningStateStore(accountId)?.update(RANCH_CLEAN_EXP_LIMIT_DOMAIN, { dateKey, exhausted: true }, {
            source: 'ranch-friend-clean-exp-limit', complete: true,
        });
    } catch {
        // Keep the in-worker stop active even if the state database is unavailable.
    }
    return true;
}

async function run(task: 'all' | 'clean' | 'steal', options: { yieldReason?: () => YieldReason | null } = {}): Promise<boolean> {
    const startedAt = Date.now();
    const continueCurrentPass = continuationPending;
    continuationPending = false;
    let ranchExpLimitReached = isRanchDailyCleaningExpLimitReached();
    const getCurrentActions = () => actionsForTask(task, getAutomation(),
        ranchExpLimitReached || isRanchDailyCleaningExpLimitReached());
    const actions = getCurrentActions();
    if (!actions.size) return false;
    let quotaUnavailable = false;
    async function readTimes(needed: Set<string>) {
        try {
            return await interactions.getPatrolInteractionTimes(needed);
        } catch (error: any) {
            quotaUnavailable = true;
            if (Date.now() - lastQuotaErrorAt >= 60_000) {
                lastQuotaErrorAt = Date.now();
                log('牧场', `本轮暂不抚摸或放蚊子，互动次数未确认：${error.message}`, {
                    module: 'ranch', event: 'ranch_friend_quota', result: 'skipped',
                });
            }
            return {};
        }
    }
    const hasQuota = (action: string) => {
        if (action !== 'stroke' && action !== 'putMosquito') return true;
        return !quotaUnavailable && interactions.cachedPatrolInteractionTimes()[action] !== 0;
    };
    if (![...actions].some(hasQuota)) return false;

    const blocked = new Set(getFriendBlacklist().map(String));
    const snapshot = await loadRanchFriendSnapshot(continueCurrentPass);
    const friends: any[] = snapshot.friends;
    const hasSummary = snapshot.summaryAvailable;
    if (!hasSummary) {
        if (Date.now() - lastRanchSummaryFallbackLogAt >= 60_000) {
            lastRanchSummaryFallbackLogAt = Date.now();
            log('牧场', snapshot.error
                ? `本轮暂停好友巡查：${snapshot.error.message}`
                : '本轮未收到可用牧场状态摘要，已跳过好友访问', {
                module: 'ranch', event: 'ranch_friend_summary', result: 'skipped',
            });
        }
        return false;
    }
    if (!friends.length) return false;

    let processed = ranchSnapshotProcessed.get(task);
    if (!processed) {
        processed = new Set<string>();
        ranchSnapshotProcessed.set(task, processed);
    }
    const start = cursors[task] % friends.length;
    const rotated = friends.map((_, offset) => {
        const index = (start + offset) % friends.length;
        return { friend: friends[index], index };
    }).filter(({ friend }) => !blocked.has(String(friend.gid)) && !ranchVisitDenials.has(friend.gid));
    const candidates = rotated.filter(({ friend }) => hasRanchSummaryCandidate(friend, task, actions));
    const needsDetailOnlyActions = () => task === 'all' && (
        actions.has('stroke') && hasQuota('stroke') || actions.has('putMosquito') && hasQuota('putMosquito'));
    const candidateGids = new Set(candidates.map(({ friend }) => String(friend.gid)));
    const pending = needsDetailOnlyActions()
        ? [...candidates, ...rotated.filter(({ friend }) => !candidateGids.has(String(friend.gid)))]
        : candidates;
    const ordered = pending.filter(({ friend }) => !processed!.has(String(friend.gid)));
    let didWork = false;
    let consecutiveErrors = 0;
    let pausedAfterErrors = false;
    const socket = ranchSnapshotSocket;
    const verifiedAt = ranchEntryVerifiedAt;
    const patrol = continueCurrentPass && activePatrol || {
        startedAt, visited: 0, confirmedFriends: 0, sceneSwitches: 0, yields: {}, firstTen: null,
    } as PatrolMetrics;
    const finish = (result: string) => {
        if (socket !== network.getWs()) return;
        activePatrol = null;
        lastPatrol = { ...patrol, result, elapsedMs: Math.max(0, Date.now() - patrol.startedAt) };
    };
    const shouldYield = () => {
        const reason = options.yieldReason?.()
            || (hasWaitingSceneRequests() ? 'scene-queue' : hasWaitingAutomationTasks() ? 'automation-lock' : null);
        if (!reason) return false;
        patrol.yields[reason] = (patrol.yields[reason] || 0) + 1;
        continuationPending = true;
        return true;
    };
    const noteVisited = (confirmed: boolean) => {
        patrol.visited++;
        if (confirmed) patrol.confirmedFriends++;
        if (patrol.visited === 10) {
            // Stop the milestone clock at the tenth leave, even on longer patrols.
            patrol.firstTen = {
                elapsedMs: Math.max(0, Date.now() - patrol.startedAt), sceneSwitches: patrol.sceneSwitches,
                confirmedFriends: patrol.confirmedFriends, yields: { ...patrol.yields },
            };
            lastTen = { ...patrol.firstTen, startedAt: patrol.startedAt };
        }
    };
    if (!ordered.length) {
        if (continueCurrentPass && activePatrol) finish('complete');
        return false;
    }
    activePatrol = patrol;
    if (shouldYield()) return false;
    const visitBatch = async () => {
        for (const { friend, index } of ordered) {
            if (socket !== network.getWs()) throw new Error('账号连接已变化，好友巡查暂停');
            const currentActions = getCurrentActions();
            if (!currentActions.size) break;
            const detailActions = task === 'all' && (
                currentActions.has('stroke') && hasQuota('stroke') || currentActions.has('putMosquito') && hasQuota('putMosquito'));
            if (!hasRanchSummaryCandidate(friend, task, currentActions) && !detailActions) continue;
            // 摘要目标已排在最前。两项次数在这一轮用完后，剩下的纯互动拜访可以全部取消。
            if (!candidateGids.has(String(friend.gid)) && !detailActions) break;
            if (shouldYield()) break;
            let confirmed = false;
            let confirmedClean = false;
            let cleanExpGained = 0n;
            let cleanManureCount = 0;
            try {
                const liveAutomation = getAutomation();
                const result = await interactions.automateFriend(friend.gid,
                    action => actions.has(action) && hasQuota(action) && getCurrentActions().has(action), outcome => {
                    try { statistics.record(outcome.action, outcome, { inFriendPatrol: true }); }
                    catch (error: any) { log('牧场', `统计更新失败：${error.message}`, { module: 'ranch', event: 'ranch_statistics', result: 'error' }); }
                    daily.markTasksChanged();
                    log('牧场', `${friend.name}：${outcome.notice}`, { module: 'ranch', event: `ranch_${outcome.action}`, result: 'ok' });
                    didWork = true;
                    confirmed = true;
                    if (outcome.action === 'cleanFriend') {
                        confirmedClean = true;
                        cleanManureCount += Number(outcome.cleanManureCount) || 0;
                        for (const reward of outcome.rewards || []) {
                            if (Number(reward.id) !== RANCH_EXP_ITEM_ID) continue;
                            const count = String(reward.count ?? '0');
                            if (/^\d+$/.test(count)) cleanExpGained += BigInt(count);
                        }
                    }
                }, { summary: friend.ranchStatus, verifiedAt, readTimes,
                    stealGiantOnly: liveAutomation.ranch_friend_steal_giant_only === true });
                if (result.sceneRestored === false) throw Object.assign(new Error('好友牧场未能安全离场，巡查已暂停'), { code: 'RANCH_SCENE_UNKNOWN' });
                if (confirmedClean && cleanManureCount > 0 && cleanExpGained === 0n
                    && getAutomation().ranch_friend_exp_limit_poop) {
                    ranchExpLimitReached = markRanchDailyCleaningExpLimitReached();
                    if (ranchExpLimitReached) log('牧场', '今日好友清理经验已用完，停止后续好友清理', {
                        module: 'ranch', event: 'ranch_friend_exp_limit', result: 'stopped',
                    });
                }
                ranchVisitDenials.forget(friend.gid);
                consecutiveErrors = 0;
                processed.add(String(friend.gid));
                cursors[task] = (index + 1) % friends.length;
                noteVisited(confirmed);
            } catch (error: any) {
                if (error.code === 'RANCH_RESULT_UNKNOWN') verifiedAt.clear();
                if (error.code === 'RANCH_SCENE_UNKNOWN' || socket !== network.getWs()) throw error;
                const inaccessible = error.name === 'GatewayError'
                    && (error.methodName === 'EnterHomestead'
                        || error.methodName === 'GetRanchDetail' && Number(error.code) === NOT_FRIEND_ERROR_CODE);
                if (inaccessible) {
                    consecutiveErrors = 0;
                    processed.add(String(friend.gid));
                    const notFriend = error.methodName === 'GetRanchDetail' && Number(error.code) === NOT_FRIEND_ERROR_CODE;
                    if (notFriend) {
                        const added = addFriendToBlacklist(Number(friend.gid), friend.name, error.message);
                        log('牧场', added
                            ? `${friend.name}：确认不是好友，已加入当前账号黑名单，后续巡查将跳过`
                            : `${friend.name}：确认不是好友，本次已跳过；黑名单同步失败`, {
                            module: 'ranch', event: 'ranch_friend_blacklist', result: added ? 'blacklisted' : 'skipped',
                            friendName: friend.name, friendGid: friend.gid, errorCode: NOT_FRIEND_ERROR_CODE,
                        });
                    } else if (isVisitDenied(error)) {
                        if (ranchVisitDenials.record(friend.gid)) log('牧场', `${friend.name}：服务端拒绝本次拜访，自动巡查将在 10 分钟后重试`, {
                            module: 'ranch', event: 'ranch_friend', result: 'skipped', errorCode: 1002002,
                        });
                    } else {
                        log('牧场', `暂不能拜访 ${friend.name}：${error.message}`, { module: 'ranch', event: 'ranch_friend', result: 'skipped' });
                    }
                    cursors[task] = (index + 1) % friends.length;
                    noteVisited(confirmed);
                    continue;
                }
                if (network.getWs() !== ranchSnapshotSocket || typeof network.isConnected === 'function' && !network.isConnected()) {
                    throw new Error('账号连接已变化，好友巡查暂停', { cause: error });
                }
                processed.add(String(friend.gid));
                cursors[task] = (index + 1) % friends.length;
                noteVisited(confirmed);
                consecutiveErrors++;
                log('牧场', `单个好友操作失败，本轮已跳过：${error.message}`, {
                    module: 'ranch', event: 'ranch_friend', result: 'error',
                    errorCode: error.code || undefined, methodName: error.methodName || undefined,
                });
                if (consecutiveErrors >= 3) {
                    pausedAfterErrors = true;
                    break;
                }
            }
        }
        return { sceneRestored: true };
    };
    try {
        const result = await inScene(visitBatch, undefined, () => { patrol.sceneSwitches++; });
        if (!result.sceneRestored) throw Object.assign(new Error('好友巡查结束后未能恢复原场景'), { code: 'RANCH_SCENE_UNKNOWN' });
    } catch (error) {
        continuationPending = false;
        finish('error');
        throw error;
    }
    const remainingActions = getCurrentActions();
    const remainingDetailActions = task === 'all' && (
        remainingActions.has('stroke') && hasQuota('stroke') || remainingActions.has('putMosquito') && hasQuota('putMosquito'));
    if (!pausedAfterErrors && !remainingDetailActions) {
        continuationPending = rotated.some(({ friend }) => !processed!.has(String(friend.gid))
            && hasRanchSummaryCandidate(friend, task, remainingActions));
    }
    if (!continuationPending) finish(pausedAfterErrors ? 'paused-after-errors' : 'complete');
    return didWork;
}

module.exports = {
    run,
    actionsForTask,
    isRanchExpLimitReached: isRanchDailyCleaningExpLimitReached,
    hasPendingContinuation: () => continuationPending,
    continuationDelayMs: () => continuationPending ? CONTINUATION_DELAY_MS : 0,
    getPatrolMetrics: () => ranchSnapshotSocket === network.getWs() ? { lastPatrol, lastTen } : { lastPatrol: null, lastTen: null },
    reset: () => {
        cursors.all = 0; cursors.clean = 0; cursors.steal = 0;
        ranchSnapshotSocket = null; ranchSnapshotAt = 0; ranchSnapshot = null; ranchSnapshotInFlight = null;
        ranchSnapshotProcessed = new Map();
        ranchEntryVerifiedAt = new Map();
        continuationPending = false;
        ranchCleaningExpStatusCache = null;
        activePatrol = null;
        lastPatrol = null;
        lastTen = null;
        lastRanchSummaryFallbackLogAt = 0; lastRanchSummarySuccessLogAt = 0;
        lastQuotaErrorAt = 0;
    },
};
