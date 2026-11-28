"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
const { createScheduler } = require('../services/scheduler');
const { isQueuedAccountMutation } = require('../v4/api-operation-policy');
const { formatWallClockDateTime24 } = require('../utils/date-utils');
function isWechatPlatform(value) {
    const platform = String(value || '').trim().toLowerCase();
    return platform === 'wx' || platform === 'wechat' || platform === 'weixin';
}
function formatWorkerError(error) {
    if (error instanceof Error && error.message)
        return error.message;
    if (error && typeof error.message === 'string')
        return error.message;
    if (typeof error === 'string')
        return error;
    try {
        return JSON.stringify(error);
    }
    catch {
        return String(error || 'unknown error');
    }
}
function createWorkerManager(options) {
    const { fork, WorkerThread, runtimeMode = 'thread', processRef, mainEntryPath, workerScriptPath, workers, globalLogs, appendWorkerLog, log, addAccountLog, normalizeStatusForPanel, getRuntimeConfig, buildConfigSnapshotForAccount, getOfflineAutoDeleteMs, triggerOfflineReminder, addOrUpdateAccount, deleteAccount, wxRefreshNow, qqRefreshNow, onStatusSync, onWorkerLog, } = options;
    const managerScheduler = createScheduler('worker_manager');
    const manuallyStoppedAccounts = new Set();
    const tsdkRecoveryState = new Map();
    const qqReconnectAttempts = new Map();
    const useThreadRuntime = runtimeMode === 'thread' && !processRef.pkg && typeof WorkerThread === 'function';
    function createThreadWorker(account) {
        const worker = new WorkerThread(workerScriptPath, {
            workerData: {
                accountId: String(account.id || ''),
                channel: 'thread',
            },
        });
        // 与 child_process 保持同形接口
        worker.send = (payload) => worker.postMessage(payload);
        worker.kill = () => worker.terminate();
        return worker;
    }
    function createForkWorker(account) {
        if (processRef.pkg) {
            // 打包后也走 fork + execPath，确保 IPC 通道可用
            return fork(mainEntryPath, [], {
                execPath: processRef.execPath,
                stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
                env: { ...processRef.env, FARM_WORKER: '1', FARM_ACCOUNT_ID: String(account.id || '') },
            });
        }
        return fork(workerScriptPath, [], {
            stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
            env: { ...processRef.env, FARM_ACCOUNT_ID: String(account.id || '') },
        });
    }
    function createWorkerProcess(account) {
        if (useThreadRuntime)
            return createThreadWorker(account);
        return createForkWorker(account);
    }
    function startWorker(account) {
        if (!account || !account.id)
            return false;
        if (!account.recoveryRestart)
            manuallyStoppedAccounts.delete(String(account.id));
        if (workers[account.id])
            return false; // 已运行
        managerScheduler.clear(`wx_refresh_${account.id}`);
        managerScheduler.clear(`qq_refresh_${account.id}`);
        qqReconnectAttempts.delete(String(account.id));
        log('系统', `正在启动账号: ${account.name}`, { accountId: String(account.id), accountName: account.name });
        let child = null;
        try {
            child = createWorkerProcess(account);
        }
        catch (err) {
            const reason = err && err.message ? err.message : String(err || 'unknown error');
            log('错误', `账号 ${account.name} 启动失败: ${reason}`, { accountId: String(account.id), accountName: account.name });
            addAccountLog('start_failed', `账号 ${account.name} 启动失败`, account.id, account.name, { reason });
            return false;
        }
        workers[account.id] = {
            process: child,
            startedAt: Date.now(),
            status: null, // 最新状态快照
            statusSyncPromise: null,
            logs: [],
            requests: new Map(), // pending API requests
            reqId: 1,
            name: account.name,
            username: account.username || '', // 保存用户名用于下线提醒
            platform: String(account.platform || 'qq').trim().toLowerCase(),
            wxid: String(account.wxid || '').trim(),
            openid: String(account.openid || '').trim(),
            stopping: false,
            disconnectedSince: 0,
            offlineReminderTriggered: false,
            autoDeleteTriggered: false,
            wsError: null,
            connectionDiagnostics: null,
            terminalHandled: false,
            tsdkRecoveryAttempts: 0,
            credentials: {
                code: account.code || '',
                loginType: account.loginType || '',
                uin: account.uin || account.qq || '',
            },
            recoveryRestart: account.recoveryRestart === true,
        };
        // 发送启动指令
        child.send({
            type: 'start',
            config: {
                code: account.code,
                platform: account.platform,
                loginType: account.loginType,
                uin: account.uin || account.qq || '',
                systemConfig: getRuntimeConfig(),
            },
        });
        child.send({ type: 'config_sync', config: buildConfigSnapshotForAccount(account.id) });
        // 监听消息
        child.on('message', (msg) => {
            handleWorkerMessage(account.id, child, msg);
        });
        child.on('error', (err) => {
            log('系统', `账号 ${account.name} 子进程启动失败: ${formatWorkerError(err)}`, { accountId: String(account.id), accountName: account.name });
        });
        child.on('exit', (code, signal) => {
            const current = workers[account.id];
            if (current && current.process !== child)
                return;
            const displayName = (current && current.name) || account.name;
            log('系统', `账号 ${displayName} 进程退出 (code=${code}, signal=${signal || 'none'})`, {
                accountId: String(account.id),
                accountName: displayName,
                runtimeMode: useThreadRuntime ? 'thread' : 'fork',
            });
            managerScheduler.clear(`force_kill_${account.id}`);
            managerScheduler.clear(`restart_fallback_${account.id}`);
            if (current && current.requests && current.requests.size > 0) {
                for (const [reqId, req] of current.requests.entries()) {
                    managerScheduler.clear(`api_timeout_${account.id}_${reqId}`);
                    try {
                        req.reject(new Error('Worker exited'));
                    }
                    catch { }
                }
                current.requests.clear();
            }
            if (current?.pendingSyncs) {
                for (const finish of current.pendingSyncs.values())
                    finish(false);
            }
            if (current && current.process === child) {
                delete workers[account.id];
            }
            if (!current?.recoveryRestart && !tsdkRecoveryState.has(String(account.id))) {
                managerScheduler.clear(`tsdk_recovery_${account.id}`);
            }
        });
        return true;
    }
    function stopWorker(accountId, options = {}) {
        if (options && options.manual === true) {
            manuallyStoppedAccounts.add(String(accountId));
            managerScheduler.clear(`wx_refresh_${accountId}`);
            managerScheduler.clear(`wx_countdown_${accountId}`);
            managerScheduler.clear(`qq_refresh_${accountId}`);
            qqReconnectAttempts.delete(String(accountId));
        }
        const worker = workers[accountId];
        if (!worker)
            return;
        const proc = worker.process;
        worker.stopping = true;
        if (worker.pendingSyncs) {
            for (const finish of worker.pendingSyncs.values())
                finish(false);
        }
        try {
            worker.process.send({ type: 'stop' });
        }
        catch { }
        // process.kill will happen in 'exit' handler, or we can force it
        managerScheduler.setTimeoutTask(`force_kill_${accountId}`, 1000, () => {
            const current = workers[accountId];
            if (current && current.process === proc) {
                try {
                    current.process.kill();
                }
                catch { }
                delete workers[accountId];
            }
        });
    }
    function restartWorker(account) {
        if (!account)
            return;
        if (!account.recoveryRestart)
            manuallyStoppedAccounts.delete(String(account.id));
        const accountId = account.id;
        const worker = workers[accountId];
        if (!worker)
            return startWorker(account);
        const proc = worker.process;
        let started = false;
        const startOnce = () => {
            if (started)
                return;
            started = true;
            managerScheduler.clear(`restart_fallback_${accountId}`);
            const current = workers[accountId];
            if (!current)
                return startWorker(account);
            if (current.process !== proc)
                return;
            delete workers[accountId];
            startWorker(account);
        };
        const killIfStale = () => {
            const current = workers[accountId];
            if (!current || current.process !== proc)
                return false;
            try {
                current.process.kill();
            }
            catch { }
            delete workers[accountId];
            return true;
        };
        if (typeof proc.exitCode === 'number' || proc.signalCode) {
            return startOnce();
        }
        proc.once('exit', startOnce);
        stopWorker(accountId);
        managerScheduler.setTimeoutTask(`restart_fallback_${accountId}`, 1500, () => {
            if (started)
                return;
            killIfStale();
            startOnce();
        });
    }
    let _wxRefreshNow = wxRefreshNow || null;
    function setWxRefreshNow(fn) { _wxRefreshNow = fn; }
    let _qqRefreshNow = qqRefreshNow || null;
    function scheduleQqReconnect(accountId, worker, attempt = 1) {
        const accountKey = String(accountId);
        const configStore = require('../models/store');
        const config = configStore.getQqRefreshConfig(accountId);
        if (!config.enabled || manuallyStoppedAccounts.has(accountKey) || typeof _qqRefreshNow !== 'function')
            return;
        const initialDelaySec = Math.max(10, Number(config.offlineRefreshDelaySec) || 10);
        const retryDelaySec = Math.min(300, Math.max(10, Number(config.retryIntervalSec) || 60) * (2 ** Math.max(0, attempt - 2)));
        const delaySec = attempt === 1 ? initialDelaySec : retryDelaySec;
        managerScheduler.clear(`qq_refresh_${accountId}`);
        log('系统', `QQ账号 [${worker.name}] 已离线，${delaySec} 秒后进入重连队列`, {
            accountId: accountKey,
            accountName: worker.name,
            attempt,
        });
        managerScheduler.setTimeoutTask(`qq_refresh_${accountId}`, delaySec * 1000, async () => {
            const latestConfig = configStore.getQqRefreshConfig(accountId);
            if (!latestConfig.enabled || manuallyStoppedAccounts.has(accountKey))
                return;
            if (workers[accountId] && !workers[accountId].stopping)
                return;
            try {
                const queued = _qqRefreshNow(accountId, { autoReconnect: true });
                const completion = queued && (queued.completion || queued.done) ? (queued.completion || queued.done) : queued;
                const result = await Promise.resolve(completion);
                if (result?.status === 'success' || result?.status === 'skipped') {
                    qqReconnectAttempts.delete(accountKey);
                    return;
                }
                const error = new Error(result?.error || 'QQ Code 更新未完成');
                error.stage = result?.errorStage || '';
                throw error;
            }
            catch (error) {
                const maxAttempts = Math.max(1, Number(latestConfig.retryMaxCount) || 3);
                if (attempt >= maxAttempts || manuallyStoppedAccounts.has(accountKey)) {
                    qqReconnectAttempts.delete(accountKey);
                    log('错误', `QQ账号 [${worker.name}] 自动重连失败: ${formatWorkerError(error)}`, {
                        accountId: accountKey,
                        accountName: worker.name,
                        attempt,
                        stage: error?.stage || '',
                    });
                    return;
                }
                const nextAttempt = attempt + 1;
                qqReconnectAttempts.set(accountKey, nextAttempt);
                scheduleQqReconnect(accountId, worker, nextAttempt);
            }
        });
    }
    function handleTerminalDisconnect(accountId, worker, payload = {}) {
        if (!worker || worker.terminalHandled || worker.stopping)
            return;
        worker.terminalHandled = true;
        const source = String(payload.source || 'ws_close');
        const code = Number(payload.code) || 0;
        const reason = String(payload.reason || '连接已断开');
        const phase = String(payload.phase || 'unknown');
        if (worker.status?.connection)
            worker.status.connection.connected = false;
        if (worker.requests && worker.requests.size > 0) {
            for (const [reqId, req] of worker.requests.entries()) {
                managerScheduler.clear(`api_timeout_${accountId}_${reqId}`);
                try {
                    req.reject(new Error('账号连接已断开'));
                }
                catch { }
            }
            worker.requests.clear();
        }
        log('系统', `账号 ${worker.name} 连接已断开，已停止当前 Worker`, {
            accountId: String(accountId), accountName: worker.name,
            source, disconnectCode: code, phase, reason, diagnostics: payload.diagnostics || null,
        });
        triggerOfflineReminder({
            accountId,
            accountName: worker.name,
            reason: `disconnect:${source}:${phase}:${code}`,
            offlineMs: 0,
        });
        addAccountLog('disconnect_stop', `账号 ${worker.name} 连接已断开，已停止运行并等待新的登录凭据`, accountId, worker.name, { source, disconnectCode: code, reason, phase, connectionId: Number(payload.connectionId) || 0, diagnostics: payload.diagnostics || null });
        stopWorker(accountId);
        const wxCfg = isWechatPlatform(worker.platform)
            ? require('../models/store').getWxRefreshConfig(accountId, worker.username) : null;
        const shouldRefreshWechat = !!wxCfg?.enabled && !!(worker.wxid || worker.openid);
        if (shouldRefreshWechat && typeof _wxRefreshNow === 'function') {
            managerScheduler.clear(`wx_countdown_${accountId}`);
            managerScheduler.clear(`wx_refresh_${accountId}`);
            const delaySec = Math.max(1, wxCfg.offlineRefreshDelaySec || 10);
            log('系统', `微信账号 [${worker.name}] 断线，${delaySec}s 后刷新 Code 并重启`, {
                accountId: String(accountId), accountName: worker.name,
            });
            managerScheduler.setTimeoutTask(`wx_refresh_${accountId}`, delaySec * 1000, () => {
                if (manuallyStoppedAccounts.has(String(accountId)))
                    return;
                if (workers[accountId] && !workers[accountId].stopping)
                    return;
                if (!require('../models/store').getWxRefreshConfig(accountId, worker.username)?.enabled)
                    return;
                return Promise.resolve(_wxRefreshNow(accountId, worker.username)).catch((error) => {
                    log('错误', `微信账号 [${worker.name}] Code 刷新失败: ${error?.message || error}`, {
                        accountId: String(accountId), accountName: worker.name,
                    });
                });
            });
        }
        else if (String(worker.platform || '').toLowerCase() === 'qq'
            && require('../models/store').getQqRefreshConfig(accountId).enabled) {
            scheduleQqReconnect(accountId, worker);
        }
    }
    function handleWorkerMessage(accountId, sourceProcess, msg) {
        const worker = workers[accountId];
        if (!worker || worker.process !== sourceProcess)
            return;
        if ((worker.stopping || worker.terminalHandled) && msg.type !== 'log')
            return;
        if (msg.type === 'force_sync_done') {
            // 子进程主动同步完成, 触发前端按需拉取的回调
            const cb = worker.pendingSyncs && worker.pendingSyncs.get(msg.id);
            if (cb) {
                worker.pendingSyncs.delete(msg.id);
                cb(true);
            }
            return;
        }
        if (msg.type === 'status_sync') {
            // 合并状态
            worker.status = normalizeStatusForPanel(msg.data, accountId, worker.name);
            worker.connectionDiagnostics = msg.data && msg.data.connectionDiagnostics
                ? msg.data.connectionDiagnostics
                : worker.connectionDiagnostics;
            if (typeof onStatusSync === 'function') {
                const synchronized = onStatusSync(accountId, worker.status, worker.name);
                if (synchronized && typeof synchronized === 'object')
                    worker.status = synchronized;
            }
            // 尝试更新昵称到 store
            if (msg.data && msg.data.status && msg.data.status.name) {
                const newNick = String(msg.data.status.name).trim();
                // 忽略无效昵称
                if (newNick && newNick !== '未知' && newNick !== '未登录') {
                    // 避免频繁写入，只在内存中无昵称或不一致时更新
                    if (worker.nick !== newNick) {
                        const oldNick = worker.nick;
                        worker.nick = newNick;
                        addOrUpdateAccount({
                            id: accountId,
                            nick: newNick,
                        });
                        // 仅在首次同步或名称变更时记录日志
                        if (oldNick !== newNick) {
                            log('系统', `已同步账号昵称: ${oldNick || 'None'} -> ${newNick}`, { accountId, accountName: worker.name });
                        }
                    }
                }
            }
            // 尝试更新 GID 到 store
            if (msg.data && msg.data.status && msg.data.status.gid) {
                const newGid = Number(msg.data.status.gid);
                if (newGid > 0 && worker.gid !== newGid) {
                    worker.gid = newGid;
                    addOrUpdateAccount({
                        id: accountId,
                        gid: newGid,
                    });
                }
            }
            // 尝试更新头像到 store
            if (msg.data && msg.data.avatarUrl) {
                const newAvatar = String(msg.data.avatarUrl).trim();
                if (newAvatar && worker.avatar !== newAvatar) {
                    worker.avatar = newAvatar;
                    addOrUpdateAccount({
                        id: accountId,
                        avatar: newAvatar,
                    });
                }
            }
            const connected = !!(msg.data && msg.data.connection && msg.data.connection.connected);
            if (connected) {
                worker.disconnectedSince = 0;
                worker.offlineReminderTriggered = false;
                worker.autoDeleteTriggered = false;
                worker.wsError = null;
            }
            else if (!worker.stopping) {
                const now = Date.now();
                if (!worker.disconnectedSince) {
                    worker.disconnectedSince = now;
                }
                const offlineMs = now - worker.disconnectedSince;
                if (!worker.offlineReminderTriggered && offlineMs >= 60000) {
                    worker.offlineReminderTriggered = true;
                    const offlineMin = Math.floor(offlineMs / 60000);
                    log('系统', `账号 ${worker.name} 已离线 ${offlineMin} 分钟，发送下线提醒`, {
                        accountId: String(accountId),
                        accountName: worker.name,
                    });
                    triggerOfflineReminder({
                        accountId,
                        accountName: worker.name,
                        username: worker.username,
                        reason: 'offline',
                        offlineMs,
                    });
                    addAccountLog('offline_reminder', `账号 ${worker.name} 已离线 ${offlineMin} 分钟，已发送下线提醒`, accountId, worker.name, { reason: 'offline', offlineMs });
                }
                const autoDeleteMs = getOfflineAutoDeleteMs(worker.username);
                if (!worker.autoDeleteTriggered && offlineMs >= autoDeleteMs) {
                    worker.autoDeleteTriggered = true;
                    const offlineMin = Math.floor(offlineMs / 60000);
                    log('系统', `账号 ${worker.name} 持续离线 ${offlineMin} 分钟，自动删除账号信息`);
                    triggerOfflineReminder({
                        accountId,
                        accountName: worker.name,
                        username: worker.username,
                        reason: 'offline_timeout',
                        offlineMs,
                    });
                    addAccountLog('offline_delete', `账号 ${worker.name} 持续离线 ${offlineMin} 分钟，已自动删除`, accountId, worker.name, { reason: 'offline_timeout', offlineMs });
                    stopWorker(accountId);
                    try {
                        deleteAccount(accountId);
                    }
                    catch (e) {
                        log('错误', `删除离线账号失败: ${e.message}`);
                    }
                }
            }
        }
        else if (msg.type === 'log') {
            // 保存日志
            const receivedAt = Date.now();
            const logEntry = {
                ...msg.data,
                accountId,
                accountName: worker.name,
                time: formatWallClockDateTime24(receivedAt),
                ts: receivedAt,
                meta: msg.data && msg.data.meta ? msg.data.meta : {},
            };
            logEntry._searchText = `${logEntry.msg || ''} ${logEntry.tag || ''} ${JSON.stringify(logEntry.meta || {})}`.toLowerCase();
            worker.logs.push(logEntry);
            if (worker.logs.length > 1000)
                worker.logs.shift();
            if (typeof appendWorkerLog === 'function')
                appendWorkerLog(logEntry);
            else {
                globalLogs.push(logEntry);
                if (globalLogs.length > 1000)
                    globalLogs.shift();
            }
            if (typeof onWorkerLog === 'function') {
                onWorkerLog(logEntry, accountId, worker.name);
            }
        }
        else if (msg.type === 'error') {
            log('错误', `账号[${accountId}]进程报错: ${msg.error}`, { accountId: String(accountId), accountName: worker.name });
            if (msg.code === 'TSDK_FATAL_RUNTIME' || /memory access out of bounds|TSDK memory out of bounds|TSDK aborted|table index out of bounds/i.test(String(msg.error || ''))) {
                // 致命运行时错误也必须结束旧会话；不能用已消费的 Code 重启。
                handleTerminalDisconnect(accountId, worker, {
                    source: 'tsdk_runtime',
                    reason: String(msg.error || 'TSDK runtime unavailable'),
                });
            }
        }
        else if (msg.type === 'ws_error') {
            const code = Number(msg.code) || 0;
            const message = msg.message || '';
            worker.wsError = { code, message, at: Date.now() };
            if (code === 400) {
                addAccountLog('ws_400', `账号 ${worker.name} 登录失效，请更新 Code`, accountId, worker.name);
                handleTerminalDisconnect(accountId, worker, {
                    source: 'ws_error',
                    code,
                    reason: message || '连接被拒绝，请更新 Code',
                    phase: 'connecting',
                });
            }
        }
        else if (msg.type === 'account_disconnected') {
            handleTerminalDisconnect(accountId, worker, msg);
        }
        else if (msg.type === 'account_kicked') {
            if (worker.terminalHandled)
                return;
            worker.terminalHandled = true;
            const reason = msg.reason || '未知';
            if (msg.connection_summary)
                worker.connectionDiagnostics = msg.connection_summary;
            const shouldRefreshWechat = isWechatPlatform(worker.platform)
                && !!(worker.wxid || worker.openid);
            // 先清掉同账号可能遗留的旧微信倒计时，QQ 账号尤其不能继承历史任务。
            managerScheduler.clear(`wx_countdown_${accountId}`);
            managerScheduler.clear(`wx_refresh_${accountId}`);
            log('系统', `账号 ${worker.name} 被踢下线，已自动停止账号`, { accountId: String(accountId), accountName: worker.name });
            triggerOfflineReminder({
                accountId,
                accountName: worker.name,
                reason: `kickout:${reason}`,
                offlineMs: 0,
            });
            addAccountLog('kickout_stop', `账号 ${worker.name} 被踢下线，已自动停止`, accountId, worker.name, {
                reason,
                connection_summary: msg.connection_summary || null,
            });
            stopWorker(accountId);
            // 只有明确标记为微信且存在微信身份字段的账号才允许进入取码倒计时。
            // QQ 账号即使历史记录残留 wxid/openid，也只停止并发送下线提醒。
            if (shouldRefreshWechat && typeof _wxRefreshNow === 'function'
                && require('../models/store').getWxRefreshConfig(accountId, worker.username)?.enabled) {
                const wxCfg = require('../models/store').getWxRefreshConfig(accountId, worker.username);
                const delaySec = Math.max(1, wxCfg.offlineRefreshDelaySec || 10);
                log('系统', `微信账号 [${worker.name}] 被踢下线，${delaySec}s 后自动重连`, { accountId: String(accountId), accountName: worker.name });
                managerScheduler.setTimeoutTask(`wx_refresh_${accountId}`, delaySec * 1000, () => {
                    if (manuallyStoppedAccounts.has(String(accountId)))
                        return;
                    if (workers[accountId] && !workers[accountId].stopping)
                        return;
                    if (!require('../models/store').getWxRefreshConfig(accountId, worker.username)?.enabled)
                        return;
                    return _wxRefreshNow(accountId, worker.username);
                });
            }
            else if (String(worker.platform || '').toLowerCase() === 'qq'
                && require('../models/store').getQqRefreshConfig(accountId).enabled) {
                scheduleQqReconnect(accountId, worker);
            }
        }
        else if (msg.type === 'scheduled_bad_disable') {
            const configStore = require('../models/store');
            const current = configStore.getConfigSnapshot(accountId).scheduledBad || {};
            configStore.applyConfigSnapshot({ scheduledBad: { ...current, enabled: false } }, { persist: true, accountId });
            worker.process.send({ type: 'config_sync', config: buildConfigSnapshotForAccount(accountId) });
        }
        else if (msg.type === 'api_response') {
            const { id, result, error } = msg;
            managerScheduler.clear(`api_timeout_${accountId}_${id}`);
            const req = worker.requests.get(id);
            if (req) {
                if (error)
                    req.reject(Object.assign(new Error(error), { code: msg.errorDetails?.code, outcomeUnknown: msg.errorDetails?.outcomeUnknown === true }));
                else
                    req.resolve(result);
                worker.requests.delete(id);
            }
        }
        else if (msg.type === 'friend_blacklist_add') {
            const gid = Number(msg.gid) || 0;
            if (gid > 0) {
                const { addFriendToBlacklist: addToBlacklist, setFriendBlacklistName } = require('../models/store');
                addToBlacklist(accountId, gid);
                setFriendBlacklistName(accountId, gid, msg.friendName);
                log('好友', `已将好友 ${msg.friendName || `GID:${gid}`} 加入黑名单`, {
                    accountId: String(accountId),
                    accountName: worker.name,
                    friendGid: gid,
                    friendName: msg.friendName,
                    reason: msg.reason,
                });
                // 同步配置到 worker 进程
                const worker_process = workers[accountId];
                if (worker_process && worker_process.process) {
                    worker_process.process.send({ type: 'config_sync', config: buildConfigSnapshotForAccount(accountId) });
                }
            }
        }
    }
    function callWorkerApi(accountId, method, ...args) {
        const worker = workers[accountId];
        if (!worker)
            return Promise.reject(new Error('账号未运行'));
        if (worker.stopping || worker.terminalHandled)
            return Promise.reject(new Error('账号已离线'));
        // 排队写操作需要覆盖队列等待与执行时间，批量护主犬扫描单独保留长超时。
        const timeoutMs = method === 'fetchFriendsDogInfo'
            ? 600000
            : isQueuedAccountMutation(method) ? 300000 : ['getRanchState', 'prepareRanchAction'].includes(method) ? 120000 : 10000;
        return new Promise((resolve, reject) => {
            const id = worker.reqId++;
            worker.requests.set(id, { resolve, reject });
            // 超时处理
            managerScheduler.setTimeoutTask(`api_timeout_${accountId}_${id}`, timeoutMs, () => {
                if (worker.requests.has(id)) {
                    worker.requests.delete(id);
                    reject(new Error('API Timeout'));
                }
            });
            worker.process.send({ type: 'api_call', id, method, args });
        });
    }
    // 让子进程立刻同步一次最新状态, 用于前端按需拉取避免读到旧快照
    function requestSync(accountId, timeoutMs = 800) {
        const worker = workers[accountId];
        if (!worker || !worker.process || worker.stopping || worker.terminalHandled)
            return Promise.resolve(false);
        if (worker.statusSyncPromise)
            return worker.statusSyncPromise;
        const promise = new Promise((resolve) => {
            const syncId = `${worker.reqId++}_sync`;
            const taskKey = `force_sync_${accountId}_${syncId}`;
            let settled = false;
            const finish = (ok) => {
                if (settled)
                    return;
                settled = true;
                try {
                    managerScheduler.clear(taskKey);
                }
                catch (_) { }
                if (worker.pendingSyncs)
                    worker.pendingSyncs.delete(syncId);
                resolve(ok);
            };
            managerScheduler.setTimeoutTask(taskKey, timeoutMs, () => finish(false));
            worker.pendingSyncs = worker.pendingSyncs || new Map();
            worker.pendingSyncs.set(syncId, finish);
            try {
                worker.process.send({ type: 'force_sync', id: syncId });
            }
            catch (_) {
                finish(false);
            }
        });
        worker.statusSyncPromise = promise;
        promise.then(() => {
            if (worker.statusSyncPromise === promise)
                worker.statusSyncPromise = null;
        });
        return promise;
    }
    return {
        startWorker,
        stopWorker,
        restartWorker,
        callWorkerApi,
        requestSync,
        setWxRefreshNow,
        isManuallyStopped: accountId => manuallyStoppedAccounts.has(String(accountId)),
        getTsdkRecoveryState: accountId => {
            const state = tsdkRecoveryState.get(String(accountId));
            return state ? { ...state } : { startedAt: 0, attempts: 0 };
        },
    };
}
module.exports = {
    createWorkerManager,
    isWechatPlatform,
};
