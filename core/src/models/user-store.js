/**
 * 用户系统（纯 JSON 文件存储）
 *
 * - users.json              管理员/普通用户
 * - cards.json              卡密（时间卡 / 额度卡）
 * - login-attempts.json     登录尝试与限流
 * - card-claim.json         卡密领取记录与开关
 *
 * 密码哈希：pbkdf2-sha512，100000 轮，64 字节 key。
 * 旧 sha256 哈希在登录成功后自动升级到新算法。
 *
 * 历史上本模块曾依赖 MySQL（admin_users / admin_cards 表），
 * 现已彻底去除数据库，所有数据本地 JSON 持久化。
 */

const crypto = require('crypto');
const { getDataFile, ensureDataDir } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('../services/json-db');

const USERS_FILE = getDataFile('users.json');
const CARDS_FILE = getDataFile('cards.json');
const LOGIN_ATTEMPTS_FILE = getDataFile('login-attempts.json');
const CARD_CLAIM_FILE = getDataFile('card-claim.json');

const DEFAULT_ACCOUNT_LIMIT = 1;

function normalizeAccountLimit(input) {
    const value = Number.parseInt(input, 10);
    return Number.isFinite(value) && value >= 0 ? value : DEFAULT_ACCOUNT_LIMIT;
}

let cardClaimEnabled = false;
let cardClaimRecords = [];

// ============ 安全参数 ============

const SALT_LENGTH = 32;
const ITERATIONS = 100000;
const KEY_LENGTH = 64;
const DIGEST = 'sha512';

const MAX_LOGIN_ATTEMPTS = 5; // 连续登录失败 5 次后锁定
const LOCKOUT_DURATION = 15 * 60 * 1000; // 锁定 15 分钟
const RATE_LIMIT_WINDOW = 60 * 1000; // 同 IP 1 分钟窗口
const MAX_ATTEMPTS_PER_IP = 10; // 窗口内最多 10 次请求

let loginAttempts = {};

// ============ 登录限流 / 锁定 ============

function loadLoginAttempts() {
    try {
        ensureDataDir();
        loginAttempts = readJsonFile(LOGIN_ATTEMPTS_FILE, () => ({})) || {};
    } catch {
        loginAttempts = {};
    }
}

function saveLoginAttempts() {
    try {
        ensureDataDir();
        writeJsonFileAtomic(LOGIN_ATTEMPTS_FILE, loginAttempts);
    } catch (e) {
        console.error('保存登录尝试记录失败:', e.message);
    }
}

function cleanExpiredAttempts() {
    const now = Date.now();
    let dirty = false;

    for (const key of Object.keys(loginAttempts)) {
        const entry = loginAttempts[key];
        if (entry.lockedUntil && entry.lockedUntil < now) {
            delete loginAttempts[key];
            dirty = true;
        } else if (entry.windowStart && now - entry.windowStart > RATE_LIMIT_WINDOW) {
            delete loginAttempts[key];
            dirty = true;
        }
    }

    if (dirty) saveLoginAttempts();
}

function checkRateLimit(ip) {
    cleanExpiredAttempts();
    const key = `ip:${ip}`;
    const now = Date.now();

    if (!loginAttempts[key]) {
        loginAttempts[key] = { count: 1, windowStart: now };
        saveLoginAttempts();
        return { allowed: true };
    }

    const entry = loginAttempts[key];
    if (now - entry.windowStart > RATE_LIMIT_WINDOW) {
        loginAttempts[key] = { count: 1, windowStart: now };
        saveLoginAttempts();
        return { allowed: true };
    }

    if (entry.count >= MAX_ATTEMPTS_PER_IP) {
        const remainingMs = RATE_LIMIT_WINDOW - (now - entry.windowStart);
        return {
            allowed: false,
            remainingMs,
            message: `请求过于频繁，请 ${Math.ceil(remainingMs / 1000)} 秒后重试`,
        };
    }

    entry.count++;
    saveLoginAttempts();
    return { allowed: true };
}

function checkAccountLockout(username) {
    cleanExpiredAttempts();
    const key = `user:${username}`;
    const now = Date.now();

    if (loginAttempts[key] && loginAttempts[key].lockedUntil) {
        if (loginAttempts[key].lockedUntil > now) {
            const remainingMs = loginAttempts[key].lockedUntil - now;
            return {
                locked: true,
                remainingMs,
                message: `账户已被锁定，请 ${Math.ceil(remainingMs / 60000)} 分钟后重试`,
            };
        }
        delete loginAttempts[key];
        saveLoginAttempts();
    }

    return { locked: false };
}

function recordFailedAttempt(username) {
    const key = `user:${username}`;
    const now = Date.now();

    if (!loginAttempts[key]) {
        loginAttempts[key] = { count: 1, firstAttempt: now };
    } else {
        loginAttempts[key].count++;
        loginAttempts[key].lastAttempt = now;
    }

    if (loginAttempts[key].count >= MAX_LOGIN_ATTEMPTS) {
        loginAttempts[key].lockedUntil = now + LOCKOUT_DURATION;
        saveLoginAttempts();
        return {
            locked: true,
            message: `登录失败次数过多，账户已被锁定 ${LOCKOUT_DURATION / 60000} 分钟`,
        };
    }

    saveLoginAttempts();
    return {
        locked: false,
        remainingAttempts: MAX_LOGIN_ATTEMPTS - loginAttempts[key].count,
    };
}

function clearFailedAttempts(username) {
    const key = `user:${username}`;
    if (loginAttempts[key]) {
        delete loginAttempts[key];
        saveLoginAttempts();
    }
}

// ============ 密码（明文存储）============
//
// 出于使用便利性，密码以**明文**形式存放在 data/users.json 中。
// 如果存量数据里存在旧的 pbkdf2 哈希或 sha256 哈希，verifyPassword 仍能识别；登录成功后会被自动改写为明文。

function validatePasswordStrength(password) {
    const errors = [];
    const value = String(password ?? '');
    if (value.length < 6) errors.push('密码至少需要6位');
    if (value.length > 128) errors.push('密码长度不能超过128位');

    const characterClasses = [/[a-z]/i, /\d/, /[^a-z\d]/i].filter(pattern => pattern.test(value)).length;
    if (value.length >= 6 && characterClasses < 2) {
        errors.push('密码至少需要包含两类字符（字母、数字或符号）');
    }

    // 仍然拒绝极弱密码（黑名单）
    const weakPasswords = ['password', '123456', 'qwerty', 'abc123', '111111', '000000'];
    if (weakPasswords.includes(value.toLowerCase())) {
        errors.push('密码过于简单，请使用更复杂的密码');
    }

    return { valid: errors.length === 0, errors };
}

function hashPassword(password) {
    // 明文存储：直接返回原密码
    const salt = crypto.randomBytes(SALT_LENGTH).toString('hex');
    const hash = crypto.pbkdf2Sync(String(password), salt, ITERATIONS, KEY_LENGTH, DIGEST).toString('hex');
    return `pbkdf2-sha512$${ITERATIONS}$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
    const value = typeof stored === 'string' ? stored : '';
    const candidate = String(password);
    if (value.startsWith('pbkdf2-sha512$')) {
        const parts = value.split('$');
        const iterations = Number.parseInt(parts[1], 10);
        const salt = parts[2];
        const expected = parts[3];
        if (parts.length !== 4 || !Number.isSafeInteger(iterations) || iterations < 10000 || !salt || !expected) return false;
        const actual = crypto.pbkdf2Sync(candidate, salt, iterations, KEY_LENGTH, DIGEST).toString('hex');
        return actual.length === expected.length
            && crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
    }
    if (value.startsWith('$pbkdf2$')) {
        const parts = value.split('$');
        const iterations = Number.parseInt(parts[3], 10);
        const salt = parts[2];
        const expected = parts[4];
        if (parts.length !== 5 || !Number.isSafeInteger(iterations) || !salt || !expected) return false;
        const actual = crypto.pbkdf2Sync(candidate, salt, iterations, KEY_LENGTH, DIGEST).toString('hex');
        return actual.length === expected.length
            && crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
    }
    // 明文对比
    if (String(stored) === String(password)) return true;

    // 兼容旧 pbkdf2-sha512 哈希
    if (typeof stored === 'string' && stored.includes(':')) {
        const [salt, hash] = stored.split(':');
        const computed = crypto.pbkdf2Sync(password, salt, ITERATIONS, KEY_LENGTH, DIGEST).toString('hex');
        return hash === computed;
    }
    // 兼容旧的 sha256 单段哈希
    if (typeof stored === 'string' && stored.length === 64 && /^[a-f0-9]+$/i.test(stored)) {
        const legacy = crypto.createHash('sha256').update(password).digest('hex');
        return stored === legacy;
    }
    return false;
}

function needsRehash(stored) {
    if (typeof stored === 'string' && stored.startsWith(`pbkdf2-sha512$${ITERATIONS}$`)) return false;
    if (typeof stored === 'string' && stored.length > 0) return true;
    // 任何非明文形式（含 : 哈希或 64 位 sha256）都需要升级为明文
    if (typeof stored !== 'string') return false;
    if (stored.includes(':')) return true;
    if (stored.length === 64 && /^[a-f0-9]+$/i.test(stored)) return true;
    return false;
}

// ============ 卡密 ============

const generateCardCode = () => {
    const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for (let i = 0; i < 16; i++) {
        code += CHARS.charAt(Math.floor(Math.random() * CHARS.length));
    }
    return code;
};

let users = [];
let cards = [];

// ============ users.json 读写 ============

function loadUsers() {
    ensureDataDir();
    try {
        const data = readJsonFile(USERS_FILE, () => null);
        if (data) {
            users = Array.isArray(data.users) ? data.users : [];
        } else {
            users = [];
            saveUsers();
        }
    } catch (e) {
        console.error('加载用户数据失败:', e.message);
        users = [];
    }
}

function saveUsers() {
    ensureDataDir();
    try {
        writeJsonFileAtomic(USERS_FILE, { users });
    } catch (e) {
        console.error('保存用户数据失败:', e.message);
    }
}

function loadCards() {
    ensureDataDir();
    try {
        const data = readJsonFile(CARDS_FILE, () => null);
        if (data) {
            cards = Array.isArray(data.cards) ? data.cards : [];
        } else {
            cards = [];
            saveCards();
        }
    } catch (e) {
        console.error('加载卡密数据失败:', e.message);
        cards = [];
    }
}

function saveCards() {
    ensureDataDir();
    try {
        writeJsonFileAtomic(CARDS_FILE, { cards });
    } catch (e) {
        console.error('保存卡密数据失败:', e.message);
    }
}

/**
 * 首次启动初始化默认管理员账号 admin/admin。
 * 老部署需要迁移时，可手动把原 admin_users 表导出为同结构的 users 数组写入 users.json，
 * 字段：{username, password(hash 或纯文本均可,登录后会自动升级), role, accountLimit, createdAt}
 */
function initDefaultAdmin() {
    loadUsers();
    const existing = users.find((u) => u.username === 'admin');
    if (!existing) {
        const initialPassword = 'admin';
        users.push({
            username: 'admin',
            password: hashPassword(initialPassword),
            role: 'admin',
            createdAt: Date.now(),
        });
        saveUsers();
        console.log('[用户系统] 已创建默认管理员账号，默认密码: admin');
    }
}

// ============ 用户登录 / 注册 / 续费 ============

function validateUser(username, password, ip = 'unknown') {
    loadUsers();
    loadLoginAttempts();

    // 先做 IP 维度限流
    const rateLimit = checkRateLimit(ip);
    if (!rateLimit.allowed) {
        return {
            error: 'rate_limit',
            message: rateLimit.message,
            remainingMs: rateLimit.remainingMs,
        };
    }

    // 普通用户：先看锁定状态
    const lockout = checkAccountLockout(username);
    if (lockout.locked) {
        return {
            error: 'locked',
            message: lockout.message,
            remainingMs: lockout.remainingMs,
        };
    }

    const user = users.find((u) => u.username === username);
    if (!user) {
        recordFailedAttempt(username);
        return { error: 'invalid_credentials', message: '用户名或密码错误' };
    }

    // 封禁检测
    if (user.ban_end_at && user.ban_end_at > Date.now()) {
        return {
            error: 'banned',
            message: `账号已被封禁，解封时间: ${new Date(user.ban_end_at).toLocaleString()}`,
            banEndAt: user.ban_end_at,
        };
    }

    if (!verifyPassword(password, user.password)) {
        const failed = recordFailedAttempt(username);
        if (failed.locked) {
            return { error: 'locked', message: failed.message };
        }
        return {
            error: 'invalid_credentials',
            message: `用户名或密码错误，剩余尝试次数: ${failed.remainingAttempts}`,
        };
    }

    clearFailedAttempts(username);

    // 旧 sha256 哈希自动升级到 pbkdf2
    if (needsRehash(user.password)) {
        user.password = hashPassword(password);
        saveUsers();
        console.log(`[安全] 用户 ${username} 密码已升级为新哈希算法`);
    }

    return {
        username: user.username,
        role: user.role,
        cardCode: user.cardCode || null,
        card: user.card || null,
        accountLimit: normalizeAccountLimit(user.accountLimit),
        card_create_limit: user.card_create_limit || 0,
        card_created: user.card_created || 0,
        expired_at: user.expired_at !== undefined ? user.expired_at : (user.card && user.card.expiresAt ? user.card.expiresAt : -1),
        ban_end_at: user.ban_end_at || 0,
    };
}

function registerUser(username, password, cardCode) {
    loadUsers();
    loadCards();

    if (!username || username.length < 3 || username.length > 32) {
        return { ok: false, error: '用户名长度需在3-32位之间' };
    }
    if (!/^\w+$/.test(username)) {
        return { ok: false, error: '用户名只能包含字母、数字和下划线' };
    }
    if (users.find((u) => u.username === username)) {
        return { ok: false, error: '用户名已存在' };
    }

    const strength = validatePasswordStrength(password);
    if (!strength.valid) return { ok: false, error: strength.errors.join('；') };

    const card = cards.find((c) => c.code === cardCode);
    if (!card) return { ok: false, error: '卡密不存在' };
    if (!card.enabled) return { ok: false, error: '卡密已被禁用' };
    if (card.usedBy) return { ok: false, error: '卡密已被使用' };

    const cardType = card.type || 'time';
    if (cardType === 'quota') {
        return { ok: false, error: '注册只能使用时间卡密，额度卡密请登录后在续费中使用' };
    }

    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const userCard = {
        code: card.code,
        description: card.description,
        days: card.days,
        expiresAt: card.days === -1 ? null : now + card.days * DAY_MS,
        enabled: true,
    };

    const newUser = {
        username,
        password: hashPassword(password),
        role: 'user',
        cardCode,
        card: userCard,
        accountLimit: DEFAULT_ACCOUNT_LIMIT,
        // 该用户由谁"发展"而来：用谁的卡密注册，就归谁。admin 创的卡 or 默认 → 'admin'
        createdBy: card.creator || 'admin',
        createdAt: now,
    };
    users.push(newUser);
    card.usedBy = username;
    card.usedAt = now;
    saveUsers();
    saveCards();
    clearFailedAttempts(username);

    return {
        ok: true,
        user: {
            username: newUser.username,
            role: newUser.role,
            card: newUser.card,
            accountLimit: newUser.accountLimit,
        },
    };
}

function renewUser(username, cardCode) {
    loadUsers();
    loadCards();

    const user = users.find((u) => u.username === username);
    if (!user) return { ok: false, error: '用户不存在' };

    const card = cards.find((c) => c.code === cardCode);
    if (!card) return { ok: false, error: '卡密不存在' };
    if (!card.enabled) return { ok: false, error: '卡密已被禁用' };
    if (card.usedBy) return { ok: false, error: '卡密已被使用' };

    const now = Date.now();
    const cardType = card.type || 'time';
    const DAY_MS = 24 * 60 * 60 * 1000;

    if (cardType === 'quota') {
        user.accountLimit = normalizeAccountLimit(user.accountLimit) + card.days;
    } else {
        if (!user.card) {
            user.card = { code: card.code, description: card.description, days: 0, expiresAt: null, enabled: true };
        }
        const currentExpire = user.card.expiresAt || 0;
        const currentDays = user.card.days || 0;

        if (card.days === -1) {
            user.card.expiresAt = null;
            user.card.days = -1;
        } else if (user.card.days === -1) {
            user.card.expiresAt = null; // 已经永久，续费无效但不报错
        } else {
            user.card.days = currentDays + card.days;
            if (currentExpire && currentExpire > now) {
                user.card.expiresAt = currentExpire + card.days * DAY_MS;
            } else {
                user.card.expiresAt = now + card.days * DAY_MS;
            }
        }
    }

    card.usedBy = username;
    card.usedAt = now;
    saveUsers();
    saveCards();

    return {
        ok: true,
        card: user.card,
        accountLimit: normalizeAccountLimit(user.accountLimit),
        cardType,
    };
}

function getAllUsers(agentFilter = '') {
    loadUsers();
    return users
        .filter((u) => u.role !== 'super_admin')
        // 代理调用时只回自己 + 自己名下的用户；admin 调用时不限制
        .filter((u) => {
            if (!agentFilter) return true;
            return u.username === agentFilter || u.createdBy === agentFilter;
        })
        .map((u) => ({
            username: u.username,
            role: u.role,
            card: u.card,
            accountLimit: normalizeAccountLimit(u.accountLimit),
            // 该用户的发展代理（前端可据此展示"归属"列）
            createdBy: u.createdBy || 'admin',
            // 代理卡密创建配额（前端代理表用）
            cardCreateLimit: u.card_create_limit || 0,
            cardCreateUsed: u.card_created || 0,
            // 兼容前端旧字段名
            card_created: u.card_created || 0,
        }));
}

function updateUser(username, updates) {
    loadUsers();
    const user = users.find((u) => u.username === username);
    if (!user) return null;

    if (updates.expiresAt !== undefined) {
        if (!user.card) user.card = {};
        user.card.expiresAt = updates.expiresAt;
    }
    if (updates.enabled !== undefined) {
        if (!user.card) user.card = {};
        user.card.enabled = updates.enabled;
    }
    saveUsers();
    return {
        username: user.username,
        role: user.role,
        card: user.card,
        accountLimit: normalizeAccountLimit(user.accountLimit),
    };
}

function editUser(oldUsername, updates) {
    loadUsers();
    const user = users.find((u) => u.username === oldUsername);
    if (!user) return { ok: false, error: '用户不存在' };

    if (updates.newUsername && updates.newUsername !== oldUsername) {
        if (!/^\w{3,32}$/.test(updates.newUsername)) {
            return { ok: false, error: '用户名只能包含字母、数字和下划线，长度3-32位' };
        }
        if (users.find((u) => u.username === updates.newUsername)) {
            return { ok: false, error: '用户名已存在' };
        }
        user.username = updates.newUsername;
    }

    if (updates.password) {
        const strength = validatePasswordStrength(updates.password);
        if (!strength.valid) return { ok: false, error: strength.errors.join('；') };
        user.password = hashPassword(updates.password);
    }

    if (updates.accountLimit !== undefined) {
        user.accountLimit = normalizeAccountLimit(updates.accountLimit);
    }

    if (updates.role !== undefined && ['user', 'agent', 'admin'].includes(updates.role)) {
        // 不允许把任何人改成 super_admin
        user.role = updates.role;
    }

    if (updates.cardCreateLimit !== undefined) {
        const v = Number.parseFloat(updates.cardCreateLimit);
        user.card_create_limit = Number.isFinite(v) && v >= 0 ? v : 0;
    }

    if (updates.isPermanent) {
        if (!user.card) user.card = {};
        user.card.days = -1;
        user.card.expiresAt = null;
        user.expired_at = -1;
    } else if (updates.expiresAt !== undefined) {
        if (!user.card) user.card = {};
        if (updates.expiresAt === null) {
            user.card.days = 0;
            user.card.expiresAt = null;
            user.expired_at = -1;
        } else {
            const now = Date.now();
            const expiresAt = Number.parseInt(updates.expiresAt, 10);
            user.card.expiresAt = expiresAt;
            user.expired_at = expiresAt;
            const diffMs = expiresAt - now;
            const DAY_MS = 24 * 60 * 60 * 1000;
            const days = Math.ceil(diffMs / DAY_MS);
            user.card.days = days > 0 ? days : 0;
        }
    }

    saveUsers();
    return {
        ok: true,
        user: {
            username: user.username,
            role: user.role,
            card: user.card,
            accountLimit: normalizeAccountLimit(user.accountLimit),
        },
    };
}

// ============ 卡密管理 ============

function getAllCards(filterCreator = '') {
    loadCards();
    const list = filterCreator ? cards.filter((c) => c.creator === filterCreator) : cards;
    return list.map((c) => ({
        ...c,
        // 兼容前端字段：createdBy 是 creator 的别名
        createdBy: c.creator || null,
    }));
}

function createCard(description, days, type = 'time', creator = '') {
    loadCards();
    const card = {
        code: generateCardCode(),
        description,
        days: Number.parseInt(days, 10) || 30,
        type: type === 'quota' ? 'quota' : 'time',
        enabled: true,
        usedBy: null,
        usedAt: null,
        creator: creator || null,
        createdAt: Date.now(),
    };
    cards.push(card);
    saveCards();
    return card;
}

function createCardsBatch(description, days, count, type = 'time', creator = '') {
    loadCards();
    const result = [];
    const safeDays = Number.parseInt(days, 10) || 30;
    const safeCount = Math.min(Math.max(Number.parseInt(count, 10) || 1, 1), 100);
    const cardType = type === 'quota' ? 'quota' : 'time';

    for (let i = 0; i < safeCount; i++) {
        const card = {
            code: generateCardCode(),
            description,
            days: safeDays,
            type: cardType,
            enabled: true,
            usedBy: null,
            usedAt: null,
            creator: creator || null,
            createdAt: Date.now(),
        };
        cards.push(card);
        result.push(card);
    }
    saveCards();
    return result;
}

function updateCard(code, updates) {
    loadCards();
    const card = cards.find((c) => c.code === code);
    if (!card) return null;
    if (updates.description !== undefined) card.description = updates.description;
    if (updates.enabled !== undefined) card.enabled = updates.enabled;
    saveCards();
    return card;
}

function deleteCard(code) {
    loadCards();
    const idx = cards.findIndex((c) => c.code === code);
    if (idx === -1) return false;
    cards.splice(idx, 1);
    saveCards();
    return true;
}

function deleteCardsBatch(codes) {
    loadCards();
    if (!Array.isArray(codes) || codes.length === 0) {
        return { ok: false, error: '请提供要删除的卡密列表' };
    }
    let deleted = 0;
    const notFound = [];
    for (const code of codes) {
        const idx = cards.findIndex((c) => c.code === code);
        if (idx !== -1) {
            cards.splice(idx, 1);
            deleted++;
        } else {
            notFound.push(code);
        }
    }
    saveCards();
    return {
        ok: true,
        deletedCount: deleted,
        notFoundCount: notFound.length,
        notFoundCodes: notFound.length > 0 ? notFound : undefined,
    };
}

function deleteUser(username, force = false) {
    loadUsers();
    const idx = users.findIndex((u) => u.username === username);
    if (idx === -1) return { ok: false, error: '用户不存在' };
    if (!force && users[idx].role === 'admin') {
        return { ok: false, error: '不能删除管理员账号' };
    }
    users.splice(idx, 1);
    saveUsers();
    return { ok: true };
}

function changePassword(username, currentPassword, newPassword) {
    loadUsers();
    const user = users.find((u) => u.username === username);
    if (!user) return { ok: false, error: '用户不存在' };
    if (!verifyPassword(currentPassword, user.password)) {
        return { ok: false, error: '当前密码错误' };
    }
    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) return { ok: false, error: strength.errors.join('；') };

    user.password = hashPassword(newPassword);
    if (user.mustChangePassword) delete user.mustChangePassword;
    saveUsers();
    return { ok: true, message: '密码修改成功' };
}

// 启动时主动初始化默认管理员
initDefaultAdmin();

// ============ 卡密领取（公开端点）============

function loadCardClaimRecords() {
    ensureDataDir();
    try {
        const data = readJsonFile(CARD_CLAIM_FILE, () => null);
        if (data) {
            cardClaimEnabled = data.enabled === true;
            cardClaimRecords = data.records || [];
        } else {
            cardClaimEnabled = true;
            cardClaimRecords = [];
            saveCardClaimRecords();
        }
    } catch {
        cardClaimEnabled = true;
        cardClaimRecords = [];
    }
}

function saveCardClaimRecords() {
    ensureDataDir();
    try {
        writeJsonFileAtomic(CARD_CLAIM_FILE, { enabled: cardClaimEnabled, records: cardClaimRecords });
    } catch {
        // ignore
    }
}

function getCardClaimStatus() {
    loadCardClaimRecords();
    return { enabled: cardClaimEnabled };
}

function setCardClaimStatus(enabled) {
    loadCardClaimRecords();
    cardClaimEnabled = !!enabled;
    saveCardClaimRecords();
    return { enabled: cardClaimEnabled };
}

function checkUAClaimLimit(userAgent) {
    loadCardClaimRecords();
    const now = Date.now();
    const uaHash = crypto.createHash('sha256').update(userAgent).digest('hex');
    const record = cardClaimRecords.find((r) => r.uaHash === uaHash);
    if (record) {
        const elapsed = now - record.claimTime;
        const DAY_MS = 24 * 60 * 60 * 1000;
        if (elapsed < DAY_MS) {
            return {
                allowed: false,
                remainingMs: DAY_MS - elapsed,
                message: '您已经在24小时内领取过一次卡密了！',
            };
        }
    }
    return { allowed: true };
}

function claimCardByUA(userAgent, username = null) {
    loadCards();
    loadCardClaimRecords();

    if (!cardClaimEnabled) {
        return { ok: false, error: '卡密领取功能未开启' };
    }

    const limit = checkUAClaimLimit(userAgent);
    if (!limit.allowed) {
        return { ok: false, error: limit.message, remainingMs: limit.remainingMs };
    }

    const available = cards.filter((c) => c.type === 'time' && !c.usedBy && c.enabled);
    if (available.length === 0) {
        return { ok: false, error: '卡密库存不足，请联系管理员！' };
    }

    const card = available[Math.floor(Math.random() * available.length)];
    const uaHash = crypto.createHash('sha256').update(userAgent).digest('hex');
    cardClaimRecords.push({
        uaHash,
        claimTime: Date.now(),
        cardCode: card.code,
        username: username || null,
    });
    saveCardClaimRecords();

    return {
        ok: true,
        cardCode: card.code,
        days: card.days,
        description: card.description,
    };
}

function getCardClaimRecords() {
    loadCardClaimRecords();
    return cardClaimRecords;
}

function clearExpiredClaimRecords() {
    loadCardClaimRecords();
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const originalLength = cardClaimRecords.length;
    cardClaimRecords = cardClaimRecords.filter((r) => now - r.claimTime < DAY_MS);
    if (cardClaimRecords.length !== originalLength) saveCardClaimRecords();
    return { cleared: originalLength - cardClaimRecords.length };
}

function clearExpiredUsers() {
    loadUsers();
    const now = Date.now();
    const expired = [];
    const kept = [];
    for (const user of users) {
        if (user.role === 'admin' || user.role === 'super_admin') {
            kept.push(user);
            continue;
        }
        if (user.card && user.card.expiresAt && user.card.expiresAt < now) {
            expired.push(user.username);
        } else {
            kept.push(user);
        }
    }
    if (expired.length > 0) {
        users = kept;
        saveUsers();
    }
    return { ok: true, deletedCount: expired.length, deletedUsers: expired };
}

/**
 * 清空所有用户/卡密数据。
 * 注意：这里不真正清空文件，避免误删；如需重置请手动删除 data/users.json 和 data/cards.json。
 */
function clearAllData() {
    return { ok: true, clearedFiles: [] };
}

function getUserCount() {
    loadUsers();
    return users.filter((u) => u.role !== 'super_admin').length;
}

// ============ 登录日志（data/login-logs.json）============

const LOGIN_LOGS_FILE = getDataFile('login-logs.json');
const LOGIN_LOG_MAX = 1000; // 最多保留 1000 条，超出自动滚动

function loadLoginLogs() {
    ensureDataDir();
    try {
        const data = readJsonFile(LOGIN_LOGS_FILE, () => ({ logs: [] }));
        return Array.isArray(data.logs) ? data.logs : [];
    } catch {
        // ignore
    }
    return [];
}

function saveLoginLogs(logs) {
    ensureDataDir();
    try {
        writeJsonFileAtomic(LOGIN_LOGS_FILE, { logs });
    } catch {
        // ignore
    }
}

function addLoginLog(entry) {
    if (!entry || typeof entry !== 'object') return;
    const logs = loadLoginLogs();
    logs.push({
        time: Date.now(),
        event: entry.event || 'unknown',
        username: entry.username || null,
        ip: entry.ip || null,
        userAgent: entry.userAgent || null,
        errorType: entry.errorType || null,
    });
    // 滚动截断，避免无限增长
    if (logs.length > LOGIN_LOG_MAX) {
        logs.splice(0, logs.length - LOGIN_LOG_MAX);
    }
    saveLoginLogs(logs);
}

function getLoginLogs(limit = 100, offset = 0) {
    const logs = loadLoginLogs();
    const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 100, 1), 500);
    const safeOffset = Math.max(Number.parseInt(offset, 10) || 0, 0);
    const slice = logs.slice(-safeLimit - safeOffset, logs.length - safeOffset).reverse();
    return {
        logs: slice,
        total: logs.length,
        limit: safeLimit,
        offset: safeOffset,
    };
}

function clearLoginLogs() {
    saveLoginLogs([]);
    return { ok: true, cleared: true };
}

// ============ 代理 / 卡密创建配额 ============

/**
 * 内置用户记录（含密码）：
 *   username, password, role, cardCode, card, accountLimit,
 *   card_create_limit (代理可创建卡密的金额额度),
 *   card_created      (已花费金额),
 *   ban_end_at       (封禁到期时间戳，0 表示未封禁),
 *   expired_at       (账号到期时间戳，-1 表示永久),
 *   mustChangePassword, createdAt
 */
function getUserFromDB(username) {
    loadUsers();
    return users.find((u) => u.username === username) || null;
}

function getAllUsersWithPassword() {
    loadUsers();
    return users
        .filter((u) => u.role !== 'super_admin')
        .map((u) => ({
            username: u.username,
            // 兼容旧接口名称，但绝不把明文或密码摘要返回给前端。
            hasPassword: typeof u.password === 'string' && u.password.length > 0,
            role: u.role,
            card: u.card,
            accountLimit: normalizeAccountLimit(u.accountLimit),
            cardCreateLimit: u.card_create_limit || 0,
            cardCreated: u.card_created || 0,
            banEndAt: u.ban_end_at || 0,
            expiredAt: u.expired_at !== undefined ? u.expired_at : (u.card && u.card.expiresAt ? u.card.expiresAt : -1),
            createdAt: u.createdAt,
        }));
}

function deductCardCreateLimit(username, cost) {
    loadUsers();
    const user = users.find((u) => u.username === username);
    if (!user) return { ok: false, error: '用户不存在' };
    const costNum = Math.max(0, Number.parseFloat(cost) || 0);
    const current = user.card_create_limit || 0;
    if (current < costNum) {
        return { ok: false, error: `余额不足（需要${costNum}元，剩余${current}元）` };
    }
    user.card_create_limit = current - costNum;
    user.card_created = (user.card_created || 0) + costNum;
    saveUsers();
    return { ok: true, remaining: user.card_create_limit };
}

/**
 * 代理卡密统计：返回该代理已创建的卡密列表（按时间倒序） + 余额。
 */
function getAgentCardStats(username) {
    loadUsers();
    loadCards();
    const user = users.find((u) => u.username === username);
    if (!user) return { ok: false, error: '用户不存在' };

    const myCards = cards
        .filter((c) => c.creator === username)
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const stats = {
        username,
        cardCreateLimit: user.card_create_limit || 0,
        cardCreated: user.card_created || 0,
        remaining: (user.card_create_limit || 0),
        totalCards: myCards.length,
        used: myCards.filter((c) => c.usedBy).length,
        unused: myCards.filter((c) => !c.usedBy).length,
        cards: myCards,
    };
    return stats;
}

/**
 * 切换用户启用/封禁状态。
 * - 普通启用 → 设置 ban_end_at = now + 7 天（封禁）
 * - 已封禁 → 清除 ban_end_at（解封）
 * 同时更新 user.card.enabled 让登录流程能识别。
 */
function toggleUserStatus(username) {
    loadUsers();
    const user = users.find((u) => u.username === username);
    if (!user) return null;
    if (user.role === 'admin' || user.role === 'super_admin') {
        return { ok: false, error: '不能封禁管理员账号' };
    }
    const now = Date.now();
    const BAN_MS = 7 * 24 * 60 * 60 * 1000;
    if (user.ban_end_at && user.ban_end_at > now) {
        // 解封
        user.ban_end_at = 0;
        if (user.card) user.card.enabled = true;
    } else {
        // 封禁
        user.ban_end_at = now + BAN_MS;
        if (user.card) user.card.enabled = false;
    }
    saveUsers();
    return {
        ok: true,
        username: user.username,
        banEndAt: user.ban_end_at,
        enabled: !user.ban_end_at,
    };
}

/**
 * 显式启用或禁用某用户。
 * - enabled=true：解封
 * - enabled=false：封禁 7 天（与 toggleUserStatus 的封禁逻辑一致）
 * 仅 admin 可调用（路由层做权限校验）；
 */
function setUserEnabled(username, enabled) {
    loadUsers();
    const user = users.find((u) => u.username === username);
    if (!user) return null;
    if (user.role === 'admin' || user.role === 'super_admin') {
        return { ok: false, error: '不能封禁管理员账号' };
    }
    const now = Date.now();
    const BAN_MS = 7 * 24 * 60 * 60 * 1000;
    if (enabled) {
        user.ban_end_at = 0;
        if (user.card) user.card.enabled = true;
    } else {
        user.ban_end_at = now + BAN_MS;
        if (user.card) user.card.enabled = false;
    }
    saveUsers();
    return {
        ok: true,
        username: user.username,
        banEndAt: user.ban_end_at,
        enabled: !user.ban_end_at,
    };
}

function verifyCardOwnership(username, cardCode) {
    loadUsers();
    loadCards();
    if (!username || !cardCode) {
        return { ok: false, error: '请提供用户名和卡密' };
    }
    const user = users.find((u) => u.username === username);
    if (!user) return { ok: false, error: '用户名或卡密错误' };
    const card = cards.find((c) => c.code === cardCode);
    if (!card) return { ok: false, error: '用户名或卡密错误' };
    if (card.usedBy !== username) return { ok: false, error: '卡密不属于该用户' };
    return { ok: true };
}

function resetPasswordByCard(username, cardCode, newPassword) {
    loadUsers();
    const ownership = verifyCardOwnership(username, cardCode);
    if (!ownership.ok) return ownership;

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) return { ok: false, error: strength.errors.join('；') };

    const user = users.find((u) => u.username === username);
    user.password = hashPassword(newPassword);
    if (user.mustChangePassword) delete user.mustChangePassword;
    clearFailedAttempts(username);
    saveUsers();
    return { ok: true, message: '密码重置成功' };
}

module.exports = {
    validateUser,
    registerUser,
    renewUser,
    getAllUsers,
    getAllUsersWithPassword,
    getUserFromDB,
    updateUser,
    editUser,
    toggleUserStatus,
    setUserEnabled,
    getAllCards,
    createCard,
    createCardsBatch,
    updateCard,
    deleteCard,
    deleteCardsBatch,
    deleteUser,
    changePassword,
    addLoginLog,
    getLoginLogs,
    clearLoginLogs,
    deductCardCreateLimit,
    getAgentCardStats,
    DEFAULT_ACCOUNT_LIMIT,
    getCardClaimStatus,
    setCardClaimStatus,
    claimCardByUA,
    getCardClaimRecords,
    clearExpiredClaimRecords,
    clearAllData,
    clearExpiredUsers,
    getUserCount,
    checkRateLimit,
    verifyCardOwnership,
    resetPasswordByCard,
    _test: { hashPassword, verifyPassword, needsRehash },
};
