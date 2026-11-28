/**
 * 任务系统 - 自动领取任务奖励
 */

const { isAutomationOn } = require('../models/store');
const { sendMsgAsync, networkEvents, waitForSessionReady } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum, log, logWarn, sleep } = require('../utils/utils');
const { createScheduler } = require('./scheduler');
const { recordOperation } = require('./stats');
const { getTodayKey } = require('../utils/date-utils');

let checking = false;
let taskClaimDoneDateKey = '';
let taskClaimLastAt = 0;
const taskScheduler = createScheduler('task');
let taskInfoRequestInFlight = null;
let taskInfoCache = null;
let taskInfoCachedAt = 0;
let taskInfoProcessedAt = 0;
const TASK_INFO_CACHE_TTL_MS = 60000;

function getDateKey() {
    return getTodayKey();
}

// ============ 任务 API ============

async function getTaskInfo() {
    // 任务扫描、任务页和推送处理可能同时刷新任务信息，合并请求避免
    // TaskInfo 在启动/重连阶段堆积 pending，进而误触发全局重连。
    if (taskInfoCache && Date.now() - taskInfoCachedAt < TASK_INFO_CACHE_TTL_MS)
        return taskInfoCache;
    if (taskInfoRequestInFlight) return taskInfoRequestInFlight;
    taskInfoRequestInFlight = (async () => {
        await waitForSessionReady(15000);
        const body = types.TaskInfoRequest.encode(types.TaskInfoRequest.create({})).finish();
        const { body: replyBody } = await sendMsgAsync(
            'gamepb.taskpb.TaskService',
            'TaskInfo',
            body,
            20000,
            { skipGlobalReconnect: true },
        );
        const reply = types.TaskInfoReply.decode(replyBody);
        taskInfoCache = reply;
        taskInfoCachedAt = Date.now();
        return reply;
    })();
    try {
        return await taskInfoRequestInFlight;
    } finally {
        taskInfoRequestInFlight = null;
    }
}

async function claimTaskReward(taskId, doShared = false) {
    const body = types.ClaimTaskRewardRequest.encode(types.ClaimTaskRewardRequest.create({
        id: toLong(taskId),
        do_shared: doShared,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'ClaimTaskReward', body);
    return types.ClaimTaskRewardReply.decode(replyBody);
}

async function claimDailyReward(type, pointIds) {
    if (!types.ClaimDailyRewardRequest || !types.ClaimDailyRewardReply) {
        return { items: [] };
    }
    const body = types.ClaimDailyRewardRequest.encode(types.ClaimDailyRewardRequest.create({
        type: Number(type) || 0,
        point_ids: (pointIds || []).map(id => toLong(id)),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'ClaimDailyReward', body);
    return types.ClaimDailyRewardReply.decode(replyBody);
}

async function claimAllIllustratedRewards() {
    if (!types.ClaimAllRewardsV2Request || !types.ClaimAllRewardsV2Reply) {
        return { items: [], bonus_items: [] };
    }
    const body = types.ClaimAllRewardsV2Request.encode(types.ClaimAllRewardsV2Request.create({
        only_claimable: true,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.illustratedpb.IllustratedService', 'ClaimAllRewardsV2', body);
    return types.ClaimAllRewardsV2Reply.decode(replyBody);
}

async function getTicketBalanceFromBag() {
    try {
        const { getBag, getBagItems } = require('./warehouse');
        const rep = await getBag();
        const items = getBagItems(rep);
        for (const it of (items || [])) {
            if (toNum(it && it.id) === 1002) return Math.max(0, toNum(it && it.count));
        }
        return 0;
    } catch (_) {
        return 0;
    }
}

// ============ 任务分析 ============

function formatTask(t, category = 'main') {
    return {
        id: toNum(t.id),
        desc: t.desc || `任务#${toNum(t.id)}`,
        category,
        progress: toNum(t.progress),
        totalProgress: toNum(t.total_progress),
        isClaimed: t.is_claimed,
        isUnlocked: t.is_unlocked,
        shareMultiple: toNum(t.share_multiple),
        rewards: (t.rewards || []).map(r => ({ id: toNum(r.id), count: toNum(r.count) })),
        canClaim: t.is_unlocked && !t.is_claimed && toNum(t.progress) >= toNum(t.total_progress) && toNum(t.total_progress) > 0
    };
}

/**
 * 分析任务列表，找出可领取的任务
 */
function analyzeTaskList(tasks, category = 'main') {
    const claimable = [];
    for (const task of tasks) {
        const t = formatTask(task, category);
        if (t.canClaim) {
            claimable.push(t);
        }
    }
    return claimable;
}

/**
 * 计算奖励摘要
 */
function getRewardSummary(items) {
    const { getItemById } = require('../config/gameConfig');
    const summary = [];
    for (const item of items) {
        const id = toNum(item.id);
        const count = toNum(item.count);
        if (id === 1 || id === 1001) summary.push(`金币${count}`);
        else if (id === 2 || id === 1101) summary.push(`经验${count}`);
        else if (id === 1002) summary.push(`点券${count}`);
        else {
            const itemInfo = getItemById(id);
            const name = (itemInfo && itemInfo.name) || `物品#${id}`;
            summary.push(`${name}x${count}`);
        }
    }
    return summary.join('/');
}

function buildDailyTasksForDebug(taskInfo) {
    const ti = taskInfo && typeof taskInfo === 'object' ? taskInfo : {};
    const dailyList = Array.isArray(ti.daily_tasks) ? ti.daily_tasks : [];
    if (dailyList.length > 0) return dailyList;
    const merged = [
        ...(Array.isArray(ti.tasks) ? ti.tasks : []),
        ...(Array.isArray(ti.growth_tasks) ? ti.growth_tasks : []),
    ];
    return merged.filter((t) => toNum(t && t.task_type) === 2);
}

async function checkAndClaimActives(actives) {
    const list = Array.isArray(actives) ? actives : [];
    let scanned = 0;
    let claimed = 0;
    let errors = 0;
    for (const active of list) {
        const activeType = toNum(active.type);
        const rewards = active.rewards || [];
        const claimable = rewards.filter(r => toNum(r.status) === 2);
        if (!claimable.length) continue;
        scanned += claimable.length;
        const pointIds = claimable.map(r => toNum(r.point_id)).filter(n => n > 0);
        if (!pointIds.length) continue;
        const typeName = activeType === 1 ? '日活跃' : (activeType === 2 ? '周活跃' : `活跃${activeType}`);
        try {
            log('活跃', `${typeName} 发现 ${pointIds.length} 个可领取奖励`, {
                module: 'task', event: '扫描活跃奖励', result: 'ok', activeType, count: pointIds.length
            });
            const reply = await claimDailyReward(activeType, pointIds);
            const items = reply.items || [];
            if (items.length > 0) {
                log('活跃', `${typeName} 领取: ${getRewardSummary(items)}`, {
                    module: 'task', event: '领取活跃奖励', result: 'ok', activeType, count: items.length
                });
            }
            claimed += pointIds.length;
            await sleep(300);
        } catch (e) {
            errors += 1;
            log('活跃', `${typeName} 领取失败: ${e.message}`, {
                module: 'task', event: '领取活跃奖励', result: 'error', activeType
            });
        }
    }
    return { scanned, claimed, errors };
}

async function checkAndClaimIllustratedRewards() {
    try {
        const beforeTicket = await getTicketBalanceFromBag();
        const reply = await claimAllIllustratedRewards();
        const items = [
            ...(Array.isArray(reply && reply.items) ? reply.items : []),
            ...(Array.isArray(reply && reply.bonus_items) ? reply.bonus_items : []),
        ];
        const afterTicket = await getTicketBalanceFromBag();
        const gainTicket = Math.max(0, afterTicket - beforeTicket);
        if (gainTicket < 200) return false;

        log('任务', `领取成功: 点券${gainTicket}`, {
            module: 'task',
            event: '图鉴奖励',
            result: 'ok',
            scope: 'illustrated',
            count: items.length,
        });
        taskClaimDoneDateKey = getDateKey();
        taskClaimLastAt = Date.now();
        recordOperation('taskClaim', 1);
        return true;
    } catch (_) {
        return false;
    }
}

// ============ 商城购买 ============

async function buyGoods(goodsId, num, price) {
    const body = types.BuyGoodsRequest.encode(types.BuyGoodsRequest.create({
        goods_id: toLong(goodsId),
        num: toLong(num),
        price: toLong(price),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'BuyGoods', body);
    return types.BuyGoodsReply.decode(replyBody);
}

async function getShopGoodsList() {
    const SEED_SHOP_ID = 2;
    const body = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({
        shop_id: toLong(SEED_SHOP_ID),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopInfo', body);
    const reply = types.ShopInfoReply.decode(replyBody);
    return reply.goods_list || [];
}

/**
 * 检测并购买任务所需的种子
 * 匹配「购买N个XX种子」类任务，在商城购买缺少的数量
 */
async function checkAndBuySeedForTasks(taskInfo) {
    if (!taskInfo) return;
    if (!isAutomationOn('task')) return;

    const allTasks = [
        ...(Array.isArray(taskInfo.daily_tasks) ? taskInfo.daily_tasks : []),
        ...(Array.isArray(taskInfo.tasks) ? taskInfo.tasks : []),
    ];

    // 找出购买种子类任务（描述匹配「购买N个XX种子」且未完成）
    const buyTasks = allTasks.filter(t => {
        if (!t || !t.desc) return false;
        if (t.is_claimed) return false;
        const progress = toNum(t.progress);
        const total = toNum(t.total_progress);
        if (progress >= total) return false;
        return /购买\d+个.+种子/.test(t.desc);
    });

    if (buyTasks.length === 0) return;

    // 获取所有种子配置和商店商品列表
    const { getAllSeeds } = require('../config/gameConfig');
    const allSeeds = getAllSeeds();
    let goodsList = null;

    for (const task of buyTasks) {
        try {
            const progress = toNum(task.progress);
            const total = toNum(task.total_progress);
            const needCount = total - progress;
            if (needCount <= 0) continue;

            // 从描述中提取种子名称，如 "购买6个胡萝卜种子" → "胡萝卜"
            const match = task.desc.match(/购买(\d+)个(.+?)种子/);
            if (!match) continue;
            const seedName = match[2].trim();

            // 按名称查找种子
            const seed = allSeeds.find(s => s.name === seedName);
            if (!seed) {
                logWarn('任务', `购买种子任务：未找到名称为"${seedName}"的种子`, {
                    module: 'task', event: '购买任务种子', result: 'not_found', name: seedName
                });
                continue;
            }

            // 获取商店商品列表（延迟加载）
            if (!goodsList) {
                goodsList = await getShopGoodsList();
            }

            // 在商店中找对应的商品
            const goods = goodsList.find(g => toNum(g.item_id) === seed.seedId);
            if (!goods) {
                logWarn('任务', `购买种子任务：商店中找不到种子ID ${seed.seedId}(${seedName})`, {
                    module: 'task', event: '购买任务种子', result: 'goods_not_found', seedId: seed.seedId, name: seedName
                });
                continue;
            }

            const goodsId = toNum(goods.id);
            const price = toNum(goods.price);
            const totalCost = price * needCount;

            // 检查金币是否足够
            const { getUserState } = require('../utils/network');
            const state = getUserState();
            if (state && state.gold !== undefined && totalCost > state.gold) {
                logWarn('任务', `购买种子任务：金币不足！需要 ${totalCost}，当前 ${state.gold}`, {
                    module: 'task', event: '购买任务种子', result: 'insufficient_gold',
                    need: totalCost, current: state.gold, name: seedName, needCount
                });
                continue;
            }

            log('任务', `购买种子任务：正在购买 ${seedName}种子 x${needCount}`, {
                module: 'task', event: '购买任务种子', result: 'start', name: seedName, count: needCount
            });

            const buyReply = await buyGoods(goodsId, needCount, price);
            if (buyReply.get_items && buyReply.get_items.length > 0) {
                const gotCount = buyReply.get_items.reduce((sum, it) => sum + toNum(it.count), 0);
                log('任务', `购买种子任务：已购买 ${seedName}种子 x${gotCount}，花费 ${price * needCount} 金币`, {
                    module: 'task', event: '购买任务种子', result: 'ok', name: seedName, count: gotCount
                });
            } else {
                logWarn('任务', `购买种子任务：购买 ${seedName}种子 返回无物品`, {
                    module: 'task', event: '购买任务种子', result: 'no_items', name: seedName
                });
            }
        } catch (e) {
            logWarn('任务', `购买种子任务失败: ${e.message}`, {
                module: 'task', event: '购买任务种子', result: 'error', error: e.message
            });
        }
    }
}

/**
 * 检测并执行"打开好友面板"类任务
 */
async function checkAndOpenFriendPanel(taskInfo) {
    return; // 跳过"打开好友面板"任务
    if (!taskInfo) return;
    if (!isAutomationOn('task')) return;

    const allTasks = [
        ...(Array.isArray(taskInfo.daily_tasks) ? taskInfo.daily_tasks : []),
        ...(Array.isArray(taskInfo.tasks) ? taskInfo.tasks : []),
    ];

    const hasPanelTask = allTasks.some(t => {
        if (!t || !t.desc) return false;
        if (t.is_claimed) return false;
        const progress = toNum(t.progress);
        const total = toNum(t.total_progress);
        if (progress >= total) return false;
        return t.desc.includes('打开好友面板');
    });

    if (!hasPanelTask) return;

    log('任务', '检测到"打开好友面板"任务，正在打开好友面板...', {
        module: 'task', event: '打开好友面板', result: 'start'
    });

    try {
        // 调用 GetGameFriends 接口模拟打开好友面板
        const body = types.GetGameFriendsRequest.encode(types.GetGameFriendsRequest.create({
            gids: [],
        })).finish();
        const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'GetGameFriends', body);
        const reply = types.GetAllFriendsReply.decode(replyBody);
        const count = Array.isArray(reply.game_friends) ? reply.game_friends.length : 0;
        log('任务', `打开好友面板完成，当前好友数 ${count}`, {
            module: 'task', event: '打开好友面板', result: 'ok', count
        });
    } catch (e) {
        logWarn('任务', `打开好友面板失败: ${e.message}`, {
            module: 'task', event: '打开好友面板', result: 'error', error: e.message
        });
    }
}

// ============ 自动领取 ============

async function checkAndClaimTasks() {
    if (checking) return;
    if (!isAutomationOn('task')) return;
    checking = true;
    try {
        const reply = await getTaskInfo();
        if (taskInfoCachedAt > 0 && taskInfoCachedAt === taskInfoProcessedAt)
            return;
        taskInfoProcessedAt = taskInfoCachedAt;
        if (!reply.task_info) { checking = false; return; }

        const taskInfo = reply.task_info;
        const dailyAll = buildDailyTasksForDebug(taskInfo);

        const dailyClaimable = analyzeTaskList(dailyAll, 'daily');
        const allTasks = Array.isArray(taskInfo.tasks) ? taskInfo.tasks : [];
        const growthClaimable = analyzeTaskList(allTasks.filter(t => Number(t && t.task_type) === 1), 'growth');
        const mainClaimable = analyzeTaskList(allTasks.filter(t => Number(t && t.task_type) !== 1 && Number(t && t.task_type) !== 2), 'main');
        const claimable = [...dailyClaimable, ...growthClaimable, ...mainClaimable];
        if (claimable.length > 0) {
            log('任务', `发现 ${claimable.length} 个可领取任务`, {
                module: 'task', event: '扫描任务', result: 'ok', count: claimable.length
            });
            if (dailyClaimable.length > 0) {
                log('任务', `每日任务可领取: ${dailyClaimable.map(t => t.desc).join('，')}`, {
                    module: 'task', event: '扫描任务', result: 'ok', count: dailyClaimable.length, scope: 'daily'
                });
            }
            let dailyClaimSuccess = 0;
            for (const task of claimable) {
                const ok = await doClaim(task);
                if (task.category === 'daily' && ok) dailyClaimSuccess += 1;
            }
            if (dailyClaimable.length > 0 && dailyClaimSuccess === 0) {
                log('任务', '每日任务本次未领取成功', {
                    module: 'task', event: '领取任务', result: 'none', scope: 'daily'
                });
            }
        }
        await checkAndBuySeedForTasks(taskInfo);
        await checkAndOpenFriendPanel(taskInfo);
        await checkAndClaimActives(taskInfo.actives || []);
        await checkAndClaimIllustratedRewards();
    } catch (e) {
        if (!e.message.includes('连接未打开')) {
            logWarn('任务', `检查任务失败: ${e.message}`, {
                module: 'task', event: '扫描任务', result: 'error'
            });
        }
    } finally {
        checking = false;
    }
}

async function doClaim(task) {
    try {
        const useShare = task.shareMultiple > 1;
        const multipleStr = useShare ? ` (${task.shareMultiple}倍)` : '';

        const claimReply = await claimTaskReward(task.id, useShare);
        const items = claimReply.items || [];
        const rewardStr = items.length > 0 ? getRewardSummary(items) : '无';

        const categoryName = task.category === 'daily' ? '每日任务' : (task.category === 'growth' ? '成长任务' : '任务');
        log('任务', `领取(${categoryName}): ${task.desc}${multipleStr} → ${rewardStr}`, {
            module: 'task', event: '领取任务', result: 'ok', taskId: task.id, shared: useShare
        });
        taskClaimDoneDateKey = getDateKey();
        taskClaimLastAt = Date.now();
        recordOperation('taskClaim', 1);
        await sleep(300);
        return true;
    } catch (_) {
        // 领取失败静默处理
        return false;
    }
}

function onTaskInfoNotify(taskInfo) {
    if (!taskInfo) return;
    taskInfoCache = { task_info: taskInfo };
    taskInfoCachedAt = Date.now();
    if (!isAutomationOn('task')) return;

    const allTasks = Array.isArray(taskInfo.tasks) ? taskInfo.tasks : [];
    const claimable = [
        ...analyzeTaskList(taskInfo.daily_tasks || [], 'daily'),
        ...analyzeTaskList(allTasks.filter(t => Number(t && t.task_type) === 1), 'growth'),
        ...analyzeTaskList(allTasks.filter(t => Number(t && t.task_type) !== 1 && Number(t && t.task_type) !== 2), 'main'),
    ];
    const actives = taskInfo.actives || [];
    const hasClaimable = claimable.length > 0;
    const hasPendingPanelTask = (taskInfo.daily_tasks || []).concat(taskInfo.tasks || []).some(t => {
        if (!t || !t.desc) return false;
        if (t.is_claimed) return false;
        return toNum(t.progress) < toNum(t.total_progress) && t.desc.includes('打开好友面板');
    });
    if (!hasClaimable && !hasPendingPanelTask && actives.length === 0) return;
    if (hasClaimable) log('任务', `有 ${claimable.length} 个任务可领取，准备自动领取...`, {
        module: 'task', event: '领取任务', result: 'plan', count: claimable.length
    });
    taskScheduler.setTimeoutTask('task_claim_debounce', 1000, async () => {
        if (hasClaimable) await claimTasksFromList(claimable);
        await checkAndBuySeedForTasks(taskInfo);
        await checkAndOpenFriendPanel(taskInfo);
        await checkAndClaimActives(actives);
        await checkAndClaimIllustratedRewards();
    });
}

async function claimTasksFromList(claimable) {
    if (!isAutomationOn('task')) return;
    for (const task of claimable) {
        await doClaim(task);
    }
}

// ============ 初始化 ============

function initTaskSystem() {
    cleanupTaskSystem();
    networkEvents.on('taskInfoNotify', onTaskInfoNotify);
    taskScheduler.setTimeoutTask('task_init_bootstrap', 4000, () => {
        checkAndClaimTasks();
    });
}

function cleanupTaskSystem() {
    networkEvents.off('taskInfoNotify', onTaskInfoNotify);
    taskScheduler.clearAll();
    checking = false;
    taskInfoRequestInFlight = null;
    taskInfoCache = null;
    taskInfoCachedAt = 0;
    taskInfoProcessedAt = 0;
}

module.exports = {
    checkAndClaimTasks,
    initTaskSystem,
    cleanupTaskSystem,
    claimTaskReward,
    doClaim, // 供手动领取使用
    getTaskClaimDailyState: () => ({
        key: 'task_claim',
        doneToday: taskClaimDoneDateKey === getDateKey(),
        lastClaimAt: taskClaimLastAt,
    }),
    getTaskDailyStateLikeApp: async () => {
        try {
            const reply = await getTaskInfo();
            const ti = reply && reply.task_info ? reply.task_info : {};
            const dailyAll = buildDailyTasksForDebug(ti);
            const completedDaily = dailyAll.filter((t) => {
                const progress = toNum(t && t.progress);
                const totalProgress = toNum(t && t.total_progress);
                return totalProgress > 0 && progress >= totalProgress;
            });
            const completedCount = Math.min(3, completedDaily.length);
            const pendingDaily = dailyAll.filter((t) => {
                const isUnlocked = !!(t && t.is_unlocked);
                const isClaimed = !!(t && t.is_claimed);
                const totalProgress = toNum(t && t.total_progress);
                return isUnlocked && !isClaimed && totalProgress > 0;
            });
            const dailyClaimable = analyzeTaskList(dailyAll, 'daily');
            return {
                key: 'task_claim',
                // 每日任务总数按 3 计算，完成口径为 progress >= total_progress
                doneToday: completedCount >= 3,
                lastClaimAt: taskClaimLastAt,
                claimableCount: dailyClaimable.length,
                pendingCount: pendingDaily.length,
                completedCount,
                totalCount: 3,
            };
        } catch (_) {
            return {
                key: 'task_claim',
                doneToday: false,
                lastClaimAt: taskClaimLastAt,
                claimableCount: 0,
                pendingCount: 0,
                completedCount: 0,
                totalCount: 3,
            };
        }
    },
    claimAllIllustratedRewards,
    getGrowthTaskStateLikeApp: async () => {
        try {
            const reply = await getTaskInfo();
            const ti = reply && reply.task_info ? reply.task_info : {};
            // 成长任务在 tasks (field 3) 中按 task_type=1 区分
            // growth_tasks (field 1) 可能为空
            const allTasks = Array.isArray(ti.tasks) ? ti.tasks : [];
            const growthList = allTasks.filter(t => Number(t && t.task_type) === 1);
            const tasks = growthList.map((t) => {
                const progress = Math.max(0, toNum(t && t.progress));
                const totalProgress = Math.max(0, toNum(t && t.total_progress));
                const isClaimed = !!(t && t.is_claimed);
                const isUnlocked = !!(t && t.is_unlocked);
                const isCompleted = totalProgress > 0 && progress >= totalProgress;
                return {
                    id: toNum(t && t.id),
                    desc: (t && t.desc) || `成长任务#${toNum(t && t.id)}`,
                    progress,
                    totalProgress,
                    isClaimed,
                    isUnlocked,
                    isCompleted,
                };
            });
            const totalCount = tasks.length;
            const completedCount = tasks.filter((t) => t.isCompleted).length;
            return {
                key: 'growth_task',
                doneToday: totalCount > 0 && completedCount >= totalCount,
                completedCount,
                totalCount,
                tasks,
            };
        } catch (e) {
            log('成长任务', `异常: ${e?.message || e}`, { module: 'task' });
            return {
                key: 'growth_task',
                doneToday: false,
                completedCount: 0,
                totalCount: 0,
                tasks: [],
            };
        }
    },
};
