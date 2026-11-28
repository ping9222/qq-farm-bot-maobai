'use strict';

const { sendMsgAsync, getGatewayLoad, networkEvents } = require('../utils/network');
const { isGatewayHealthyForBusiness } = require('../utils/low-priority-gate');
const { types } = require('../utils/proto');
const { getServerTimeSec, logWarn, toNum } = require('../utils/utils');

const CACHE_TTL_MS = 5 * 60 * 1000;
const RETRY_LOG_INTERVAL_MS = 60 * 1000;

let activityWindows = new Map();
let loadedAt = 0;
let pendingRefresh = null;
let lastFailureLogAt = 0;

function toWindow(row) {
    const id = String(toNum(row && (row.id ?? row.activity_id)) || '').trim();
    if (!id) return null;
    return {
        id,
        name: String(row && row.name || ''),
        beginTime: toNum(row && (row.start_time ?? row.begin_time)),
        endTime: toNum(row && row.end_time),
    };
}

function decodeActivityWindows(reply) {
    const windows = new Map();
    const add = (row) => {
        const window = toWindow(row);
        if (window) windows.set(window.id, window);
    };

    for (const row of (Array.isArray(reply && reply.all_activities) ? reply.all_activities : [])) add(row);
    for (const group of (Array.isArray(reply && reply.groups) ? reply.groups : [])) {
        add(group && group.head);
        for (const child of (Array.isArray(group && group.children) ? group.children : [])) {
            add(child && child.head);
        }
    }
    return windows;
}

async function refreshActivityWindows() {
    if (pendingRefresh) return pendingRefresh;
    if (!isGatewayHealthyForBusiness(getGatewayLoad())) {
        const error = new Error('网关无回包或正在退避，延后活动时间同步');
        error.code = 'GATEWAY_YIELD';
        throw error;
    }
    pendingRefresh = (async () => {
        if (!types.ActivityListRequest || !types.ZongxiangListReply) {
            throw new Error('活动时间协议尚未加载');
        }
        const body = types.ActivityListRequest.encode(types.ActivityListRequest.create({})).finish();
        const { body: replyBody } = await sendMsgAsync(
            'gamepb.activitypb.ActivityService',
            'List',
            body,
            10000,
            { skipGlobalReconnect: true },
        );
        const nextWindows = decodeActivityWindows(types.ZongxiangListReply.decode(replyBody));
        if (nextWindows.size === 0) throw new Error('活动列表没有返回时间配置');
        activityWindows = nextWindows;
        loadedAt = Date.now();
        return activityWindows;
    })();
    try {
        return await pendingRefresh;
    } finally {
        pendingRefresh = null;
    }
}

function invalidateActivityWindows() {
    loadedAt = 0;
}

async function getSellConditionContext() {
    const fresh = loadedAt > 0 && Date.now() - loadedAt < CACHE_TTL_MS;
    if (!fresh) {
        try {
            await refreshActivityWindows();
        } catch (error) {
            const now = Date.now();
            if (now - lastFailureLogAt >= RETRY_LOG_INTERVAL_MS) {
                lastFailureLogAt = now;
                const message = error && error.message || error;
                if (error && error.code === 'GATEWAY_YIELD') {
                    logWarn('仓库', `活动时间同步延后，等待网关恢复: ${message}`);
                } else {
                    logWarn('仓库', `活动时间同步失败，本次不出售条件活动物品: ${message}`);
                }
            }
        }
    }
    return {
        nowSec: getServerTimeSec(),
        activityWindows,
        activityWindowsLoaded: loadedAt > 0,
    };
}

networkEvents.on('connectionClosed', invalidateActivityWindows);

module.exports = {
    decodeActivityWindows,
    refreshActivityWindows,
    invalidateActivityWindows,
    getSellConditionContext,
};
