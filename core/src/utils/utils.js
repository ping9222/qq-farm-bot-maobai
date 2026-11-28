/**
 * 通用工具函数
 */

const Long = require('long');
const { createModuleLogger, sanitizeMeta } = require('../services/logger');
const coreLogger = createModuleLogger('core');

// ============ 服务器时间状态 ============
let serverTimeMs = 0;
let localTimeAtSync = 0;
const GAME_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;

// ============ 类型转换 ============
function toLong(val) {
    return Long.fromNumber(val);
}

function toNum(val) {
    if (Long.isLong(val)) return val.toNumber();
    return val || 0;
}

// ============ 时间相关 ============
function now() {
    const d = new Date(getServerTimeMs() + GAME_TIMEZONE_OFFSET_MS);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
}

/** 获取当前推算的服务器时间(毫秒) */
function getServerTimeMs() {
    if (!serverTimeMs) return Date.now();
    return serverTimeMs + (Date.now() - localTimeAtSync);
}

/** 获取当前推算的服务器时间(秒) */
function getServerTimeSec() {
    return Math.floor(getServerTimeMs() / 1000);
}

/** 将服务端返回的秒级或毫秒级时间戳统一为毫秒。 */
function normalizeServerTimeMs(value) {
    const numeric = Number(toNum(value));
    if (!Number.isFinite(numeric) || numeric <= 0) return 0;
    return numeric >= 1e12 ? Math.floor(numeric) : Math.floor(numeric * 1000);
}

/** 同步服务器时间，兼容秒级和毫秒级时间戳。 */
function syncServerTime(value) {
    const normalized = normalizeServerTimeMs(value);
    if (!normalized) return false;
    serverTimeMs = normalized;
    localTimeAtSync = Date.now();
    return true;
}

function resetServerTime() {
    serverTimeMs = 0;
    localTimeAtSync = 0;
}

/**
 * 将时间戳归一化为秒级
 * 大于 1e12 认为是毫秒级，转换为秒级
 */
function toTimeSec(val) {
    const n = toNum(val);
    if (n <= 0) return 0;
    if (n > 1e12) return Math.floor(n / 1000);
    return n;
}

// ============ 日志 ============
let logHook = null;
function setLogHook(hook) { logHook = hook; }

function normalizeMeta(meta) {
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
    return sanitizeMeta(meta);
}

function resolveModuleTag(moduleName) {
    const moduleMap = {
        farm: '农场',
        friend: '好友',
        warehouse: '仓库',
        task: '任务',
        system: '系统',
    };
    const m = String(moduleName || '').trim();
    return moduleMap[m] || '系统';
}

function inferModuleFromTag(tag) {
    const t = String(tag || '').trim();
    const tagMap = {
        农场: 'farm',
        商店: 'warehouse',
        购买: 'warehouse',
        仓库: 'warehouse',
        好友: 'friend',
        任务: 'task',
        活跃: 'task',
        系统: 'system',
        错误: 'system',
        WS: 'system',
        心跳: 'system',
        推送: 'system',
    };
    return tagMap[t] || 'system';
}

function normalizeLogArgs(arg1, arg2, arg3) {
    // 新写法: log(msg, meta)
    if (typeof arg2 !== 'string') {
        return {
            tag: '',
            msg: String(arg1 || ''),
            meta: arg2 || null,
        };
    }
    // 兼容旧写法: log(tag, msg, meta)
    return {
        tag: String(arg1 || ''),
        msg: String(arg2 || ''),
        meta: arg3 || null,
    };
}

function log(arg1, arg2, arg3 = null) {
    const { tag, msg, meta } = normalizeLogArgs(arg1, arg2, arg3);
    const safeMeta = normalizeMeta(meta);
    if (!safeMeta.module) safeMeta.module = inferModuleFromTag(tag);
    const displayTag = resolveModuleTag(safeMeta.module);
    coreLogger.info(msg, { tag: displayTag, ...safeMeta });
    if (logHook) {
        try { logHook(displayTag, msg, false, safeMeta); } catch {}
    }
}

function logWarn(arg1, arg2, arg3 = null) {
    const { tag, msg, meta } = normalizeLogArgs(arg1, arg2, arg3);
    const safeMeta = normalizeMeta(meta);
    if (!safeMeta.module) safeMeta.module = inferModuleFromTag(tag);
    const displayTag = resolveModuleTag(safeMeta.module);
    coreLogger.warn(msg, { tag: displayTag, ...safeMeta });
    if (logHook) {
        try { logHook(displayTag, msg, true, safeMeta); } catch {}
    }
}

// ============ 好友扫描锁 ============
let friendScanLock = false;

function tryAcquireFriendScanLock() {
    if (friendScanLock) return false;
    friendScanLock = true;
    return true;
}

function releaseFriendScanLock() {
    friendScanLock = false;
}

// ============ 异步工具 ============
function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

function randomDelay(minMs, maxMs) {
    const min = Math.max(0, Math.floor(minMs) || 0);
    const max = Math.max(min, Math.floor(maxMs) || min);
    const delay = min + Math.floor(Math.random() * (max - min + 1));
    return new Promise(r => setTimeout(r, delay));
}

module.exports = {
    toLong, toNum, now,
    setLogHook,
    getServerTimeMs, getServerTimeSec, normalizeServerTimeMs, syncServerTime, resetServerTime, toTimeSec,
    log, logWarn, sleep, randomDelay,
    tryAcquireFriendScanLock, releaseFriendScanLock,
};
