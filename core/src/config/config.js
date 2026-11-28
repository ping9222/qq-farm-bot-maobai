const process = require('node:process');
/**
 * 配置常量与枚举定义
 */

const DEFAULT_SYSTEM_CONFIG = {
    serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
    clientVersion: '1.17.0.4_20261117',
    clientVersionUpdatedAt: 1794888024122,
    wxClientVersion: '1.17.0.4_20261117',
    wxClientVersionUpdatedAt: 1794891946317,
    platform: 'qq',
    os: 'Android',
};

const DEFAULT_CLIENT_VERSION = DEFAULT_SYSTEM_CONFIG.clientVersion;
const DEFAULT_WX_CLIENT_VERSION = DEFAULT_SYSTEM_CONFIG.wxClientVersion;

const LEGACY_DEFAULT_CLIENT_VERSIONS = new Set([
    '1.17.0.3_20261117',
    '1.14.1.10_20260916',
    '1.13.1.6_20260723',
    '1.13.3.11_20260826',
    '1.13.3.16_20260826',
    '1.14.0.1_20260909',
    '1.14.0.4_20260911',
    '1.15.1.4_20261001',
    '1.16.0.5_20261028',
    '1.16.3.8_20261028',
]);

const CONFIG = {
    serverUrl: DEFAULT_SYSTEM_CONFIG.serverUrl,
    clientVersion: DEFAULT_SYSTEM_CONFIG.clientVersion,
    clientVersionUpdatedAt: DEFAULT_SYSTEM_CONFIG.clientVersionUpdatedAt,
    wxClientVersion: DEFAULT_SYSTEM_CONFIG.wxClientVersion,
    wxClientVersionUpdatedAt: DEFAULT_SYSTEM_CONFIG.wxClientVersionUpdatedAt,
    platform: DEFAULT_SYSTEM_CONFIG.platform,
    os: DEFAULT_SYSTEM_CONFIG.os,
    heartbeatInterval: 25000,
    farmCheckInterval: 20000,
    friendCheckInterval: 12000,
    farmCheckIntervalMin: 20000,
    farmCheckIntervalMax: 30000,
    friendCheckIntervalMin: 12000,
    friendCheckIntervalMax: 15000,
    adminPort: Number(process.env.ADMIN_PORT),
    adminPassword: process.env.ADMIN_PASSWORD,
};

function updateRuntimeConfig(newConfig) {
    if (newConfig.serverUrl && typeof newConfig.serverUrl === 'string') {
        CONFIG.serverUrl = newConfig.serverUrl;
    }
    if (newConfig.clientVersion && typeof newConfig.clientVersion === 'string') {
        CONFIG.clientVersion = newConfig.clientVersion;
    }
    if (newConfig.clientVersionUpdatedAt !== undefined) {
        const updatedAt = Number(newConfig.clientVersionUpdatedAt);
        if (Number.isFinite(updatedAt) && updatedAt > 0) CONFIG.clientVersionUpdatedAt = updatedAt;
    }
    if (newConfig.wxClientVersion && typeof newConfig.wxClientVersion === 'string') {
        CONFIG.wxClientVersion = newConfig.wxClientVersion;
    }
    if (newConfig.wxClientVersionUpdatedAt !== undefined) {
        const updatedAt = Number(newConfig.wxClientVersionUpdatedAt);
        if (Number.isFinite(updatedAt) && updatedAt > 0) CONFIG.wxClientVersionUpdatedAt = updatedAt;
    }
    if (newConfig.platform && typeof newConfig.platform === 'string') {
        CONFIG.platform = newConfig.platform;
    }
    if (newConfig.os && typeof newConfig.os === 'string') {
        CONFIG.os = newConfig.os;
    }
}

function getRuntimeConfig() {
    return {
        serverUrl: CONFIG.serverUrl,
        clientVersion: CONFIG.clientVersion,
        clientVersionUpdatedAt: CONFIG.clientVersionUpdatedAt,
        wxClientVersion: CONFIG.wxClientVersion,
        wxClientVersionUpdatedAt: CONFIG.wxClientVersionUpdatedAt,
        platform: CONFIG.platform,
        os: CONFIG.os,
    };
}

function getDefaultSystemConfig() {
    return { ...DEFAULT_SYSTEM_CONFIG };
}

function normalizeSavedSystemConfig(savedConfig) {
    const source = savedConfig && typeof savedConfig === 'object' ? savedConfig : {};
    const normalized = { ...DEFAULT_SYSTEM_CONFIG, ...source };
    const isWechat = ['wx', 'wechat'].includes(String(normalized.platform || '').trim().toLowerCase());
    if (isWechat && !String(source.wxClientVersion || '').trim() && String(source.clientVersion || '').trim()) {
        normalized.clientVersion = DEFAULT_SYSTEM_CONFIG.clientVersion;
        normalized.clientVersionUpdatedAt = DEFAULT_SYSTEM_CONFIG.clientVersionUpdatedAt;
        normalized.wxClientVersion = source.clientVersion;
        normalized.wxClientVersionUpdatedAt = Number(source.clientVersionUpdatedAt) || 0;
    }
    const resolveSavedVersion = (version, updatedAt, defaultVersion, defaultUpdatedAt) => {
        const savedVersion = String(version || '').trim();
        const savedAt = Number(updatedAt) || 0;
        if (!savedVersion) return { version: defaultVersion, updatedAt: defaultUpdatedAt };
        if (savedAt > defaultUpdatedAt) return { version: savedVersion, updatedAt: savedAt };
        if (savedAt === 0 && !LEGACY_DEFAULT_CLIENT_VERSIONS.has(savedVersion)
            && savedVersion !== '1.14.2.11_20260922' && savedVersion !== '1.14.2.13_20260922'
            && savedVersion !== '1.14.2.15_20260922'
            && savedVersion !== '1.15.0.2_20261001') {
            return { version: savedVersion, updatedAt: 0 };
        }
        return { version: defaultVersion, updatedAt: defaultUpdatedAt };
    };
    const qq = resolveSavedVersion(
        normalized.clientVersion,
        normalized.clientVersionUpdatedAt,
        DEFAULT_CLIENT_VERSION,
        DEFAULT_SYSTEM_CONFIG.clientVersionUpdatedAt,
    );
    const wx = resolveSavedVersion(
        normalized.wxClientVersion,
        normalized.wxClientVersionUpdatedAt,
        DEFAULT_WX_CLIENT_VERSION,
        DEFAULT_SYSTEM_CONFIG.wxClientVersionUpdatedAt,
    );
    normalized.clientVersion = qq.version;
    normalized.clientVersionUpdatedAt = qq.updatedAt;
    normalized.wxClientVersion = wx.version;
    normalized.wxClientVersionUpdatedAt = wx.updatedAt;
    const previousQqDefault = !isWechat && String(source.clientVersion || '') === '1.14.2.11_20260922';
    if (!isWechat && LEGACY_DEFAULT_CLIENT_VERSIONS.has(String(source.clientVersion || ''))
        && !previousQqDefault && normalized.os === 'iOS') {
        normalized.os = DEFAULT_SYSTEM_CONFIG.os;
    }
    return normalized;
}

// 生长阶段枚举
const PlantPhase = {
    UNKNOWN: 0,
    SEED: 1,
    GERMINATION: 2,
    SMALL_LEAVES: 3,
    LARGE_LEAVES: 4,
    BLOOMING: 5,
    MATURE: 6,
    DEAD: 7,
};

const PHASE_NAMES = ['未知', '种子', '发芽', '小叶', '大叶', '开花', '成熟', '枯死'];

module.exports = { CONFIG, PlantPhase, PHASE_NAMES, updateRuntimeConfig, getRuntimeConfig, getDefaultSystemConfig, normalizeSavedSystemConfig };
