"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
const crypto = require('node:crypto');
/**
 * 管理面板 HTTP 服务
 * 改写为接收 DataProvider 模式
 */
// 简易 per-key 互斥锁：用于 /api/accounts 等场景下避免并发请求绕过额度检查
const _locks = new Map();
async function withKeyLock(key, fn) {
    const prev = _locks.get(key) || Promise.resolve();
    let release;
    const next = new Promise((r) => { release = r; });
    _locks.set(key, prev.then(() => next));
    try {
        return await fn();
    }
    finally {
        release();
        if (_locks.get(key) === next) {
            _locks.delete(key);
        }
    }
}
const fs = require('node:fs');
const path = require('node:path');
const process = require('node:process');
const express = require('express');
const fetch = require('node-fetch');
const { Server: SocketIOServer } = require('socket.io');
const { version } = require('../../package.json');
const { CONFIG, updateRuntimeConfig, getRuntimeConfig, getDefaultSystemConfig, normalizeSavedSystemConfig } = require('../config/config');
const { getLevelExpProgress } = require('../config/gameConfig');
const { getResourcePath } = require('../config/runtime-paths');
const store = require('../models/store');
const { addOrUpdateAccount, deleteAccount } = store;
const { findAccountByRef, normalizeAccountRef, resolveAccountId } = require('../services/account-resolver');
const { normalizeDogFoodRequest } = require('../services/dog-food');
const { mergeKnownFriends } = require('../services/friend-list-merge');
const { parseFriendOpenIdInput } = require('../services/friend-open-id-capture');
const { getUnambiguousMappingsForGids } = require('../services/friend-open-id-sync');
const { getManualFriendGids, setManualFriendGids, addManualFriendGids, removeManualFriendGids, normalizeGids: normalizeManualFriendGids, } = require('../services/manual-friend-gids');
const { createModuleLogger } = require('../services/logger');
const { createNapcatCodeQueue } = require('../services/napcat-code-queue');
const { readJsonFile, writeJsonFileAtomic } = require('../services/json-db');
const { getSchedulerRegistrySnapshot } = require('../services/scheduler');
const userStore = require('../models/user-store');
const { registerAppearanceRoutes } = require('./admin-appearance-routes');
const { registerActivityRoutes } = require('./admin-activity-routes');
const { registerPublicStorageRoutes, registerProtectedStorageRoutes } = require('./admin-storage-routes');
const adminLogger = createModuleLogger('admin');
// QQ Code 冷启动可能需要几十秒。任务放在服务端执行，浏览器只轮询短请求，
// 避免前端 10 秒超时后丢失已经获取到的新 Code。
const napcatCodeJobs = new Map();
const napcatCodeJobByAccount = new Map();
const NAPCAT_CODE_JOB_TTL_MS = 10 * 60 * 1000;
const napcatCodeQueue = createNapcatCodeQueue(process.env.NAPCAT_CODE_REFRESH_CONCURRENCY);
function napcatCodeJobPublic(job) {
    if (!job)
        return { status: 'idle' };
    return {
        jobId: job.id,
        accountId: job.accountId,
        qq: job.qq,
        status: job.status,
        message: job.message || '',
        error: job.error || '',
        errorStage: job.errorStage || '',
        startedAt: job.startedAt,
        finishedAt: job.finishedAt || 0,
        ...(job.status === 'success' && job.code ? { token: job.code, code: job.code } : {}),
    };
}
function cleanupNapcatCodeJobs() {
    const now = Date.now();
    for (const [jobId, job] of napcatCodeJobs) {
        if (!job.finishedAt || now - job.finishedAt <= NAPCAT_CODE_JOB_TTL_MS)
            continue;
        napcatCodeJobs.delete(jobId);
        if (napcatCodeJobByAccount.get(job.accountId) === jobId) {
            napcatCodeJobByAccount.delete(job.accountId);
        }
    }
}
let app = null;
let server = null;
let provider = null; // DataProvider
let io = null;
function emitRealtimeStatus(accountId, status) {
    if (!io)
        return;
    const id = String(accountId || '').trim();
    if (!id)
        return;
    // 推送到特定账号房间（只有订阅了该账号的用户能收到）
    io.to(`account:${id}`).emit('status:update', { accountId: id, status });
}
function emitRealtimeLog(entry) {
    if (!io)
        return;
    const payload = (entry && typeof entry === 'object') ? entry : {};
    const id = String(payload.accountId || '').trim();
    // 如果没有指定账号ID，不推送给任何人（防止数据泄露）
    if (!id)
        return;
    // 推送到特定账号房间（只有订阅了该账号的用户能收到）
    io.to(`account:${id}`).emit('log:new', payload);
}
function emitRealtimeAccountLog(entry) {
    if (!io)
        return;
    const payload = (entry && typeof entry === 'object') ? entry : {};
    const id = String(payload.accountId || '').trim();
    // 如果没有指定账号ID，不推送给任何人（防止数据泄露）
    if (!id)
        return;
    // 推送到特定账号房间（只有订阅了该账号的用户能收到）
    io.to(`account:${id}`).emit('account-log:new', payload);
}
function startAdminServer(dataProvider) {
    if (app)
        return;
    provider = dataProvider;
    app = express();
    app.set('trust proxy', true);
    // SyncAll 抓包通常是数百 KB，给文本导入留出足够余量，避免较长 Base64 内容被 413 拦截。
    app.use(express.json({ limit: '10mb' }));
    function getClientIp(req) {
        const cfIp = req.headers['cf-connecting-ip'];
        if (cfIp)
            return cfIp.trim();
        const xRealIp = req.headers['x-real-ip'];
        if (xRealIp)
            return xRealIp.trim();
        const xForwardedFor = req.headers['x-forwarded-for'];
        if (xForwardedFor) {
            const ips = xForwardedFor.split(',').map(ip => ip.trim()).filter(Boolean);
            if (ips.length > 0)
                return ips[0];
        }
        if (req.ip && req.ip !== '::1' && req.ip !== '::ffff:127.0.0.1') {
            return req.ip;
        }
        const remoteAddr = req.connection?.remoteAddress || req.socket?.remoteAddress;
        if (remoteAddr) {
            if (remoteAddr.startsWith('::ffff:')) {
                return remoteAddr.substring(7);
            }
            return remoteAddr;
        }
        return 'unknown';
    }
    const tokens = new Set();
    const issueToken = () => crypto.randomBytes(24).toString('hex');
    const authRequired = (req, res, next) => {
        const token = req.headers['x-admin-token'];
        if (!token || !tokens.has(token)) {
            return res.status(401).json({ ok: false, error: 'Unauthorized' });
        }
        req.adminToken = token;
        req.currentUser = tokenUserMap.get(token);
        // 检查封禁（所有角色）
        if (req.currentUser && req.currentUser.card && req.currentUser.card.enabled === false) {
            console.log('[请求拒绝] 用户已被封禁:', req.currentUser.username);
            tokens.delete(token);
            tokenUserMap.delete(token);
            return res.status(403).json({ ok: false, error: '账号已被封禁，请联系管理员' });
        }
        next();
    };
    app.use((req, res, next) => {
        const allowedOrigins = CONFIG.ALLOWED_ORIGINS || ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173'];
        const origin = req.headers.origin;
        if (origin && allowedOrigins.includes(origin)) {
            res.header('Access-Control-Allow-Origin', origin);
        }
        else if (!origin) {
            res.header('Access-Control-Allow-Origin', '*');
        }
        res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS, PUT');
        res.header('Access-Control-Allow-Headers', 'Content-Type, x-account-id, x-admin-token, x-proxy-api-key, x-proxy-api-url, x-proxy-app-id');
        res.header('Access-Control-Allow-Credentials', 'true');
        res.header('Access-Control-Max-Age', '86400');
        if (req.method === 'OPTIONS')
            return res.sendStatus(200);
        next();
    });
    const webDist = path.join(__dirname, '../../../web/dist');
    if (fs.existsSync(webDist)) {
        app.use(express.static(webDist));
    }
    else {
        adminLogger.warn('web build not found', { webDist });
        app.get('/', (req, res) => res.send('web build not found. Please build the web project.'));
    }
    app.use('/game-config', express.static(getResourcePath('gameConfig')));
    // Token 到用户映射（用于用户系统）
    const tokenUserMap = new Map();
    // 检查用户是否有权访问（管理员或普通用户）
    const checkUserAccess = (req, res, next) => {
        const token = req.headers['x-admin-token'];
        if (!token || !tokens.has(token)) {
            return res.status(401).json({ ok: false, error: 'Unauthorized' });
        }
        req.adminToken = token;
        req.currentUser = tokenUserMap.get(token);
        // 管理员不检查封禁和过期
        if (req.currentUser && req.currentUser.role !== 'admin') {
            // 检查用户状态（每次请求都检查）
            if (req.currentUser.card) {
                // 检查是否被封禁
                if (req.currentUser.card.enabled === false) {
                    console.log('[请求拒绝] 用户已被封禁:', req.currentUser.username);
                    tokens.delete(token);
                    tokenUserMap.delete(token);
                    return res.status(403).json({ ok: false, error: '账号已被封禁，请联系管理员' });
                }
                // 检查是否过期（续费接口跳过过期检查）
                if (req.currentUser.card.expiresAt && req.path !== '/api/user/renew') {
                    const now = Date.now();
                    if (req.currentUser.card.expiresAt < now) {
                        console.log('[请求拒绝] 用户已过期:', req.currentUser.username);
                        tokens.delete(token);
                        tokenUserMap.delete(token);
                        return res.status(403).json({ ok: false, error: '账号已过期，请续费后重新登录' });
                    }
                }
            }
        }
        next();
    };
    // ============ 管理员权限中间件 ============
    // admin 专属：仅 admin 角色可访问。系统级配置 / 全局日志 / 价格表等敏感操作一律仅 admin。
    // 代理（agent）的写操作请用 agentOwnerRequired，且只能动自己名下资源。
    // 卡密创建/列表等"代理可走、不针对 :username"的接口用 agentOrAdminRequired，owner 校验在 handler 内做。
    // 注意：这三个守卫必须定义在所有引用它们的 app.xxx 路由之前，const 不会被提升。
    const adminRequired = (req, res, next) => {
        if (!req.currentUser) {
            return res.status(403).json({ ok: false, error: '需要登录' });
        }
        if (req.currentUser.role !== 'admin') {
            return res.status(403).json({ ok: false, error: '需要管理员权限' });
        }
        next();
    };
    // 代理或管理员均可访问。owner / 边界校验在 handler 内自行处理。
    const agentOrAdminRequired = (req, res, next) => {
        if (!req.currentUser) {
            return res.status(403).json({ ok: false, error: '需要登录' });
        }
        if (req.currentUser.role !== 'admin' && req.currentUser.role !== 'agent') {
            return res.status(403).json({ ok: false, error: '需要管理员或代理权限' });
        }
        next();
    };
    // 代理越权收口：admin 全权放行；agent 只能动自己名下（createdBy === 自己 username）的非 admin/agent 用户
    // 同时把目标用户挂到 req.targetUser，供路由层使用避免二次查询
    const agentOwnerRequired = async (req, res, next) => {
        if (!req.currentUser) {
            return res.status(403).json({ ok: false, error: '需要登录' });
        }
        if (req.currentUser.role === 'admin')
            return next();
        if (req.currentUser.role !== 'agent') {
            return res.status(403).json({ ok: false, error: '需要管理员权限' });
        }
        const targetUsername = req.params.username;
        if (!targetUsername) {
            return res.status(400).json({ ok: false, error: '缺少目标用户名' });
        }
        // 不能动自己
        if (targetUsername === req.currentUser.username) {
            return res.status(403).json({ ok: false, error: '无权操作自己的账号' });
        }
        try {
            const target = await userStore.getUserFromDB(targetUsername);
            if (!target) {
                return res.status(404).json({ ok: false, error: '用户不存在' });
            }
            // 代理不能动 admin / 其他代理
            if (target.role === 'admin' || target.role === 'agent') {
                return res.status(403).json({ ok: false, error: '无权操作其他代理或管理员' });
            }
            // 必须是自己名下
            if ((target.createdBy || 'admin') !== req.currentUser.username) {
                return res.status(403).json({ ok: false, error: '无权操作非自己名下的用户' });
            }
            req.targetUser = target;
            next();
        }
        catch (e) {
            return res.status(500).json({ ok: false, error: e.message });
        }
    };
    // 定期清理过期用户（每5分钟检查一次）
    const cleanupExpiredUsers = () => {
        const now = Date.now();
        const usersToCleanup = [];
        for (const [token, user] of tokenUserMap.entries()) {
            if (user.role === 'admin')
                continue; // 管理员不检查
            // 检查是否被封禁
            if (user.card && user.card.enabled === false) {
                console.log(`[自动检查] 用户 ${user.username} 已被封禁，执行清理...`);
                usersToCleanup.push({ token, username: user.username, reason: 'banned' });
                continue;
            }
            // 检查是否过期
            if (user.card && user.card.expiresAt && user.card.expiresAt < now) {
                console.log(`[自动检查] 用户 ${user.username} 已过期，执行清理...`);
                usersToCleanup.push({ token, username: user.username, reason: 'expired' });
            }
        }
        for (const { token, username, reason } of usersToCleanup) {
            tokens.delete(token);
            tokenUserMap.delete(token);
            // 断开相关 socket 连接
            if (io) {
                for (const socket of io.sockets.sockets.values()) {
                    if (String(socket.data.adminToken || '') === String(token)) {
                        socket.disconnect(true);
                    }
                }
            }
            console.log(`[自动清理] 用户 ${username} 已${reason === 'banned' ? '被封禁' : '过期'}，已强制下线`);
        }
    };
    // 启动定期清理
    setInterval(cleanupExpiredUsers, 5 * 60 * 1000); // 每5分钟检查一次
    // 登录与鉴权
    app.post('/api/login', async (req, res) => {
        const { username, password } = req.body || {};
        const clientIp = getClientIp(req);
        const userAgent = req.headers['user-agent'] || 'unknown';
        if (username && password) {
            const user = await userStore.validateUser(username, password, clientIp);
            if (user && user.error) {
                const statusCode = user.error === 'rate_limit' ? 429 :
                    user.error === 'locked' ? 423 : 401;
                adminLogger.warn('登录失败', {
                    username,
                    error: user.error,
                    ip: clientIp,
                    message: user.message
                });
                userStore.addLoginLog({
                    event: 'login_failed',
                    username,
                    errorType: user.error,
                    ip: clientIp,
                    userAgent
                });
                return res.status(statusCode).json({
                    ok: false,
                    error: user.message,
                    errorType: user.error,
                    remainingMs: user.remainingMs
                });
            }
            if (!user) {
                adminLogger.warn('登录失败', { username, ip: clientIp, reason: 'invalid_credentials' });
                userStore.addLoginLog({
                    event: 'login_failed',
                    username,
                    errorType: 'invalid_credentials',
                    ip: clientIp,
                    userAgent
                });
                return res.status(401).json({ ok: false, error: '用户名或密码错误' });
            }
            adminLogger.info('登录检查', { username, role: user.role, cardInfo: user.card ? 'exists' : 'none' });
            if (user.card && user.card.enabled === false) {
                adminLogger.warn('登录拒绝', { username, reason: 'banned' });
                return res.status(403).json({ ok: false, error: '账号已被封禁，请联系管理员' });
            }
            const token = issueToken();
            tokens.add(token);
            tokenUserMap.set(token, user);
            adminLogger.info('登录成功', { username, role: user.role, ip: clientIp });
            userStore.addLoginLog({
                event: 'login_success',
                username,
                errorType: null,
                ip: clientIp,
                userAgent
            });
            return res.json({
                ok: true,
                data: {
                    token,
                    role: user.role,
                    card: user.card,
                    accountLimit: user.accountLimit || userStore.DEFAULT_ACCOUNT_LIMIT || 2,
                    user: { username: user.username },
                    mustChangePassword: user.mustChangePassword || false,
                    // 代理卡密创建配额（前端 AgentPanel 余额徽章直接读登录响应）
                    cardCreateLimit: user.card_create_limit || 0,
                    cardCreated: user.card_created || 0,
                }
            });
        }
        return res.status(401).json({ ok: false, error: '请输入用户名和密码' });
    });
    // 注册接口
    app.post('/api/register', async (req, res) => {
        const { username, password, cardCode } = req.body || {};
        if (!username || !password || !cardCode) {
            return res.status(400).json({ ok: false, error: '请填写完整信息' });
        }
        const result = await userStore.registerUser(username, password, cardCode);
        if (!result.ok) {
            return res.status(400).json(result);
        }
        res.json({ ok: true, data: result.user });
    });
    app.post('/api/public/renew', async (req, res) => {
        const { username, cardCode } = req.body || {};
        const rateLimit = userStore.checkRateLimit(getClientIp(req));
        if (!rateLimit.allowed) {
            return res.status(429).json({ ok: false, error: rateLimit.message, errorType: 'rate_limit', remainingMs: rateLimit.remainingMs });
        }
        if (!username || !cardCode) {
            return res.status(400).json({ ok: false, error: '请输入用户名和卡密' });
        }
        const result = userStore.renewUser(username, cardCode);
        if (!result.ok)
            return res.status(400).json(result);
        return res.json({ ok: true, data: result });
    });
    app.post('/api/public/reset-password/verify', async (req, res) => {
        const { username, cardCode } = req.body || {};
        const rateLimit = userStore.checkRateLimit(getClientIp(req));
        if (!rateLimit.allowed) {
            return res.status(429).json({ ok: false, error: rateLimit.message, errorType: 'rate_limit', remainingMs: rateLimit.remainingMs });
        }
        const result = userStore.verifyCardOwnership(username, cardCode);
        if (!result.ok)
            return res.status(400).json(result);
        return res.json({ ok: true });
    });
    app.post('/api/public/reset-password/confirm', async (req, res) => {
        const { username, cardCode, newPassword } = req.body || {};
        const rateLimit = userStore.checkRateLimit(getClientIp(req));
        if (!rateLimit.allowed) {
            return res.status(429).json({ ok: false, error: rateLimit.message, errorType: 'rate_limit', remainingMs: rateLimit.remainingMs });
        }
        const result = userStore.resetPasswordByCard(username, cardCode, newPassword);
        if (!result.ok)
            return res.status(400).json(result);
        return res.json(result);
    });
    // 获取登录日志（管理员）
    app.get('/api/admin/login-logs', authRequired, (req, res) => {
        if (!req.currentUser || (req.currentUser.role !== 'admin' && req.currentUser.role !== 'agent')) {
            return res.status(403).json({ ok: false, error: '无权限访问' });
        }
        const limit = Math.min(Math.max(Number.parseInt(req.query.limit) || 100, 1), 500);
        const offset = Math.max(Number.parseInt(req.query.offset) || 0, 0);
        const result = userStore.getLoginLogs(limit, offset);
        res.json({ ok: true, data: result });
    });
    // 清空登录日志（管理员）
    app.delete('/api/admin/login-logs', authRequired, adminRequired, (req, res) => {
        // 清空全员登录日志，仅 admin（adminRequired 已拦截 agent / 普通用户）
        const result = userStore.clearLoginLogs();
        adminLogger.info('登录日志已清空', { admin: req.currentUser.username });
        res.json(result);
    });
    // 查询卡密信息接口（用于续费前预览）
    app.get('/api/card/info/:code', async (req, res) => {
        try {
            const { code } = req.params;
            const cards = await userStore.getAllCards();
            const card = cards.find(c => c.code === code);
            if (!card) {
                return res.status(404).json({ ok: false, error: '卡密不存在' });
            }
            if (!card.enabled) {
                return res.status(400).json({ ok: false, error: '卡密已被禁用' });
            }
            if (card.usedBy) {
                return res.status(400).json({ ok: false, error: '卡密已被使用' });
            }
            res.json({
                ok: true,
                data: {
                    type: card.type || 'time',
                    days: card.days,
                    description: card.description
                }
            });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 用户续费接口
    app.post('/api/user/renew', checkUserAccess, async (req, res) => {
        const { cardCode } = req.body || {};
        const username = req.currentUser?.username;
        if (!username) {
            return res.status(401).json({ ok: false, error: '未登录' });
        }
        if (!cardCode) {
            return res.status(400).json({ ok: false, error: '请提供卡密' });
        }
        const result = await userStore.renewUser(username, cardCode);
        if (!result.ok) {
            return res.status(400).json(result);
        }
        // 更新 token 中的用户信息
        for (const [token, user] of tokenUserMap.entries()) {
            if (user.username === username) {
                user.card = result.card;
                user.accountLimit = result.accountLimit;
                tokenUserMap.set(token, user);
                break;
            }
        }
        res.json({ ok: true, data: { card: result.card, accountLimit: result.accountLimit, cardType: result.cardType } });
    });
    // 修改密码接口
    app.post('/api/user/change-password', checkUserAccess, (req, res) => {
        const { oldPassword, newPassword } = req.body || {};
        const username = req.currentUser?.username;
        if (!username) {
            return res.status(401).json({ ok: false, error: '未登录' });
        }
        if (!oldPassword || !newPassword) {
            return res.status(400).json({ ok: false, error: '请提供原密码和新密码' });
        }
        const result = userStore.changePassword(username, oldPassword, newPassword);
        res.json(result);
    });
    registerPublicStorageRoutes(app, { version });
    app.use('/api', (req, res, next) => {
        if (req.path === '/health' || req.path === '/login' || req.path === '/register' || req.path === '/proxy' || req.path === '/card-claim/status' || req.path === '/card-claim/claim' || req.path === '/game-version' || req.path === '/auth/validate' || req.path === '/node/report')
            return next();
        return authRequired(req, res, next);
    });
    // 管理员密码修改已移除，统一使用 /api/user/change-password 接口
    app.get('/api/ping', (req, res) => {
        res.json({ ok: true, data: { ok: true, uptime: process.uptime(), version } });
    });
    registerProtectedStorageRoutes(app, { adminRequired });
    // 节点管理（多节点 MySQL 协调）已移除，单机部署不再需要节点上报/容量检查/节点列表接口。
    app.get('/api/game-version', (req, res) => {
        const runtimeConfig = getRuntimeConfig();
        res.json({ ok: true, clientVersion: runtimeConfig.clientVersion });
    });
    app.get('/api/auth/validate', (req, res) => {
        res.json({ ok: true, data: { valid: true } });
    });
    // API: 调度任务快照（用于调度收敛排查）
    app.get('/api/scheduler', async (req, res) => {
        try {
            const id = getAccId(req);
            // 检查权限（如果指定了账号ID）
            if (id && !checkAccountAccess(req, id)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            if (provider && typeof provider.getSchedulerStatus === 'function') {
                const data = await provider.getSchedulerStatus(id);
                return res.json({ ok: true, data });
            }
            return res.json({ ok: true, data: { runtime: getSchedulerRegistrySnapshot(), worker: null, workerError: 'DataProvider does not support scheduler status' } });
        }
        catch (e) {
            return handleApiError(res, e);
        }
    });
    app.post('/api/logout', (req, res) => {
        const token = req.adminToken;
        if (token) {
            tokens.delete(token);
            tokenUserMap.delete(token);
            if (io) {
                for (const socket of io.sockets.sockets.values()) {
                    if (String(socket.data.adminToken || '') === String(token)) {
                        socket.disconnect(true);
                    }
                }
            }
        }
        res.json({ ok: true });
    });
    const getAccountList = (username = null) => {
        try {
            // 检查是否启用用户隔离
            const wxConfig = store.getGlobalWxConfig();
            const userIsolation = wxConfig.userIsolation !== false;
            if (provider && typeof provider.getAccounts === 'function') {
                const data = provider.getAccounts();
                if (data && Array.isArray(data.accounts)) {
                    // 如果指定了用户名且启用了用户隔离，只返回该用户的账号
                    if (username && userIsolation) {
                        return data.accounts.filter(a => a.username === username);
                    }
                    return data.accounts;
                }
            }
        }
        catch {
            // ignore provider failures
        }
        const data = store.getAccounts ? store.getAccounts() : { accounts: [] };
        let accounts = Array.isArray(data.accounts) ? data.accounts : [];
        // 检查是否启用用户隔离
        const wxConfig = store.getGlobalWxConfig();
        const userIsolation = wxConfig.userIsolation !== false;
        // 如果指定了用户名且启用了用户隔离，只返回该用户的账号
        if (username && userIsolation) {
            accounts = accounts.filter(a => a.username === username);
        }
        return accounts;
    };
    // 检查用户是否有权访问指定账号
    const checkAccountAccess = (req, accountId) => {
        const currentUser = req.currentUser;
        if (!currentUser)
            return false;
        // 管理员可以访问所有账号
        if (currentUser.role === 'admin')
            return true;
        // 普通用户只能访问自己的账号
        const accounts = getAccountList();
        const account = accounts.find(a => a.id === accountId);
        if (!account)
            return false;
        return account.username === currentUser.username;
    };
    // 获取当前用户可访问的账号ID列表
    const getAccessibleAccountIds = (req) => {
        const currentUser = req.currentUser;
        if (!currentUser)
            return [];
        // 管理员可以访问所有账号
        if (currentUser.role === 'admin') {
            const accounts = getAccountList();
            return accounts.map(a => a.id);
        }
        // 普通用户只能访问自己的账号
        const accounts = getAccountList(currentUser.username);
        return accounts.map(a => a.id);
    };
    // 根据用户对象获取可访问的账号ID列表（用于WebSocket）
    const getAccessibleAccountIdsForUser = (user) => {
        if (!user)
            return [];
        // 管理员可以访问所有账号
        if (user.role === 'admin') {
            const accounts = getAccountList();
            return accounts.map(a => a.id);
        }
        // 普通用户只能访问自己的账号
        const accounts = getAccountList(user.username);
        return accounts.map(a => a.id);
    };
    const isSoftRuntimeError = (err) => {
        const msg = String((err && err.message) || '');
        return msg === '账号未运行' || msg === 'API Timeout';
    };
    function handleApiError(res, err) {
        if (isSoftRuntimeError(err)) {
            return res.json({ ok: false, error: err.message });
        }
        return res.status(500).json({ ok: false, error: err.message });
    }
    const resolveAccId = (rawRef) => {
        const input = normalizeAccountRef(rawRef);
        if (!input)
            return '';
        if (provider && typeof provider.resolveAccountId === 'function') {
            const resolvedByProvider = normalizeAccountRef(provider.resolveAccountId(input));
            if (resolvedByProvider)
                return resolvedByProvider;
        }
        const resolved = resolveAccountId(getAccountList(), input);
        return resolved || input;
    };
    // Helper to get account ID from header
    function getAccId(req) {
        return resolveAccId(req.headers['x-account-id']);
    }
    // API: 完整状态
    app.get('/api/status', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            // 先通知子进程立刻同步一次最新状态, 避免返回旧的内存快照
            // 不等待太久(最多1.5s), 同步成功后再读取最新状态
            if (typeof provider.requestSync === 'function') {
                try {
                    await provider.requestSync(id);
                }
                catch (_) { }
            }
            const data = provider.getStatus(id);
            if (data && data.status) {
                const { level, exp } = data.status;
                const progress = getLevelExpProgress(level, exp);
                data.levelProgress = progress;
            }
            res.json({ ok: true, data });
        }
        catch (e) {
            res.json({ ok: false, error: e.message });
        }
    });
    app.post('/api/automation', async (req, res) => {
        const id = getAccId(req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            let lastData = null;
            for (const [k, v] of Object.entries(req.body)) {
                lastData = await provider.setAutomation(id, k, v);
            }
            res.json({ ok: true, data: lastData || {} });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    app.post('/api/fertilizer/buy', async (req, res) => {
        const id = getAccId(req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const type = String(req.body?.type || 'organic');
            const count = Number(req.body?.count) || 0;
            const bought = await provider.buyFertilizer(id, type, count);
            res.json({ ok: true, bought });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 检测化肥容器并自动购买
    app.post('/api/fertilizer/check-and-buy', async (req, res) => {
        const id = getAccId(req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const buyOrganic = req.body?.buyOrganic ?? false;
            const buyNormal = req.body?.buyNormal ?? false;
            const organicCount = Number(req.body?.organicCount) || 0;
            const organicThresholdHours = Number(req.body?.organicThresholdHours) || 0;
            const normalCount = Number(req.body?.normalCount) || 0;
            const normalThresholdHours = Number(req.body?.normalThresholdHours) || 0;
            const result = await provider.checkAndBuyFertilizer(id, {
                buyOrganic,
                buyNormal,
                organicCount,
                organicThresholdHours,
                normalCount,
                normalThresholdHours,
            });
            res.json({ ok: true, ...result });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 农田详情
    app.get('/api/lands', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const data = await provider.getLands(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // 活动土地互动道具：库存与批量使用接口，服务端会再次校验白名单和库存。
    app.get('/api/farm/interaction-items', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const data = await provider.getSelfInteractionItems(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/farm/interaction-items/use-batch', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const data = await provider.useSelfInteractionItemBatch(id, req.body?.itemId, req.body?.landIds);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 好友列表
    app.get('/api/friends', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        const forceSync = req.query.forceSync === 'true';
        try {
            const accountData = store.getAccounts ? store.getAccounts() : { accounts: [] };
            const accounts = Array.isArray(accountData && accountData.accounts) ? accountData.accounts : [];
            const currentAccount = accounts.find(account => String(account && account.id) === String(id));
            const knownGids = store.getKnownFriendGids ? store.getKnownFriendGids(id) : [];
            // Keep every configured friend GID visible while its profile is being
            // hydrated. The previous manual-only filter hid bulk imports, so a
            // partial upstream response made the page appear to contain only
            // the first few friends until the account was restarted.
            const manualGids = normalizeManualFriendGids(knownGids);
            let friends = [];
            let warning = '';
            try {
                const friendReply = await provider.getFriends(id, forceSync, true);
                if (friendReply && !Array.isArray(friendReply) && Array.isArray(friendReply.data)) {
                    friends = friendReply.data;
                    warning = friendReply.warning || '';
                    if (friendReply.partial && !warning) {
                        const returned = Number(friendReply.returned);
                        const requested = Number(friendReply.requested);
                        warning = returned > 0 && requested > 0
                            ? `好友资料仅返回 ${returned}/${requested} 位`
                            : '好友资料返回不完整';
                    }
                }
                else {
                    friends = friendReply;
                }
            }
            catch (error) {
                warning = String((error && error.message) || error || '好友资料暂不可用');
                if (!Array.isArray(manualGids) || manualGids.length === 0)
                    throw error;
            }
            let registryFriends = [];
            try {
                const registry = await provider.getFriendRegistry(id);
                if (Array.isArray(registry?.friends))
                    registryFriends = registry.friends;
            }
            catch (_) { }
            const data = mergeKnownFriends(friends, manualGids, {
                selfGid: currentAccount && currentAccount.gid,
                accounts,
                registryFriends,
            });
            res.json({ ok: true, data, partial: !!warning, warning });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // 清除好友列表缓存
    app.post('/api/friends/clear-cache', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            await provider.clearFriendsCache(id);
            res.json({ ok: true });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // 访客
    app.get('/api/interact-records', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await provider.getInteractRecords(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 好友农田详情
    app.get('/api/friend/:gid/lands', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const data = await provider.getFriendLands(id, req.params.gid);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/friend-interaction-items', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const data = await provider.getFriendInteractionItems(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/friend/:gid/interaction-items/use-batch', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const data = await provider.useFriendInteractionItemBatch(id, req.params.gid, req.body?.itemId, req.body?.landIds);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/friend/:gid/interaction-items/use-farm', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const data = await provider.useFriendFarmInteractionItem(id, req.params.gid, req.body?.itemId);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 对指定好友执行单次操作（偷菜/浇水/除草/捣乱）
    app.post('/api/friend/:gid/op', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const opType = String((req.body || {}).opType || '');
            const data = await provider.doFriendOp(id, req.params.gid, opType);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 好友黑名单
    app.get('/api/friend-blacklist', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        const gids = store.getFriendBlacklist ? store.getFriendBlacklist(id) : [];
        const savedNames = store.getFriendBlacklistNames ? store.getFriendBlacklistNames(id) : {};
        const savedProfiles = store.getFriendBlacklistProfiles ? store.getFriendBlacklistProfiles(id) : {};
        // 尝试获取好友列表以附加昵称和头像
        let friendsList = [];
        try {
            if (provider && typeof provider.getFriends === 'function') {
                friendsList = await provider.getFriends(id, true) || [];
            }
        }
        catch (e) {
            // 忽略获取好友列表失败
        }
        try {
            if (provider && typeof provider.getFriendRegistry === 'function') {
                const registry = await provider.getFriendRegistry(id);
                if (Array.isArray(registry?.friends))
                    friendsList = [...friendsList, ...registry.friends];
            }
        }
        catch (_) { }
        // 当前好友接口可能只返回最近好友；再从 worker 持久化的完整好友注册表补齐名称。
        try {
            if (provider && typeof provider.getLogs === 'function') {
                const logs = provider.getLogs(id, { limit: 2000 });
                const logMap = new Map();
                for (const entry of (Array.isArray(logs) ? logs : [])) {
                    const gid = Number(entry.friendGid || entry.gid || 0);
                    const name = String(entry.friendName || entry.name || '').trim();
                    if (gid > 0 && name && !logMap.has(gid))
                        logMap.set(gid, name);
                }
                friendsList = [...friendsList, ...[...logMap.entries()].map(([gid, name]) => ({ gid, name }))];
            }
        }
        catch (_) { }
        // 构建好友信息映射
        const friendMap = new Map();
        for (const f of friendsList) {
            const gid = Number(f && f.gid);
            if (gid > 0) {
                friendMap.set(gid, {
                    name: f.name || f.nick || f.nickname || f.displayName || f.remark || '',
                    avatarUrl: f.avatarUrl || f.avatar_url || f.avatar || '',
                    uin: f.uin || f.qq || '',
                });
            }
        }
        // 构建带好友信息的黑名单
        const list = gids.map(gid => {
            const key = String(Number(gid));
            const saved = savedProfiles[key] || {};
            const live = friendMap.get(Number(gid)) || {};
            const info = {
                name: live.name || saved.name || '',
                avatarUrl: live.avatarUrl || saved.avatarUrl || '',
                uin: live.uin || saved.uin || '',
            };
            if ((info.name || info.avatarUrl || info.uin) && store.setFriendBlacklistProfile) {
                store.setFriendBlacklistProfile(id, gid, info);
            }
            else if (info.name && store.setFriendBlacklistName) {
                store.setFriendBlacklistName(id, gid, info.name);
            }
            return {
                gid: Number(gid),
                name: info.name || savedNames[String(Number(gid))] || `GID:${Number(gid)}`,
                avatarUrl: info.avatarUrl || '',
                uin: info.uin || '',
            };
        });
        res.json({ ok: true, data: list });
    });
    app.post('/api/friend-blacklist/toggle', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        const body = (req.body && typeof req.body === 'object') ? req.body : {};
        const gid = Number(body.gid);
        if (!gid)
            return res.status(400).json({ ok: false, error: 'Missing gid' });
        const current = store.getFriendBlacklist ? store.getFriendBlacklist(id) : [];
        const requestedProfile = {
            name: body.name || body.nick || body.nickname || body.displayName || body.remark || '',
            avatarUrl: body.avatarUrl || body.avatar_url || body.avatar || '',
            uin: body.uin || body.qq || '',
        };
        let next;
        if (current.includes(gid)) {
            next = current.filter(g => g !== gid);
        }
        else {
            next = [...current, gid];
        }
        const savedGids = store.setFriendBlacklist ? store.setFriendBlacklist(id, next) : next;
        if (!current.includes(gid) && store.setFriendBlacklistProfile) {
            store.setFriendBlacklistProfile(id, gid, requestedProfile);
        }
        // 同步配置到 worker 进程
        if (provider && typeof provider.broadcastConfig === 'function') {
            provider.broadcastConfig(id);
        }
        // 尝试获取好友列表以附加昵称和头像
        let friendsList = [];
        try {
            if (provider && typeof provider.getFriends === 'function') {
                friendsList = await provider.getFriends(id, true) || [];
            }
        }
        catch (e) {
            // 忽略获取好友列表失败
        }
        try {
            if (provider && typeof provider.getFriendRegistry === 'function') {
                const registry = await provider.getFriendRegistry(id);
                if (Array.isArray(registry?.friends))
                    friendsList = [...friendsList, ...registry.friends];
            }
        }
        catch (_) { }
        try {
            if (provider && typeof provider.getLogs === 'function') {
                const logs = provider.getLogs(id, { limit: 2000 });
                const logMap = new Map();
                for (const entry of (Array.isArray(logs) ? logs : [])) {
                    const logGid = Number(entry.friendGid || entry.gid || 0);
                    const logName = String(entry.friendName || entry.name || '').trim();
                    if (logGid > 0 && logName && !logMap.has(logGid))
                        logMap.set(logGid, logName);
                }
                friendsList = [...friendsList, ...[...logMap.entries()].map(([logGid, logName]) => ({ gid: logGid, name: logName }))];
            }
        }
        catch (_) { }
        // 构建好友信息映射
        const friendMap = new Map();
        for (const f of friendsList) {
            const fGid = Number(f && f.gid);
            if (fGid > 0) {
                friendMap.set(fGid, {
                    name: f.name || f.nick || f.nickname || f.displayName || f.remark || '',
                    avatarUrl: f.avatarUrl || f.avatar_url || f.avatar || '',
                    uin: f.uin || f.qq || '',
                });
            }
        }
        // 构建带好友信息的黑名单
        const savedNames = store.getFriendBlacklistNames ? store.getFriendBlacklistNames(id) : {};
        const savedProfiles = store.getFriendBlacklistProfiles ? store.getFriendBlacklistProfiles(id) : {};
        const saved = savedGids.map(g => {
            const key = String(Number(g));
            const savedProfile = savedProfiles[key] || {};
            const live = friendMap.get(Number(g)) || {};
            const info = {
                name: live.name || savedProfile.name || '',
                avatarUrl: live.avatarUrl || savedProfile.avatarUrl || '',
                uin: live.uin || savedProfile.uin || '',
            };
            if ((info.name || info.avatarUrl || info.uin) && store.setFriendBlacklistProfile) {
                store.setFriendBlacklistProfile(id, g, info);
            }
            else if (info.name && store.setFriendBlacklistName) {
                store.setFriendBlacklistName(id, g, info.name);
            }
            return {
                gid: Number(g),
                name: info.name || savedNames[String(Number(g))] || `GID:${Number(g)}`,
                avatarUrl: info.avatarUrl || '',
                uin: info.uin || '',
            };
        });
        res.json({ ok: true, data: saved });
    });
    // 好友申请列表
    app.get('/api/friend/applications', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: '缺少账号标识' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const result = provider && typeof provider.getFriendApplications === 'function'
                ? await provider.getFriendApplications(id)
                : { ok: false, error: '不支持' };
            res.json(result);
        }
        catch (e) {
            res.status(200).json({ ok: false, error: e.message });
        }
    });
    app.post('/api/friend/agree-application', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: '缺少账号标识' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        const { gid } = req.body || {};
        if (!gid)
            return res.status(400).json({ ok: false, error: '缺少GID' });
        try {
            const result = provider && typeof provider.agreeFriendApplication === 'function'
                ? await provider.agreeFriendApplication(id, gid)
                : { ok: false, error: '不支持' };
            res.json(result);
        }
        catch (e) {
            res.status(200).json({ ok: false, error: e.message });
        }
    });
    app.post('/api/friend/reject-application', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: '缺少账号标识' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        const { gid } = req.body || {};
        if (!gid)
            return res.status(400).json({ ok: false, error: '缺少GID' });
        try {
            const result = provider && typeof provider.rejectFriendApplication === 'function'
                ? await provider.rejectFriendApplication(id, gid)
                : { ok: false, error: '不支持' };
            res.json(result);
        }
        catch (e) {
            res.status(200).json({ ok: false, error: e.message });
        }
    });
    // ============ 好友GID管理 API ============
    function getVisibleManualFriendGids(accountId, knownGids) {
        const manual = getManualFriendGids(accountId);
        const known = normalizeManualFriendGids(knownGids);
        if (manual.length > 50 && known.length > 0) {
            const knownSet = new Set(known);
            const overlap = manual.filter(gid => knownSet.has(gid)).length;
            // A bulk copy of the auto-discovered list is not a manual target list.
            if (overlap / manual.length >= 0.8) {
                return setManualFriendGids(accountId, []);
            }
        }
        return manual;
    }
    function buildKnownFriendGidSettings(accountId) {
        const knownFriendGids = store.getKnownFriendGids ? store.getKnownFriendGids(accountId) : [];
        return {
            knownFriendGids,
            manualFriendGids: getVisibleManualFriendGids(accountId, knownFriendGids),
            knownFriendGidSyncCooldownSec: store.getKnownFriendGidSyncCooldownSec
                ? store.getKnownFriendGidSyncCooldownSec(accountId)
                : 600,
            friendsListCacheTtlSec: store.getFriendsListCacheTtlSec
                ? store.getFriendsListCacheTtlSec(accountId)
                : 180,
        };
    }
    function mergeImportedFriendGids(accountId, gids) {
        const imported = (Array.isArray(gids) ? gids : [])
            .map(value => Number(value))
            .filter(value => Number.isSafeInteger(value) && value > 0);
        if (imported.length === 0 || !store.setKnownFriendGids)
            return;
        const current = store.getKnownFriendGids ? store.getKnownFriendGids(accountId) : [];
        const merged = [...new Set([
                ...(Array.isArray(current) ? current : []),
                ...imported,
            ])];
        store.setKnownFriendGids(accountId, merged);
        if (provider && typeof provider.broadcastConfig === 'function') {
            provider.broadcastConfig(accountId);
        }
    }
    // 获取已知好友GID设置
    app.get('/api/friend-known-gids', (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            return res.json({ ok: true, data: buildKnownFriendGidSettings(id) });
        }
        catch (e) {
            return handleApiError(res, e);
        }
    });
    // 立即从最近访客补充好友 GID，不把访客误记为手动导入好友。
    app.post('/api/friend-known-gids/sync-visitors', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            if (!provider || typeof provider.getInteractRecords !== 'function') {
                return res.status(503).json({ ok: false, error: '当前账号不支持访客同步' });
            }
            const records = await provider.getInteractRecords(id);
            const visitorGids = normalizeManualFriendGids((Array.isArray(records) ? records : []).map(record => record && (record.visitorGid || record.visitor_gid)));
            const current = store.getKnownFriendGids ? store.getKnownFriendGids(id) : [];
            const currentSet = new Set(normalizeManualFriendGids(current));
            let addedCount = 0;
            for (const gid of visitorGids) {
                if (currentSet.has(gid))
                    continue;
                currentSet.add(gid);
                addedCount++;
            }
            const next = Array.from(currentSet);
            if (store.setKnownFriendGids)
                store.setKnownFriendGids(id, next);
            if (provider && typeof provider.broadcastConfig === 'function')
                provider.broadcastConfig(id);
            if (provider && typeof provider.clearFriendsCache === 'function') {
                try {
                    await provider.clearFriendsCache(id);
                }
                catch (_) { /* account may be offline */ }
            }
            return res.json({
                ok: true,
                data: buildKnownFriendGidSettings(id),
                addedCount,
                visitorCount: visitorGids.length,
            });
        }
        catch (e) {
            return handleApiError(res, e);
        }
    });
    // 保存已知好友GID设置
    app.post('/api/friend-known-gids', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            if (body.knownFriendGids !== undefined && store.setKnownFriendGids) {
                store.setKnownFriendGids(id, body.knownFriendGids);
            }
            if (body.knownFriendGidSyncCooldownSec !== undefined && store.setKnownFriendGidSyncCooldownSec) {
                store.setKnownFriendGidSyncCooldownSec(id, body.knownFriendGidSyncCooldownSec);
            }
            if (body.friendsListCacheTtlSec !== undefined && store.setFriendsListCacheTtlSec) {
                store.setFriendsListCacheTtlSec(id, body.friendsListCacheTtlSec);
            }
            // 同步配置到 worker 进程
            if (provider && typeof provider.broadcastConfig === 'function') {
                provider.broadcastConfig(id);
            }
            if (body.knownFriendGids !== undefined && provider && typeof provider.clearFriendsCache === 'function') {
                try {
                    await provider.clearFriendsCache(id);
                }
                catch (_) { /* account may be offline */ }
            }
            return res.json({ ok: true, data: buildKnownFriendGidSettings(id) });
        }
        catch (e) {
            return handleApiError(res, e);
        }
    });
    // 移除单个好友GID
    app.post('/api/friend-known-gids/remove', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        const gid = Number((req.body || {}).gid);
        if (!Number.isFinite(gid) || gid <= 0) {
            return res.status(400).json({ ok: false, error: 'GID 无效' });
        }
        try {
            removeManualFriendGids(id, [gid]);
            const current = store.getKnownFriendGids ? store.getKnownFriendGids(id) : [];
            const next = Array.isArray(current) ? current.filter(item => Number(item) !== gid) : [];
            if (store.setKnownFriendGids) {
                store.setKnownFriendGids(id, next);
            }
            // 同步配置到 worker 进程
            if (provider && typeof provider.broadcastConfig === 'function') {
                provider.broadcastConfig(id);
            }
            if (provider && typeof provider.clearFriendsCache === 'function') {
                try {
                    await provider.clearFriendsCache(id);
                }
                catch (_) { /* account may be offline */ }
            }
            return res.json({ ok: true, data: buildKnownFriendGidSettings(id) });
        }
        catch (e) {
            return handleApiError(res, e);
        }
    });
    // 批量添加好友GID
    app.post('/api/friend-known-gids/batch-add', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        const gids = (req.body || {}).gids;
        if (!Array.isArray(gids) || gids.length === 0) {
            return res.status(400).json({ ok: false, error: 'GID 列表无效' });
        }
        try {
            const current = store.getKnownFriendGids ? store.getKnownFriendGids(id) : [];
            const currentSet = new Set(current.map(Number));
            const validGids = normalizeManualFriendGids(gids);
            let addedCount = 0;
            for (const num of validGids) {
                if (!currentSet.has(num)) {
                    currentSet.add(num);
                    addedCount++;
                }
            }
            const next = Array.from(currentSet);
            if (store.setKnownFriendGids) {
                store.setKnownFriendGids(id, next);
            }
            addManualFriendGids(id, validGids);
            // 同步配置到 worker 进程
            if (provider && typeof provider.broadcastConfig === 'function') {
                provider.broadcastConfig(id);
            }
            let profileSyncCount = 0;
            let mappedProfileCount = 0;
            if (provider && typeof provider.importFriendRecords === 'function' && typeof provider.syncFriendsByOpenIds === 'function') {
                const cachedMappings = getUnambiguousMappingsForGids(validGids, { accountId: id });
                mappedProfileCount = cachedMappings.length;
                if (cachedMappings.length > 0) {
                    try {
                        const importResult = await provider.importFriendRecords(id, cachedMappings);
                        const accountStatus = provider.getStatus ? provider.getStatus(id) : null;
                        if (importResult && importResult.ok && accountStatus?.connection?.connected === true) {
                            const syncResult = await provider.syncFriendsByOpenIds(id, cachedMappings.map(record => record.open_id));
                            profileSyncCount = Math.min(cachedMappings.length, Number(syncResult && syncResult.importedCount) || 0);
                        }
                    }
                    catch (error) {
                        adminLogger.warn('好友资料自动补齐失败', {
                            accountId: id,
                            requested: cachedMappings.length,
                            error: error && error.message ? error.message : String(error),
                        });
                    }
                }
            }
            if (provider && typeof provider.clearFriendsCache === 'function') {
                try {
                    await provider.clearFriendsCache(id);
                }
                catch (_) { /* account may be offline */ }
            }
            return res.json({
                ok: true,
                data: buildKnownFriendGidSettings(id),
                addedCount,
                profileSyncCount,
                profileSyncPendingCount: Math.max(0, mappedProfileCount - profileSyncCount),
                profileSyncUnmappedCount: Math.max(0, validGids.length - mappedProfileCount),
            });
        }
        catch (e) {
            return handleApiError(res, e);
        }
    });
    // 批量导入 open_id 或 SyncAll 抓包
    app.post('/api/friend-open-ids/import', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            const input = body.text !== undefined
                ? body.text
                : (Array.isArray(body.openIds) ? body.openIds.join('\n') : '');
            const parsed = await parseFriendOpenIdInput(input);
            if (parsed.records.length > 0) {
                if (!provider || typeof provider.importFriendRecords !== 'function') {
                    throw new Error('当前版本不支持导入好友资料');
                }
                const result = await provider.importFriendRecords(id, parsed.records);
                if (result.ok) {
                    mergeImportedFriendGids(id, result.gids || parsed.records.map(record => record.gid));
                    if (provider && typeof provider.clearFriendsCache === 'function') {
                        try {
                            await provider.clearFriendsCache(id);
                        }
                        catch (_) { /* account may be offline */ }
                    }
                }
                return res.json({ ok: result.ok, data: buildKnownFriendGidSettings(id), format: parsed.format, ...result });
            }
            if (parsed.openIds.length === 0) {
                return res.status(400).json({ ok: false, error: '未识别到有效 open_id 或 SyncAll 抓包' });
            }
            if (!provider || typeof provider.syncFriendsByOpenIds !== 'function') {
                throw new Error('当前版本不支持导入 open_id');
            }
            const result = await provider.syncFriendsByOpenIds(id, parsed.openIds);
            if (result.ok) {
                mergeImportedFriendGids(id, result.gids);
                if (provider && typeof provider.clearFriendsCache === 'function') {
                    try {
                        await provider.clearFriendsCache(id);
                    }
                    catch (_) { /* account may be offline */ }
                }
            }
            return res.json({ ok: result.ok, data: buildKnownFriendGidSettings(id), format: parsed.format, ...result });
        }
        catch (e) {
            return handleApiError(res, e);
        }
    });
    // 将请求体过大转换为前端可读的 JSON，而不是 Express 默认的 HTML 413 页面。
    app.use((err, req, res, next) => {
        if (err && (err.type === 'entity.too.large' || err.status === 413)) {
            return res.status(413).json({ ok: false, error: '导入内容过大，请粘贴 open_id 或压缩后的 SyncAll 数据' });
        }
        return next(err);
    });
    // 批量删除未同步的好友GID
    app.post('/api/friend-known-gids/batch-remove', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        const gids = (req.body || {}).gids;
        if (!Array.isArray(gids) || gids.length === 0) {
            return res.json({ ok: true, data: buildKnownFriendGidSettings(id), removedCount: 0 });
        }
        try {
            const current = store.getKnownFriendGids ? store.getKnownFriendGids(id) : [];
            const removeSet = new Set(gids.map(Number).filter(n => Number.isFinite(n) && n > 0));
            removeManualFriendGids(id, [...removeSet]);
            const next = current.filter(gid => !removeSet.has(Number(gid)));
            const removedCount = current.length - next.length;
            if (removedCount > 0 && store.setKnownFriendGids) {
                store.setKnownFriendGids(id, next);
            }
            if (removedCount > 0 && provider && typeof provider.broadcastConfig === 'function') {
                provider.broadcastConfig(id);
            }
            if (removedCount > 0 && provider && typeof provider.clearFriendsCache === 'function') {
                try {
                    await provider.clearFriendsCache(id);
                }
                catch (_) { /* account may be offline */ }
            }
            return res.json({
                ok: true,
                data: buildKnownFriendGidSettings(id),
                removedCount,
            });
        }
        catch (e) {
            return handleApiError(res, e);
        }
    });
    // API: 蔬菜黑名单
    app.get('/api/plant-blacklist', authRequired, (req, res) => {
        try {
            const accountId = getAccId(req);
            if (!accountId)
                return res.status(400).json({ ok: false, error: 'Missing accountId' });
            // 检查权限
            if (!checkAccountAccess(req, accountId)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            const list = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            res.json({ ok: true, data: list });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/plant-blacklist', authRequired, (req, res) => {
        try {
            const accountId = getAccId(req);
            if (!accountId)
                return res.status(400).json({ ok: false, error: 'Missing accountId' });
            // 检查权限
            if (!checkAccountAccess(req, accountId)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            const seedId = Number((req.body || {}).seedId);
            if (!seedId)
                return res.status(400).json({ ok: false, error: 'Missing seedId' });
            const current = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            if (!current.includes(seedId)) {
                const next = [...current, seedId];
                if (store.setPlantBlacklist) {
                    store.setPlantBlacklist(accountId, next);
                }
            }
            if (provider && typeof provider.broadcastConfig === 'function') {
                provider.broadcastConfig(accountId);
            }
            const saved = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            res.json({ ok: true, data: saved });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.delete('/api/plant-blacklist/:seedId', authRequired, (req, res) => {
        try {
            const accountId = getAccId(req);
            if (!accountId)
                return res.status(400).json({ ok: false, error: 'Missing accountId' });
            // 检查权限
            if (!checkAccountAccess(req, accountId)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            const seedId = Number(req.params.seedId);
            if (!seedId)
                return res.status(400).json({ ok: false, error: 'Missing seedId' });
            const current = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            const next = current.filter(id => id !== seedId);
            if (store.setPlantBlacklist) {
                store.setPlantBlacklist(accountId, next);
            }
            if (provider && typeof provider.broadcastConfig === 'function') {
                provider.broadcastConfig(accountId);
            }
            const saved = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            res.json({ ok: true, data: saved });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 批量添加蔬菜黑名单
    app.post('/api/plant-blacklist/batch', authRequired, (req, res) => {
        try {
            const accountId = getAccId(req);
            if (!accountId)
                return res.status(400).json({ ok: false, error: 'Missing accountId' });
            // 检查权限
            if (!checkAccountAccess(req, accountId)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            const seedIds = (req.body || {}).seedIds || [];
            if (!Array.isArray(seedIds)) {
                return res.status(400).json({ ok: false, error: 'seedIds must be an array' });
            }
            const current = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            const merged = [...new Set([...current, ...seedIds.map(Number).filter(n => Number.isFinite(n) && n > 0)])];
            if (store.setPlantBlacklist) {
                store.setPlantBlacklist(accountId, merged);
            }
            if (provider && typeof provider.broadcastConfig === 'function') {
                provider.broadcastConfig(accountId);
            }
            const saved = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            res.json({ ok: true, data: saved });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 批量移除蔬菜黑名单
    app.post('/api/plant-blacklist/batch-remove', authRequired, (req, res) => {
        try {
            const accountId = getAccId(req);
            if (!accountId)
                return res.status(400).json({ ok: false, error: 'Missing accountId' });
            if (!checkAccountAccess(req, accountId)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            const seedIds = (req.body || {}).seedIds || [];
            if (!Array.isArray(seedIds)) {
                return res.status(400).json({ ok: false, error: 'seedIds must be an array' });
            }
            const removing = new Set(seedIds.map(Number).filter(n => Number.isFinite(n) && n > 0));
            const current = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            const next = current.filter(id => !removing.has(Number(id)));
            if (store.setPlantBlacklist) {
                store.setPlantBlacklist(accountId, next);
            }
            if (provider && typeof provider.broadcastConfig === 'function') {
                provider.broadcastConfig(accountId);
            }
            const saved = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            res.json({ ok: true, data: saved });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 清空蔬菜黑名单
    app.delete('/api/plant-blacklist', authRequired, (req, res) => {
        try {
            const accountId = getAccId(req);
            if (!accountId)
                return res.status(400).json({ ok: false, error: 'Missing accountId' });
            // 检查权限
            if (!checkAccountAccess(req, accountId)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            if (store.setPlantBlacklist) {
                store.setPlantBlacklist(accountId, []);
            }
            if (provider && typeof provider.broadcastConfig === 'function') {
                provider.broadcastConfig(accountId);
            }
            res.json({ ok: true, data: [] });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 种子列表
    app.get('/api/seeds', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const data = await provider.getSeeds(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 生涯数据（从游戏服务器实时获取）
    app.get('/api/career', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        if (!provider.isAccountRunning(id)) {
            return res.json({ ok: false, error: '账号未运行' });
        }
        try {
            const data = await provider.getCareerInfo(id);
            const summary = store.getCareerSummary(id);
            // CareerInfoGet 返回的是游戏服务器的权威生涯数据。
            // 本地 career-summary 只作为旧 Worker/旧协议的兼容兜底，不能覆盖服务器返回的 0 或真实累计值。
            const totalHarvest = data && data.totalHarvest !== undefined && data.totalHarvest !== null
                ? Number(data.totalHarvest) || 0
                : Number(summary.totalHarvest) || 0;
            const totalSteal = data && data.totalSteal !== undefined && data.totalSteal !== null
                ? Number(data.totalSteal) || 0
                : Number(summary.totalSteal) || 0;
            res.json({
                ok: true,
                ...data,
                totalHarvest,
                totalSteal,
                // 兼容旧前端字段；新前端统一读取 totalHarvest/totalSteal。
                total: totalHarvest,
                steal: totalSteal,
            });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 生涯累计统计
    app.get('/api/career-summary', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const data = store.getCareerSummary(id);
            res.json({ ok: true, totalHarvest: data.totalHarvest, totalSteal: data.totalSteal });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    registerAppearanceRoutes(app, { provider, getAccId, checkAccountAccess, handleApiError });
    // API: 头像框 - 卸下
    // API: 统计汇总
    app.get('/api/statistics/all', async (req, res) => {
        try {
            const path = require('node:path');
            const fs = require('node:fs');
            const { getDataDir } = require('../config/runtime-paths');
            const dataDir = process.env.FARM_DATA_DIR || getDataDir();
            const statsDir = path.join(dataDir, 'stats');
            const accountsFile = path.join(dataDir, 'accounts.json');
            let allAccounts = [];
            try {
                const d = readJsonFile(accountsFile, () => ({ accounts: [] }));
                allAccounts = (d.accounts || []).filter(a => a && a.id);
            }
            catch (_) { }
            const accounts = [];
            for (const acc of allAccounts) {
                const id = String(acc.id);
                const status = provider.getStatus(id);
                let stats = {};
                try {
                    stats = readJsonFile(path.join(statsDir, `${id}.json`), () => ({}));
                }
                catch (_) { }
                const ops = stats.operations || {};
                accounts.push({
                    id, name: status?.status?.name || acc.name || '',
                    platform: status?.platform || acc.platform || status?.status?.platform || 'qq',
                    running: status?.connection?.connected || false,
                    avatar: status?.status?.avatar_url || acc.avatar || '',
                    nick: acc.nick || '',
                    operations: {
                        ...ops,
                        helpTotal: (ops.helpWater || 0) + (ops.helpWeed || 0) + (ops.helpBug || 0),
                    },
                    sellGoldGained: stats.sellGoldGained || 0,
                    goldGained: stats.goldGained || 0,
                    expGained: stats.expGained || 0,
                    couponGained: stats.couponGained || 0,
                });
            }
            res.json({ ok: true, data: accounts });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 宠物 - 信息
    app.get('/api/dog/info', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.getDogInfo(id);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/dog/deploy', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.deployDog(id, Number(req.body?.dogId) || 0);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/dog/activate', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            res.json(await provider.activateDog(id, Number(req.body?.dogId) || 0));
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/dog/rename', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: '缺少账号' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        const dogId = Number(req.body?.dogId) || 0;
        const customName = String(req.body?.customName || '').trim();
        if (!dogId || !customName)
            return res.status(400).json({ ok: false, error: '宠物 ID 和名称不能为空' });
        if (Array.from(customName).length > 12)
            return res.status(400).json({ ok: false, error: '宠物名称不能超过 12 个字符' });
        try {
            res.json(await provider.renameDog(id, dogId, customName));
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/dog/equip-skin', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: '缺少账号' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        const dogId = Number(req.body?.dogId) || 0;
        const skinId = Math.max(0, Number(req.body?.skinId) || 0);
        if (!dogId)
            return res.status(400).json({ ok: false, error: '缺少宠物 ID' });
        try {
            res.json(await provider.equipDogSkin(id, dogId, skinId));
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/dog/withdraw', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.withdrawDog(id);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/dog/feed', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        const request = normalizeDogFoodRequest(req.body?.foodId, req.body?.count);
        if (!request.ok)
            return res.status(400).json(request);
        try {
            const r = await provider.addDogFood(id, request.foodId, request.count);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/dog/protect-logs', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.getDogProtectLogs(id);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/dog/claim-gifts', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.claimDogSkillGifts(id);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/friend/:gid/dog', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        const gid = Number(req.params.gid) || 0;
        if (!gid)
            return res.status(400).json({ ok: false, error: '缺少 gid' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.getFriendDogInfo(id, gid);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/friend/dog-info', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.fetchFriendsDogInfo(id);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 图鉴
    app.get('/api/illustrated', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        const refresh = String(req.query && req.query.refresh || '').toLowerCase();
        try {
            const r = await provider.getIllustratedList(id, refresh === 'true' || refresh === '1');
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/illustrated/buy', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.buyIllustratedSeed(id, Number(req.body?.goodsId) || 0, Number(req.body?.price) || 0);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/illustrated/buy-all', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.buyAllIllustratedSeeds(id);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/illustrated/claim-rewards', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const r = await provider.claimIllustratedRewards(id);
            res.json(r);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 商城 - 种子
    app.get('/api/shop/seed', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: true, data: [] });
        try {
            const data = await provider.getShopGoods(id, 'seed');
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 商城 - 宠物
    app.get('/api/shop/pet', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: true, data: [] });
        try {
            const data = await provider.getShopGoods(id, 'pet');
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 商城 - 装扮
    app.get('/api/shop/decoration', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: true, data: [] });
        try {
            const data = await provider.getShopGoods(id, 'decoration');
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 商城 - 道具
    app.get('/api/shop/mall', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: true, data: [] });
        try {
            const data = await provider.getShopGoods(id, 'mall');
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/shop/svip', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: true, data: [] });
        try {
            res.json({ ok: true, data: await provider.getShopGoods(id, 'svip') });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 商城 - 限时礼包。账号运行时读取 MallService 的实时限购状态。
    app.get('/api/shop/limited', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const data = await provider.getShopGoods(id, 'limited');
            res.json({ ok: true, data: Array.isArray(data) ? data : [] });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 商城 - PayService 实时钻石余额
    app.get('/api/shop/diamond', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const data = await provider.getDiamondBalance(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 首页 - 当前账号游戏月卡剩余天数
    app.get('/api/month-card', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const data = await provider.getMonthCardOverview(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 商城 - 购买种子/宠物/装扮
    app.post('/api/shop/buy', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const goodsId = Number(req.body?.goodsId) || 0;
            const num = Number(req.body?.num) || 1;
            const result = await provider.buyShopGoods(id, goodsId, num);
            res.json(result?.ok === false ? result : { ok: true, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 商城 - 购买道具
    app.post('/api/shop/mall/buy', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const goodsId = Number(req.body?.goodsId) || 0;
            const count = Number(req.body?.count) || 1;
            const result = await provider.buyMallGoods(id, goodsId, count, req.body?.expectedPrice || null, Number(req.body?.slotType) || 0);
            res.json(result?.ok === false ? result : { ok: true, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 神秘商人 - 获取当前商品
    app.get('/api/shop/mystery', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const data = await provider.getMysteryShop(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 神秘商人 - 购买
    app.post('/api/shop/mystery/buy', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        const npcId = Number(req.body?.npcId) || 0;
        if (npcId <= 0)
            return res.status(400).json({ ok: false, error: '缺少神秘商人 ID' });
        try {
            const result = await provider.buyMysteryShopGoods(id, npcId);
            res.json(result?.ok === false ? result : { ok: true, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 神秘商人 - 请离
    app.post('/api/shop/mystery/abandon', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const result = await provider.abandonMysteryShop(id);
            res.json(result?.ok === false ? result : { ok: true, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 背包物品
    app.get('/api/bag', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const data = await provider.getBag(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/collections/catalog', (_req, res) => {
        try {
            const data = require('../services/collections').getMutationCatalog();
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/collections', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            res.json(await provider.getCollectionsSnapshot(id));
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/collections/operate', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: '缺少账号标识' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        const action = String(req.body?.action || '');
        if (!['upgrade', 'claim', 'display'].includes(action))
            return res.status(400).json({ ok: false, error: '藏品操作类型无效' });
        try {
            const result = await provider.operateCollections(id, action, req.body?.input || {});
            res.json({ ok: true, data: result });
        }
        catch (e) {
            return res.status(500).json({ ok: false, error: e.message, code: e.code || '' });
        }
    });
    // API: 使用背包物品
    app.post('/api/bag/use', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const { itemId, count } = req.body;
            if (!itemId)
                return res.status(400).json({ ok: false, error: '缺少 itemId' });
            const data = await provider.useItem(id, Number(itemId), Math.max(1, Number(count) || 1));
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 出售背包物品
    app.post('/api/bag/sell', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const { items } = req.body;
            if (!Array.isArray(items) || items.length === 0) {
                return res.status(400).json({ ok: false, error: '缺少出售物品列表' });
            }
            const data = await provider.sellItems(id, items);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/bag/lock', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const uids = Array.isArray(req.body?.uids) ? req.body.uids : [];
            if (!uids.length)
                return res.status(400).json({ ok: false, error: '缺少物品 UID 列表' });
            const data = await provider.lockItems(id, uids);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/bag/unlock', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const uids = Array.isArray(req.body?.uids) ? req.body.uids : [];
            if (!uids.length)
                return res.status(400).json({ ok: false, error: '缺少物品 UID 列表' });
            const data = await provider.unlockItems(id, uids);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 获取背包种子列表
    app.get('/api/bag/seeds', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const data = await provider.getBagSeeds(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 每日礼包状态总览
    app.get('/api/daily-gifts', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const data = await provider.getDailyGifts(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 启动账号
    app.post('/api/accounts/:id/start', (req, res) => {
        try {
            const accountId = resolveAccId(req.params.id);
            // 检查权限
            if (!checkAccountAccess(req, accountId)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            const ok = provider.startAccount(accountId);
            if (!ok) {
                return res.status(404).json({ ok: false, error: 'Account not found' });
            }
            res.json({ ok: true });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 停止账号
    app.post('/api/accounts/:id/stop', (req, res) => {
        try {
            const accountId = resolveAccId(req.params.id);
            // 检查权限
            if (!checkAccountAccess(req, accountId)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            const ok = provider.stopAccount(accountId);
            if (!ok) {
                return res.status(404).json({ ok: false, error: 'Account not found' });
            }
            res.json({ ok: true });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 农场一键操作
    app.post('/api/farm/operate', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const { opType } = req.body; // 'harvest', 'clear', 'plant', 'all'
            await provider.doFarmOp(id, opType);
            res.json({ ok: true });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // 一键施无机肥
    app.post('/api/farm/fertilize-all-normal', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const result = await provider.doFarmOp(id, 'fertilizeAllNormal');
            res.json({ ok: true, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // 一键施有机肥
    app.post('/api/farm/fertilize-all', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const result = await provider.doFarmOp(id, 'fertilizeAll');
            res.json({ ok: true, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // 单块催熟
    app.post('/api/land/fertilize', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const { landId } = req.body;
            const result = await provider.doFarmOp(id, 'ripen', [landId]);
            res.json({ ok: result?.hadWork || result?.count > 0, data: result, error: result?.hadWork ? undefined : (result?.actions?.[0] || '催熟失败') });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // 单块铲除
    app.post('/api/land/remove', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const { landId } = req.body;
            const result = await provider.doFarmOp(id, 'remove', [landId]);
            res.json({ ok: result?.hadWork || false, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 数据分析
    app.get('/api/analytics', async (req, res) => {
        try {
            const sortBy = req.query.sort || 'exp';
            const { getPlantRankings } = require('../services/analytics');
            const data = getPlantRankings(sortBy);
            res.json({ ok: true, data });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 游戏公告（从当前账号会话读取，不复用后台系统公告）
    app.get('/api/game/bulletins', authRequired, async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const count = Number(req.query.count) || 0;
            const pageSize = Number(req.query.pageSize) || 6;
            const data = await provider.getBulletinList(id, count, pageSize);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/game/bulletins/:id', authRequired, async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const data = await provider.getBulletinDetail(id, req.params.id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 游戏留言板（从当前账号会话读取真实游戏留言）
    app.get('/api/game/msgboard', authRequired, async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const gid = Number(req.query.gid) || 0;
            const data = await provider.getMsgBoardProfile(id, gid);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/game/msgboard/messages', authRequired, async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const content = String(req.body?.content || '').trim();
            if (!content)
                return res.status(400).json({ ok: false, error: '留言内容不能为空' });
            const gid = Number(req.query.gid) || 0;
            const data = await provider.postMsgBoardMessage(id, content, gid);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/game/msgboard/profile', authRequired, async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const content = String(req.body?.content || '').trim();
            if (!content)
                return res.status(400).json({ ok: false, error: '欢迎语不能为空' });
            const gid = Number(req.query.gid) || 0;
            const data = await provider.setMsgBoardProfile(id, content, gid);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/game/msgboard/replies', authRequired, async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const messageId = String(req.body?.messageId || '').trim();
            const content = String(req.body?.content || '').trim();
            const replyId = String(req.body?.replyId || '').trim();
            if (!messageId)
                return res.status(400).json({ ok: false, error: '缺少留言 ID' });
            if (!content)
                return res.status(400).json({ ok: false, error: '回复内容不能为空' });
            const gid = Number(req.query.gid) || 0;
            const data = await provider.postMsgBoardReply(id, messageId, content, replyId, gid);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 设置页统一保存（单次写入+单次广播）
    app.post('/api/settings/save', async (req, res) => {
        const id = getAccId(req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const data = await provider.saveSettings(id, req.body || {});
            res.json({ ok: true, data: data || {} });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 策略设置 + 自动控制共用预设（按用户持久化）
    app.get('/api/settings/presets', authRequired, (req, res) => {
        try {
            const username = String(req.currentUser?.username || '').trim();
            res.json({ ok: true, data: store.getStrategyPresets ? store.getStrategyPresets(username) : [] });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    app.post('/api/settings/presets', authRequired, (req, res) => {
        try {
            const username = String(req.currentUser?.username || '').trim();
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const name = String(body.name || '').trim();
            if (!name)
                return res.status(400).json({ ok: false, error: '预设名称不能为空' });
            if (!body.config || typeof body.config !== 'object')
                return res.status(400).json({ ok: false, error: '预设配置无效' });
            const data = store.saveStrategyPreset(username, name, body.config);
            res.json({ ok: true, data });
        }
        catch (e) {
            res.status(400).json({ ok: false, error: e.message });
        }
    });
    app.delete('/api/settings/presets/:id', authRequired, (req, res) => {
        try {
            const username = String(req.currentUser?.username || '').trim();
            const data = store.deleteStrategyPreset
                ? store.deleteStrategyPreset(username, req.params.id)
                : [];
            res.json({ ok: true, data });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 设置面板主题
    app.post('/api/settings/theme', async (req, res) => {
        try {
            const theme = String((req.body || {}).theme || '');
            const data = await provider.setUITheme(theme);
            res.json({ ok: true, data: data || {} });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 保存下线提醒配置
    app.post('/api/settings/offline-reminder', async (req, res) => {
        try {
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            const currentUser = req.currentUser;
            // 必须登录才能保存下线提醒配置
            if (!currentUser) {
                return res.status(401).json({ ok: false, error: '未登录' });
            }
            // 保存到用户隔离的配置中
            const data = store.setOfflineReminder
                ? store.setOfflineReminder(body, currentUser.username)
                : {};
            res.json({ ok: true, data: data || {} });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 测试下线提醒推送（不落盘）
    app.post('/api/settings/offline-reminder/test', async (req, res) => {
        try {
            const currentUser = req.currentUser;
            const saved = store.getOfflineReminder && currentUser
                ? store.getOfflineReminder(currentUser.username)
                : {};
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            const cfg = { ...(saved || {}), ...body };
            const channel = String(cfg.channel || '').trim().toLowerCase();
            const endpoint = String(cfg.endpoint || '').trim();
            const token = String(cfg.token || '').trim();
            const titleBase = String(cfg.title || '账号下线提醒').trim();
            const msgBase = String(cfg.msg || '账号下线').trim();
            if (!channel) {
                return res.status(400).json({ ok: false, error: '推送渠道不能为空' });
            }
            if (channel === 'webhook' && !endpoint) {
                return res.status(400).json({ ok: false, error: 'Webhook 渠道需要填写接口地址' });
            }
            const now = new Date();
            const ts = now.toISOString().replace('T', ' ').slice(0, 19);
            const { sendPushooMessage, sendSmtpEmail } = require('../services/push');
            const testContent = `${msgBase}\n\n这是一条下线提醒测试消息。\n时间: ${ts}`;
            const ret = channel === 'smtp'
                ? await sendSmtpEmail({
                    smtpHost: cfg.smtpHost,
                    smtpPort: cfg.smtpPort,
                    smtpUser: cfg.smtpUser,
                    smtpPass: cfg.smtpPass,
                    senderName: cfg.senderName,
                    recipientEmail: cfg.recipientEmail,
                    subject: `${titleBase}（测试）`,
                    content: cfg.emailContent || testContent,
                })
                : await sendPushooMessage({
                    channel,
                    endpoint,
                    token,
                    title: `${titleBase}（测试）`,
                    content: testContent,
                });
            if (!ret) {
                return res.status(400).json({ ok: false, error: '推送失败：无返回结果' });
            }
            const isSuccess = ret.ok ||
                ret.code === 'ok' ||
                ret.code === '0' ||
                String(ret.msg || '').includes('成功') ||
                String(ret.raw?.status || '').toLowerCase() === 'success';
            if (!isSuccess && ret.msg && !String(ret.msg).includes('成功')) {
                return res.status(400).json({ ok: false, error: ret.msg || '推送失败', data: ret });
            }
            return res.json({ ok: true, data: ret, message: ret.msg || '推送成功' });
        }
        catch (e) {
            return res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 获取微信 Code 刷新配置
    app.get('/api/settings/wx-refresh/:id', async (req, res) => {
        try {
            const id = String(req.params.id || '').trim();
            const currentUser = req.currentUser;
            const username = currentUser ? currentUser.username : '';
            const userConfig = store.getWxRefreshConfig(id, username);
            const globalConfig = store.getGlobalWxRefreshConfig();
            res.json({ ok: true, data: { userConfig, globalConfig } });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 保存微信 Code 刷新配置
    app.post('/api/settings/wx-refresh/:id', async (req, res) => {
        try {
            const id = String(req.params.id || '').trim();
            const currentUser = req.currentUser;
            if (!currentUser)
                return res.status(401).json({ ok: false, error: '未登录' });
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            const data = store.setWxRefreshConfig(id, currentUser.username, body);
            res.json({ ok: true, data });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 保存微信 Code 刷新全局配置（统一应用到所有账号）
    app.post('/api/settings/wx-refresh-global', async (req, res) => {
        try {
            const currentUser = req.currentUser;
            if (!currentUser)
                return res.status(401).json({ ok: false, error: '未登录' });
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            const data = store.setGlobalWxRefreshConfig(body);
            res.json({ ok: true, data });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    app.get('/api/settings/qq-refresh/:id', async (req, res) => {
        try {
            const id = String(req.params.id || '').trim();
            if (!id)
                return res.status(400).json({ ok: false, error: '缺少账号 ID' });
            if (!checkAccountAccess(req, id))
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            res.json({ ok: true, data: store.getQqRefreshConfig(id) });
        }
        catch (error) {
            res.status(500).json({ ok: false, error: error.message });
        }
    });
    app.post('/api/settings/qq-refresh/:id', async (req, res) => {
        try {
            const id = String(req.params.id || '').trim();
            if (!id)
                return res.status(400).json({ ok: false, error: '缺少账号 ID' });
            if (!checkAccountAccess(req, id))
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            res.json({ ok: true, data: store.setQqRefreshConfig(id, body) });
        }
        catch (error) {
            res.status(500).json({ ok: false, error: error.message });
        }
    });
    // API: 获取配置
    app.get('/api/settings', async (req, res) => {
        try {
            const id = getAccId(req);
            const currentUser = req.currentUser;
            // 检查权限（如果指定了账号ID）
            if (id && !checkAccountAccess(req, id)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            // 直接从主进程的 store 读取，确保即使账号未运行也能获取配置
            const intervals = id ? store.getIntervals(id) : {};
            const strategy = id ? store.getPlantingStrategy(id) : null;
            const landTypeFallbackStrategy = id ? store.getLandTypeFallbackStrategy(id) : 'bag_priority';
            const landTypeSeedConfig = id ? store.getLandTypeSeedConfig(id) : {};
            const preferredSeed = id ? store.getPreferredSeed(id) : null;
            const friendQuietHours = id ? store.getFriendQuietHours(id) : null;
            const accountConfig = id ? store.getConfigSnapshot(id) : {};
            const fastFarming = accountConfig.fastFarming || null;
            const idleEntertainment = accountConfig.idleEntertainment || null;
            const scheduledBad = accountConfig.scheduledBad || null;
            const friendAutomationSchedule = accountConfig.friendAutomationSchedule || null;
            const petSchedule = accountConfig.petSchedule || { enabled: false, slots: [] };
            const automation = id ? store.getAutomation(id) : {};
            const accountDelayConfig = id ? store.getConfigSnapshot(id) : {};
            const instantHarvest = accountDelayConfig.instantHarvest || {
                enabled: false,
                leadMs: 1000,
                retryCount: 3,
                retryIntervalMs: 600,
            };
            const operationDelayEnabled = accountDelayConfig.operationDelayEnabled === true;
            const plantDelayMs = Number.isFinite(Number(accountDelayConfig.plantDelayMs)) ? Number(accountDelayConfig.plantDelayMs) : 100;
            const fertilizeDelayMs = Number.isFinite(Number(accountDelayConfig.fertilizeDelayMs)) ? Number(accountDelayConfig.fertilizeDelayMs) : 100;
            const harvestDelayMs = Number.isFinite(Number(accountDelayConfig.harvestDelayMs)) ? Number(accountDelayConfig.harvestDelayMs) : 100;
            const stealDelayMs = Number.isFinite(Number(accountDelayConfig.stealDelayMs)) ? Number(accountDelayConfig.stealDelayMs) : 100;
            const fertilizerBuyOrganicCount = id && (typeof store.getFertilizerBuyOrganicCount === 'function') ? store.getFertilizerBuyOrganicCount(id) : 0;
            const fertilizerBuyOrganicThresholdHours = id && (typeof store.getFertilizerBuyOrganicThresholdHours === 'function') ? store.getFertilizerBuyOrganicThresholdHours(id) : 10;
            const fertilizerBuyNormalCount = id && (typeof store.getFertilizerBuyNormalCount === 'function') ? store.getFertilizerBuyNormalCount(id) : 0;
            const fertilizerBuyNormalThresholdHours = id && (typeof store.getFertilizerBuyNormalThresholdHours === 'function') ? store.getFertilizerBuyNormalThresholdHours(id) : 10;
            const fertilizerBuyCheckIntervalMinutes = id && (typeof store.getFertilizerBuyCheckIntervalMinutes === 'function') ? store.getFertilizerBuyCheckIntervalMinutes(id) : 30;
            const bagSeedPriority = id && (typeof store.getBagSeedPriority === 'function') ? store.getBagSeedPriority(id) : [];
            const bagSeedSeparateByLand = id ? store.getBagSeedSeparateByLand(id) : false;
            const bagSeedPriorityByLand = id ? store.getBagSeedPriorityByLand(id) : {};
            const bagSeedFallbackStrategy = id && (typeof store.getBagSeedFallbackStrategy === 'function') ? store.getBagSeedFallbackStrategy(id) : 'level';
            const bagPriorityLandTypes = id && (typeof store.getBagPriorityLandTypes === 'function') ? store.getBagPriorityLandTypes(id) : ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal'];
            const ui = store.getUI();
            // 获取用户隔离的下线提醒配置
            const offlineReminder = store.getOfflineReminder && currentUser
                ? store.getOfflineReminder(currentUser.username)
                : { channel: 'smtp', reloginUrlMode: 'none', endpoint: '', token: '', title: 'QQ农场挂机掉线通知', msg: 'QQ农场挂机掉线，请尽快查看', offlineDeleteSec: 0, smtpHost: 'smtp.qq.com', smtpPort: 465, smtpUser: '', smtpPass: '', senderName: 'QQ农场挂机提醒', recipientEmail: '', emailContent: 'QQ农场挂机掉线，请尽快查看' };
            res.json({ ok: true, data: { intervals, strategy, preferredSeed, bagPriorityLandTypes, landTypeFallbackStrategy, landTypeSeedConfig, friendQuietHours, fastFarming, idleEntertainment, scheduledBad, friendAutomationSchedule, petSchedule, automation, instantHarvest, operationDelayEnabled, plantDelayMs, fertilizeDelayMs, harvestDelayMs, stealDelayMs, fertilizerBuyOrganicCount, fertilizerBuyOrganicThresholdHours, fertilizerBuyNormalCount, fertilizerBuyNormalThresholdHours, fertilizerBuyCheckIntervalMinutes, bagSeedPriority, bagSeedSeparateByLand, bagSeedPriorityByLand, bagSeedFallbackStrategy, ui, offlineReminder } });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 获取默认配置
    app.get('/api/settings/default', (req, res) => {
        try {
            const defaultConfig = store.getDefaultAccountConfig ? store.getDefaultAccountConfig() : null;
            if (!defaultConfig) {
                return res.status(500).json({ ok: false, error: '无法获取默认配置' });
            }
            res.json({ ok: true, data: defaultConfig });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // ============ 公告管理 API ============
    // 获取公告（所有用户可访问）
    app.get('/api/announcement', authRequired, (req, res) => {
        try {
            const currentUser = req.currentUser;
            const announcement = store.getAnnouncement();
            const shouldShow = store.shouldShowAnnouncement(currentUser?.username);
            res.json({
                ok: true,
                data: {
                    ...announcement,
                    shouldShow,
                },
            });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 标记公告已读
    app.post('/api/announcement/read', authRequired, (req, res) => {
        try {
            const currentUser = req.currentUser;
            if (currentUser?.username) {
                store.markAnnouncementRead(currentUser.username);
            }
            res.json({ ok: true });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 设置公告（仅管理员）
    app.post('/api/admin/announcement', authRequired, adminRequired, (req, res) => {
        try {
            const { content, showOnce } = req.body || {};
            const announcement = store.setAnnouncement(content, showOnce);
            res.json({ ok: true, data: announcement });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // ============ 系统配置 API（仅管理员） ============
    const normalizeNapcatApiBase = (value) => {
        const raw = String(value || '').trim().replace(/\/+$/, '');
        let parsed;
        try {
            parsed = new URL(raw);
        }
        catch {
            throw new Error('NapCat 网关 API 地址无效');
        }
        if (!['http:', 'https:'].includes(parsed.protocol)) {
            throw new Error('NapCat 网关只支持 http 或 https 地址');
        }
        if (parsed.username || parsed.password) {
            throw new Error('NapCat 网关地址不能包含用户名或密码');
        }
        return /\/api$/i.test(raw) ? raw : `${raw}/api`;
    };
    const normalizeNapcatConfig = (input = {}, current = {}) => ({
        enabled: input.enabled !== undefined ? input.enabled === true : current.enabled !== false,
        apiBase: normalizeNapcatApiBase(input.apiBase || current.apiBase),
        token: String(input.token || current.token || '').trim(),
        appId: String(input.appId || current.appId || '1112386029').trim(),
    });
    const requestNapcatGateway = async (endpoint, body = {}, timeoutMs = 45_000, configInput = null) => {
        const config = configInput || normalizeNapcatConfig({}, store.getNapcatConfig());
        if (!config.enabled)
            throw new Error('QQ 扫码服务尚未启用');
        if (!config.token)
            throw new Error('尚未配置 NapCat 网关 Token');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await fetch(`${config.apiBase}${endpoint}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    Authorization: `Bearer ${config.token}`,
                    token: config.token,
                },
                body: JSON.stringify(body),
                signal: controller.signal,
            });
            let payload = null;
            try {
                payload = await response.json();
            }
            catch {
                payload = null;
            }
            if (!response.ok) {
                const message = payload?.msg || payload?.message || payload?.Message || `NapCat HTTP ${response.status}`;
                const error = new Error(message);
                error.stage = payload?.stage || '';
                throw error;
            }
            if (payload && (payload.Success === false || payload.success === false || payload.ok === false || Number(payload.code) < 0)) {
                const error = new Error(payload.Message || payload.message || payload.msg || 'NapCat 请求失败');
                error.stage = payload?.stage || '';
                throw error;
            }
            const outer = payload?.data ?? payload?.Data ?? payload;
            return outer?.data ?? outer?.Data ?? outer;
        }
        catch (error) {
            if (error?.name === 'AbortError') {
                const timeout = new Error('NapCat gateway request timeout');
                timeout.stage = endpoint === '/FarmCode/GetCode' ? 'farm_code' : 'napcat_gateway';
                throw timeout;
            }
            if (error && !error.stage) {
                error.stage = endpoint === '/FarmCode/GetCode' ? 'farm_code' : 'napcat_gateway';
            }
            throw error;
        }
        finally {
            clearTimeout(timer);
        }
    };
    const enqueueNapcatCodeRefresh = (accountId, options = {}) => {
        cleanupNapcatCodeJobs();
        const id = String(accountId || '').trim();
        if (!id)
            throw new Error('缺少账号 ID');
        const account = findAccountByRef(getAccountList(), id);
        if (!account)
            throw new Error('账号不存在');
        if (String(account.platform || 'qq').toLowerCase() !== 'qq')
            throw new Error('只有 QQ 账号可以从 NapCat 更新 Code');
        const qq = String(account.qq || account.uin || '').trim();
        if (!/^\d{5,20}$/.test(qq))
            throw new Error('当前账号没有可用的 QQ 号，请重新扫码绑定');
        const autoReconnect = options.autoReconnect === true;
        const existingId = napcatCodeJobByAccount.get(id);
        const existingJob = existingId ? napcatCodeJobs.get(existingId) : null;
        if (existingJob && (existingJob.status === 'pending' || existingJob.status === 'running')) {
            if (autoReconnect) {
                existingJob.autoReconnect = true;
                existingJob.restartAfterRefresh = true;
            }
            return { job: existingJob, completion: existingJob.completion };
        }
        const job = {
            id: crypto.randomBytes(18).toString('hex'),
            accountId: id,
            qq,
            appId: String(options.appId || store.getNapcatConfig()?.appId || '1112386029'),
            status: 'pending',
            message: '任务已创建，正在等待 NapCat',
            error: '',
            errorStage: '',
            code: '',
            autoReconnect,
            restartAfterRefresh: autoReconnect || !!provider.isAccountWorkerActive?.(id),
            startedAt: Date.now(),
            finishedAt: 0,
        };
        napcatCodeJobs.set(job.id, job);
        napcatCodeJobByAccount.set(id, job.id);
        job.completion = napcatCodeQueue.enqueue(job, async (activeJob) => {
            const skipAutoReconnect = (message) => {
                activeJob.status = 'skipped';
                activeJob.message = message;
            };
            const shouldSkipAutomaticWork = () => {
                if (!activeJob.autoReconnect)
                    return false;
                if (!store.getQqRefreshConfig(id).enabled)
                    return true;
                if (provider.isAccountManuallyStopped?.(id))
                    return true;
                return !!provider.isAccountWorkerActive?.(id);
            };
            if (shouldSkipAutomaticWork()) {
                skipAutoReconnect('账号状态已变化，已取消自动重连');
                return;
            }
            const latestAccount = findAccountByRef(getAccountList(), id);
            if (!latestAccount)
                throw new Error('账号已删除');
            if (String(latestAccount.qq || latestAccount.uin || '').trim() !== qq)
                throw new Error('QQ 号已变化，请重新绑定后再重连');
            const napcatConfig = normalizeNapcatConfig({}, store.getNapcatConfig());
            activeJob.message = '正在检查 NapCat 登录状态';
            try {
                await requestNapcatGateway('/QQLogin/LoginAccount', { uin: qq, qq }, 180_000, napcatConfig);
            }
            catch (error) {
                if (!/不需要预热|直接获取\s*FarmCode/i.test(String(error?.message || '')))
                    throw error;
            }
            activeJob.message = '正在获取 QQ 农场 Code';
            const result = await requestNapcatGateway('/FarmCode/GetCode', {
                qq,
                appid: String(activeJob.appId || napcatConfig.appId || '1112386029'),
            }, 180_000, napcatConfig);
            const code = String(result?.token || result?.code || result?.Token || result?.Code || '').trim();
            if (!code) {
                const error = new Error(result?.message || 'NapCat 未返回农场 Code');
                error.stage = 'farm_code';
                throw error;
            }
            addOrUpdateAccount({
                id,
                code,
                platform: 'qq',
                loginType: 'napcat_open_auth',
                uin: qq,
                qq,
            });
            if (activeJob.restartAfterRefresh && !provider.isAccountManuallyStopped?.(id)) {
                if (activeJob.autoReconnect && shouldSkipAutomaticWork()) {
                    activeJob.message = 'Code 已更新，账号状态已变化，未自动重启';
                }
                else if (provider.isAccountWorkerActive?.(id)) {
                    if (!activeJob.autoReconnect && provider.restartAccount)
                        provider.restartAccount(id);
                }
                else if (provider.startAccount) {
                    provider.startAccount(id);
                }
            }
            if (provider.addAccountLog) {
                provider.addAccountLog('update', `QQ ${qq} Code 已自动更新`, id, latestAccount.name || '');
            }
            activeJob.code = code;
        });
        job.completion.then((finishedJob) => {
            if (finishedJob.status === 'failed') {
                adminLogger.error('napcat qq code job failed', {
                    accountId: id,
                    qq,
                    stage: finishedJob.errorStage || '',
                    error: finishedJob.error,
                });
            }
        });
        return { job, completion: job.completion };
    };
    provider.refreshQqCode = enqueueNapcatCodeRefresh;
    const fetchNapcatServiceStatus = async (config) => {
        if (!config.token)
            throw new Error('请填写网关 Token');
        if (!/^\d{6,20}$/.test(config.appId))
            throw new Error('农场 AppID 格式无效');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        try {
            const response = await fetch(`${config.apiBase}/service/status`, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${config.token}`,
                    token: config.token,
                    'x-api-token': config.token,
                },
                signal: controller.signal,
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || Number(payload?.code) !== 0) {
                throw new Error(payload?.message || payload?.error || `NapCat HTTP ${response.status}`);
            }
            return payload.data || {};
        }
        catch (error) {
            if (error?.name === 'AbortError')
                throw new Error('NapCat 网关连接超时');
            throw error;
        }
        finally {
            clearTimeout(timer);
        }
    };
    app.get('/api/admin/napcat-config', authRequired, adminRequired, (_req, res) => {
        try {
            res.json({ ok: true, data: normalizeNapcatConfig({}, store.getNapcatConfig()) });
        }
        catch (error) {
            res.status(500).json({ ok: false, error: error.message });
        }
    });
    app.post('/api/admin/napcat-config/test', authRequired, adminRequired, async (req, res) => {
        try {
            const config = normalizeNapcatConfig(req.body || {}, store.getNapcatConfig());
            const status = await fetchNapcatServiceStatus(config);
            res.json({ ok: true, data: status });
        }
        catch (error) {
            res.status(502).json({ ok: false, error: error.message });
        }
    });
    app.post('/api/admin/napcat-config', authRequired, adminRequired, async (req, res) => {
        try {
            const config = normalizeNapcatConfig(req.body || {}, store.getNapcatConfig());
            if (config.enabled)
                await fetchNapcatServiceStatus(config);
            const saved = store.setNapcatConfig(config);
            res.json({ ok: true, data: saved });
        }
        catch (error) {
            res.status(400).json({ ok: false, error: error.message });
        }
    });
    // 获取系统配置
    app.get('/api/admin/system-config', authRequired, adminRequired, (req, res) => {
        try {
            const savedConfig = store.getSystemConfig();
            const defaultConfig = getDefaultSystemConfig();
            const currentRuntime = getRuntimeConfig();
            res.json({
                ok: true,
                data: {
                    saved: savedConfig,
                    default: defaultConfig,
                    current: currentRuntime,
                },
            });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 保存系统配置
    app.post('/api/admin/system-config', authRequired, adminRequired, (req, res) => {
        try {
            const input = req.body || {};
            const existing = normalizeSavedSystemConfig(store.getSystemConfig() || getRuntimeConfig());
            const now = Date.now();
            const newConfig = {
                ...existing,
                serverUrl: input.serverUrl !== undefined ? String(input.serverUrl).trim() || existing.serverUrl : existing.serverUrl,
                clientVersion: input.clientVersion !== undefined ? String(input.clientVersion).trim() || existing.clientVersion : existing.clientVersion,
                wxClientVersion: input.wxClientVersion !== undefined ? String(input.wxClientVersion).trim() || existing.wxClientVersion : existing.wxClientVersion,
                platform: input.platform !== undefined ? String(input.platform).trim() || existing.platform : existing.platform,
                os: input.os !== undefined ? String(input.os).trim() || existing.os : existing.os,
            };
            newConfig.clientVersionUpdatedAt = newConfig.clientVersion !== existing.clientVersion
                || (input.clientVersion !== undefined && !existing.clientVersionUpdatedAt && newConfig.clientVersion !== '1.16.3.8_20261028')
                ? now : existing.clientVersionUpdatedAt;
            newConfig.wxClientVersionUpdatedAt = newConfig.wxClientVersion !== existing.wxClientVersion
                || (input.wxClientVersion !== undefined && !existing.wxClientVersionUpdatedAt && newConfig.wxClientVersion !== '1.16.3.8_20261028')
                ? now : existing.wxClientVersionUpdatedAt;
            const saved = store.setSystemConfig(newConfig);
            updateRuntimeConfig(saved);
            const current = getRuntimeConfig();
            res.json({ ok: true, data: {
                    saved,
                    current,
                    clientVersionChanged: saved.clientVersion !== existing.clientVersion || saved.wxClientVersion !== existing.wxClientVersion,
                    systemConfigChanged: true,
                    nextLoginOnly: true,
                } });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 重置系统配置为默认值
    app.post('/api/admin/system-config/reset', authRequired, adminRequired, (req, res) => {
        try {
            const defaultConfig = getDefaultSystemConfig();
            const existing = store.getSystemConfig() || getRuntimeConfig();
            const saved = store.setSystemConfig(defaultConfig);
            updateRuntimeConfig(defaultConfig);
            const current = getRuntimeConfig();
            res.json({ ok: true, data: {
                    saved,
                    current,
                    clientVersionChanged: saved.clientVersion !== existing.clientVersion || saved.wxClientVersion !== existing.wxClientVersion,
                    systemConfigChanged: true,
                    nextLoginOnly: true,
                } });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // ============ 全局微信配置 API（仅管理员） ============
    // 获取全局微信配置
    app.get('/api/admin/wx-config', authRequired, adminRequired, (req, res) => {
        try {
            const config = store.getGlobalWxConfig();
            res.json({ ok: true, data: config });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 保存全局微信配置
    app.post('/api/admin/wx-config', authRequired, adminRequired, (req, res) => {
        try {
            const config = req.body || {};
            const saved = store.setGlobalWxConfig(config);
            res.json({ ok: true, data: saved });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // ============ 卡密管理 API（仅管理员） ============
    // 代理卡密统计
    // - admin 可以查任何代理
    // - 代理用户只能查自己（防止代理间 IDOR）
    app.get('/api/agent/stats/:username', authRequired, async (req, res) => {
        try {
            const target = req.params.username;
            const me = req.currentUser;
            if (!me)
                return res.status(401).json({ ok: false, error: '未登录' });
            if (me.role !== 'admin' && me.username !== target) {
                return res.status(403).json({ ok: false, error: '无权限查看其他代理的统计' });
            }
            const stats = await userStore.getAgentCardStats(target);
            res.json({ ok: true, data: stats });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 获取所有卡密
    app.get('/api/admin/cards', authRequired, agentOrAdminRequired, async (req, res) => {
        try {
            const user = req.currentUser;
            const isAdmin = user && user.role === 'admin';
            const cards = await userStore.getAllCards(isAdmin ? '' : user?.username || '');
            res.json({ ok: true, data: cards });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 获取卡密价格配置
    app.get('/api/admin/card-prices', authRequired, (req, res) => {
        try {
            const fs = require('fs');
            const { getDataFile } = require('../config/runtime-paths');
            const file = getDataFile('card-price.json');
            if (!fs.existsSync(file)) {
                // 返回默认价格，前端可直接使用
                return res.json({
                    ok: true,
                    prices: [
                        { days: 1, price: 1, label: '天' },
                        { days: 3, price: 3 },
                        { days: 7, price: 5, label: '周' },
                        { days: 30, price: 10, label: '月' },
                        { days: 180, price: 30 },
                        { days: 365, price: 50 },
                        { days: -1, price: 100, label: '永久' },
                    ],
                    quotaPrice: 2,
                });
            }
            const cfg = readJsonFile(file, () => ({}));
            res.json({ ok: true, prices: cfg.prices || [], quotaPrice: cfg.quotaPrice || 2 });
        }
        catch (e) {
            res.json({ ok: true, prices: [], quotaPrice: 2 });
        }
    });
    // 保存卡密价格配置
    app.post('/api/admin/card-prices', authRequired, adminRequired, (req, res) => {
        try {
            const { prices, quotaPrice } = req.body || {};
            if (!Array.isArray(prices))
                return res.status(400).json({ ok: false, error: '数据格式错误' });
            const fs = require('fs');
            const { getDataFile } = require('../config/runtime-paths');
            const file = getDataFile('card-price.json');
            writeJsonFileAtomic(file, { prices, quotaPrice: Math.max(1, quotaPrice || 2) });
            res.json({ ok: true });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 创建卡密
    app.post('/api/admin/cards', authRequired, agentOrAdminRequired, async (req, res) => {
        try {
            const { description, days, count, type } = req.body || {};
            if (!description || days === undefined) {
                return res.status(400).json({ ok: false, error: '请提供描述和天数' });
            }
            const user = req.currentUser;
            const cardType = type === 'quota' ? 'quota' : 'time';
            const batchCount = count && Number.parseInt(count, 10) > 1 ? Number.parseInt(count, 10) : 1;
            // 代理检查创建额度（按金额扣）
            if (user && user.role === 'agent') {
                const fs = require('fs');
                const { getDataFile } = require('../config/runtime-paths');
                const priceFile = getDataFile('card-price.json');
                const defaultPrices = [{ days: 1, price: 1 }, { days: 3, price: 3 }, { days: 7, price: 5 }, { days: 30, price: 10 }, { days: 180, price: 30 }, { days: 365, price: 50 }, { days: -1, price: 100 }];
                const priceConfig = readJsonFile(priceFile, () => ({ prices: defaultPrices, quotaPrice: 2 }));
                const priceList = priceConfig.prices || defaultPrices;
                const unitPrice = cardType === 'quota'
                    ? (priceConfig.quotaPrice || 2)
                    : ((priceList.find(p => p.days === Number(days)) || {}).price || 1);
                const totalCost = unitPrice * batchCount;
                const dbUser = await userStore.getUserFromDB(user.username);
                if (!dbUser)
                    return res.status(403).json({ ok: false, error: '用户不存在' });
                const limit = dbUser.card_create_limit || 0;
                if (limit <= 0 || totalCost > limit)
                    return res.status(403).json({ ok: false, error: `余额不足（需要${totalCost}元，剩余${limit}元）` });
                // 扣减金额
                await userStore.deductCardCreateLimit(user.username, totalCost);
            }
            const creator = user?.username || '';
            // 批量创建
            if (batchCount > 1) {
                const cards = userStore.createCardsBatch(description, days, batchCount, cardType, creator);
                return res.json({ ok: true, data: cards, batch: true, count: cards.length });
            }
            const card = userStore.createCard(description, days, cardType, creator);
            res.json({ ok: true, data: card });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 批量删除卡密（必须放在 /:code 路由之前，避免被当作 code 参数）
    app.post('/api/admin/cards/batch-delete', authRequired, agentOrAdminRequired, (req, res) => {
        try {
            const { codes } = req.body || {};
            if (!Array.isArray(codes) || codes.length === 0) {
                return res.status(400).json({ ok: false, error: '请提供要删除的卡密列表' });
            }
            // 代理只能删自己造的卡密；admin 全权
            const currentUser = req.currentUser;
            const isAgent = currentUser && currentUser.role === 'agent';
            let toDelete = codes;
            if (isAgent) {
                const ownCodes = new Set((userStore.getAllCards(currentUser.username) || []).map((c) => c.code));
                toDelete = codes.filter((c) => ownCodes.has(c));
                if (toDelete.length === 0) {
                    return res.status(403).json({ ok: false, error: '无权删除非自己名下的卡密' });
                }
            }
            const result = userStore.deleteCardsBatch(toDelete);
            res.json(result);
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 更新卡密
    app.post('/api/admin/cards/:code', authRequired, agentOrAdminRequired, (req, res) => {
        try {
            const { code } = req.params;
            const updates = req.body || {};
            // 代理只能改自己造的卡密；admin 全权
            const currentUser = req.currentUser;
            const isAgent = currentUser && currentUser.role === 'agent';
            if (isAgent) {
                const card = (userStore.getAllCards(currentUser.username) || []).find((c) => c.code === code);
                if (!card) {
                    return res.status(403).json({ ok: false, error: '无权修改非自己名下的卡密' });
                }
            }
            const card = userStore.updateCard(code, updates);
            if (!card) {
                return res.status(404).json({ ok: false, error: '卡密不存在' });
            }
            res.json({ ok: true, data: card });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 删除卡密
    app.delete('/api/admin/cards/:code', authRequired, agentOrAdminRequired, (req, res) => {
        try {
            const { code } = req.params;
            // 代理只能删自己造的卡密；admin 全权
            const currentUser = req.currentUser;
            const isAgent = currentUser && currentUser.role === 'agent';
            if (isAgent) {
                const card = (userStore.getAllCards(currentUser.username) || []).find((c) => c.code === code);
                if (!card) {
                    return res.status(403).json({ ok: false, error: '无权删除非自己名下的卡密' });
                }
            }
            const ok = userStore.deleteCard(code);
            if (!ok) {
                return res.status(404).json({ ok: false, error: '卡密不存在' });
            }
            res.json({ ok: true });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // ============ 卡密领取功能 API ============
    // 获取卡密领取功能状态
    app.get('/api/card-claim/status', (req, res) => {
        try {
            const status = userStore.getCardClaimStatus();
            res.json({ ok: true, enabled: status.enabled });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 设置卡密领取功能状态（仅管理员）
    app.post('/api/admin/card-claim/status', authRequired, adminRequired, (req, res) => {
        try {
            const { enabled } = req.body;
            const status = userStore.setCardClaimStatus(enabled);
            res.json({ ok: true, enabled: status.enabled });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 用户领取卡密
    app.post('/api/card-claim/claim', (req, res) => {
        try {
            const ua = req.headers['user-agent'] || '';
            const username = req.body?.username || null;
            // 清理过期记录
            userStore.clearExpiredClaimRecords();
            const result = userStore.claimCardByUA(ua, username);
            if (!result.ok) {
                const response = { ok: false, error: result.error };
                if (result.remainingMs) {
                    response.remainingMs = result.remainingMs;
                }
                return res.status(400).json(response);
            }
            res.json({
                ok: true,
                cardCode: result.cardCode,
                days: result.days,
                description: result.description
            });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 获取卡密领取记录（仅管理员）
    app.get('/api/admin/card-claim/records', authRequired, adminRequired, (req, res) => {
        try {
            const records = userStore.getCardClaimRecords();
            res.json({ ok: true, data: records });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // ============ 用户管理 API（仅管理员） ============
    // 获取所有用户
    // admin 看全员；agent 只看自己 + 自己名下用户（handler 内用 agentFilter 过滤）
    app.get('/api/admin/users', authRequired, agentOrAdminRequired, async (req, res) => {
        try {
            const user = req.currentUser;
            const isAdmin = user && user.role === 'admin';
            const agentFilter = isAdmin ? '' : (user?.username || '');
            const users = await userStore.getAllUsers(agentFilter);
            res.json({ ok: true, data: users });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 获取所有用户（带密码，仅管理员）
    app.get('/api/admin/users-with-password', authRequired, adminRequired, async (req, res) => {
        try {
            const users = await userStore.getAllUsersWithPassword();
            res.json({ ok: true, data: users });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 更新用户
    // 兼容两种调用方式：
    //   1) 显式传 { enabled: true/false }：精确启用/封禁
    //   2) 不传 enabled：走 toggle 切换（保留旧行为）
    app.post('/api/admin/users/:username', authRequired, agentOwnerRequired, async (req, res) => {
        try {
            const { username } = req.params;
            const bodyEnabled = req.body && typeof req.body.enabled === 'boolean';
            const user = bodyEnabled
                ? await userStore.setUserEnabled(username, req.body.enabled)
                : await userStore.toggleUserStatus(username);
            if (!user) {
                return res.status(404).json({ ok: false, error: '用户不存在' });
            }
            if (user.ok === false) {
                return res.status(400).json(user);
            }
            res.json({ ok: true, data: user });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 编辑用户（管理员编辑用户信息）
    app.post('/api/admin/users/:username/edit', authRequired, agentOwnerRequired, async (req, res) => {
        try {
            const { username } = req.params;
            const body = req.body || {};
            const isAgent = req.currentUser && req.currentUser.role === 'agent';
            // 代理禁止改 role / cardCreateLimit（防越权提权、防改余额）；admin 全字段放行
            const edits = {
                newUsername: body.newUsername,
                password: body.password,
                accountLimit: body.accountLimit,
                expiresAt: body.expiresAt,
                isPermanent: body.isPermanent,
            };
            if (!isAgent) {
                edits.role = body.role;
                edits.cardCreateLimit = body.cardCreateLimit;
            }
            const result = await userStore.editUser(username, edits);
            if (!result.ok) {
                return res.status(400).json(result);
            }
            // 更新该用户所有会话中的信息
            for (const [token, user] of tokenUserMap.entries()) {
                if (user.username === username || (edits.newUsername && user.username === edits.newUsername)) {
                    user.username = result.user.username;
                    user.card = result.user.card;
                    user.accountLimit = result.user.accountLimit;
                    tokenUserMap.set(token, user);
                }
            }
            res.json({ ok: true, data: result.user });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 删除用户
    app.delete('/api/admin/users/:username', authRequired, agentOwnerRequired, async (req, res) => {
        try {
            const { username } = req.params;
            const currentUser = req.currentUser;
            // 不能删除自己
            if (currentUser && currentUser.username === username) {
                return res.status(400).json({ ok: false, error: '不能删除自己的账号' });
            }
            const result = await userStore.deleteUser(username);
            if (!result.ok) {
                return res.status(400).json(result);
            }
            // 强制下线该用户的所有会话
            for (const [token, user] of tokenUserMap.entries()) {
                if (user.username === username) {
                    tokens.delete(token);
                    tokenUserMap.delete(token);
                    if (io) {
                        for (const socket of io.sockets.sockets.values()) {
                            if (String(socket.data.adminToken || '') === String(token)) {
                                socket.disconnect(true);
                            }
                        }
                    }
                }
            }
            res.json({ ok: true });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 管理员为用户续费
    app.post('/api/admin/users/:username/renew', authRequired, agentOwnerRequired, async (req, res) => {
        try {
            const { username } = req.params;
            const { cardCode } = req.body || {};
            if (!cardCode) {
                return res.status(400).json({ ok: false, error: '请提供卡密' });
            }
            // 代理续费：只能用自己造的卡密；admin 全权
            const isAgent = req.currentUser && req.currentUser.role === 'agent';
            if (isAgent) {
                const card = (userStore.getAllCards(req.currentUser.username) || []).find((c) => c.code === cardCode);
                if (!card) {
                    return res.status(403).json({ ok: false, error: '无权使用非自己名下的卡密' });
                }
            }
            const result = await userStore.renewUser(username, cardCode);
            if (!result.ok) {
                return res.status(400).json(result);
            }
            // 更新该用户所有会话中的卡密信息
            for (const [token, user] of tokenUserMap.entries()) {
                if (user.username === username) {
                    user.card = result.card;
                    user.accountLimit = result.accountLimit;
                    tokenUserMap.set(token, user);
                }
            }
            res.json({ ok: true, data: { card: result.card, accountLimit: result.accountLimit, cardType: result.cardType } });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 获取当前登录用户信息
    app.get('/api/user/me', authRequired, async (req, res) => {
        try {
            const user = req.currentUser;
            if (!user) {
                return res.status(401).json({ ok: false, error: '未登录' });
            }
            let cardCreateLimit = 0;
            let cardCreated = 0;
            if (user.role === 'agent') {
                try {
                    const dbUser = await userStore.getUserFromDB(user.username);
                    if (dbUser) {
                        cardCreateLimit = dbUser.card_create_limit || 0;
                        cardCreated = dbUser.card_created || 0;
                    }
                }
                catch (_) { }
            }
            res.json({
                ok: true,
                data: {
                    username: user.username,
                    role: user.role,
                    card: user.card,
                    accountLimit: user.accountLimit || userStore.DEFAULT_ACCOUNT_LIMIT || 2,
                    cardCreateLimit,
                    cardCreated,
                }
            });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 保存用户微信登录配置（仅管理员可以保存全局配置）
    app.post('/api/user/wxlogin-config', authRequired, adminRequired, (req, res) => {
        try {
            const user = req.currentUser;
            if (!user) {
                return res.status(401).json({ ok: false, error: '未登录' });
            }
            const config = req.body || {};
            const saved = store.setGlobalWxConfig(config);
            res.json({ ok: true, config: saved });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // 获取用户微信登录配置（普通用户获取全局配置）
    app.get('/api/user/wxlogin-config', authRequired, (req, res) => {
        try {
            const user = req.currentUser;
            if (!user) {
                return res.status(401).json({ ok: false, error: '未登录' });
            }
            // 普通用户获取全局配置，管理员可以获取并修改全局配置
            const globalConfig = store.getGlobalWxConfig();
            res.json({ ok: true, config: globalConfig });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 账号管理
    app.get('/api/accounts', (req, res) => {
        try {
            const currentUser = req.currentUser;
            let data;
            if (currentUser) {
                // 管理员可以看到所有账号，普通用户只能看到自己的账号
                const allAccounts = provider.getAccounts();
                if (currentUser.role === 'admin') {
                    data = allAccounts;
                }
                else {
                    data = {
                        ...allAccounts,
                        accounts: allAccounts.accounts.filter(a => a.username === currentUser.username)
                    };
                }
            }
            else {
                // 未登录用户返回空列表
                data = { accounts: [], nextId: 1 };
            }
            res.json({ ok: true, data });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    app.post('/api/accounts/reorder', authRequired, (req, res) => {
        try {
            const user = req.currentUser;
            const accountIds = store.reorderAccounts(req.body?.accountIds, user.role === 'admin' ? null : (user.username || ''));
            res.json({ ok: true, data: { accountIds } });
        }
        catch (error) {
            res.status(error.statusCode || 500).json({ ok: false, error: error.message });
        }
    });
    // 管理账号：手动刷新当前用户可访问的全部微信 Code。
    app.post('/api/accounts/refresh-wx-codes', authRequired, async (req, res) => {
        try {
            const currentUser = req.currentUser;
            if (!provider || typeof provider.refreshAccountCode !== 'function') {
                return res.status(503).json({ ok: false, error: '微信 Code 刷新服务不可用' });
            }
            const allAccounts = provider.getAccounts();
            const list = Array.isArray(allAccounts && allAccounts.accounts) ? allAccounts.accounts : [];
            const isAdmin = currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin');
            const accessible = isAdmin ? list : list.filter(account => account.username === currentUser.username);
            const targets = accessible.filter(account => String(account && account.wxid || '').trim());
            const results = [];
            for (const account of targets) {
                try {
                    const result = await provider.refreshAccountCode(account.id);
                    results.push({
                        accountId: account.id,
                        name: account.name || account.nick || account.id,
                        ok: !!(result && result.ok),
                        error: result && result.ok ? '' : String(result && result.error || '刷新失败'),
                    });
                }
                catch (error) {
                    results.push({
                        accountId: account.id,
                        name: account.name || account.nick || account.id,
                        ok: false,
                        error: error.message || '刷新失败',
                    });
                }
            }
            const success = results.filter(item => item.ok).length;
            const failed = results.length - success;
            res.json({
                ok: failed === 0 && targets.length > 0,
                error: targets.length === 0 ? '没有可刷新的微信账号' : '',
                data: {
                    total: results.length,
                    success,
                    failed,
                    skipped: accessible.length - targets.length,
                    results,
                },
            });
        }
        catch (error) {
            res.status(500).json({ ok: false, error: error.message });
        }
    });
    // API: 更新账号备注（兼容旧接口）
    app.post('/api/account/remark', (req, res) => {
        try {
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            const rawRef = body.id || body.accountId || body.uin || req.headers['x-account-id'];
            const accountList = getAccountList();
            const target = findAccountByRef(accountList, rawRef);
            if (!target || !target.id) {
                return res.status(404).json({ ok: false, error: 'Account not found' });
            }
            const remark = String(body.remark !== undefined ? body.remark : body.name || '').trim();
            if (!remark) {
                return res.status(400).json({ ok: false, error: 'Missing remark' });
            }
            const accountId = String(target.id);
            const data = addOrUpdateAccount({ id: accountId, name: remark });
            if (provider && typeof provider.setRuntimeAccountName === 'function') {
                provider.setRuntimeAccountName(accountId, remark);
            }
            if (provider && provider.addAccountLog) {
                provider.addAccountLog('update', `更新账号备注: ${remark}`, accountId, remark);
            }
            res.json({ ok: true, data });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    app.post('/api/accounts', async (req, res) => {
        try {
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            const currentUser = req.currentUser;
            const isUpdate = !!body.id;
            // 腾讯扫码接口的负数响应码不是登录凭证，禁止误保存后再触发 WebSocket 400。
            if (body.code !== undefined && /^-\d+$/.test(String(body.code).trim())) {
                return res.status(400).json({ ok: false, error: '无效的登录 Code：腾讯接口错误码不能作为账号凭证' });
            }
            // 检查权限：普通用户只能更新自己的账号
            if (isUpdate && currentUser && currentUser.role !== 'admin') {
                if (!checkAccountAccess(req, resolveAccId(body.id))) {
                    return res.status(403).json({ ok: false, error: '无权访问此账号' });
                }
            }
            // 新增账号：对非 admin 用户做封禁 / 过期 / 额度校验，并用 per-user 锁避免并发绕过
            if (!isUpdate && currentUser && currentUser.role !== 'admin') {
                const username = currentUser.username;
                return await withKeyLock(`addAccount:${username}`, async () => {
                    const dbUser = await userStore.getUserFromDB(username);
                    if (!dbUser) {
                        return res.status(403).json({ ok: false, error: '用户不存在' });
                    }
                    // 1) 检查封禁
                    if (dbUser.ban_end_at && dbUser.ban_end_at > Date.now()) {
                        return res.status(403).json({ ok: false, error: '账号已被封禁，无法添加账号' });
                    }
                    // 2) 检查过期：用 card.expiresAt（实际写入的字段）
                    //    - 永久卡：card.days === -1 或 card.expiresAt === null/undefined → 跳过
                    //    - 时间卡：card.expiresAt > 0 且已过期 → 拒绝
                    const card = dbUser.card || {};
                    const isPermanent = card.days === -1 || card.expiresAt === null || card.expiresAt === undefined;
                    if (!isPermanent && card.expiresAt > 0 && card.expiresAt < Date.now()) {
                        return res.status(403).json({ ok: false, error: '账号已到期，无法添加账号' });
                    }
                    // 3) 检查额度（账号数量上限）
                    const currentCount = getAccountList(username).length;
                    const accountLimit = dbUser.account_limit || dbUser.accountLimit || userStore.DEFAULT_ACCOUNT_LIMIT || 2;
                    if (currentCount >= accountLimit) {
                        return res.status(403).json({
                            ok: false,
                            error: `账号数量已达上限（${accountLimit}个），请购买额度卡密增加额度`
                        });
                    }
                    // 校验通过 → 执行新增
                    const payload = { ...body, username };
                    const data = addOrUpdateAccount(payload);
                    if (provider.addAccountLog) {
                        const accountId = String((data.accounts[data.accounts.length - 1] || {}).id || '');
                        const accountName = payload.name || '';
                        provider.addAccountLog('add', `添加账号: ${accountName || accountId}`, accountId, accountName);
                    }
                    // 新增账号自动启动（保留原 /api/accounts 路由的非 admin 行为）
                    const newAcc = data.accounts[data.accounts.length - 1];
                    if (newAcc && provider.startAccount) {
                        try {
                            provider.startAccount(newAcc.id);
                        }
                        catch (_) { }
                    }
                    return res.json({ ok: true, data });
                });
            }
            const resolvedUpdateId = isUpdate ? resolveAccId(body.id) : '';
            const payload = isUpdate ? { ...body, id: resolvedUpdateId || String(body.id) } : body;
            // 如果是新增账号，自动关联当前用户
            if (!isUpdate && currentUser) {
                payload.username = currentUser.username;
            }
            const data = addOrUpdateAccount(payload);
            if (provider.addAccountLog) {
                const accountId = isUpdate ? String(payload.id) : String((data.accounts[data.accounts.length - 1] || {}).id || '');
                const accountName = payload.name || '';
                provider.addAccountLog(isUpdate ? 'update' : 'add', isUpdate ? `更新账号: ${accountName || accountId}` : `添加账号: ${accountName || accountId}`, accountId, accountName);
            }
            // 如果是新增，自动启动
            if (!isUpdate) {
                const newAcc = data.accounts[data.accounts.length - 1];
                if (newAcc)
                    provider.startAccount(newAcc.id);
            }
            else if (provider.restartAccount) {
                // 编辑保存后始终重启当前账号；已停止账号会由 restartAccount 启动。
                provider.restartAccount(payload.id);
            }
            res.json({ ok: true, data });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    app.delete('/api/accounts/:id', (req, res) => {
        try {
            const resolvedId = resolveAccId(req.params.id) || String(req.params.id || '');
            // 检查权限
            if (!checkAccountAccess(req, resolvedId)) {
                return res.status(403).json({ ok: false, error: '无权访问此账号' });
            }
            const before = provider.getAccounts();
            const target = findAccountByRef(before.accounts || [], req.params.id);
            provider.stopAccount(resolvedId);
            const data = deleteAccount(resolvedId);
            if (provider.addAccountLog) {
                provider.addAccountLog('delete', `删除账号: ${(target && target.name) || req.params.id}`, resolvedId, target ? target.name : '');
            }
            res.json({ ok: true, data });
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 账号日志
    app.get('/api/account-logs', (req, res) => {
        try {
            const limit = Number.parseInt(req.query.limit) || 100;
            const currentUser = req.currentUser;
            let list = provider.getAccountLogs ? provider.getAccountLogs(limit) : [];
            if (!Array.isArray(list))
                list = [];
            // 所有用户（包括管理员）只能看到自己账号的操作日志
            if (currentUser) {
                const accessibleIds = getAccessibleAccountIds(req);
                list = list.filter(log => {
                    const logAccountId = log.accountId || log.id;
                    return accessibleIds.includes(logAccountId);
                });
            }
            // 与当前 web 前端保持一致：直接返回数组
            res.json(list);
        }
        catch (e) {
            res.status(500).json({ ok: false, error: e.message });
        }
    });
    // API: 日志
    app.get('/api/logs', (req, res) => {
        const queryAccountIdRaw = (req.query.accountId || '').toString().trim();
        const id = queryAccountIdRaw ? (queryAccountIdRaw === 'all' ? '' : resolveAccId(queryAccountIdRaw)) : getAccId(req);
        const currentUser = req.currentUser;
        // 必须登录才能查看日志
        if (!currentUser) {
            return res.status(401).json({ ok: false, error: '未登录' });
        }
        // 如果指定了账号ID，检查权限
        if (id && !checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        // 如果没有指定账号ID，获取当前用户可访问的所有账号的日志
        if (!id) {
            // 所有用户（包括管理员）只能获取自己可访问账号的日志
            const accessibleIds = getAccessibleAccountIds(req);
            const allLogs = [];
            const options = {
                limit: Number.parseInt(req.query.limit) || 100,
                tag: req.query.tag || '',
                module: req.query.module || '',
                event: req.query.event || '',
                keyword: req.query.keyword || '',
                isWarn: req.query.isWarn,
                timeFrom: req.query.timeFrom || '',
                timeTo: req.query.timeTo || '',
            };
            // 获取每个可访问账号的日志
            for (const accId of accessibleIds) {
                const logs = provider.getLogs(accId, options);
                if (Array.isArray(logs)) {
                    allLogs.push(...logs);
                }
            }
            // 按时间排序并限制数量
            allLogs.sort((a, b) => (b.time || 0) - (a.time || 0));
            const limitedLogs = allLogs.slice(0, options.limit);
            return res.json({ ok: true, data: limitedLogs });
        }
        // 指定了账号ID且通过权限检查，返回该账号的日志
        const options = {
            limit: Number.parseInt(req.query.limit) || 100,
            tag: req.query.tag || '',
            module: req.query.module || '',
            event: req.query.event || '',
            keyword: req.query.keyword || '',
            isWarn: req.query.isWarn,
            timeFrom: req.query.timeFrom || '',
            timeTo: req.query.timeTo || '',
        };
        const list = provider.getLogs(id, options);
        res.json({ ok: true, data: list });
    });
    // API: 清空当前账号运行日志
    app.delete('/api/logs', (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        // 检查权限
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        try {
            const moduleName = String(req.query.module || '');
            if (moduleName && moduleName !== 'ranch')
                return res.status(400).json({ ok: false, error: '不支持的日志范围' });
            const data = provider.clearLogs(id, { module: moduleName });
            if (io && provider && typeof provider.getLogs === 'function') {
                const accountLogs = provider.getLogs(id, { limit: 5000 });
                io.to(`account:${id}`).emit('logs:snapshot', {
                    accountId: id,
                    logs: Array.isArray(accountLogs) ? accountLogs : [],
                });
                const allLogs = provider.getLogs('', { limit: 5000 });
                io.to('account:all').emit('logs:snapshot', {
                    accountId: 'all',
                    logs: Array.isArray(allLogs) ? allLogs : [],
                });
            }
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // ============ YYB Go 登录代理 API ============
    // 浏览器只访问本服务，由这里适配内置 yyb-go 的扫码与小程序取码接口。
    // ============ NapCat QQ 扫码获取农场 Code API ============
    // NapCat Token 只在服务端读取，浏览器不会接触到该凭证。
    app.post('/api/napcat/qq', authRequired, async (req, res) => {
        const { action, ...params } = req.body || {};
        const supportedActions = new Set([
            'start', 'status', 'refresh', 'close', 'accounts', 'code', 'renewCode',
            'renewCodeStart', 'renewCodeStatus',
        ]);
        if (!supportedActions.has(action)) {
            return res.status(400).json({ ok: false, error: '无效的 NapCat QQ 操作' });
        }
        const napcatConfig = normalizeNapcatConfig({}, store.getNapcatConfig());
        if (!napcatConfig.enabled) {
            return res.status(503).json({ ok: false, error: 'QQ 扫码服务尚未启用' });
        }
        const baseUrl = napcatConfig.apiBase;
        const napcatToken = napcatConfig.token;
        if (!napcatToken) {
            return res.status(503).json({
                ok: false,
                error: '尚未配置网关 Token，请到“设置 → QQ 扫码”填写并保存',
            });
        }
        const requestNapCat = (endpoint, body = {}, timeoutMs = 45_000) => requestNapcatGateway(endpoint, body, timeoutMs, napcatConfig);
        try {
            let data;
            if (action === 'renewCodeStatus') {
                cleanupNapcatCodeJobs();
                const accountId = resolveAccId(params.accountId);
                if (!accountId)
                    return res.status(400).json({ ok: false, error: '缺少账号 ID' });
                if (!checkAccountAccess(req, accountId)) {
                    return res.status(403).json({ ok: false, error: '无权访问此账号' });
                }
                const requestedJobId = String(params.jobId || '').trim();
                const jobId = requestedJobId || napcatCodeJobByAccount.get(accountId) || '';
                const job = jobId ? napcatCodeJobs.get(jobId) : null;
                if (job && job.accountId !== accountId) {
                    return res.status(403).json({ ok: false, error: '无权访问此更新任务' });
                }
                data = napcatCodeJobPublic(job);
            }
            else if (action === 'renewCodeStart') {
                cleanupNapcatCodeJobs();
                const accountId = resolveAccId(params.accountId);
                if (!accountId)
                    return res.status(400).json({ ok: false, error: '缺少账号 ID' });
                if (!checkAccountAccess(req, accountId)) {
                    return res.status(403).json({ ok: false, error: '无权访问此账号' });
                }
                const account = findAccountByRef(getAccountList(), accountId);
                if (!account)
                    return res.status(404).json({ ok: false, error: '账号不存在' });
                if (String(account.platform || 'qq').toLowerCase() !== 'qq') {
                    return res.status(400).json({ ok: false, error: '只有 QQ 账号可以从 NapCat 更新 Code' });
                }
                const qq = String(account.qq || account.uin || '').trim();
                if (!/^\d{5,20}$/.test(qq)) {
                    return res.status(400).json({ ok: false, error: '当前账号没有可用的 QQ 号，请重新扫码绑定' });
                }
                const { job } = enqueueNapcatCodeRefresh(accountId, { appId: params.appid });
                data = napcatCodeJobPublic(job);
            }
            else if (action === 'start') {
                data = await requestNapCat('/QQLogin/CreateQRLoginSession', params.targetUin ? { targetUin: String(params.targetUin) } : {});
            }
            else if (action === 'status') {
                if (!params.sessionId)
                    return res.status(400).json({ ok: false, error: '缺少 sessionId' });
                data = await requestNapCat('/QQLogin/GetQRLoginSession', { sessionId: String(params.sessionId) });
            }
            else if (action === 'refresh') {
                if (!params.sessionId)
                    return res.status(400).json({ ok: false, error: '缺少 sessionId' });
                data = await requestNapCat('/QQLogin/RefreshQRLoginSession', { sessionId: String(params.sessionId) });
            }
            else if (action === 'close') {
                if (!params.sessionId)
                    return res.status(400).json({ ok: false, error: '缺少 sessionId' });
                data = await requestNapCat('/QQLogin/CloseQRLoginSession', { sessionId: String(params.sessionId) });
            }
            else if (action === 'accounts') {
                data = await requestNapCat('/QQLogin/GetQuickLoginListNew');
            }
            else if (action === 'code') {
                const qq = String(params.qq || params.uin || '').trim();
                if (!qq)
                    return res.status(400).json({ ok: false, error: '缺少 QQ 号' });
                if (!params.sessionId)
                    return res.status(400).json({ ok: false, error: '缺少已完成的扫码会话' });
                data = await requestNapCat('/FarmCode/GetCode', {
                    qq,
                    appid: String(params.appid || napcatConfig.appId || '1112386029'),
                    sessionId: String(params.sessionId || ''),
                });
            }
            else if (action === 'renewCode') {
                const accountId = resolveAccId(params.accountId);
                if (!accountId)
                    return res.status(400).json({ ok: false, error: '缺少账号 ID' });
                if (!checkAccountAccess(req, accountId)) {
                    return res.status(403).json({ ok: false, error: '无权访问此账号' });
                }
                const account = findAccountByRef(getAccountList(), accountId);
                if (!account)
                    return res.status(404).json({ ok: false, error: '账号不存在' });
                if (String(account.platform || 'qq').toLowerCase() !== 'qq') {
                    return res.status(400).json({ ok: false, error: '只有 QQ 账号可以从 NapCat 更新 Code' });
                }
                const qq = String(account.qq || account.uin || '').trim();
                if (!/^\d{5,20}$/.test(qq)) {
                    return res.status(400).json({ ok: false, error: '当前账号没有可用的 QQ 号，请重新扫码绑定' });
                }
                const { completion } = enqueueNapcatCodeRefresh(accountId, { appId: params.appid });
                const finishedJob = await completion;
                if (finishedJob.status !== 'success') {
                    throw new Error(finishedJob.error || finishedJob.message || 'QQ Code 更新失败');
                }
                data = { token: finishedJob.code, code: finishedJob.code };
            }
            const normalized = (data && typeof data === 'object') ? { ...data } : data;
            if (normalized && typeof normalized === 'object') {
                normalized.sessionId = normalized.sessionId || normalized.session_id || normalized.SessionId || '';
                normalized.status = normalized.status || normalized.Status || '';
                normalized.image = normalized.image || normalized.qrcodeImage || normalized.QrBase64 || '';
                normalized.qrcodeurl = normalized.qrcodeurl || normalized.qrcodeUrl || normalized.qrcode || normalized.Qrcode || normalized.QrCode || normalized.image || '';
                normalized.uin = normalized.uin || normalized.qq || normalized.Uin || normalized.QQ || '';
                normalized.nickname = normalized.nickname || normalized.nickName || normalized.Nickname || normalized.NickName || normalized.profile?.nickname || normalized.profile?.nickName || '';
                normalized.token = normalized.token || normalized.code || normalized.Token || normalized.Code || '';
            }
            return res.json({ ok: true, data: normalized });
        }
        catch (error) {
            adminLogger.error('napcat qq proxy error', { action, error: error.message });
            return res.status(502).json({ ok: false, error: `NapCat 请求失败: ${error.message}` });
        }
    });
    app.post('/api/proxy', async (req, res) => {
        const { action, ...params } = req.body || {};
        if (!action) {
            return res.status(400).json({ code: -1, msg: '缺少 action 参数' });
        }
        const apiUrl = (req.headers['x-proxy-api-url'] || process.env.WX_PROXY_API_URL || 'http://127.0.0.1:8000').trim();
        if (!apiUrl) {
            return res.status(400).json({
                code: -1,
                msg: '未配置 YYB Go 服务地址。请启动 yyb-go 或设置 WX_PROXY_API_URL。',
            });
        }
        const appId = req.headers['x-proxy-app-id'] || process.env.WX_PROXY_APP_ID || 'wx5306c5978fdb76e4';
        try {
            const baseUrl = apiUrl.replace(/\/+$/, '');
            let result;
            const unwrap = (payload) => {
                if (payload && typeof payload === 'object' && Object.prototype.hasOwnProperty.call(payload, 'code')) {
                    if (payload.code !== 0)
                        throw new Error(payload.msg || `YYB Go 错误 (${payload.code})`);
                    return payload.data;
                }
                return payload;
            };
            const fetchJSON = async (url, options = {}) => {
                const resp = await fetch(url, options);
                const payload = await resp.json();
                if (!resp.ok)
                    throw new Error(payload.msg || payload.detail || `YYB Go HTTP ${resp.status}`);
                return unwrap(payload);
            };
            if (action === 'getqr') {
                const data = await fetchJSON(`${baseUrl}/qr?as_base64=true`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                });
                result = {
                    Success: true,
                    Data: {
                        Uuid: data.session_id || '',
                        QrBase64: data.image_base64 || '',
                    },
                };
            }
            else if (action === 'checkqr') {
                const uuid = params.uuid || '';
                if (!uuid) {
                    return res.json({ Success: true, Data: { status: 0 } });
                }
                const data = await fetchJSON(`${baseUrl}/qr/${encodeURIComponent(uuid)}/poll`, {
                    method: 'GET',
                    headers: { 'Content-Type': 'application/json' },
                });
                let status = 0;
                let wxCode = '';
                if (data.status === 'scanned') {
                    status = 1;
                }
                else if (data.status === 'authorized') {
                    const account = await fetchJSON(`${baseUrl}/qr/${encodeURIComponent(uuid)}/confirm`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                    });
                    status = 2;
                    wxCode = account.openid || String(account.id || '');
                    result = {
                        Success: true,
                        Data: { status, wxCode, account, nickname: account.nickname || '' },
                    };
                }
                else if (data.status === 'confirmed') {
                    status = 2;
                }
                else if (['expired', 'cancelled', 'unknown'].includes(data.status)) {
                    status = -2;
                }
                if (!result)
                    result = { Success: true, Data: { status, wxCode } };
            }
            else if (action === 'jslogin') {
                const ref = params.accountName || params.wxCode || params.wx_code || '';
                if (!ref)
                    return res.json({ Success: false, Message: '缺少 YYB 账号引用' });
                const data = await fetchJSON(`${baseUrl}/wxapp/getCode`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ref, app_id: appId }),
                });
                const code = data?.result?.code || data?.result?.Code || '';
                result = { Success: !!code, Data: { code }, Message: code ? '' : 'YYB Go 未返回小程序 Code' };
            }
            else {
                return res.status(400).json({ Success: false, Message: `未知 action: ${action}` });
            }
            adminLogger.info('proxy request', { action, apiUrl });
            res.json(result);
        }
        catch (error) {
            adminLogger.error('proxy error', { error: error.message, action });
            res.status(500).json({
                code: -1,
                msg: `代理请求失败: ${error.message}`,
            });
        }
    });
    function getAuthorizedAccountId(req, res) {
        const id = getAccId(req);
        if (!id) {
            res.status(400).json({ ok: false, error: 'Missing x-account-id' });
            return '';
        }
        if (!checkAccountAccess(req, id)) {
            res.status(403).json({ ok: false, error: '无权访问此账号' });
            return '';
        }
        return id;
    }
    require('./admin-ranch-routes').registerRanchRoutes(app, { authRequired, provider, getAccId, checkAccountAccess, handleApiError });
    registerActivityRoutes(app, { authRequired, adminRequired, provider, getAuthorizedAccountId, handleApiError });
    app.get('*', (req, res) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/game-config')) {
            return res.status(404).json({ ok: false, error: 'Not Found' });
        }
        if (fs.existsSync(webDist)) {
            res.sendFile(path.join(webDist, 'index.html'));
        }
        else {
            res.status(404).send('web build not found. Please build the web project.');
        }
    });
    const applySocketSubscription = (socket, accountRef = '') => {
        const incoming = String(accountRef || '').trim();
        const resolved = incoming && incoming !== 'all' ? resolveAccId(incoming) : '';
        // 获取当前用户信息
        const token = socket.data.adminToken;
        const currentUser = token ? tokenUserMap.get(token) : null;
        // 检查权限：如果指定了账号ID，检查用户是否有权访问
        if (resolved && currentUser) {
            // 管理员可以访问所有账号
            if (currentUser.role !== 'admin') {
                const accounts = getAccountList();
                const account = accounts.find(a => a.id === resolved);
                if (!account || account.username !== currentUser.username) {
                    // 无权访问，拒绝订阅
                    socket.emit('subscribed', { accountId: 'all', error: '无权访问此账号' });
                    // 只订阅all频道（空数据）
                    for (const room of socket.rooms) {
                        if (room.startsWith('account:'))
                            socket.leave(room);
                    }
                    socket.join('account:all');
                    socket.data.accountId = '';
                    return;
                }
            }
        }
        for (const room of socket.rooms) {
            if (room.startsWith('account:'))
                socket.leave(room);
        }
        if (resolved) {
            socket.join(`account:${resolved}`);
            socket.data.accountId = resolved;
        }
        else {
            socket.join('account:all');
            socket.data.accountId = '';
        }
        socket.emit('subscribed', { accountId: socket.data.accountId || 'all' });
        try {
            const targetId = socket.data.accountId || '';
            const user = socket.data.user;
            if (targetId && provider && typeof provider.getStatus === 'function') {
                const currentStatus = provider.getStatus(targetId);
                socket.emit('status:update', { accountId: targetId, status: currentStatus });
            }
            if (provider && typeof provider.getLogs === 'function') {
                let currentLogs = provider.getLogs(targetId, { limit: 5000 });
                if (!Array.isArray(currentLogs))
                    currentLogs = [];
                // 过滤日志：只返回用户有权限访问的账号的日志
                if (user) {
                    const accessibleIds = getAccessibleAccountIdsForUser(user);
                    currentLogs = currentLogs.filter(log => {
                        const logAccountId = log.accountId || log.id;
                        // 如果没有账号ID，只返回给用户自己的日志（系统日志）
                        if (!logAccountId)
                            return true;
                        return accessibleIds.includes(logAccountId);
                    });
                }
                socket.emit('logs:snapshot', {
                    accountId: targetId || 'all',
                    logs: currentLogs,
                });
            }
            if (provider && typeof provider.getAccountLogs === 'function') {
                let currentAccountLogs = provider.getAccountLogs(5000);
                if (!Array.isArray(currentAccountLogs))
                    currentAccountLogs = [];
                // 过滤账号操作日志：只返回用户有权限访问的账号的日志
                if (user) {
                    const accessibleIds = getAccessibleAccountIdsForUser(user);
                    currentAccountLogs = currentAccountLogs.filter(log => {
                        const logAccountId = log.accountId || log.id;
                        return accessibleIds.includes(logAccountId);
                    });
                }
                socket.emit('account-logs:snapshot', {
                    logs: currentAccountLogs,
                });
            }
        }
        catch {
            // ignore snapshot push errors
        }
    };
    const port = CONFIG.adminPort || 3007;
    server = app.listen(port, '0.0.0.0', () => {
        adminLogger.info('admin panel started', { url: `http://localhost:${port}`, port });
    });
    io = new SocketIOServer(server, {
        path: '/socket.io',
        cors: {
            origin: '*',
            methods: ['GET', 'POST'],
            allowedHeaders: ['x-admin-token', 'x-account-id'],
        },
    });
    io.use((socket, next) => {
        const authToken = socket.handshake.auth && socket.handshake.auth.token
            ? String(socket.handshake.auth.token)
            : '';
        const headerToken = socket.handshake.headers && socket.handshake.headers['x-admin-token']
            ? String(socket.handshake.headers['x-admin-token'])
            : '';
        const token = authToken || headerToken;
        if (!token || !tokens.has(token)) {
            return next(new Error('Unauthorized'));
        }
        socket.data.adminToken = token;
        // 存储用户信息到socket
        socket.data.user = tokenUserMap.get(token);
        return next();
    });
    io.on('connection', (socket) => {
        const initialAccountRef = (socket.handshake.auth && socket.handshake.auth.accountId)
            || (socket.handshake.query && socket.handshake.query.accountId)
            || '';
        applySocketSubscription(socket, initialAccountRef);
        socket.emit('ready', { ok: true, ts: Date.now() });
        socket.on('subscribe', (payload) => {
            const body = (payload && typeof payload === 'object') ? payload : {};
            applySocketSubscription(socket, body.accountId || '');
        });
    });
}
module.exports = {
    startAdminServer,
    emitRealtimeStatus,
    emitRealtimeLog,
    emitRealtimeAccountLog,
};
