// @ts-nocheck
const { Buffer } = require('node:buffer');
const EventEmitter = require('node:events');
const { INDEPENDENTLY_PACED_METHODS, setMethodThrottleOverride, getMethodThrottleOverride, isControlMethod, getThrottleMs: resolveThrottleMs, } = require('../v4/network-scheduling');
/**
 * WebSocket 网络层 - 连接/消息编解码/登录/心跳
 */
const WebSocket = require('ws');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { CONFIG } = require('../config/config');
const { getClientVersion, getLoginDeviceInfo, isWechatPlatform } = require('./client-profile');
const { createScheduler } = require('../services/scheduler');
const { ProtocolGateway } = require('../v4/protocol-gateway-runtime');
const { farmLocation } = require('../v4/farm-location');
const { updateStatusFromLogin, updateStatusGold, updateStatusLevel } = require('../services/status');
const { recordOperation, recordTongQiGift, getTongQiGiftCount } = require('../services/stats');
const { types } = require('./proto');
const { toLong, toNum, syncServerTime, getServerTimeSec, log, logWarn } = require('./utils');
const { formatLocalDateTime24 } = require('./date-utils');
const cryptoWasm = require('./crypto-wasm');
const { GatewayTokenProvider } = require('./gateway-token');
const { ConnectionLifecycle } = require('../v4/connection-lifecycle');
const { startAceRuntime, stopAceRuntime, getAceDiagnostics } = require('../services/ace');
const gatewayTokens = new GatewayTokenProvider();
const eventLoopDelay = monitorEventLoopDelay({ resolution: 20 });
// 延迟加载 warehouse 模块避免循环依赖
let warehouseModule = null;
function getWarehouseModule() {
    if (!warehouseModule) {
        warehouseModule = require('../services/warehouse');
    }
    return warehouseModule;
}
// ============ 事件发射器 (用于推送通知) ============
const networkEvents = new EventEmitter();
// ============ 内部状态 ============
let ws = null;
const connectionLifecycle = new ConnectionLifecycle();
// 只有完成 Login、TSDK 绑定和用户设置握手后，业务请求才允许出站。
let sessionPhase = 'offline';
let terminalEmitted = false;
let sendTail = Promise.resolve();
let clientSeq = 1;
let serverSeq = 0;
const pendingCallbacks = new Map();
const pendingReconnectExemptions = new Set();
let wsErrorState = { code: 0, at: 0, message: '' };
const networkScheduler = createScheduler('network');
let gatewayBackoffUntil = 0;
let gatewayPressureLevel = 0;
let connectionOpenedAt = 0;
let lastLoginAt = 0;
let lastInboundAt = 0;
let heartbeatAttempts = 0;
let heartbeatReplies = 0;
let heartbeatFailures = 0;
let lastRequestTimeoutAt = 0;
let consecutiveRequestTimeouts = 0;
let trafficWindowStartedAt = Date.now();
let trafficBytesSent = 0;
let trafficBytesReceived = 0;
let trafficFramesSent = 0;
let trafficFramesReceived = 0;
let previousTrafficMinute = null;
function rotateTrafficWindow(now = Date.now()) {
    if (now - trafficWindowStartedAt < 60000)
        return;
    previousTrafficMinute = {
        startedAt: trafficWindowStartedAt,
        bytesSent: trafficBytesSent,
        bytesReceived: trafficBytesReceived,
        framesSent: trafficFramesSent,
        framesReceived: trafficFramesReceived,
    };
    trafficWindowStartedAt += Math.floor((now - trafficWindowStartedAt) / 60000) * 60000;
    trafficBytesSent = 0;
    trafficBytesReceived = 0;
    trafficFramesSent = 0;
    trafficFramesReceived = 0;
}
function recordTraffic(direction, byteLength) {
    rotateTrafficWindow();
    if (direction === 'sent') {
        trafficBytesSent += Math.max(0, Number(byteLength) || 0);
        trafficFramesSent++;
    }
    else {
        trafficBytesReceived += Math.max(0, Number(byteLength) || 0);
        trafficFramesReceived++;
    }
}
function getNetworkMetrics() {
    rotateTrafficWindow();
    const socket = ws && ws._socket;
    const toMilliseconds = value => Number.isFinite(value) ? Math.round(value / 1e6 * 100) / 100 : 0;
    return {
        trafficLastMinute: {
            startedAt: trafficWindowStartedAt,
            elapsedMs: Math.max(0, Date.now() - trafficWindowStartedAt),
            bytesSent: trafficBytesSent,
            bytesReceived: trafficBytesReceived,
            framesSent: trafficFramesSent,
            framesReceived: trafficFramesReceived,
        },
        previousTrafficMinute,
        tcp: {
            bytesRead: Math.max(0, Number(socket && socket.bytesRead) || 0),
            bytesWritten: Math.max(0, Number(socket && socket.bytesWritten) || 0),
        },
        eventLoopDelayMs: {
            mean: toMilliseconds(eventLoopDelay.mean),
            p99: toMilliseconds(eventLoopDelay.percentile(99)),
            max: toMilliseconds(eventLoopDelay.max),
        },
    };
}
function usesPlayerSceneLogin(clientVersion = getClientVersion()) {
    const match = /^(\d+)\.(\d+)/.exec(String(clientVersion || ''));
    return !!match && (Number(match[1]) > 1 || (Number(match[1]) === 1 && Number(match[2]) >= 15));
}
function noteGatewayPressure(errorCode) {
    gatewayPressureLevel = Math.min(6, gatewayPressureLevel + 1);
    const baseMs = errorCode === 1000034 ? 3000 : 1500;
    const delayMs = Math.min(60000, baseMs * (2 ** Math.max(0, gatewayPressureLevel - 1)));
    gatewayBackoffUntil = Math.max(gatewayBackoffUntil, Date.now() + delayMs);
    return delayMs;
}
function noteGatewaySuccess() {
    if (Date.now() < gatewayBackoffUntil)
        return;
    gatewayPressureLevel = Math.max(0, gatewayPressureLevel - 1);
}
function noteGatewayTimeout() {
    lastRequestTimeoutAt = Date.now();
    consecutiveRequestTimeouts++;
}
function rejectAllPendingRequests(reason = '请求被中断') {
    const entries = Array.from(pendingCallbacks.entries());
    pendingCallbacks.clear();
    pendingReconnectExemptions.clear();
    for (const [, callback] of entries) {
        try {
            callback(new Error(reason));
        }
        catch {
            // ignore callback failure
        }
    }
    return entries.length;
}
// ============ 用户状态 (登录后设置) ============
const userState = {
    globalSceneId: 1, unlockedSceneIds: [],
    gid: 0,
    name: '',
    level: 0,
    gold: 0,
    exp: 0,
    coupon: 0, // 点券(ID:1002)
    diamond: 0, // 钻石(ID:1004)
    goldBean: 0, // 金豆豆(ID:1005)
    avatarUrl: '',
    equippedFrameId: 0, // 当前穿戴的头像框ID
    equippedNameplateId: 0, // 当前佩戴的铭牌ID
    platform: 'qq',
};
function updateEquippedAppearances(frames) {
    for (const frame of frames || []) {
        const id = toNum(frame && frame.frame_cfg_id);
        if (id <= 0)
            continue;
        if (id >= 401000 && id < 402000)
            userState.equippedNameplateId = id;
        else
            userState.equippedFrameId = id;
    }
}
function getUserState() { return userState; }
const shareInfoState = new Map();
function shareDateKey() { return new Date(getServerTimeSec() * 1000 + 8 * 3600000).toISOString().slice(0, 10); }
function applyShareInfos(infos = {}) {
    for (const [key, info] of Object.entries(infos)) {
        const id = /^\d+$/.test(key) ? key : require('protobufjs').util.longFromHash(key, false).toString();
        shareInfoState.set(id, { shareCount: String(info.share_count || 0), claimed: !!info.is_claimed, dateKey: shareDateKey() });
    }
}
function getDailyShareInfo(id) {
    const state = shareInfoState.get(String(id));
    return state?.dateKey === shareDateKey() ? { ...state } : { shareCount: '0', claimed: false, dateKey: shareDateKey() };
}
async function loginGameScene(globalSceneId) {
    const body = types.PlayerSceneLoginRequest.encode({ global_scene_id: globalSceneId }).finish();
    const response = await sendMsgAsync('gamepb.globalscenepb.GlobalSceneService', 'PlayerSceneLogin', body);
    const scene = types.PlayerSceneLoginReply.decode(response.body);
    const data = globalSceneId === 2 ? scene.big_farm_scene_ext_data : scene.farm_scene_ext_data;
    if (Number(scene.global_scene_id) !== globalSceneId || !data?.length)
        throw new Error('游戏场景登录回包不完整');
    userState.globalSceneId = globalSceneId;
    if (toNum(scene.server_time) > 0)
        syncServerTime(toNum(scene.server_time));
    return scene;
}
function invalidateGameScene(reason) { terminateSession('scene_restore_failed', reason); }
function getWsErrorState() { return { ...wsErrorState }; }
function getConnectionDiagnostics() {
    const now = Date.now();
    const pending = [...pendingCallbacks.entries()].slice(0, 20).map(([seq, callback]) => ({
        seq,
        service: callback.serviceName || '',
        method: callback.methodName || '',
        ageMs: callback.startedAt ? Math.max(0, now - callback.startedAt) : 0,
        reconnectExempt: pendingReconnectExemptions.has(seq),
    }));
    return {
        connected: isConnected(),
        sessionPhase,
        loggedIn: sessionPhase === 'online' && Number(userState.gid) > 0,
        platform: userState.platform || CONFIG.platform || 'qq',
        clientVersion: getClientVersion(),
        connectionOpenedAt,
        connectedForMs: connectionOpenedAt ? Math.max(0, now - connectionOpenedAt) : 0,
        loginAt: lastLoginAt,
        onlineForMs: lastLoginAt ? Math.max(0, now - lastLoginAt) : 0,
        lastInboundAt,
        lastInboundAgeMs: lastInboundAt ? Math.max(0, now - lastInboundAt) : 0,
        lastHeartbeatAt: lastHeartbeatResponse,
        lastHeartbeatAgeMs: lastHeartbeatResponse ? Math.max(0, now - lastHeartbeatResponse) : 0,
        heartbeatAttempts,
        heartbeatReplies,
        heartbeatFailures,
        lastRequestTimeoutAt,
        consecutiveRequestTimeouts,
        lastRequestTimeoutAgeMs: lastRequestTimeoutAt ? Math.max(0, now - lastRequestTimeoutAt) : 0,
        heartbeatMisses: heartbeatMissCount,
        pendingCount: pendingCallbacks.size,
        pending,
        queued: getProtocolGatewaySnapshot()?.bus?.lanes || {},
        ace: getAceDiagnostics(),
        wsError: getWsErrorState(),
        networkMetrics: getNetworkMetrics(),
    };
}
function getTongQiGiftIncrement(delta) {
    const value = Math.floor(Number(delta));
    return Number.isFinite(value) && value > 0 ? value : 0;
}
function setWsErrorState(code, message) {
    wsErrorState = { code: Number(code) || 0, at: Date.now(), message: message || '' };
}
function clearWsErrorState() {
    wsErrorState = { code: 0, at: 0, message: '' };
}
// 登录后从背包获取金豆豆数量
async function fetchGoldBeanFromBag() {
    try {
        const warehouse = getWarehouseModule();
        const bagReply = await warehouse.getBag();
        const items = warehouse.getBagItems(bagReply);
        for (const item of (items || [])) {
            const id = toNum(item && item.id);
            const count = toNum(item && item.count);
            if (id === 1004)
                userState.diamond = Math.max(0, count);
            if (id === 1005)
                userState.goldBean = Math.max(0, count);
        }
    }
    catch (e) {
        // 忽略获取失败
    }
}
// 与开源包保持相同的登录引导顺序；握手未回包时不启动业务调度。
async function fetchUserSettings() {
    const body = types.GetUserSettingsRequest.encode(types.GetUserSettingsRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsyncRaw('gamepb.userpb.UserService', 'GetUserSettings', body, 20000, { loginBootstrap: true, connectionGeneration: connectionLifecycle.activeGeneration });
    types.GetUserSettingsReply.decode(replyBody);
    log('系统', '用户设置已同步');
}
async function fetchPlayerScene() {
    const body = types.PlayerSceneLoginRequest.encode(types.PlayerSceneLoginRequest.create({ global_scene_id: 1 })).finish();
    const { body: replyBody } = await sendMsgAsyncRaw('gamepb.globalscenepb.GlobalSceneService', 'PlayerSceneLogin', body, 20000, { loginBootstrap: true, connectionGeneration: connectionLifecycle.activeGeneration });
    const reply = types.PlayerSceneLoginReply.decode(replyBody);
    if (toNum(reply.global_scene_id) !== 1 || !reply.farm_scene_ext_data || reply.farm_scene_ext_data.length === 0) {
        throw new Error('农场场景登录回包不完整');
    }
    if (reply.server_time)
        syncServerTime(toNum(reply.server_time));
    log('系统', '农场场景登录已完成');
}
function hasOwn(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
}
// ============ 消息编解码 ============
async function encodeMsg(serviceName, methodName, bodyBytes, clientSeqValue, canSend = () => true) {
    let finalBody = bodyBytes || Buffer.alloc(0);
    if (finalBody.length > 0) {
        finalBody = await cryptoWasm.encryptBuffer(finalBody);
    }
    if (!canSend())
        throw new Error(`请求已取消或连接已更换: ${methodName}`);
    const msg = types.GateMessage.create({
        meta: {
            service_name: serviceName,
            method_name: methodName,
            message_type: 1,
            client_seq: toLong(clientSeqValue),
            server_seq: toLong(serverSeq),
        },
        body: finalBody,
        auth_token: gatewayTokens.next(),
    });
    return types.GateMessage.encode(msg).finish();
}
function sendMsg(serviceName, methodName, bodyBytes, callback, reservedSeq = null, sendOptions = {}) {
    const socket = ws;
    const generation = connectionLifecycle.activeGeneration;
    const login = ['Login', 'PlayerLogin'].includes(methodName)
        && serviceName === 'gamepb.userpb.UserService' && sessionPhase === 'login';
    const bootstrap = sessionPhase === 'initializing' && ((methodName === 'GetUserSettings' && serviceName === 'gamepb.userpb.UserService')
        || (methodName === 'PlayerSceneLogin' && serviceName === 'gamepb.globalscenepb.GlobalSceneService'));
    if (!socket || socket.readyState !== WebSocket.OPEN || (!login && !bootstrap && sessionPhase !== 'online')) {
        if (callback)
            callback(new Error('连接或登录会话未就绪: ' + methodName));
        return Promise.resolve(false);
    }
    const seq = Number.isInteger(reservedSeq) ? reservedSeq : clientSeq++;
    if (Number.isInteger(reservedSeq) && reservedSeq >= clientSeq)
        clientSeq = reservedSeq + 1;
    if (callback) {
        callback.serviceName = serviceName;
        callback.methodName = methodName;
        callback.startedAt = Date.now();
        pendingCallbacks.set(seq, callback);
    }
    const canSend = () => isCurrentSocket(socket, generation) && socket.readyState === WebSocket.OPEN
        && (!callback || pendingCallbacks.get(seq) === callback);
    // 只串行编码与发送，不等待回包。空消息不能越过正在加密的前一帧。
    const task = sendTail.then(async () => {
        if (!canSend())
            return false;
        try {
            const encoded = await encodeMsg(serviceName, methodName, bodyBytes, seq, canSend);
            if (!canSend())
                return false;
            const cancellation = sendOptions.beforeSend?.();
            if (cancellation)
                throw cancellation;
            // Mark immediately before sending, so uncertain writes remain protected even if send throws.
            sendOptions.onSent?.();
            socket.send(encoded);
            recordTraffic('sent', encoded.length);
            return true;
        }
        catch (error) {
            if (isCurrentSocket(socket, generation) && callback && pendingCallbacks.get(seq) === callback) {
                pendingCallbacks.delete(seq);
                callback(error);
            }
            return false;
        }
    });
    sendTail = task.catch(() => false);
    return task;
}
/**
 * Promise 版发送
 *
 * ProtocolGateway 负责节流与业务排队；本层发送前再次检查登录阶段和会话代次。
 * 默认请求超时 20 秒。单个业务超时只记录诊断，由业务健康检查结合无入站时长决定退避。
 * 单次超时不重建连接；连续心跳失败且长时间无入站时统一终止会话。
 */
function sendMsgAsyncRaw(serviceName, methodName, bodyBytes, timeout = 20000, options = {}) {
    const requestOptions = options && typeof options === 'object' ? options : {};
    return new Promise((resolve, reject) => {
        if (typeof requestOptions.shouldSkip === 'function' && requestOptions.shouldSkip()) {
            reject(new Error(`请求已取消: ${methodName}`));
            return;
        }
        const bootstrap = requestOptions.loginBootstrap === true && sessionPhase === 'initializing' && ((serviceName === 'gamepb.userpb.UserService' && methodName === 'GetUserSettings')
            || (serviceName === 'gamepb.globalscenepb.GlobalSceneService' && methodName === 'PlayerSceneLogin'));
        if (requestOptions.connectionGeneration !== undefined
            && requestOptions.connectionGeneration !== connectionLifecycle.activeGeneration) {
            reject(new Error(`连接已更换: ${methodName}`));
            return;
        }
        if (sessionPhase !== 'online' && !bootstrap) {
            reject(new Error(`账号尚未完成登录握手: ${methodName}`));
            return;
        }
        const critical = isControlMethod(methodName)
            || (serviceName === 'gamepb.acepb.AceService' && methodName === 'AntiData')
            || bootstrap;
        if (!critical && Date.now() < gatewayBackoffUntil) {
            const remaining = Math.max(1, gatewayBackoffUntil - Date.now());
            const error = new Error(`网关退避中: ${methodName} (${remaining}ms)`);
            error.code = 'GATEWAY_BACKOFF';
            reject(error);
            return;
        }
        // 检查连接状态
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            reject(new Error(`连接未打开: ${methodName}`));
            return;
        }
        // 全局 pending 上限 (服务端真实 cap 远比 5 高)
        const HARD_CAP = 30;
        if (pendingCallbacks.size >= HARD_CAP) {
            reject(new Error(`请求队列已满: ${methodName} (pending=${pendingCallbacks.size})`));
            return;
        }
        // ProtocolGateway owns request pacing and serializes business traffic.
        const seq = clientSeq++;
        const generation = connectionLifecycle.activeGeneration;
        const timeoutKey = `request_timeout_${generation}_${seq}`;
        networkScheduler.setTimeoutTask(timeoutKey, timeout, () => {
            if (connectionLifecycle.activeGeneration !== generation) {
                reject(new Error(`连接已更换: ${methodName}`));
                return;
            }
            pendingCallbacks.delete(seq);
            pendingReconnectExemptions.delete(seq);
            if (!critical)
                noteGatewayTimeout();
            const pending = pendingCallbacks.size;
            reject(new Error(`请求超时: ${methodName} (seq=${seq}, pending=${pending})`));
            // 单个 RPC 超时只结束自己的请求；失联由心跳统一判定。
        });
        if (requestOptions.skipGlobalReconnect)
            pendingReconnectExemptions.add(seq);
        sendMsg(serviceName, methodName, bodyBytes, (err, body, meta) => {
            networkScheduler.clear(timeoutKey);
            if (connectionLifecycle.activeGeneration === generation)
                pendingReconnectExemptions.delete(seq);
            if (err)
                reject(err);
            else
                resolve({ body, meta });
        }, seq, requestOptions).then((sent) => {
            if (!sent) {
                networkScheduler.clear(timeoutKey);
                if (connectionLifecycle.activeGeneration === generation)
                    pendingReconnectExemptions.delete(seq);
                reject(new Error(`发送失败: ${methodName}`));
            }
        }).catch((err) => {
            networkScheduler.clear(timeoutKey);
            if (connectionLifecycle.activeGeneration === generation)
                pendingReconnectExemptions.delete(seq);
            reject(err);
        });
    });
}
const protocolGateway = new ProtocolGateway({
    sender: sendMsgAsyncRaw,
    getThrottleMs: (serviceName, methodName, options = {}) => {
        if (options.criticalLane)
            return 0;
        return resolveThrottleMs(serviceName, methodName, options);
    },
});
function sendMsgAsync(serviceName, methodName, bodyBytes, timeout = 20000, options = {}) {
    if (typeof timeout === 'object') {
        options = timeout;
        timeout = options.timeoutMs || 20000;
    }
    if (sessionPhase !== 'online')
        return Promise.reject(new Error(`账号尚未完成登录握手: ${methodName}`));
    const generation = connectionLifecycle.activeGeneration;
    const criticalLane = serviceName === 'gamepb.acepb.AceService' && methodName === 'AntiData'
        ? 'ace' : serviceName === 'gamepb.userpb.UserService' && methodName === 'Heartbeat' ? 'heartbeat' : options.criticalLane;
    const request = () => protocolGateway.request(serviceName, methodName, bodyBytes, timeout, {
        ...options, connectionGeneration: generation,
        ...(criticalLane ? { criticalLane, requestClass: 'critical' } : {}),
    });
    // Ranch holds the same re-entrant lock throughout scene entry, work and restoration.
    // Other reads and writes wait for the farm scene; heartbeat/ACE remain independent.
    return criticalLane ? request() : require('../services/game-scene-gate').runSceneRpc(request);
}
function getProtocolGatewaySnapshot() {
    return protocolGateway.snapshot();
}
function getGatewayLoad() {
    const snapshot = getProtocolGatewaySnapshot();
    const lanes = snapshot.bus?.lanes || {};
    const laneEntries = Object.entries(lanes);
    const businessPending = ['control', 'read', 'write'].reduce((count, name) => {
        const lane = lanes[name] || {};
        return count + (Array.isArray(lane.active) ? lane.active.length : 0)
            + (Array.isArray(lane.queue) ? lane.queue.length : 0);
    }, 0);
    const backgroundPending = laneEntries.reduce((count, [, lane]) => (count + (Array.isArray(lane.active) ? lane.active.filter((item) => item?.group === 'background').length : 0)
        + (Array.isArray(lane.queue) ? lane.queue.filter((item) => item?.group === 'background').length : 0)), 0);
    const activeAges = laneEntries.flatMap(([, lane]) => Array.isArray(lane.active) ? lane.active : [])
        .map((item) => Number(item?.runningMs) || 0);
    return {
        connected: isConnected(),
        loggedIn: sessionPhase === 'online' && Number(userState.gid) > 0,
        pending: pendingCallbacks.size,
        backoffUntil: gatewayBackoffUntil,
        pressureLevel: gatewayPressureLevel,
        lastReceiveAt: lastWsRecvAt,
        lastInboundAt,
        lastInboundAgeMs: lastInboundAt > 0 ? Math.max(0, Date.now() - lastInboundAt) : 0,
        heartbeatMisses: heartbeatMissCount,
        heartbeatAttempts,
        heartbeatReplies,
        heartbeatFailures,
        lastRequestTimeoutAt,
        consecutiveRequestTimeouts,
        lastRequestTimeoutAgeMs: lastRequestTimeoutAt ? Math.max(0, Date.now() - lastRequestTimeoutAt) : 0,
        oldestPendingAgeMs: Math.max(0, ...activeAges),
        businessPending,
        backgroundPending,
        blockingQueued: laneEntries.reduce((count, [, lane]) => count + (Array.isArray(lane.queue) ? lane.queue.length : 0), 0),
        bus: snapshot.bus,
    };
}
async function waitForGatewayIdle(timeoutMs = 8000) {
    const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
    while (Date.now() <= deadline) {
        const load = getGatewayLoad();
        const lanes = load.bus && load.bus.lanes ? load.bus.lanes : {};
        const businessBusy = ['read', 'write'].some((name) => {
            const lane = lanes[name] || {};
            return (lane.active && lane.active.length > 0) || (lane.queue && lane.queue.length > 0);
        });
        if (load.connected && load.loggedIn && load.pending === 0 && !businessBusy
            && Date.now() >= load.backoffUntil)
            return true;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    return false;
}
// 最近一次有效网关消息的时间；只有心跳持续失败且无入站时才终止会话。
let lastWsRecvAt = 0;
// ============ 限流自动重试 (1000034 + 1020012/1020014/1020015) ============
const RATE_LIMIT_RETRY_MAX = 2;
const RATE_LIMIT_RETRY_BASE_MS = 1500;
// 服务端限流码：
//   1000034 = DpTokenVerifyFailed (旧码, 网关层网络繁忙)
//   1020012 = ErrRequestFrequencyTooFast (按账号维度请求过快)
//   1020014 = ErrRequestInProgress (同 method 服务端已在处理, 不能并发)
//   1020015 = ErrRequestRateLimited (按 method 维度限流)
const RATE_LIMIT_CODES = ['1000034', '1020012', '1020014', '1020015', 'GATEWAY_BACKOFF', '网关退避'];
/**
 * 带限流重试的 Promise 版发送
 * 收到上述限流码时退避 1.5s/3s 后自动重试，最多重试 2 次。
 * 1000034 额外触发整 socket 重连。
 */
function sendMsgWithRetry(serviceName, methodName, bodyBytes, timeout, maxRetries) {
    if (timeout === undefined)
        timeout = 20000;
    if (maxRetries === undefined)
        maxRetries = RATE_LIMIT_RETRY_MAX;
    let retries = 0;
    function attempt() {
        return sendMsgAsync(serviceName, methodName, bodyBytes, timeout).catch((err) => {
            const msg = String(err && err.message || '');
            const hitCode = RATE_LIMIT_CODES.some((c) => {
                return msg.includes(`code=${c}`) || msg.includes(c);
            });
            if (hitCode && retries < maxRetries) {
                retries += 1;
                const delay = RATE_LIMIT_RETRY_BASE_MS * retries;
                // 1000034 直接断线重连; 其它限流码仅退避重试
                if (msg.includes('1000034')) {
                    logWarn('限流', `${methodName} 命中 1000034，断线重连`);
                    noteGatewayPressure(1000034);
                }
                else {
                    logWarn('限流', `${methodName} 命中 ${msg}，${delay}ms 后重试 (${retries}/${maxRetries})`);
                }
                return new Promise((resolve) => {
                    networkScheduler.setTimeoutTask(`retry_${methodName}_${Date.now()}_${Math.random()}`, delay, () => {
                        resolve(attempt());
                    });
                });
            }
            // 1000034 即使重试耗尽也再触发一次重连
            if (msg.includes('1000034')) {
                noteGatewayPressure(1000034);
            }
            throw err;
        });
    }
    return attempt();
}
// ============ 消息处理 ============
function handleMessage(data) {
    try {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        recordTraffic('received', buf.length);
        const msg = types.GateMessage.decode(buf);
        const meta = msg.meta;
        if (!meta)
            return;
        // 任何回包/推送到达都更新最近入站时间；心跳故障只有在这里也长期没有数据时才升级。
        lastWsRecvAt = Date.now();
        lastInboundAt = lastWsRecvAt;
        consecutiveRequestTimeouts = 0;
        if (meta.server_seq) {
            const seq = toNum(meta.server_seq);
            if (seq > serverSeq)
                serverSeq = seq;
        }
        const msgType = meta.message_type;
        // Notify
        if (msgType === 3) {
            handleNotify(msg);
            return;
        }
        // Response
        if (msgType === 2) {
            const errorCode = toNum(meta.error_code);
            const clientSeqVal = toNum(meta.client_seq);
            const cb = pendingCallbacks.get(clientSeqVal);
            if (cb) {
                pendingCallbacks.delete(clientSeqVal);
                pendingReconnectExemptions.delete(clientSeqVal);
                if (errorCode !== 0) {
                    if ([1000034, 1020012, 1020014, 1020015].includes(errorCode)) {
                        noteGatewayPressure(errorCode);
                    }
                    cb(Object.assign(new Error(`${meta.service_name}.${meta.method_name} 错误: code=${errorCode} ${meta.error_message || ''}`), { name: 'GatewayError', serviceName: meta.service_name, methodName: meta.method_name, code: errorCode }));
                }
                else {
                    noteGatewaySuccess();
                    cb(null, msg.body, meta);
                }
                return;
            }
            if (errorCode !== 0) {
                logWarn('\u9519\u8BEF', `${meta.service_name}.${meta.method_name} code=${errorCode} ${meta.error_message || ''}`);
            }
        }
    }
    catch (err) {
        logWarn('解码', err.message);
    }
}
function handleNotify(msg) {
    if (!msg.body || msg.body.length === 0)
        return;
    try {
        const event = types.EventMessage.decode(msg.body);
        const type = event.message_type || '';
        const eventBody = event.body;
        // 被踢下线
        if (type.includes('Kickout')) {
            log('推送', `被踢下线! ${type}`);
            try {
                const notify = types.KickoutNotify.decode(eventBody);
                log('推送', `原因: ${notify.reason_message || '未知'}`);
                networkEvents.emit('kickout', {
                    type,
                    reason: notify.reason_message || '未知',
                    connection_summary: getConnectionDiagnostics(),
                });
            }
            catch { }
            return;
        }
        // 土地状态变化 (被放虫/放草/偷菜等)
        if (type.includes('LandsNotify')) {
            try {
                const notify = types.LandsNotify.decode(eventBody);
                const hostGid = toNum(notify.host_gid);
                const lands = notify.lands || [];
                if (lands.length > 0) {
                    // 如果是自己的农场，触发事件
                    if (hostGid === userState.gid || hostGid === 0) {
                        networkEvents.emit('landsChanged', lands, { hostGid });
                    }
                }
            }
            catch { }
            return;
        }
        // 物品变化通知 (经验/金币等)
        if (type.includes('ItemNotify')) {
            try {
                const notify = types.ItemNotify.decode(eventBody);
                const items = notify.items || [];
                for (const itemChg of items) {
                    const item = itemChg.item;
                    if (!item)
                        continue;
                    const id = toNum(item.id);
                    const count = toNum(item.count);
                    const delta = toNum(itemChg.delta);
                    // 仅使用 ID=1101 作为经验值标准
                    if (id === 1101) {
                        // 优先使用总量；若仅有 delta 也可累加
                        if (count > 0)
                            userState.exp = count;
                        else if (delta !== 0)
                            userState.exp = Math.max(0, Number(userState.exp || 0) + delta);
                        // 这里调用 updateStatusLevel 会触发 status.js -> worker.js -> stats.js 的更新流程
                        updateStatusLevel(userState.level, userState.exp);
                    }
                    else if (id === 1 || id === 1001) {
                        // 金币通知有时只有 delta 没有总量，避免把未提供总量误当 0 覆盖
                        if (count > 0) {
                            userState.gold = count;
                        }
                        else if (delta !== 0) {
                            userState.gold = Math.max(0, Number(userState.gold || 0) + delta);
                        }
                        updateStatusGold(userState.gold);
                    }
                    else if (id === 1002) {
                        // 点券
                        if (count > 0) {
                            userState.coupon = count;
                        }
                        else if (delta !== 0) {
                            userState.coupon = Math.max(0, Number(userState.coupon || 0) + delta);
                        }
                    }
                    else if (id === 1005) {
                        // 金豆豆
                        if (count > 0) {
                            userState.goldBean = count;
                        }
                        else if (delta !== 0) {
                            userState.goldBean = Math.max(0, Number(userState.goldBean || 0) + delta);
                        }
                    }
                    else if (id === 1004) {
                        // 钻石
                        if (count > 0) {
                            userState.diamond = count;
                        }
                        else if (delta !== 0) {
                            userState.diamond = Math.max(0, Number(userState.diamond || 0) + delta);
                        }
                    }
                    else if (id === 101351) {
                        // 同气连枝礼包 - 帮忙好友时有概率获得
                        const giftDelta = getTongQiGiftIncrement(delta);
                        if (giftDelta > 0) {
                            recordTongQiGift(giftDelta);
                            const currentCount = getTongQiGiftCount();
                            log('好友', `获得同气连枝礼包 +${giftDelta} (今日: ${currentCount})`, {
                                module: 'friend',
                                event: '同气连枝礼包',
                                result: 'ok',
                                count: giftDelta,
                                dailyTotal: currentCount,
                            });
                        }
                    }
                }
            }
            catch { }
            return;
        }
        // 基本信息变化 (升级等)
        if (type.includes('BasicNotify')) {
            try {
                const notify = types.BasicNotify.decode(eventBody);
                if (notify.basic) {
                    if (hasOwn(notify.basic, 'share_infos'))
                        applyShareInfos(notify.basic.share_infos);
                    const oldLevel = userState.level;
                    let shouldUpdateLevelView = false;
                    if (hasOwn(notify.basic, 'level')) {
                        const nextLevel = toNum(notify.basic.level);
                        if (Number.isFinite(nextLevel) && nextLevel > 0) {
                            userState.level = nextLevel;
                            shouldUpdateLevelView = true;
                        }
                    }
                    let shouldUpdateGoldView = false;
                    if (hasOwn(notify.basic, 'gold')) {
                        const nextGold = toNum(notify.basic.gold);
                        if (Number.isFinite(nextGold) && nextGold >= 0) {
                            userState.gold = nextGold;
                            shouldUpdateGoldView = true;
                        }
                    }
                    if (hasOwn(notify.basic, 'exp')) {
                        const exp = toNum(notify.basic.exp);
                        if (Number.isFinite(exp) && exp >= 0) {
                            userState.exp = exp;
                            shouldUpdateLevelView = true;
                        }
                    }
                    if (shouldUpdateLevelView) {
                        // BasicNotify 有时只发送 level、不发送 exp；两种情况都要同步面板状态。
                        updateStatusLevel(userState.level, userState.exp);
                    }
                    if (shouldUpdateGoldView) {
                        updateStatusGold(userState.gold);
                    }
                    if (userState.level !== oldLevel) {
                        recordOperation('levelUp', 1);
                    }
                    updateEquippedAppearances(notify.basic.equip_avatar_frames);
                }
            }
            catch { }
            return;
        }
        // 好友申请通知 (微信同玩)
        if (type.includes('FriendApplicationReceivedNotify')) {
            try {
                const notify = types.FriendApplicationReceivedNotify.decode(eventBody);
                const applications = notify.applications || [];
                if (applications.length > 0) {
                    networkEvents.emit('friendApplicationReceived', applications);
                }
            }
            catch { }
            return;
        }
        // 好友添加成功通知
        if (type.includes('FriendAddedNotify')) {
            try {
                const notify = types.FriendAddedNotify.decode(eventBody);
                const friends = notify.friends || [];
                if (friends.length > 0) {
                    const names = friends.map(f => f.name || f.remark || `GID:${toNum(f.gid)}`).join(', ');
                    log('好友', `新好友: ${names}`);
                    networkEvents.emit('friendAdded', friends);
                }
            }
            catch { }
            return;
        }
        // 商品解锁通知 (升级后解锁新种子等)
        if (type.includes('GoodsUnlockNotify')) {
            try {
                const notify = types.GoodsUnlockNotify.decode(eventBody);
                const goods = notify.goods_list || [];
                if (goods.length > 0) {
                    networkEvents.emit('goodsUnlockNotify', goods);
                }
            }
            catch { }
            return;
        }
        if (type.includes('GlobalSceneUnlockNotify')) {
            const notify = types.GlobalSceneUnlockNotify.decode(eventBody);
            userState.unlockedSceneIds = [...new Set([...userState.unlockedSceneIds, ...notify.unlocked_scenes.map(Number)])];
            return;
        }
        // 任务状态变化通知
        if (type.includes('TaskInfoNotify')) {
            try {
                const notify = types.TaskInfoNotify.decode(eventBody);
                if (notify.task_info) {
                    if (userState.globalSceneId === 2)
                        networkEvents.emit('ranchTaskInfoNotify', notify.task_info);
                    else
                        networkEvents.emit('taskInfoNotify', notify.task_info);
                }
            }
            catch { }
        }
        // 游戏公告列表变化通知
        if (type.includes('BulletinListChangedNTF')) {
            try {
                const notify = types.BulletinListChangedNTF.decode(eventBody);
                const bulletins = (notify.bulletins || []).map(item => ({
                    id: toNum(item.id),
                    title: item.title || '',
                    status: toNum(item.status),
                    type: toNum(item.type),
                }));
                networkEvents.emit('bulletinListChanged', bulletins);
            }
            catch { }
            return;
        }
        // QQ会员每日礼包状态变化
        if (type.includes('DailyGiftStatusChangedNotify') || type.includes('DailyGiftStatusChangedNTF')) {
            try {
                const notify = types.DailyGiftStatusChangedNTF.decode(eventBody);
                try {
                    const qqvip = require('../services/qqvip');
                    if (qqvip && qqvip.onDailyGiftStatusChangedNTF) {
                        qqvip.onDailyGiftStatusChangedNTF(!!notify.can_claim);
                    }
                }
                catch (e) {
                    logWarn('推送', `DailyGiftStatusChangedNTF 处理失败: ${e.message}`);
                }
            }
            catch { }
            return;
        }
        // QQ会员VIP信息更新
        if (type.includes('VipInfoUpdatedNotify') || type.includes('VipInfoUpdatedNTF')) {
            try {
                const _notify = types.VipInfoUpdatedNTF.decode(eventBody);
                try {
                    const qqvip = require('../services/qqvip');
                    if (qqvip && qqvip.onVipInfoUpdatedNTF) {
                        qqvip.onVipInfoUpdatedNTF();
                    }
                }
                catch (e) {
                    logWarn('推送', `VipInfoUpdatedNTF 处理失败: ${e.message}`);
                }
            }
            catch { }
        }
        // 其他未处理的推送类型 (调试用)
        // log('推送', `未处理类型: ${type}`);
    }
    catch (e) {
        logWarn('推送', `解码失败: ${e.message}`);
    }
}
// ============ 登录 ============
async function sendLogin(onLoginSuccess) {
    const socket = ws;
    const generation = connectionLifecycle.activeGeneration;
    const current = () => isCurrentSocket(socket, generation) && sessionPhase !== 'offline';
    const modern = usesPlayerSceneLogin(getClientVersion());
    const loginType = modern ? types.PlayerLoginRequest : types.LoginRequest;
    const body = loginType.encode(loginType.create({
        sharer_id: toLong(0), sharer_open_id: '', device_info: getLoginDeviceInfo(),
        share_cfg_id: toLong(0), scene_id: isWechatPlatform() ? undefined : (modern ? '1234567' : '1256'),
        report_data: {
            ...(modern ? {} : { callback: '', cd_extend_info: '', click_id: '', clue_token: '', req_id: '', trackid: '' }),
            minigame_channel: modern && !isWechatPlatform() ? 'other-qq' : 'other',
            minigame_platid: 2,
        },
        ...(modern ? { share_key: '', game_scene_id: 1 } : {}),
    })).finish();
    const bodyBytes = await new Promise((resolve, reject) => {
        sendMsg('gamepb.userpb.UserService', modern ? 'PlayerLogin' : 'Login', body, (error, bytes) => {
            if (error)
                reject(error);
            else
                resolve(bytes);
        }).then(sent => { if (!sent)
            reject(new Error('登录请求发送失败')); }, reject);
    });
    if (!current())
        return;
    const reply = (modern ? types.PlayerLoginReply : types.LoginReply).decode(bodyBytes);
    if (!reply.basic || toNum(reply.basic.gid) <= 0)
        throw new Error('登录响应缺少有效账号信息');
    sessionPhase = 'initializing';
    networkScheduler.setTimeoutTask('login_timeout', 30000, () => {
        if (current())
            terminateSession('login_init_timeout', '登录初始化超时');
    });
    Object.assign(userState, {
        gid: toNum(reply.basic.gid), name: reply.basic.name || '未知',
        level: toNum(reply.basic.level), gold: toNum(reply.basic.gold), exp: toNum(reply.basic.exp),
        avatarUrl: reply.basic.avatar_url || '', openId: String(reply.basic.open_id || '').trim(),
        platform: CONFIG.platform || 'qq',
    });
    userState.globalSceneId = 1;
    userState.unlockedSceneIds = (reply.unlocked_scene_ids || []).map(Number);
    shareInfoState.clear();
    applyShareInfos(reply.basic.share_infos);
    if (reply.time_now_millis)
        syncServerTime(toNum(reply.time_now_millis));
    if (userState.openId) {
        await cryptoWasm.bindUser(userState.openId);
        if (!current())
            return;
        const length = gatewayTokens.stageInitToken(cryptoWasm.getEncryptedInitInfo());
        if (length > 0)
            log('ACE', 'TSDK 初始化凭据已就绪: ' + length + ' 字符，将随用户设置请求发送');
    }
    if (!current())
        return;
    // 在初始化凭据被首帧消费之前，不启动 ACE、心跳或普通业务。
    await fetchUserSettings();
    if (!current())
        return;
    if (modern) {
        await fetchPlayerScene();
        if (!current())
            return;
    }
    networkScheduler.clear('login_timeout');
    sessionPhase = 'online';
    lastLoginAt = Date.now();
    clearWsErrorState();
    updateStatusFromLogin({ name: userState.name, level: userState.level, gold: userState.gold, exp: userState.exp });
    updateEquippedAppearances(reply.basic.equip_avatar_frames);
    log('系统', '登录初始化完成: ' + userState.name + ' (Lv' + userState.level + ')');
    startHeartbeat();
    startAceRuntime((serviceName, methodName, requestBody, timeoutMs) => (sendMsgAsync(serviceName, methodName, requestBody, timeoutMs, {
        criticalLane: 'ace', requestClass: 'critical', priority: 1000,
        queueDeadlineMs: 5000, skipGlobalReconnect: true,
    })), { onFatalRuntimeError: detail => {
            if (current())
                terminateSession('tsdk_runtime', String(detail?.message || 'TSDK runtime unavailable'));
        } });
    farmLocation.setHome('login-success');
    networkEvents.emit('loginSuccess', { gid: userState.gid, accountId: userState.accountId });
    if (onLoginSuccess && current())
        await onLoginSuccess();
}
// ============ 心跳 ============
let lastHeartbeatResponse = 0;
let heartbeatMissCount = 0;
const HEARTBEAT_TIMEOUT = 60000;
const MAX_HEARTBEAT_MISS = 2;
function startHeartbeat() {
    const socket = ws;
    const generation = connectionLifecycle.activeGeneration;
    const current = () => isCurrentSocket(socket, generation) && sessionPhase === 'online';
    lastHeartbeatResponse = Date.now();
    heartbeatMissCount = 0;
    networkScheduler.setIntervalTask('heartbeat_interval', CONFIG.heartbeatInterval, async () => {
        if (!current())
            return;
        const body = types.HeartbeatRequest.encode(types.HeartbeatRequest.create({
            gid: toLong(userState.gid), client_version: getClientVersion(),
        })).finish();
        heartbeatAttempts++;
        try {
            const { body: replyBody } = await sendMsgAsync('gamepb.userpb.UserService', 'Heartbeat', body, 20000, {
                criticalLane: 'heartbeat', requestClass: 'critical', singleFlight: true,
                singleFlightKey: 'heartbeat', queueDeadlineMs: 5000,
            });
            if (!current())
                return;
            lastHeartbeatResponse = Date.now();
            heartbeatReplies++;
            heartbeatMissCount = 0;
            const reply = types.HeartbeatReply.decode(replyBody);
            if (reply.server_time)
                syncServerTime(toNum(reply.server_time));
        }
        catch (error) {
            if (!current())
                return;
            heartbeatFailures++;
            heartbeatMissCount++;
            const silentMs = Date.now() - lastInboundAt;
            logWarn('心跳', '心跳未响应 (miss=' + heartbeatMissCount + ', 无入站=' + Math.round(silentMs / 1000) + 's)');
            if (heartbeatMissCount >= MAX_HEARTBEAT_MISS && silentMs >= HEARTBEAT_TIMEOUT) {
                terminateSession('heartbeat_timeout', '连续心跳失败且 ' + Math.round(silentMs / 1000) + 's 无入站数据');
            }
        }
    }, { preventOverlap: true });
}
// ============ WebSocket 连接 ============
let savedLoginCallback = null;
let savedCode = null;
function isCurrentSocket(socket, generation) {
    return connectionLifecycle.isCurrent(socket, ws, generation);
}
function terminateSession(source, reason, code = 0) {
    if (terminalEmitted || sessionPhase === 'offline')
        return;
    terminalEmitted = true;
    const diagnostics = getConnectionDiagnostics();
    const phase = sessionPhase;
    const connectionId = connectionLifecycle.activeGeneration;
    cleanup(reason);
    networkEvents.emit('connectionTerminal', {
        source, code, reason, phase, diagnostics, connectionId, at: Date.now(),
    });
}
function connect(code, onLoginSuccess) {
    const authCode = String(code || '').trim();
    if (!authCode)
        throw new Error('连接缺少新的登录 Code');
    if (ws)
        throw new Error('当前账号已存在连接');
    savedLoginCallback = onLoginSuccess;
    savedCode = authCode;
    clientSeq = 1;
    serverSeq = 0;
    terminalEmitted = false;
    sendTail = Promise.resolve();
    sessionPhase = 'connecting';
    userState.gid = 0;
    userState.globalSceneId = 1;
    userState.unlockedSceneIds = [];
    shareInfoState.clear();
    userState.openId = '';
    userState.platform = CONFIG.platform || 'qq';
    clearWsErrorState();
    connectionOpenedAt = 0;
    lastLoginAt = 0;
    lastInboundAt = 0;
    lastWsRecvAt = 0;
    lastRequestTimeoutAt = 0;
    consecutiveRequestTimeouts = 0;
    heartbeatAttempts = 0;
    heartbeatReplies = 0;
    heartbeatFailures = 0;
    heartbeatMissCount = 0;
    gatewayBackoffUntil = 0;
    gatewayPressureLevel = 0;
    trafficWindowStartedAt = Date.now();
    trafficBytesSent = 0;
    trafficBytesReceived = 0;
    trafficFramesSent = 0;
    trafficFramesReceived = 0;
    previousTrafficMinute = null;
    const url = new URL(CONFIG.serverUrl);
    url.search = new URLSearchParams({
        platform: CONFIG.platform, os: CONFIG.os, ver: getClientVersion(), code: authCode, openID: '',
    }).toString();
    const generation = connectionLifecycle.begin(true);
    const socket = new WebSocket(url.toString(), {
        handshakeTimeout: 20000,
        headers: {
            'User-Agent': CONFIG.deviceInfo?.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13)',
            'Origin': 'https://gate-obt.nqf.qq.com',
        },
    });
    ws = socket;
    socket.binaryType = 'arraybuffer';
    socket.on('open', async () => {
        if (!isCurrentSocket(socket, generation))
            return;
        sessionPhase = 'login';
        connectionLifecycle.markOpen();
        lastWsRecvAt = lastInboundAt = connectionOpenedAt = Date.now();
        eventLoopDelay.reset();
        eventLoopDelay.enable();
        networkScheduler.setTimeoutTask('login_timeout', 20000, () => {
            if (isCurrentSocket(socket, generation))
                terminateSession('login_timeout', '登录响应超时');
        });
        try {
            await sendLogin(onLoginSuccess);
        }
        catch (error) {
            if (!isCurrentSocket(socket, generation))
                return;
            const message = String(error?.message || error);
            logWarn('登录', '登录初始化失败，本次连接已停止: ' + message);
            terminateSession('login_init_failed', message, Number(message.match(/code=(\d+)/)?.[1]) || 0);
        }
    });
    socket.on('message', data => {
        if (isCurrentSocket(socket, generation))
            handleMessage(Buffer.isBuffer(data) ? data : Buffer.from(data));
    });
    socket.on('close', (code, reason) => {
        if (!isCurrentSocket(socket, generation))
            return;
        terminateSession('ws_close', String(reason || '连接已关闭'), Number(code) || 0);
    });
    socket.on('error', error => {
        if (!isCurrentSocket(socket, generation))
            return;
        const message = String(error?.message || error);
        const code = Number(message.match(/Unexpected server response:\s*(\d+)/i)?.[1]) || 0;
        setWsErrorState(code, message);
        logWarn('系统', '[WS] 错误: ' + message);
        // 统一只发一次终止事件；400 不再另走一条并行恢复路径。
        terminateSession('ws_error', message, code);
    });
}
function cleanup(reason = '网络清理') {
    const summary = getConnectionDiagnostics();
    const socket = ws;
    ws = null;
    sessionPhase = 'offline';
    connectionLifecycle.markClosed();
    userState.gid = 0;
    userState.globalSceneId = 1;
    userState.unlockedSceneIds = [];
    shareInfoState.clear();
    userState.openId = '';
    farmLocation.setUnknown(reason);
    rejectAllPendingRequests('请求已中断: ' + reason);
    protocolGateway.resetRuntime();
    networkScheduler.clearAll();
    eventLoopDelay.disable();
    stopAceRuntime(true);
    gatewayTokens.clear();
    if (socket) {
        try {
            socket.terminate();
        }
        catch { }
    }
    networkEvents.emit('connectionClosed', { reason });
    networkEvents.emit('connectionSummary', { reason, summary });
}
function reconnect(newCode) {
    const code = String(newCode || '').trim();
    if (!code || code === savedCode)
        throw new Error('必须获取新的 Code 后才能重建会话');
    const callback = savedLoginCallback;
    cleanup('使用新的 Code 重连');
    connect(code, callback);
}
function getWs() { return ws; }
function isConnected() { return !!(ws && ws.readyState === 1); }
/**
 * 等待登录后的可用会话，而不只是等待 WebSocket TCP 层 OPEN。
 * 页面初始化可能早于账号登录完成，此时直接发 ShopInfo/Bag 会得到
 * “连接未打开”。调用方应在读取类接口前等待这个状态。
 */
async function waitForSessionReady(timeoutMs = 15000) {
    const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || 15000);
    while (Date.now() < deadline) {
        if (isConnected() && sessionPhase === 'online' && Number(userState.gid) > 0)
            return true;
        await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('登录连接未就绪');
}
module.exports = {
    connect, reconnect, cleanup, getWs, isConnected,
    waitForSessionReady,
    sendMsg, sendMsgAsync, sendMsgWithRetry,
    setMethodThrottleOverride, getMethodThrottleOverride,
    getUserState, loginGameScene, invalidateGameScene, applyShareInfos, getDailyShareInfo,
    getWsErrorState,
    getTongQiGiftIncrement,
    getProtocolGatewaySnapshot,
    getGatewayLoad,
    getConnectionDiagnostics,
    waitForGatewayIdle,
    networkEvents,
};
