const process = require('node:process');
const path = require('node:path');
const { getTodayKey } = require('../utils/date-utils');
const { getDataDir } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');

function getStatsFilePath(accountId) {
    const dataDir = process.env.FARM_DATA_DIR || getDataDir();
    return path.join(dataDir, 'stats', `${accountId}.json`);
}

function loadPersistedStats(accountId) {
    try {
        const filePath = getStatsFilePath(accountId);
        return readJsonFile(filePath, () => null);
    } catch {
        return null;
    }
}

function savePersistedStats(accountId, data) {
    try {
        const filePath = getStatsFilePath(accountId);
        writeJsonFileAtomic(filePath, data);
    } catch {
        // ignore
    }
}

const operations = {
    harvest: 0,
    water: 0,
    weed: 0,
    bug: 0,
    fertilize: 0,
    plant: 0,
    steal: 0,
    helpWater: 0,
    helpWeed: 0,
    helpBug: 0,
    taskClaim: 0,
    sell: 0,
    upgrade: 0,
    levelUp: 0,
    tongQiGift: 0,
};

const TONG_QI_GIFT_DAILY_LIMIT = 30;

let currentDateKey = null;

const lastState = {
    gold: -1,
    exp: -1,
    coupon: -1,
};

const initialState = {
    gold: null,
    exp: null,
    coupon: null,
};

const session = {
    goldGained: 0,
    expGained: 0,
    couponGained: 0,
    sellGoldGained: 0,
    lastExpGain: 0,
    lastGoldGain: 0,
    startedAt: Date.now(),
};

let currentAccountId = null;
let saveTimer = null;

function recordOperation(type, count = 1) {
    checkAndResetDailyStats();
    if (operations[type] !== undefined) {
        operations[type] += count;
        scheduleSave();
    }
}

function checkAndResetDailyStats() {
    if (!currentAccountId) return;
    const todayKey = getTodayKey();
    if (currentDateKey && currentDateKey !== todayKey) {
        console.warn(`[统计] 检测到跨天，重置每日统计 (${currentDateKey} -> ${todayKey})`);
        Object.keys(operations).forEach((key) => {
            operations[key] = 0;
        });
        // 跨天时把"今日增量"基线推到当前最新值, 让金币/经验/点券增量从 0 重新累计
        // 注意: session.goldGained 等会在下一次 updateStats/recomputeSessionTotals 时
        // 根据 currentGold - initialState.gold 重新计算
        if (lastState.gold !== -1) initialState.gold = lastState.gold;
        if (lastState.exp !== -1) initialState.exp = lastState.exp;
        if (lastState.coupon !== -1) initialState.coupon = lastState.coupon;
        session.goldGained = 0;
        session.expGained = 0;
        session.couponGained = 0;
        session.sellGoldGained = 0;
        scheduleSave();
    }
    currentDateKey = todayKey;
}

function scheduleSave() {
    if (!currentAccountId) return;
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        doSave();
    }, 2000);
}

function doSave() {
    if (!currentAccountId) return;
    const todayKey = getTodayKey();
    const data = {
        date: todayKey,
        operations: { ...operations },
        sellGoldGained: session.sellGoldGained,
        initialState: { ...initialState },
        savedAt: Date.now(),
    };
    // 保留主进程直接写入的 tongQiGift（防止被 worker 的旧内存值覆盖）
    try {
        const existing = loadPersistedStats(currentAccountId);
        if (existing && existing.date === data.date && existing.operations
            && existing.operations.tongQiGift > (data.operations.tongQiGift || 0)) {
            data.operations.tongQiGift = Number(existing.operations.tongQiGift);
        }
    } catch (_) {}
    savePersistedStats(currentAccountId, data);
}

function recordSellGold(deltaGold) {
    const delta = Number.isFinite(Number(deltaGold)) ? Number(deltaGold) : 0;
    if (delta <= 0) return;
    checkAndResetDailyStats();
    session.sellGoldGained += delta;
    scheduleSave();
}

function recordTongQiGift(count = 1) {
    const increment = Math.floor(Number(count));
    if (!Number.isFinite(increment) || increment <= 0) return;
    checkAndResetDailyStats();
    operations.tongQiGift += increment;
    scheduleSave();
}

function getTongQiGiftCount() {
    checkAndResetDailyStats();
    return operations.tongQiGift || 0;
}

function initStats(gold, exp, coupon = 0) {
    const g = Number.isFinite(Number(gold)) ? Number(gold) : 0;
    const e = Number.isFinite(Number(exp)) ? Number(exp) : 0;
    const c = Number.isFinite(Number(coupon)) ? Number(coupon) : 0;
    lastState.gold = g;
    lastState.exp = e;
    lastState.coupon = c;
    initialState.gold = g;
    initialState.exp = e;
    initialState.coupon = c;
}

function initStatsWithPersistence(accountId, gold, exp, coupon = 0) {
    currentAccountId = accountId;
    const todayKey = getTodayKey();
    currentDateKey = todayKey;
    const saved = loadPersistedStats(accountId);

    initStats(gold, exp, coupon);

    if (saved && saved.date === todayKey) {
        Object.keys(saved.operations || {}).forEach((key) => {
            if (operations[key] !== undefined) {
                operations[key] = Number(saved.operations[key]) || 0;
            }
        });
        session.sellGoldGained = Number(saved.sellGoldGained) || 0;
        // 恢复初始状态（金币/经验/点券），使跨重启的增量统计不中断
        if (saved.initialState) {
            initialState.gold = Number(saved.initialState.gold) || gold;
            initialState.exp = Number(saved.initialState.exp) || exp;
            initialState.coupon = Number(saved.initialState.coupon) || coupon;
        }
        console.warn(`[统计] 已恢复今日统计数据: ${JSON.stringify(saved.operations)}`);
    } else {
        Object.keys(operations).forEach((key) => {
            operations[key] = 0;
        });
        // 跨天/首次启动时, 把今日增量基线设为当前最新值, 让 session 增量从 0 重新累计
        session.goldGained = 0;
        session.expGained = 0;
        session.couponGained = 0;
        session.sellGoldGained = 0;
        if (saved) {
            console.warn(`[统计] 日期已变更，重置统计 (${saved.date} -> ${todayKey})`);
        }
    }
}

function updateStats(currentGold, currentExp) {
    if (lastState.gold === -1) lastState.gold = currentGold;
    if (lastState.exp === -1) lastState.exp = currentExp;

    if (currentGold > lastState.gold) {
        const delta = currentGold - lastState.gold;
        session.lastGoldGain = delta;
    } else if (currentGold < lastState.gold) {
        session.lastGoldGain = 0;
    }
    lastState.gold = currentGold;

    if (currentExp > lastState.exp) {
        const delta = currentExp - lastState.exp;
        const now = Date.now();
        if (delta === session.lastExpGain && (now - (session.lastExpTime || 0) < 1000)) {
            // console.warn(`[系统] 忽略重复经验增量 +${delta}`);
        } else {
            session.lastExpGain = delta;
            session.lastExpTime = now;
            // console.warn(`[系统] 经验 +${delta} (总计: ${currentExp})`);
        }
    } else {
        session.lastExpGain = 0;
    }
    lastState.exp = currentExp;
}

function recordGoldExp(gold, exp) {
    updateStats(gold, exp);
}

function setInitialValues(gold, exp, coupon = 0) {
    initStats(gold, exp, coupon);
}

function resetSessionGains() {
    session.goldGained = 0;
    session.expGained = 0;
    session.couponGained = 0;
    session.lastGoldGain = 0;
    session.lastExpGain = 0;
    session.lastExpTime = 0;
}

function recomputeSessionTotals(currentGold, currentExp, currentCoupon) {
    if (initialState.gold === null || initialState.exp === null || initialState.coupon === null) {
        initialState.gold = currentGold;
        initialState.exp = currentExp;
        initialState.coupon = currentCoupon;
    }
    session.goldGained = currentGold - initialState.gold;
    session.expGained = currentExp - initialState.exp;
    session.couponGained = currentCoupon - initialState.coupon;
}

function getStats(statusData, userState, connected, limits) {
    checkAndResetDailyStats();
    const statusObj = (statusData && typeof statusData === 'object') ? statusData : {};
    const userObj = (userState && typeof userState === 'object') ? userState : {};

    const rawGold = (userObj.gold !== null && userObj.gold !== undefined) ? userObj.gold : statusObj.gold;
    const rawExp = (userObj.exp !== null && userObj.exp !== undefined) ? userObj.exp : statusObj.exp;
    const rawCoupon = (userObj.coupon !== null && userObj.coupon !== undefined) ? userObj.coupon : statusObj.coupon;
    const rawGoldBean = (userObj.goldBean !== null && userObj.goldBean !== undefined) ? userObj.goldBean : statusObj.goldBean;
    const rawDiamond = (userObj.diamond !== null && userObj.diamond !== undefined) ? userObj.diamond : statusObj.diamond;
    const currentGold = Number.isFinite(Number(rawGold)) ? Number(rawGold) : 0;
    const currentExp = Number.isFinite(Number(rawExp)) ? Number(rawExp) : 0;
    const currentCoupon = Number.isFinite(Number(rawCoupon)) ? Number(rawCoupon) : 0;
    const currentGoldBean = Number.isFinite(Number(rawGoldBean)) ? Number(rawGoldBean) : 0;
    const currentDiamond = Number.isFinite(Number(rawDiamond)) ? Number(rawDiamond) : 0;

    if (connected) {
        updateStats(currentGold, currentExp);
        recomputeSessionTotals(currentGold, currentExp, currentCoupon);
    }

    const operationsSnapshot = { ...operations };
    return {
        connection: { connected },
        status: {
            name: userObj.name || statusObj.name,
            gid: statusObj.gid || userObj.gid || 0,
            level: statusObj.level || userObj.level || 0,
            gold: currentGold,
            coupon: Number.isFinite(Number(userObj.coupon)) ? Number(userObj.coupon) : 0,
            goldBean: currentGoldBean,
            diamond: currentDiamond,
            exp: currentExp,
            platform: userObj.platform || statusObj.platform || 'qq',
        },
        uptime: Math.floor((Date.now() - session.startedAt) / 1000),
        operations: operationsSnapshot,
        sessionExpGained: session.expGained,
        sessionGoldGained: session.goldGained,
        sessionCouponGained: session.couponGained,
        lastExpGain: session.lastExpGain,
        lastGoldGain: session.lastGoldGain,
        tongQiGiftCount: operations.tongQiGift || 0,
        sellGoldGained: session.sellGoldGained,
        avatarUrl: userObj.avatarUrl || '',
        limits,
    };
}

function saveStats() {
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    doSave();
}

module.exports = {
    recordOperation,
    recordSellGold,
    recordTongQiGift,
    getTongQiGiftCount,
    getTongQiGiftLimit: () => TONG_QI_GIFT_DAILY_LIMIT,
    initStats,
    initStatsWithPersistence,
    updateStats,
    setInitialValues,
    recordGoldExp,
    resetSessionGains,
    getStats,
    saveStats,
    getTodayKey,
    loadPersistedStats,
    checkAndResetDailyStats,
};
