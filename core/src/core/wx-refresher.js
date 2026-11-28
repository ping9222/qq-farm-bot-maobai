const process = require('node:process');
/**
 * 微信 Code 自动刷新模块
 *
 * 定时检查所有账号的在线状态，对离线账号自动通过微信接口刷新 farm code 并重连。
 * 支持：
 *   - 离线后延迟重试（offlineRefreshDelaySec）
 *   - 失败重试（retryMaxCount + retryIntervalSec）
 *   - 刷新统计（wxCodeRefreshStats）
 *   - 用户隔离配置
 */

const { createModuleLogger } = require('../services/logger');
const refresherLogger = createModuleLogger('wx-refresher');
const userStore = require('../models/user-store');

function createWxRefresher(options) {
    const {
        workerManager,
        store,
        getRuntimeState,
        fetch,
        log,
    } = options;

    if (!workerManager || !store || !getRuntimeState || !fetch) {
        throw new Error('wx-refresher: missing required dependencies');
    }

    let checkTimer = null;
    let stopped = false;
    const CHECK_INTERVAL_MS = 1000; // 1 秒检查一次，及时处理离线刷新和重试

    // 账号最近刷新时间映射: { accountId: timestamp }
    const lastRefreshMap = new Map();
    // 下次定期刷新时间映射: { accountId: timestamp }
    const nextPeriodicRefreshMap = new Map();
    // 重试计数: { accountId: { count, nextRetryAt } }
    const retryMap = new Map();
    // 重启冷却映射: { accountId: timestamp } 重启后120秒内不触发离线刷新
    const restartCooldownMap = new Map();
    // 连续无效Code计数: 刷新后短时间内再次离线，说明Code无效，累计3次后关闭自动刷新
    const consecutiveDeadCodeMap = new Map();
    // 被踢跳过日志冷却: { accountId: timestamp }
    const kickedSkipLogMap = new Map();
    const inFlightRefreshes = new Map();

    function getAccount(accountId) {
        try {
            const data = store.getAccounts();
            const accounts = Array.isArray(data.accounts) ? data.accounts : [];
            return accounts.find(a => String(a.id) === String(accountId)) || null;
        } catch (_) {
            return null;
        }
    }

    function isWechatAccount(account) {
        const platform = String(account && account.platform || '').trim().toLowerCase();
        return platform === 'wx' || platform === 'wechat' || platform === 'weixin';
    }

    /**
     * 获取账号的 wxid
     */
    function getAccountWxid(accountId) {
        const account = getAccount(accountId);
        return account && isWechatAccount(account) ? String(account.wxid || '').trim() : '';
    }

    /**
     * 获取账号的 openid（同 wxid）
     */
    function getAccountOpenid(accountId) {
        const account = getAccount(accountId);
        return account && isWechatAccount(account) ? String(account.openid || '').trim() : '';
    }

    /**
     * 获取刷新配置
     */
    function getEffectiveConfig(accountId, username) {
        return store.getWxRefreshConfig(accountId, username);
    }

    /**
     * 检查账号是否处于离线状态
     */
    function isAccountOffline(accountId) {
        try {
            const state = getRuntimeState();
            const workers = state.workers || {};
            const worker = workers[accountId];
            if (!worker) return true; // 没有 worker = 离线
            if (worker.stopping) return false; // 正在停止，不处理
            // 启动到首次状态上报之间不是离线，不能取新 Code 踢掉正在建立的会话。
            if (Number(worker.startedAt) > 0 && Date.now() - Number(worker.startedAt) < 60000
                && !worker.terminalHandled) {
                const phase = worker.connectionDiagnostics?.sessionPhase;
                if (!worker.status || ['connecting', 'login', 'initializing'].includes(phase)) return false;
            }
            // 通过 status 判断是否已连接
            const status = worker.status;
            if (!status) return true;
            // 面板在背包等初始化完成前仍显示未就绪，但握手成功的连接无需重新取码。
            if (!worker.terminalHandled && worker.connectionDiagnostics?.connected
                && worker.connectionDiagnostics?.loggedIn) return false;
            const connected = !!(status.connection && status.connection.connected);
            return !connected;
        } catch (_) {
            return true;
        }
    }

    /**
     * 更新账户的统计信息
     */
    function updateRefreshStats(accountId, result) {
        try {
            const data = store.getAccounts();
            const accounts = Array.isArray(data.accounts) ? data.accounts : [];
            const account = accounts.find(a => String(a.id) === String(accountId));
            if (!account) return;

            const stats = account.wxCodeRefreshStats || {};
            const now = Date.now();
            const nowStr = new Date(now).toISOString();

            const updatedStats = {
                ...stats,
                lastAttemptAt: nowStr,
                totalAttempts: (stats.totalAttempts || 0) + 1,
            };

            if (result.ok) {
                updatedStats.lastSuccessAt = nowStr;
                updatedStats.totalSuccess = (stats.totalSuccess || 0) + 1;
                updatedStats.lastError = null;
                updatedStats.consecutiveFailures = 0;
            } else {
                updatedStats.lastError = result.error || 'unknown';
                updatedStats.consecutiveFailures = (stats.consecutiveFailures || 0) + 1;
                updatedStats.totalFailures = (stats.totalFailures || 0) + 1;
            }

            // 保留最近 10 次记录
            const history = Array.isArray(stats.history) ? stats.history : [];
            history.push({
                time: nowStr,
                ok: result.ok,
                error: result.ok ? null : (result.error || null),
            });
            if (history.length > 10) {
                history.splice(0, history.length - 10);
            }
            updatedStats.history = history;

            store.addOrUpdateAccount({ id: String(accountId), wxCodeRefreshStats: updatedStats });
        } catch (e) {
            refresherLogger.warn('update refresh stats failed', { accountId, error: e.message });
        }
    }

    /**
     * 对指定账号执行一次刷新尝试
     */
    function attemptRefresh(accountId, username, handleRetries = true) {
        const key = String(accountId);
        if (inFlightRefreshes.has(key)) return inFlightRefreshes.get(key);
        const request = attemptRefreshOnce(accountId, username, handleRetries);
        inFlightRefreshes.set(key, request);
        const clear = () => { if (inFlightRefreshes.get(key) === request) inFlightRefreshes.delete(key); };
        request.then(clear, clear);
        return request;
    }

    async function attemptRefreshOnce(accountId, username, handleRetries = true) {
        if (stopped) return { ok: false, error: '刷新服务已停止' };
        const startingCode = getAccount(accountId)?.code;
        const startingWorker = getRuntimeState()?.workers?.[accountId]?.process;

        let wxid = '';
        let openid = '';
        try {
            if (typeof getAccountWxid !== 'function') {
                refresherLogger.error('getAccountWxid not available', { accountId });
                return;
            }
            wxid = getAccountWxid(accountId);
            if (typeof getAccountOpenid !== 'function') {
                refresherLogger.error('getAccountOpenid not available', { accountId });
                return;
            }
            openid = getAccountOpenid(accountId);
        } catch (_) {
            refresherLogger.error('getAccountIds error', { accountId, error: _.message });
            return { ok: false, error: '账号缺少 wxid/openid' };
        }
        if (!wxid && !openid) {
            refresherLogger.debug('skip refresh - no wxid/openid', { accountId });
            return { ok: false, error: '微信账号缺少 wxid/openid' };
        }

        // 获取账号名称
        const accountsData = store.getAccounts();
        const allAccounts = Array.isArray(accountsData.accounts) ? accountsData.accounts : [];
        const acct = allAccounts.find(a => String(a.id) === String(accountId));
        const accountName = acct?.name || acct?.nick || accountId;

        // 日志已在调用方输出，这里不再重复

        // YYB Go：用扫码后保存的 openid 作为账号引用取码。
        const wxProxyUrl = (process.env.WX_PROXY_API_URL || 'http://127.0.0.1:8000').trim().replace(/\/+$/, '');
        if (!wxProxyUrl) {
            refresherLogger.error('WX_PROXY_API_URL 未配置，无法刷新 farm code');
            updateRefreshStats(accountId, { ok: false, error: 'WX_PROXY_API_URL 未配置' });
            return;
        }
        let result;
        try {
            const codeResp = await fetch(`${wxProxyUrl}/wxapp/getCode`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ref: wxid || openid,
                    app_id: process.env.WX_PROXY_APP_ID || 'wx5306c5978fdb76e4',
                }),
            });
            const codeData = await codeResp.json();
            const payload = codeData && Object.prototype.hasOwnProperty.call(codeData, 'data') ? codeData.data : codeData;
            const code = payload?.result?.code || payload?.result?.Code || '';
            if (codeResp.ok && (codeData.code === undefined || codeData.code === 0) && code) {
                result = { ok: true, code };
            } else {
                result = { ok: false, error: codeData.msg || codeData.detail || codeData.message || '获取 code 失败' };
            }
        } catch (err) {
            result = { ok: false, error: err.message };
        }
        const currentAccount = getAccount(accountId);
        if (stopped || !currentAccount || !isWechatAccount(currentAccount)
            || workerManager.isManuallyStopped?.(accountId)
            || currentAccount.code !== startingCode
            || (getRuntimeState()?.workers?.[accountId]?.process
                && getRuntimeState()?.workers?.[accountId]?.process !== startingWorker)) {
            return { ok: false, error: '账号状态已变化，取消过期刷新结果' };
        }
        updateRefreshStats(accountId, result);

        if (result.ok && result.code) {
            // 刷新成功，更新 code 并进行 reconnect
            refresherLogger.info(`✅ Code 刷新成功，正在重连`, { accountId });
            if (log) log('系统', `✅ 微信账号 [${accountName}] Code 刷新成功，正在重连`, { accountId });
            try {
                // 更新 account code
                store.addOrUpdateAccount({ id: String(accountId), code: result.code });

                // 重启 worker
                const workerCtrl = workerManager.restartWorker;
                if (typeof workerCtrl === 'function') {
                    const accounts = store.getAccounts();
                    const acc = (accounts.accounts || []).find(a => String(a.id) === String(accountId));
                    if (acc) {
                        workerCtrl(acc);
                    }
                }
            } catch (err) {
                refresherLogger.error('reconnect failed', { accountId, error: err.message });
            }

            // 重置重试计数
            retryMap.delete(accountId);
            consecutiveDeadCodeMap.delete(accountId);
            // 设置120秒冷却，防止restartWorker导致离线被误判为需要刷新
            restartCooldownMap.set(accountId, Date.now() + 120000);
            // 不再设置在线定期刷新（在线刷新 Code 会导致当前会话被踢）
        } else if (handleRetries) {
            // 刷新失败，处理重试
            const config = getEffectiveConfig(accountId, username);
            const retryInfo = retryMap.get(accountId) || { count: 0, nextRetryAt: 0 };
            retryInfo.count += 1;

            if (config && retryInfo.count < config.retryMaxCount) {
                const msg = `微信账号 [${accountName}] Code 刷新失败，${config.retryIntervalSec} 秒后重试 (${retryInfo.count}/${config.retryMaxCount})`;
                refresherLogger.info(msg, { accountId, attempt: retryInfo.count, maxRetries: config.retryMaxCount });
                if (log) log('系统', msg, { accountId });
                retryInfo.nextRetryAt = Date.now() + (config.retryIntervalSec * 1000);
                retryMap.set(accountId, retryInfo);
            } else {
                const msg = `微信账号 [${accountName}] Code 刷新失败已达上限 (${config.retryMaxCount}次)，已自动关闭微信 Code 自动刷新开关`;
                refresherLogger.warn(msg, { accountId, attempts: retryInfo.count });
                if (log) log('系统', msg, { accountId });
                retryMap.delete(accountId);
                // 关闭该账号的自动刷新开关
                try { store.setWxRefreshConfig(accountId, username, { enabled: false }); } catch (e) {}
            }
        }
        return result;
    }

    async function refreshNow(accountId) {
        const data = store.getAccounts();
        const accounts = Array.isArray(data && data.accounts) ? data.accounts : [];
        const account = accounts.find(item => String(item.id) === String(accountId));
        if (!account) return { ok: false, error: '账号不存在' };
        if (!isWechatAccount(account)) return { ok: false, error: 'QQ账号不执行微信Code刷新' };
        return attemptRefresh(account.id, account.username || '', false);
    }

    /**
     * 主检查循环 - 遍历所有账号
     */
    async function checkLoop() {
        if (stopped) return;

        try {
            const data = store.getAccounts();
            const accounts = Array.isArray(data.accounts) ? data.accounts : [];
            const now = Date.now();

            for (const account of accounts) {
                if (stopped) break;

                const accountId = String(account.id || '');
                const username = account.username || '';

                if (!accountId) continue;
                if (!isWechatAccount(account)) continue;
                if (workerManager && typeof workerManager.isManuallyStopped === 'function'
                    && workerManager.isManuallyStopped(accountId)) continue;

                const config = getEffectiveConfig(accountId, username);
                if (!config || !config.enabled) continue;

                // 检查用户是否已过期，过期则跳过不刷新
                if (username) {
                    const allUsers = await userStore.getAllUsers();
                    const userData = allUsers.find(u => u.username === username);
                    if (userData) {
                        const card = userData.card;
                        const isExpired = (card && card.expiresAt && card.expiresAt < Date.now()) || (card && card.days === 0);
                        if (isExpired && (userData.role === 'user' || userData.role === 'agent')) {
                            refresherLogger.info(`微信账号 [${accountId}] 用户 ${username} 已过期，跳过刷新`);
                            continue;
                        }
                    }
                }

                // 只处理有微信身份字段的微信账号；QQ 残留字段已在平台判断处拦截。
                const wxid = getAccountWxid(accountId);
                const openid = getAccountOpenid(accountId);
                if (!wxid && !openid) continue;

                // 获取账号名称（用于日志）
                const accountName = account.name || account.nick || accountId;

                // 被踢下线后等待冷却期再重连
                if (workerManager && typeof workerManager.isAccountKicked === 'function' && workerManager.isAccountKicked(accountId)) {
                    if (!kickedSkipLogMap.has(accountId)) {
                        kickedSkipLogMap.set(accountId, now);
                        const cdSec = config.offlineRefreshDelaySec || 10;
                        if (log) log('系统', `微信账号 [${accountName}] 已被踢下线，${cdSec} 秒后自动重连`, { accountId });
                    }
                    const kickedAt = kickedSkipLogMap.get(accountId);
                    const elapsedMs = now - kickedAt;
                    const cooldownMs = (config.offlineRefreshDelaySec || 10) * 1000;
                    if (elapsedMs < cooldownMs) {
                        const remainSec = Math.ceil((cooldownMs - elapsedMs) / 1000);
                        if (remainSec > 0) {
                            if (log) log('系统', `微信账号 [${accountName}] 被踢冷却 ${remainSec} 秒`, { accountId });
                        }
                        continue;
                    }
                    kickedSkipLogMap.delete(accountId);
                }

                // 检查是否应该尝试刷新
                let shouldRefresh = false;
                const offline = isAccountOffline(accountId);

                if (offline) {
                    // 记录首次离线时间，按配置退避后刷新。
                    let lastRefresh = lastRefreshMap.get(accountId);
                    if (lastRefresh === undefined) {
                        lastRefreshMap.set(accountId, now);
                        lastRefresh = now;
                    }
                    const delayMs = Math.max(0, Number(config.offlineRefreshDelaySec) || 0) * 1000;
                    // 先输出"已离线"提示（只在首次检测到时输出）
                    if (now - lastRefresh === 0) {
                        const msg = `微信账号 [${accountName}] 已离线，将在 ${delayMs / 1000}s 后刷新 Code`;
                        if (log) log('系统', msg, { accountId });
                    }
                    if (now - lastRefresh >= delayMs) {
                        // 检查重启冷却（刚重启完不立即刷新，避免死循环）
                        const cooldownEnd = restartCooldownMap.get(accountId);
                        if (cooldownEnd && now < cooldownEnd) {
                            // 冷却期内离线 → Code无效，累计3次后关闭自动刷新
                            const deadCount = (consecutiveDeadCodeMap.get(accountId) || 0) + 1;
                            consecutiveDeadCodeMap.set(accountId, deadCount);
                            if (deadCount >= 3) {
                                const msg = `微信账号 [${accountName}] Code连续${deadCount}次无效，已自动关闭自动刷新`;
                                refresherLogger.warn(msg, { accountId, deadCount });
                                if (log) log('系统', msg, { accountId });
                                try { store.setWxRefreshConfig(accountId, username, { enabled: false }); } catch (e) {}
                            }
                            // 按配置的离线延迟等待后再次检查
                            restartCooldownMap.delete(accountId);
                            lastRefreshMap.set(accountId, now + (config ? config.offlineRefreshDelaySec * 1000 : 10000));
                        } else {
                            // 检查重试状态
                            const retryInfo = retryMap.get(accountId);
                            if (!retryInfo || now >= retryInfo.nextRetryAt) {
                                shouldRefresh = true;
                            } else {
                                // 重试等待期间保持静默，避免每秒向运行日志写入倒计时。
                                // 到达 nextRetryAt 后由下一次检查直接执行刷新。
                            }
                        }
                    }
                } else {
                    lastRefreshMap.delete(accountId);
                }
                // ⚠️ 注意：不做在线定期刷新。在线时刷新 Code 会导致当前会话失效
                // 导致服务器踢下线（"已在其他终端登录"），形成自踢循环。
                // 仅当账号离线时才触发刷新重连。

                if (shouldRefresh) {
                    const msg = `微信账号 [${accountName}] 开始刷新 Code...`;
                    if (log) log('系统', msg, { accountId });
                    await attemptRefresh(accountId, username);
                    lastRefreshMap.set(accountId, Date.now());
                }
            }
        } catch (err) {
            refresherLogger.error('check loop error', { error: err.message });
        }

        // 安排下一次检查
        if (!stopped) {
            checkTimer = setTimeout(checkLoop, CHECK_INTERVAL_MS);
        }
    }

    /**
     * 启动刷新检查
     */
    function start() {
        if (checkTimer) return;
        stopped = false;
        refresherLogger.info('wx refresher started', { checkIntervalMs: CHECK_INTERVAL_MS });
        checkTimer = setTimeout(checkLoop, CHECK_INTERVAL_MS);
    }

    /**
     * 停止刷新检查
     */
    function stop() {
        stopped = true;
        if (checkTimer) {
            clearTimeout(checkTimer);
            checkTimer = null;
        }
        lastRefreshMap.clear();
        nextPeriodicRefreshMap.clear();
        retryMap.clear();
        refresherLogger.info('wx refresher stopped');
    }

    return {
        start,
        stop,
        refreshNow,
    };
}

module.exports = {
    createWxRefresher,
};
