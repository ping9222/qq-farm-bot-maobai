// @ts-nocheck
'use strict';
const crypto = require('node:crypto');
const { PriorityCommandBus } = require('./command-bus');
const { getRequestClass } = require('../utils/request-context');
const CONTROL_METHODS = new Set([
    'Login', 'Heartbeat', 'Offline', 'Logout', 'Reconnect',
]);
const CRITICAL_LANES = new Set(['heartbeat', 'ace']);
const READ_METHODS = new Set([
    'SyncAll', 'GetAll', 'GetGameFriends', 'GetApplications', 'GetLands',
    'GetBag', 'GetInfo', 'GetList', 'GetOverview', 'GetShopInfo',
]);
const CIRCUIT_FAILURE_THRESHOLD = 5;
const HARVEST_ENDPOINT = 'gamepb.plantpb.PlantService.Harvest';
const HARVEST_PRESSURE_CODES = new Set(['1000034', '1020012', '1020014', '1020015']);
// 真实网络故障采用短退避，避免一次短暂抖动让极速务农停 30 秒。
// 连接切换、业务拒绝和本地队列取消会在 _isCircuitFailure 中直接忽略。
const CIRCUIT_COOLDOWN_STEPS_MS = Object.freeze([
    1 * 1000,
    3 * 1000,
    5 * 1000,
    10 * 1000,
]);
// 好友进入失败由好友层按 GID 跳过/冷却；不对整个 Enter 接口做全局退避，
// 这样一次好友访问失败不会拖慢后面的极速务农好友。
const CIRCUIT_EXEMPT_ENDPOINTS = new Set([
    'gamepb.visitpb.VisitService.Enter',
]);
const DEFAULT_IDEMPOTENCY_TTL_MS = 8 * 1000;
const DEFAULT_REQUEST_BUDGETS = Object.freeze({
    critical: { active: 4, queued: 32 },
    foreground: { active: 6, queued: 128 },
    farm: { active: 3, queued: 256 },
    friend: { active: 2, queued: 256 },
    background: { active: 1, queued: 64 },
});
const NON_FOREGROUND_BUDGET = Object.freeze({ active: 5, queued: 512 });
function percentile(values, ratio) {
    if (!values.length)
        return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))];
}
function classifyLane(methodName, options = {}) {
    const criticalLane = String(options.criticalLane || '');
    if (CRITICAL_LANES.has(criticalLane))
        return criticalLane;
    if (options.lane)
        return String(options.lane);
    const method = String(methodName || '');
    if (CONTROL_METHODS.has(method))
        return 'control';
    if (READ_METHODS.has(method) || /^(?:Get|List|Query|Fetch|Search|Check|Sync)/.test(method))
        return 'read';
    return 'write';
}
function usesCircuit(endpoint, lane) {
    return !CIRCUIT_EXEMPT_ENDPOINTS.has(endpoint) && !(lane === 'control' || CRITICAL_LANES.has(lane));
}
class ProtocolGateway {
    constructor(options = {}) {
        if (typeof options.sender !== 'function')
            throw new TypeError('protocol sender is required');
        this.sender = options.sender;
        this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
        this.getThrottleMs = typeof options.getThrottleMs === 'function'
            ? options.getThrottleMs
            : () => 0;
        this.bus = options.bus || new PriorityCommandBus({
            clock: this.clock,
            // 心跳与 ACE 各有一个真实保留通道，业务高峰不能占用。
            // 所有请求只经过这一层调度，底层 sender 不再二次排队。
            lanes: { heartbeat: 1, ace: 1, control: 1, read: 2, write: 1, background: 1 },
        });
        this.metrics = new Map();
        // 网关实例位于单个账号 worker 内，因此熔断和幂等缓存天然按账号隔离。
        this.circuits = new Map();
        this.idempotencyResults = new Map();
        this.endpointLastSentAt = new Map();
        this.requestBudgets = options.requestBudgets || DEFAULT_REQUEST_BUDGETS;
        this.requestCounts = new Map();
        this.nonForegroundCount = { active: 0, queued: 0 };
    }
    _isControlLane(lane) {
        return lane === 'control' || CRITICAL_LANES.has(lane);
    }
    async _waitForEndpointPacing(endpoint, signal, intervalMs) {
        const interval = Math.max(0, Math.min(5000, Number(intervalMs) || 0));
        if (interval <= 0)
            return;
        for (;;) {
            if (signal.aborted)
                throw new Error('request cancelled while pacing');
            const now = this.clock();
            const lastSentAt = Number(this.endpointLastSentAt.get(endpoint)) || 0;
            const waitMs = Math.max(0, interval - (now - lastSentAt));
            if (waitMs <= 0) {
                // JavaScript is single threaded, so reserving the next send window here is atomic
                // with respect to another command leaving the same queue.
                this.endpointLastSentAt.set(endpoint, now);
                return;
            }
            await new Promise((resolve, reject) => {
                let timer = null;
                const onAbort = () => {
                    if (timer)
                        clearTimeout(timer);
                    signal.removeEventListener('abort', onAbort);
                    reject(new Error('request cancelled while pacing'));
                };
                const finish = () => {
                    signal.removeEventListener('abort', onAbort);
                    resolve();
                };
                timer = setTimeout(finish, Math.min(waitMs, 100));
                signal.addEventListener('abort', onAbort, { once: true });
                timer.unref?.();
            });
        }
    }
    _circuit(endpoint) {
        let state = this.circuits.get(endpoint);
        if (!state) {
            state = { failures: 0, openedUntil: 0, probeInFlight: false };
            this.circuits.set(endpoint, state);
        }
        return state;
    }
    _circuitError(endpoint, state, now) {
        const error = new Error(`接口暂时熔断: ${endpoint}，${Math.max(1, Math.ceil((state.openedUntil - now) / 1000))}秒后重试`);
        error.code = 'CIRCUIT_OPEN';
        return error;
    }
    _recordCircuitSuccess(endpoint, probing = false) {
        const state = this._circuit(endpoint);
        state.failures = 0;
        state.openedUntil = 0;
        if (probing)
            state.probeInFlight = false;
    }
    _recordCircuitFailure(endpoint, error, now, probing = false) {
        const state = this._circuit(endpoint);
        if (!this._isCircuitFailure(error, endpoint)) {
            if (probing) {
                if (this._isHarvestPressureError(error, endpoint)) {
                    // A business response confirms the endpoint is reachable.
                    this._recordCircuitSuccess(endpoint, true);
                }
                else {
                    state.probeInFlight = false;
                    state.openedUntil = now + CIRCUIT_COOLDOWN_STEPS_MS[0];
                }
            }
            return;
        }
        state.failures += 1;
        if (probing)
            state.probeInFlight = false;
        if (state.failures >= CIRCUIT_FAILURE_THRESHOLD) {
            const step = Math.min(CIRCUIT_COOLDOWN_STEPS_MS.length - 1, state.failures - CIRCUIT_FAILURE_THRESHOLD);
            state.openedUntil = now + CIRCUIT_COOLDOWN_STEPS_MS[step];
        }
    }
    _isHarvestPressureError(error, endpoint) {
        if (endpoint !== HARVEST_ENDPOINT)
            return false;
        const code = String(error && error.code || '');
        const message = String(error && error.message || error || '');
        return [...HARVEST_PRESSURE_CODES].some(value => code === value
            || message.includes(`code=${value}`)
            || message.includes(value));
    }
    _isCircuitFailure(error, endpoint = '') {
        const code = String(error && error.code || '').toUpperCase();
        const message = String(error && error.message || error || '');
        // 这些错误表示会话正在切换、业务任务主动让路或本地队列被取消，
        // 不代表 VisitService.Enter 本身连续不可用。
        if ([
            'CIRCUIT_OPEN',
            'COMMAND_CANCELLED',
            'GATEWAY_BACKOFF',
            'GATEWAY_YIELD',
            'REQUEST_CLASS_QUEUE_FULL',
            'NON_FOREGROUND_QUEUE_FULL',
        ].includes(code))
            return false;
        if (/cancel(?:led)?|取消|请求已中断|请求已取消|网关退避|gateway busy|队列已满/i.test(message))
            return false;
        // 收获接口的服务端限流/并发占用属于业务压力，不代表 Harvest 链路不可用。
        // network 层会记录网关压力并由下一轮土地巡查重试，不能因此锁住收获接口。
        if (this._isHarvestPressureError(error, endpoint))
            return false;
        if (/连接已更换|连接未打开|连接已关闭|连接关闭|连接已在加密途中关闭|连接或登录会话未就绪|登录会话未就绪|账号尚未完成登录握手|发送失败|worker exited/i.test(message))
            return false;
        // 好友关系和访问权限错误只应由好友层按 GID 处理，不能污染全局 Enter 健康度。
        if (/code=(?:1005017|1002003)\b/i.test(message))
            return false;
        // 参数校验拒绝说明服务端已正常响应；调用方可能会据此调整只读请求批次，
        // 不应把它累计成接口故障并熔断后续探测。
        if (/code=1000020\b/i.test(message) || code === '1000020')
            return false;
        if (/非互加好友|不是好友|好友已删除|无效好友|禁止进入|访问受限|关系错误/i.test(message))
            return false;
        return true;
    }
    _hasForegroundTraffic() {
        const snapshot = this.bus.snapshot();
        const lanes = snapshot && snapshot.lanes ? snapshot.lanes : {};
        return ['heartbeat', 'ace', 'control', 'read', 'write'].some((name) => {
            const lane = lanes[name] || {};
            return (lane.active && lane.active.length > 0) || (lane.queue && lane.queue.length > 0);
        });
    }
    async _waitForBackgroundWindow(signal, waitMs = 8000) {
        const deadline = this.clock() + Math.max(500, Number(waitMs) || 8000);
        while (this._hasForegroundTraffic()) {
            if (signal.aborted)
                throw new Error('background request cancelled');
            if (this.clock() >= deadline) {
                const error = new Error('gateway busy: background request deferred');
                error.code = 'GATEWAY_YIELD';
                throw error;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
    _metric(serviceName, methodName) {
        const key = `${serviceName}.${methodName}`;
        let metric = this.metrics.get(key);
        if (!metric) {
            metric = {
                key,
                count: 0,
                success: 0,
                failed: 0,
                timeouts: 0,
                inFlight: 0,
                lastAt: 0,
                lastError: '',
                durations: [],
            };
            this.metrics.set(key, metric);
        }
        return metric;
    }
    _admitRequest(requestClass) {
        const budget = this.requestBudgets[requestClass] || DEFAULT_REQUEST_BUDGETS.foreground;
        const current = this.requestCounts.get(requestClass) || { active: 0, queued: 0 };
        if (current.queued >= Number(budget.queued || 0)) {
            const error = new Error(`请求班次队列已满: ${requestClass}`);
            error.code = 'REQUEST_CLASS_QUEUE_FULL';
            throw error;
        }
        if (requestClass !== 'critical' && this.nonForegroundCount.queued >= NON_FOREGROUND_BUDGET.queued) {
            const error = new Error('非前台请求队列已满');
            error.code = 'NON_FOREGROUND_QUEUE_FULL';
            throw error;
        }
        current.queued += 1;
        this.requestCounts.set(requestClass, current);
        if (requestClass !== 'critical')
            this.nonForegroundCount.queued += 1;
        return () => {
            const value = this.requestCounts.get(requestClass) || { active: 0, queued: 0 };
            value.queued = Math.max(0, value.queued - 1);
            this.requestCounts.set(requestClass, value);
            if (requestClass !== 'critical') {
                this.nonForegroundCount.queued = Math.max(0, this.nonForegroundCount.queued - 1);
            }
        };
    }
    request(serviceName, methodName, bodyBytes, timeoutMs, options = {}) {
        const requestClass = options.requestClass || getRequestClass();
        const classifiedLane = classifyLane(methodName, options);
        const lane = (classifiedLane === 'control' || CRITICAL_LANES.has(classifiedLane))
            ? classifiedLane
            : requestClass === 'background'
                ? 'background'
                : classifiedLane;
        const body = Buffer.isBuffer(bodyBytes) ? bodyBytes : Buffer.from(bodyBytes || []);
        const endpoint = `${serviceName}.${methodName}`;
        const bodyHash = crypto.createHash('sha1').update(body).digest('hex').slice(0, 12);
        const explicitIdempotencyKey = String(options.idempotencyKey || '').trim();
        const idempotencyCacheKey = explicitIdempotencyKey
            ? `${endpoint}:${explicitIdempotencyKey}`
            : '';
        if (idempotencyCacheKey) {
            const cached = this.idempotencyResults.get(idempotencyCacheKey);
            if (cached && cached.expiresAt > this.clock())
                return cached.promise;
            if (cached)
                this.idempotencyResults.delete(idempotencyCacheKey);
        }
        const useSingleFlight = options.singleFlight === true || methodName === 'SyncAll' || !!explicitIdempotencyKey;
        const dedupeKey = useSingleFlight
            ? String(options.singleFlightKey || (explicitIdempotencyKey ? `idempotent:${idempotencyCacheKey}` : `${endpoint}:${bodyHash}`))
            : `${endpoint}:${this.clock()}:${Math.random()}`;
        const classPriority = {
            critical: 1000,
            foreground: 900,
            farm: 600,
            friend: 400,
            background: 100,
        };
        const priority = Number(options.priority) || classPriority[requestClass]
            || (this._isControlLane(lane) ? 1000 : lane === 'read' ? 500 : 400);
        const queueDeadlineMs = Math.max(1000, Number(options.queueDeadlineMs) || 30000);
        // 控制通道永不被业务熔断；业务接口连续失败时快速失败，避免继续堆积
        // 请求并拖慢同一账号的心跳。
        if (usesCircuit(endpoint, lane)) {
            const circuit = this._circuit(endpoint);
            const now = this.clock();
            if (circuit.openedUntil > now)
                return Promise.reject(this._circuitError(endpoint, circuit, now));
            if (circuit.openedUntil > 0 && circuit.probeInFlight) {
                const error = new Error(`接口熔断探测进行中: ${endpoint}`);
                error.code = 'CIRCUIT_OPEN';
                return Promise.reject(error);
            }
        }
        let releaseQueued;
        try {
            releaseQueued = this._admitRequest(requestClass);
        }
        catch (error) {
            return Promise.reject(error);
        }
        const promise = this.bus.enqueue({
            lane,
            key: endpoint,
            dedupeKey,
            label: methodName,
            priority,
            reason: options.reason || 'rpc',
            group: requestClass,
            deadlineAt: this.clock() + queueDeadlineMs,
            meta: { serviceName, methodName, requestClass },
            execute: async ({ signal }) => {
                if (signal.aborted)
                    throw new Error(`request cancelled: ${methodName}`);
                if (lane === 'background') {
                    await this._waitForBackgroundWindow(signal, options.backgroundWaitMs);
                }
                const throttleMs = options.throttleMs === undefined
                    ? this.getThrottleMs(serviceName, methodName, options)
                    : options.throttleMs;
                await this._waitForEndpointPacing(endpoint, signal, throttleMs);
                const metric = this._metric(serviceName, methodName);
                const startedAt = this.clock();
                const circuit = usesCircuit(endpoint, lane) ? this._circuit(endpoint) : null;
                if (circuit && circuit.openedUntil > startedAt) {
                    throw this._circuitError(endpoint, circuit, startedAt);
                }
                const probing = !!(circuit && circuit.openedUntil > 0 && circuit.openedUntil <= startedAt);
                if (probing && circuit.probeInFlight) {
                    const error = new Error(`接口熔断探测进行中: ${endpoint}`);
                    error.code = 'CIRCUIT_OPEN';
                    throw error;
                }
                if (probing)
                    circuit.probeInFlight = true;
                metric.count++;
                metric.inFlight++;
                metric.lastAt = startedAt;
                try {
                    const result = await this.sender(serviceName, methodName, body, timeoutMs, options);
                    metric.success++;
                    metric.lastError = '';
                    if (circuit)
                        this._recordCircuitSuccess(endpoint, probing);
                    return result;
                }
                catch (error) {
                    const message = String(error && error.message || error || 'unknown error');
                    metric.failed++;
                    if (/timeout|\u8D85\u65F6/i.test(message))
                        metric.timeouts++;
                    metric.lastError = message;
                    if (circuit)
                        this._recordCircuitFailure(endpoint, error, this.clock(), probing);
                    throw error;
                }
                finally {
                    metric.inFlight--;
                    metric.durations.push(Math.max(0, this.clock() - startedAt));
                    if (metric.durations.length > 100)
                        metric.durations.shift();
                }
            },
        });
        // Keep one budget slot for the whole queued/running lifetime.
        promise.then(releaseQueued, releaseQueued);
        if (idempotencyCacheKey) {
            const ttl = Math.max(1000, Math.min(60000, Number(options.idempotencyTtlMs) || DEFAULT_IDEMPOTENCY_TTL_MS));
            const cached = { promise, expiresAt: this.clock() + ttl };
            this.idempotencyResults.set(idempotencyCacheKey, cached);
            promise.catch(() => {
                // 失败不缓存结果，允许调用方在退避后重试；正在执行期间的重复调用
                // 仍会共享同一个 Promise。
                if (this.idempotencyResults.get(idempotencyCacheKey) === cached)
                    this.idempotencyResults.delete(idempotencyCacheKey);
            });
            return promise;
        }
        return promise;
    }
    resetRuntime() {
        this.bus.cancelAll('protocol gateway reset');
        this.metrics.clear();
        this.circuits.clear();
        this.idempotencyResults.clear();
        this.endpointLastSentAt.clear();
        this.requestCounts.clear();
        this.nonForegroundCount = { active: 0, queued: 0 };
    }
    snapshot() {
        const endpoints = [...this.metrics.values()].map(metric => ({
            key: metric.key,
            count: metric.count,
            success: metric.success,
            failed: metric.failed,
            timeouts: metric.timeouts,
            inFlight: metric.inFlight,
            lastAt: metric.lastAt,
            lastError: metric.lastError,
            p50Ms: percentile(metric.durations, 0.5),
            p95Ms: percentile(metric.durations, 0.95),
        }));
        endpoints.sort((a, b) => b.lastAt - a.lastAt);
        const circuits = [...this.circuits.entries()].map(([endpoint, state]) => ({
            endpoint,
            failures: state.failures,
            openedUntil: state.openedUntil,
            probeInFlight: state.probeInFlight,
            open: state.openedUntil > this.clock(),
        }));
        const requestClasses = {};
        for (const [name, value] of this.requestCounts.entries())
            requestClasses[name] = { ...value };
        return { version: 4, bus: this.bus.snapshot(), endpoints, circuits, requestClasses, nonForeground: { ...this.nonForegroundCount } };
    }
}
module.exports = { ProtocolGateway, classifyLane, CRITICAL_LANES };
