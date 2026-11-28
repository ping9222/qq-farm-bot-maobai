'use strict';

// Slow individual RPCs do not imply a stalled connection. Combine failures with
// sustained silence, leaving heartbeat traffic available to establish recovery.
const GATEWAY_DEGRADED_SILENCE_MS = 15000;
const GATEWAY_TIMEOUT_STREAK_LIMIT = 2;
const GATEWAY_SILENCE_MS = 40000;
const BUSINESS_BACKOFF_MIN_MS = 30000;
const BUSINESS_BACKOFF_MAX_MS = 60000;

function isGatewayBackoffActive(load, now = Date.now()) {
    return Number(load && load.backoffUntil) > now;
}

function getGatewayBusinessBlockReason(load, now = Date.now()) {
    if (!load || load.connected === false) return '连接未打开';
    if (load.loggedIn === false) return '登录尚未完成';
    if (isGatewayBackoffActive(load, now)) return '服务器限流退避中';
    const silentFor = Number(load.lastInboundAgeMs) || 0;
    const silence = `${Math.floor(silentFor / 1000)}s 无入站数据`;
    if (silentFor >= GATEWAY_SILENCE_MS) return silence;
    if (silentFor >= GATEWAY_DEGRADED_SILENCE_MS) {
        if (Number(load.consecutiveRequestTimeouts) >= GATEWAY_TIMEOUT_STREAK_LIMIT) {
            return `连续 ${load.consecutiveRequestTimeouts} 次请求超时且 ${silence}`;
        }
        if (Number(load.heartbeatMisses) > 0) return `心跳未响应且 ${silence}`;
    }
    return '';
}

function isGatewayHealthyForBusiness(load, now = Date.now()) {
    return getGatewayBusinessBlockReason(load, now) === '';
}

function nextBusinessBackoffMs(previousBackoffMs = 0) {
    const previous = Number(previousBackoffMs) || 0;
    return previous <= 0
        ? BUSINESS_BACKOFF_MIN_MS
        : Math.min(BUSINESS_BACKOFF_MAX_MS, previous * 2);
}

function isGatewayYieldError(error) {
    if (!error) return false;
    if (error.code === 'GATEWAY_YIELD' || error.name === 'GatewayBusyError') return true;
    const message = String(error.message || error);
    return /网关退避|请求等待队列已满|stage=queued|连接未打开|尚未登录|已让路/.test(message);
}

module.exports = {
    GATEWAY_DEGRADED_SILENCE_MS,
    GATEWAY_TIMEOUT_STREAK_LIMIT,
    GATEWAY_SILENCE_MS,
    BUSINESS_BACKOFF_MIN_MS,
    BUSINESS_BACKOFF_MAX_MS,
    isGatewayBackoffActive,
    getGatewayBusinessBlockReason,
    isGatewayHealthyForBusiness,
    nextBusinessBackoffMs,
    isGatewayYieldError,
};
