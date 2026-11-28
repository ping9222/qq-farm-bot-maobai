/** 日期/时间工具：所有游戏日历计算统一使用服务器时间和 UTC+8。 */

const { getServerTimeMs, normalizeServerTimeMs } = require('./utils');

const GAME_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 数字补零到至少两位
 * @param {number} n
 * @returns {string}
 */
function pad2(n) {
    return String(n).padStart(2, '0');
}

/**
 * 格式化为 "YYYY-MM-DD HH:mm:ss"
 * @param {Date|number} [date] 省略时使用推算的服务器时间
 * @returns {string}
 */
function resolveEpochMs(value) {
    if (value === undefined || value === null) return getServerTimeMs();
    if (value instanceof Date) return value.getTime();
    const normalized = normalizeServerTimeMs(value);
    return normalized || getServerTimeMs();
}

function getGameDate(value) {
    return new Date(resolveEpochMs(value) + GAME_TIMEZONE_OFFSET_MS);
}

function formatLocalDateTime24(date) {
    const d = getGameDate(date);
    const y = d.getUTCFullYear();
    const m = pad2(d.getUTCMonth() + 1);
    const day = pad2(d.getUTCDate());
    const hh = pad2(d.getUTCHours());
    const mm = pad2(d.getUTCMinutes());
    const ss = pad2(d.getUTCSeconds());
    return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

function formatWallClockDateTime24(value) {
    const epochMs = value instanceof Date ? value.getTime() : normalizeServerTimeMs(value);
    const d = new Date((epochMs || Date.now()) + GAME_TIMEZONE_OFFSET_MS);
    const y = d.getUTCFullYear();
    const m = pad2(d.getUTCMonth() + 1);
    const day = pad2(d.getUTCDate());
    const hh = pad2(d.getUTCHours());
    const mm = pad2(d.getUTCMinutes());
    const ss = pad2(d.getUTCSeconds());
    return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

/**
 * 格式化为 "YYYY-MM-DD"（用于跨天检测 / 每日统计键）
 * @param {Date|number} [date] 省略时使用推算的服务器时间
 * @returns {string}
 */
function getTodayKey(date) {
    const d = getGameDate(date);
    const y = d.getUTCFullYear();
    const m = pad2(d.getUTCMonth() + 1);
    const day = pad2(d.getUTCDate());
    return `${y}-${m}-${day}`;
}

/**
 * 兼容旧调用名，返回 UTC+8 游戏日期（同 getTodayKey）
 * @param {Date|number} [date] 省略时使用推算的服务器时间
 * @returns {string}
 */
function getLocalDateKey(date) {
    return getTodayKey(date);
}

function parseClockMinutes(value) {
    const match = String(value || '').match(/^(\d{1,2}):(\d{1,2})$/);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (!Number.isInteger(hours) || !Number.isInteger(minutes)
        || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return hours * 60 + minutes;
}

function getGameClockMinutes(date) {
    const d = getGameDate(date);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function getGameWeekday(date) {
    return getGameDate(date).getUTCDay();
}

function isGameTimeInRange(start, end, date) {
    const from = parseClockMinutes(start);
    const to = parseClockMinutes(end);
    if (from === null || to === null) return false;
    const current = getGameClockMinutes(date);
    if (from === to) return true;
    return from < to
        ? current >= from && current < to
        : current >= from || current < to;
}

module.exports = {
    GAME_TIMEZONE_OFFSET_MS,
    pad2,
    resolveEpochMs,
    getGameDate,
    formatLocalDateTime24,
    formatWallClockDateTime24,
    getTodayKey,
    getLocalDateKey,
    parseClockMinutes,
    getGameClockMinutes,
    getGameWeekday,
    isGameTimeInRange,
};
