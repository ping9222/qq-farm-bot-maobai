const { RANCH_AUTOMATION_DEFAULTS, normalizeRanchSetting, validateRanchIntervalRanges, migrateRanchIntervals, normalizeRanchStrategyFallbacks, normalizeRanchControls } = require('../config/ranch-automation');
const process = require('node:process');
/**
 * 运行时存储 - 自动化开关、种子偏好、账号管理
 */

const fs = require('node:fs');
const path = require('node:path');
const { getDataFile, ensureDataDir } = require('../config/runtime-paths');
const { FAST_FARMING_PROFILE } = require('../services/fast-farming-profile');
const { normalizeFastFarmingMode } = require('../services/fast-farming-mode');
const { getTodayKey } = require('../utils/date-utils');
const { readTextFile, readJsonFile, writeJsonFileAtomic } = require('../services/json-db');

const STORE_FILE = getDataFile('store.json');
const ACCOUNTS_FILE = getDataFile('accounts.json');
const CONFIG_DIR = getDataFile('config');
const KNOWN_FRIEND_GIDS_DIR = getDataFile('known_friend_gids');

function ensureConfigDir() {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    return CONFIG_DIR;
}

function getAccountConfigFile(accountId) {
    return path.join(ensureConfigDir(), `${String(accountId).replace(/[^\w-]/g, '_')}.json`);
}

function loadAccountConfig(accountId) {
    try {
        const f = getAccountConfigFile(accountId);
        return readJsonFile(f, () => null);
    } catch (_) {}
    return null;
}

function saveAccountConfig(accountId, config) {
    try {
        writeJsonFileAtomic(getAccountConfigFile(accountId), config);
    } catch (e) { /* ignore */ }
}

function ensureKnownFriendGidsDir() {
    if (!fs.existsSync(KNOWN_FRIEND_GIDS_DIR)) {
        fs.mkdirSync(KNOWN_FRIEND_GIDS_DIR, { recursive: true });
    }
    return KNOWN_FRIEND_GIDS_DIR;
}

function getKnownFriendGidsCacheFile(accountId) {
    const safeId = String(accountId || '').replace(/[^\w-]/g, '_');
    return path.join(ensureKnownFriendGidsDir(), `${safeId}.json`);
}

function readKnownFriendGidsCache(accountId) {
    try {
        const file = getKnownFriendGidsCacheFile(accountId);
        if (fs.existsSync(file)) {
            const data = readJsonFile(file);
            if (data && Array.isArray(data.gids)) {
                return data.gids;
            }
        }
    } catch (e) {
        // 忽略读取错误
    }
    return null;
}

function writeKnownFriendGidsCache(accountId, gids) {
    try {
        const file = getKnownFriendGidsCacheFile(accountId);
        writeJsonFileAtomic(file, {
            gids: gids || [],
            updatedAt: Date.now(),
        });
    } catch (e) {
        // 忽略写入错误
    }
}
const ALLOWED_PLANTING_STRATEGIES = ['preferred', 'level', 'max_exp', 'max_fert_exp', 'max_profit', 'max_fert_profit', 'bag_priority'];
const ALLOWED_BAG_SEED_FALLBACK_STRATEGIES = ALLOWED_PLANTING_STRATEGIES.filter(s => s !== 'bag_priority' && s !== 'land_type');
const ALLOWED_LAND_TYPE_FALLBACK_STRATEGIES = ALLOWED_PLANTING_STRATEGIES.filter(s => s !== 'land_type');
const LAND_TYPE_SEED_KEYS = ['normal', 'red', 'black', 'gold', 'purple-gold', 'blue-crystal'];
const BAG_PRIORITY_LAND_TYPE_KEYS = ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal'];
const PUSHOO_CHANNELS = new Set([
    'webhook', 'qmsg', 'serverchan', 'pushplus', 'pushplushxtrip',
    'dingtalk', 'wecom', 'bark', 'gocqhttp', 'onebot', 'atri',
    'pushdeer', 'igot', 'telegram', 'feishu', 'ifttt', 'wecombot',
    'discord', 'wxpusher',
]);

const DEFAULT_FERTILIZER_LAND_TYPES = ['purple', 'gold', 'black', 'red', 'normal'];
const FERTILIZER_LAND_TYPE_SET = new Set([...DEFAULT_FERTILIZER_LAND_TYPES, 'blue-crystal']);
const FERTILIZER_PHASES = new Set(['seed', 'germination', 'small_leaves', 'large_leaves', 'blooming']);
const DEFAULT_FERTILIZER_PHASE = 'seed';
const INTERVAL_MAX_SEC = 86400;
const DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC = 300;
const DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC = 180;
const MYSTERY_SHOP_CURRENCY_IDS = [1001, 1002, 1005, 1004];

function normalizeMysteryShopCurrencies(input, fallback = [1001, 1002, 1005]) {
    const source = Array.isArray(input) ? input : fallback;
    const result = [];
    for (const item of source) {
        const id = Number(item) || 0;
        if (!MYSTERY_SHOP_CURRENCY_IDS.includes(id) || result.includes(id)) continue;
        result.push(id);
    }
    return result.length > 0 ? result : [...fallback];
}

function normalizeTimePeriod(input, index = 0) {
    const src = input && typeof input === 'object' ? input : {};
    return {
        id: String(src.id || `period-${index + 1}`),
        start: normalizeTimeString(src.start, '08:00'),
        end: normalizeTimeString(src.end, '09:00'),
    };
}

function normalizeFastFarming(input) {
    const src = input && typeof input === 'object' ? input : {};
    const periods = (Array.isArray(src.periods) ? src.periods : [])
        .slice(0, 20)
        .map(normalizeTimePeriod);
    // Speed controls are intentionally fixed; legacy saved values must not alter runtime behavior.
    return {
        enabled: src.enabled === true,
        mode: normalizeFastFarmingMode(src.mode),
        periods,
        friendDelayMinMs: 0,
        friendDelayMaxMs: 0,
        idleScanMinSec: FAST_FARMING_PROFILE.scanIntervalMs / 1000,
        idleScanMaxSec: FAST_FARMING_PROFILE.scanIntervalMs / 1000,
    };
}

function normalizeIdleEntertainment(input) {
    const src = input && typeof input === 'object' ? input : {};
    return {
        enabled: src.enabled === true,
        returnBeforeMinutes: Math.max(1, Math.min(30, Number(src.returnBeforeMinutes) || 1)),
        stayHomeAfterHarvestMinutes: Math.max(1, Math.min(60, Number(src.stayHomeAfterHarvestMinutes) || 3)),
    };
}

function normalizeScheduledBad(input) {
    const src = input && typeof input === 'object' ? input : {};
    const friendGid = Math.max(0, Number.parseInt(src.friendGid, 10) || 0);
    const normalizedStart = normalizeTimeString(src.start, '03:00');
    const normalizedEnd = normalizeTimeString(src.end, '03:00');
    const hasLegacyUntouchedDefault = src.enabled !== true
        && friendGid === 0
        && normalizedStart === '08:00'
        && normalizedEnd === '09:00';
    return {
        enabled: src.enabled === true && friendGid > 0,
        friendGid,
        friendName: String(src.friendName || '').trim(),
        start: hasLegacyUntouchedDefault ? '03:00' : normalizedStart,
        end: hasLegacyUntouchedDefault ? '03:00' : normalizedEnd,
        retrySeconds: Math.max(10, Math.min(300, Number(src.retrySeconds) || 10)),
    };
}

function normalizeFriendAutomationSchedule(input) {
    const src = input && typeof input === 'object' ? input : {};
    const normalizeOne = (value) => {
        const item = value && typeof value === 'object' ? value : {};
        return {
            enabled: item.enabled === true,
            start: normalizeTimeString(item.start, '00:00'),
            end: normalizeTimeString(item.end, '00:00'),
        };
    };
    return {
        steal: normalizeOne(src.steal),
        help: normalizeOne(src.help),
    };
}

function normalizeKnownFriendGids(input, fallback = []) {
    const source = Array.isArray(input) ? input : fallback;
    const normalized = [];
    for (const item of source) {
        const value = Number.parseInt(item, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

function normalizeKnownFriendGidSyncCooldownSec(input, fallback = DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC) {
    const value = Number.parseInt(input, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(30, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeFriendsListCacheTtlSec(input, fallback = DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC) {
    const value = Number.parseInt(input, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(10, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeBagSeedPriority(input) {
    if (!Array.isArray(input)) return [];
    const normalized = [];
    for (const item of input) {
        const value = Number.parseInt(item, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

function normalizeBagSeedPriorityByLand(input, selectedTypes = BAG_PRIORITY_LAND_TYPE_KEYS) {
    const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const claimed = new Set();
    return Object.fromEntries(BAG_PRIORITY_LAND_TYPE_KEYS.map(key => [key,
        selectedTypes.includes(key) ? normalizeBagSeedPriority(source[key]).filter(seedId => {
            if (claimed.has(seedId)) return false;
            claimed.add(seedId);
            return true;
        }) : [],
    ]));
}

function normalizeBagSeedFallbackStrategy(input, fallback = 'level') {
    const strategy = String(input || '').trim();
    if (ALLOWED_BAG_SEED_FALLBACK_STRATEGIES.includes(strategy)) return strategy;
    return fallback;
}

function normalizeLandTypeSeedConfig(input) {
    const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const result = Object.fromEntries(LAND_TYPE_SEED_KEYS.map(key => [key, 0]));
    for (const [rawKey, rawSeedId] of Object.entries(source)) {
        const key = rawKey === 'purple' ? 'purple-gold' : rawKey;
        if (!LAND_TYPE_SEED_KEYS.includes(key)) continue;
        const seedId = Number.parseInt(rawSeedId, 10);
        result[key] = Number.isFinite(seedId) && seedId > 0 ? seedId : 0;
    }
    return result;
}

function normalizeLandTypeFallbackStrategy(input, fallback = 'bag_priority') {
    const strategy = String(input || '').trim();
    return ALLOWED_LAND_TYPE_FALLBACK_STRATEGIES.includes(strategy) ? strategy : fallback;
}

function normalizeBagPriorityLandTypes(input, fallback = BAG_PRIORITY_LAND_TYPE_KEYS) {
    if (!Array.isArray(input)) return [...fallback];
    const selected = new Set(input.map(value => String(value || '').trim()));
    return BAG_PRIORITY_LAND_TYPE_KEYS.filter(key => selected.has(key));
}

function getLegacyBagPriorityLandTypes(seedConfig) {
    const normalized = normalizeLandTypeSeedConfig(seedConfig);
    return LAND_TYPE_SEED_KEYS.filter(key => normalized[key] > 0);
}

const DEFAULT_OFFLINE_REMINDER = {
    channel: 'smtp',
    reloginUrlMode: 'none',
    endpoint: '',
    token: '',
    title: 'QQ农场挂机掉线通知',
    msg: 'QQ农场挂机掉线，请尽快查看',
    offlineDeleteSec: 0,
    smtpHost: 'smtp.qq.com',
    smtpPort: 465,
    smtpUser: '',
    smtpPass: '',
    senderName: 'QQ农场挂机提醒',
    recipientEmail: '',
    emailContent: 'QQ农场挂机掉线，请尽快查看',
};
// ============ 全局配置 ============
const DEFAULT_ACCOUNT_CONFIG = {
    automation: {
        ...RANCH_AUTOMATION_DEFAULTS,
        farm: true,
        farm_push: true,   // 收到 LandsNotify 推送时是否立即触发巡田
        land_upgrade: true, // 是否自动升级土地
        friend: true,       // 好友互动总开关
        friend_help_exp_limit: true, // 帮忙经验达上限后继续帮助有护主犬的好友
        friend_steal: true, // 偷菜
        friend_steal_gold: false, // 自动偷菜时忽略作物黑名单中的黄金变异
        friend_help: true,  // 帮忙
        friend_bad: false,  // 捣乱(放虫草)
        task: true,
        // 以下功能默认启用，不再提供开关
        // email: true,
        // free_gifts: true,
        // share_reward: true,
        // vip_gift: true,
        // month_card: true,
        // open_server_gift: true,
        fertilizer_gift: false,
        fertilizer_buy_organic: false,
        fertilizer_buy_normal: false,
        auto_claim_skill_gifts: false,  // 自动领取同气连枝
        mystery_shop_auto_buy: false,
        mystery_shop_auto_buy_currencies: [1001, 1002, 1005],
        season_activity_auto_claim: false,
        season_activity_stargazing_auto_claim: false,
        // 秋祈良愿：自动抽取并领取当前可用祈愿奖励。
        autumn_wish_auto_draw_claim: false,
        // 本期快乐不独享：领取每日奖励、记录首次分享并领取达标奖励。
        // 节令小礼是萌宠成长日记的一部分，活动开启期间默认自动领取可领取奖励。
        season_activity_solar_auto_claim: true,
        solar_calendar_claim_events: false,
        solar_calendar_claim_seasons: false,
        solar_calendar_answer_quiz: false,
        muge_auto_claim_rewards: false,
        // 以薯换福自动任务；兑换始终由用户手动确认。
        yishu_claim_seed: false,
        yishu_share: false,
        yishu_auto_sell: false,
        yishu_claim_commission: false,
        yishu_scan_friend_limit: 20,
        yishu_scan_interval_minutes: 30,
        yishu_sell_min_count: 1,
        yishu_sell_fallback_own: true,
        // 萌宠成长日记按账号独立保存。爪印手记奖励默认自动领取，
        // 其余可能消耗活动道具或改变养成进度的操作由用户分别开启。
        pet_diary_story_auto_claim: true,
        pet_diary_seed_auto_claim: false,
        pet_diary_dog_auto_claim: false,
        pet_diary_escort_auto_claim: false,
        pet_diary_compensation_auto_claim: false,
        pet_diary_feed_auto: false,
        pet_diary_treasure_auto: false,
        sell: true,
        fertilizer: 'none',
        fertilizer_multi_season: true,
        fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES],
        fertilizer_phase: DEFAULT_FERTILIZER_PHASE,
        fertilizer_smart_seconds: 300,
        skip_own_weed_bug: true,  // 不除自己草虫
        auto_radish: false,
        radish_daily_limit: 100,
        auto_accept_friend: false,
        accept_friend_min_level: 1,
    },
    plantingStrategy: 'bag_priority',
    bagPriorityLandTypes: [...BAG_PRIORITY_LAND_TYPE_KEYS],
    landTypeFallbackStrategy: 'bag_priority',
    landTypeSeedConfig: { normal: 0, red: 0, black: 0, gold: 0, 'purple-gold': 0, 'blue-crystal': 0 },
    // 按服务器成熟时间分批收获；关闭时沿用普通巡田逻辑
    instantHarvest: {
        enabled: false,
        leadMs: 1000,
        retryCount: 3,
        retryIntervalMs: 600,
    },
    preferredSeedId: 0,
    prioritize2x2Crops: true,
    intervals: {
        farm: 2,
        farmMin: 2,
        farmMax: 5,
        // 好友巡查：帮助和偷菜各自独立的间隔
        helpMin: 1,
        helpMax: 2,
        stealMin: 2,
        stealMax: 5,
    },
    friendQuietHours: {
        enabled: false,
        start: '01:00',
        end: '07:30',
    },
    fastFarming: {
        enabled: false,
        mode: 'fast',
        periods: [],
        friendDelayMinMs: 0,
        friendDelayMaxMs: 0,
        idleScanMinSec: FAST_FARMING_PROFILE.scanIntervalMs / 1000,
        idleScanMaxSec: FAST_FARMING_PROFILE.scanIntervalMs / 1000,
    },
    idleEntertainment: {
        enabled: false,
        returnBeforeMinutes: 1,
        stayHomeAfterHarvestMinutes: 3,
    },
    scheduledBad: {
        enabled: false,
        friendGid: 0,
        friendName: '',
        start: '03:00',
        end: '03:00',
        retrySeconds: 10,
    },
    friendAutomationSchedule: {
        steal: { enabled: false, start: '00:00', end: '00:00' },
        help: { enabled: false, start: '00:00', end: '00:00' },
    },
    // 按游戏时间段自动切换宠物，按账号独立保存。
    petSchedule: normalizePetSchedule(),
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    friendBlacklist: [],
    friendBlacklistNames: {},
    friendBlacklistProfiles: {},
    // 蔬菜黑名单（偷菜时不偷的作物 seedId 列表）
    plantBlacklist: [
        20002,
        20003,
        20059,
        20065,
        20064,
        20060,
        20061,
        29999,
    ],
    // 好友作物成熟后延迟多少秒再偷取（0=不延迟）
    stealDelaySeconds: 1,
    // 自己农田种植时是否随机地块顺序
    plantOrderRandom: true,
    // 自己农田种植时每块地间隔秒数（0=使用默认50ms）
    plantDelaySeconds: 20,
    // 种植、施肥、收获、偷菜操作间隔（关闭时沿用各流程默认间隔）
    operationDelayEnabled: false,
    plantDelayMs: 100,
    fertilizeDelayMs: 100,
    harvestDelayMs: 100,
    stealDelayMs: 100,
    // 有机化肥购买数量
    fertilizerBuyOrganicCount: 1,
    // 有机化肥自动购买触发阈值（小时）
    fertilizerBuyOrganicThresholdHours: 10,
    // 无机化肥购买数量
    fertilizerBuyNormalCount: 1,
    // 无机化肥自动购买触发阈值（小时）
    fertilizerBuyNormalThresholdHours: 10,
    // 化肥自动购买检测间隔（分钟）
    fertilizerBuyCheckIntervalMinutes: 60,
    // 背包种子优先顺序（seedId 数组）
    bagSeedPriority: [],
    bagSeedSeparateByLand: false,
    bagSeedPriorityByLand: {},
    // 背包种子用完后的回退策略
    bagSeedFallbackStrategy: 'level',
};
const ALLOWED_AUTOMATION_KEYS = new Set(Object.keys(DEFAULT_ACCOUNT_CONFIG.automation));

let accountFallbackConfig = {
    ...DEFAULT_ACCOUNT_CONFIG,
    // automation: { ...DEFAULT_ACCOUNT_CONFIG.automation },
    automation: { ...DEFAULT_ACCOUNT_CONFIG.automation, fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES] },
    intervals: { ...DEFAULT_ACCOUNT_CONFIG.intervals },
    friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
};

const globalConfig = {
    accountConfigs: {},
    defaultAccountConfig: cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG),
    ui: {
        theme: 'light',
    },
    offlineReminder: { ...DEFAULT_OFFLINE_REMINDER },
    // 用户隔离的下线提醒配置: { [username]: config }
    userOfflineReminders: {},
    // 用户隔离的策略+自动控制预设: { [username]: preset[] }
    userStrategyPresets: {},
    adminPasswordHash: '',
    // 公告配置
    announcement: {
        content: '',
        showOnce: true,
        updatedAt: 0,
    },
    // 用户已读公告记录: { [username]: updatedAt }
    announcementReadRecords: {},
    // 系统运行配置
    systemConfig: null,
    // 全局微信配置
    globalWxConfig: null,
    napcatConfig: null,
    // 微信 Code 自动刷新全局配置
    globalWxRefreshConfig: null,
};

function normalizeOfflineReminder(input) {
    const src = (input && typeof input === 'object') ? input : {};
    let offlineDeleteSec = Number.parseInt(src.offlineDeleteSec, 10);
    if (!Number.isFinite(offlineDeleteSec) || offlineDeleteSec < 0) {
        offlineDeleteSec = DEFAULT_OFFLINE_REMINDER.offlineDeleteSec;
    }
    const rawChannel = (src.channel !== undefined && src.channel !== null)
        ? String(src.channel).trim().toLowerCase()
        : '';
    const endpoint = (src.endpoint !== undefined && src.endpoint !== null)
        ? String(src.endpoint).trim()
        : DEFAULT_OFFLINE_REMINDER.endpoint;
    const migratedChannel = rawChannel
        || (PUSHOO_CHANNELS.has(String(endpoint || '').trim().toLowerCase())
            ? String(endpoint || '').trim().toLowerCase()
            : DEFAULT_OFFLINE_REMINDER.channel);
    const removedChannels = new Set(['webhook', 'pushplus', 'serverchan', 'qmsg']);
    const channel = removedChannels.has(migratedChannel)
        ? DEFAULT_OFFLINE_REMINDER.channel
        : (migratedChannel === 'smtp' || PUSHOO_CHANNELS.has(migratedChannel)
            ? migratedChannel
            : DEFAULT_OFFLINE_REMINDER.channel);
    const rawReloginUrlMode = (src.reloginUrlMode !== undefined && src.reloginUrlMode !== null)
        ? String(src.reloginUrlMode).trim().toLowerCase()
        : DEFAULT_OFFLINE_REMINDER.reloginUrlMode;
    const reloginUrlMode = new Set(['none', 'qq_link', 'qr_link']).has(rawReloginUrlMode)
        ? rawReloginUrlMode
        : DEFAULT_OFFLINE_REMINDER.reloginUrlMode;
    const token = (src.token !== undefined && src.token !== null)
        ? String(src.token).trim()
        : DEFAULT_OFFLINE_REMINDER.token;
    const rawTitle = (src.title !== undefined && src.title !== null)
        ? String(src.title).trim()
        : DEFAULT_OFFLINE_REMINDER.title;
    const title = !rawTitle || rawTitle === '账号下线提醒'
        ? DEFAULT_OFFLINE_REMINDER.title
        : rawTitle;
    const rawMsg = (src.msg !== undefined && src.msg !== null)
        ? String(src.msg).trim()
        : DEFAULT_OFFLINE_REMINDER.msg;
    const msg = !rawMsg || rawMsg === '账号下线'
        ? DEFAULT_OFFLINE_REMINDER.msg
        : rawMsg;
    const smtpHost = src.smtpHost != null && String(src.smtpHost).trim()
        ? String(src.smtpHost).trim()
        : DEFAULT_OFFLINE_REMINDER.smtpHost;
    const parsedSmtpPort = Number.parseInt(src.smtpPort, 10);
    const smtpPort = Number.isFinite(parsedSmtpPort) && parsedSmtpPort > 0 && parsedSmtpPort <= 65535
        ? parsedSmtpPort : DEFAULT_OFFLINE_REMINDER.smtpPort;
    const smtpUser = src.smtpUser != null ? String(src.smtpUser).trim() : DEFAULT_OFFLINE_REMINDER.smtpUser;
    const smtpPass = src.smtpPass != null ? String(src.smtpPass).trim() : DEFAULT_OFFLINE_REMINDER.smtpPass;
    const senderName = src.senderName != null && String(src.senderName).trim()
        ? String(src.senderName).trim()
        : DEFAULT_OFFLINE_REMINDER.senderName;
    const recipientEmail = src.recipientEmail != null ? String(src.recipientEmail).trim() : DEFAULT_OFFLINE_REMINDER.recipientEmail;
    const emailContent = src.emailContent != null && String(src.emailContent).trim()
        ? String(src.emailContent).trim()
        : DEFAULT_OFFLINE_REMINDER.emailContent;
    return {
        channel,
        reloginUrlMode,
        endpoint,
        token,
        title,
        msg,
        offlineDeleteSec,
        smtpHost,
        smtpPort,
        smtpUser,
        smtpPass,
        senderName,
        recipientEmail,
        emailContent,
    };
}
function normalizeFertilizerLandTypes(input, fallback = DEFAULT_FERTILIZER_LAND_TYPES) {
    const source = Array.isArray(input) ? input : fallback;
    const normalized = [];
    for (const item of source) {
        const value = String(item || '').trim().toLowerCase();
        if (!FERTILIZER_LAND_TYPE_SET.has(value)) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

function normalizeFertilizerPhase(input, fallback = DEFAULT_FERTILIZER_PHASE) {
    const value = String(input || '').trim().toLowerCase();
    return FERTILIZER_PHASES.has(value) ? value : fallback;
}

function cloneAccountConfig(base = DEFAULT_ACCOUNT_CONFIG) {
    const srcAutomation = (base && base.automation && typeof base.automation === 'object')
        ? base.automation
        : {};
    const automation = { ...DEFAULT_ACCOUNT_CONFIG.automation };
    for (const key of Object.keys(automation)) {
        if (key === 'fertilizer_land_types') {
            automation[key] = normalizeFertilizerLandTypes(srcAutomation[key], DEFAULT_FERTILIZER_LAND_TYPES);
            continue;
        }
        if (key === 'fertilizer_phase') {
            automation[key] = normalizeFertilizerPhase(srcAutomation[key]);
            continue;
        }
        if (srcAutomation[key] !== undefined) {
            automation[key] = key.startsWith('yishu_')
                ? normalizeYishuAutomationValue(key, srcAutomation[key], automation[key])
                : srcAutomation[key];
        }
    }

    const rawBlacklist = Array.isArray(base.friendBlacklist) ? base.friendBlacklist : [];

    const knownFriendGids = normalizeKnownFriendGids(base.knownFriendGids);
    const knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(base.knownFriendGidSyncCooldownSec);
    const friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(base.friendsListCacheTtlSec);

    // 蔬菜黑名单
    const rawPlantBlacklist = Array.isArray(base.plantBlacklist) ? base.plantBlacklist : [];

    return {
        ...base,
        automation,
        intervals: { ...(base.intervals || DEFAULT_ACCOUNT_CONFIG.intervals) },
        friendQuietHours: { ...(base.friendQuietHours || DEFAULT_ACCOUNT_CONFIG.friendQuietHours) },
        fastFarming: normalizeFastFarming(base.fastFarming),
        idleEntertainment: normalizeIdleEntertainment(base.idleEntertainment),
        scheduledBad: normalizeScheduledBad(base.scheduledBad),
        friendAutomationSchedule: normalizeFriendAutomationSchedule(base.friendAutomationSchedule),
        petSchedule: normalizePetSchedule(base.petSchedule),
        knownFriendGids,
        knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec,
        friendBlacklist: rawBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        friendBlacklistNames: Object.fromEntries(Object.entries(base.friendBlacklistNames || {})
            .map(([gid, name]) => [String(Number(gid) || 0), String(name || '').trim()])
            .filter(([gid, name]) => gid !== '0' && name && !/^GID:\d+$/i.test(name))),
        friendBlacklistProfiles: Object.fromEntries(Object.entries(base.friendBlacklistProfiles || {})
            .map(([gid, profile]) => {
                const item = profile && typeof profile === 'object' ? profile : {};
                return [String(Number(gid) || 0), {
                    name: String(item.name || '').trim(),
                    avatarUrl: String(item.avatarUrl || item.avatar_url || item.avatar || '').trim(),
                    uin: String(item.uin || item.qq || '').trim(),
                }];
            })
            .filter(([gid, profile]) => gid !== '0' && (profile.name || profile.avatarUrl || profile.uin))),
        plantingStrategy: String(base.plantingStrategy || '') === 'land_type'
            ? 'bag_priority'
            : ALLOWED_PLANTING_STRATEGIES.includes(String(base.plantingStrategy || ''))
                ? String(base.plantingStrategy)
            : DEFAULT_ACCOUNT_CONFIG.plantingStrategy,
        bagPriorityLandTypes: normalizeBagPriorityLandTypes(
            base.bagPriorityLandTypes !== undefined
                ? base.bagPriorityLandTypes
                : (String(base.plantingStrategy || '') === 'land_type'
                    ? getLegacyBagPriorityLandTypes(base.landTypeSeedConfig)
                    : undefined)
        ),
        landTypeFallbackStrategy: normalizeLandTypeFallbackStrategy(base.landTypeFallbackStrategy),
        landTypeSeedConfig: normalizeLandTypeSeedConfig(base.landTypeSeedConfig),
        instantHarvest: normalizeInstantHarvest(base.instantHarvest),
        preferredSeedId: Math.max(0, Number.parseInt(base.preferredSeedId, 10) || 0),
        prioritize2x2Crops: base.prioritize2x2Crops !== false,
        plantBlacklist: rawPlantBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        stealDelaySeconds: Math.max(0, Math.min(300, Number(base.stealDelaySeconds) || 0)),
        plantOrderRandom: !!(base.plantOrderRandom),
        plantDelaySeconds: Math.max(0, Math.min(60, Number(base.plantDelaySeconds) || 0)),
        operationDelayEnabled: base.operationDelayEnabled === true,
        plantDelayMs: normalizeDelayMs(base.plantDelayMs),
        fertilizeDelayMs: normalizeDelayMs(base.fertilizeDelayMs),
        harvestDelayMs: normalizeDelayMs(base.harvestDelayMs),
        stealDelayMs: normalizeDelayMs(base.stealDelayMs),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(base.fertilizerBuyCheckIntervalMinutes) || 30)),
        bagSeedPriority: normalizeBagSeedPriority(base.bagSeedPriority),
        bagSeedSeparateByLand: base.bagSeedSeparateByLand === true,
        bagSeedPriorityByLand: normalizeBagSeedPriorityByLand(base.bagSeedPriorityByLand, normalizeBagPriorityLandTypes(base.bagPriorityLandTypes)),
        bagSeedFallbackStrategy: normalizeBagSeedFallbackStrategy(
            base.bagSeedFallbackStrategy !== undefined
                ? base.bagSeedFallbackStrategy
                : (String(base.plantingStrategy || '') === 'land_type' ? base.landTypeFallbackStrategy : undefined)
        ),
    };
}

function normalizeYishuAutomationValue(key, value, fallback) {
    if (key === 'yishu_scan_friend_limit') {
        const parsed = Number.parseInt(value, 10);
        return Math.max(1, Math.min(100, Number.isFinite(parsed) ? parsed : fallback));
    }
    if (key === 'yishu_scan_interval_minutes') {
        const parsed = Number.parseInt(value, 10);
        return Math.max(5, Math.min(720, Number.isFinite(parsed) ? parsed : fallback));
    }
    if (key === 'yishu_sell_min_count') {
        const parsed = Number.parseInt(value, 10);
        return Math.max(1, Math.min(10000, Number.isFinite(parsed) ? parsed : fallback));
    }
    return value === true;
}

function cloneValue(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
}

function normalizeDelayMs(value, fallback = 100) {
    if (value === undefined || value === null || value === '') return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(0, Math.min(5000, parsed));
}

// 旧版在保存部分设置时会把未提交的四项延迟写成 0。
// 仅迁移“关闭延迟开关且四项全为 0”的旧记录，避免覆盖用户主动设置的 0ms。
function migrateLegacyOperationDelays(input) {
    if (!input || typeof input !== 'object') return input;
    const keys = ['plantDelayMs', 'fertilizeDelayMs', 'harvestDelayMs', 'stealDelayMs'];
    if (input.operationDelayEnabled === true && keys.every(key => Number(input[key]) === 0)) return input;
    if (!keys.every(key => Object.prototype.hasOwnProperty.call(input, key) && Number(input[key]) === 0)) return input;
    return { ...input, ...Object.fromEntries(keys.map(key => [key, 100])) };
}

function normalizeInstantHarvest(input) {
    const src = input && typeof input === 'object' ? input : {};
    return {
        enabled: src.enabled === true,
        leadMs: Math.max(0, Math.min(5000, Number(src.leadMs) || 1000)),
        retryCount: Math.max(0, Math.min(5, Number(src.retryCount) || 3)),
        retryIntervalMs: Math.max(300, Math.min(3000, Number(src.retryIntervalMs) || 600)),
    };
}

function normalizePetSchedule(input, fallback = { enabled: false, slots: [] }) {
    const src = (input && typeof input === 'object') ? input : {};
    const fallbackSlots = Array.isArray(fallback?.slots) ? fallback.slots : [];
    const sourceSlots = Array.isArray(src.slots) ? src.slots : fallbackSlots;
    const normalizedSource = sourceSlots.slice(0, 48).map((slot) => {
        const item = slot && typeof slot === 'object' ? slot : {};
        return {
            dogId: Math.max(0, Number.parseInt(item.dogId ?? item.dog_id, 10) || 0),
            time: normalizeTimeString(item.time, '00:00'),
            start: normalizeTimeString(item.start, '00:00'),
            end: normalizeTimeString(item.end, '00:00'),
            timeline: Object.prototype.hasOwnProperty.call(item, 'time'),
        };
    });
    const timeline = normalizedSource.some(slot => slot.timeline);
    const candidates = timeline
        ? normalizedSource.filter(slot => slot.timeline).map(slot => ({ time: slot.time, dogId: slot.dogId }))
        : normalizedSource.flatMap(slot => {
            if (slot.dogId <= 0) return [];
            if (slot.start === slot.end) return [{ time: slot.start, dogId: slot.dogId }];
            return [{ time: slot.start, dogId: slot.dogId }, { time: slot.end, dogId: 0 }];
        });
    const byTime = new Map();
    for (const slot of candidates) {
        const existing = byTime.get(slot.time);
        if (!existing || slot.dogId > 0) byTime.set(slot.time, slot);
    }
    const slots = [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time)).slice(0, 48);
    return {
        enabled: src.enabled !== undefined ? src.enabled === true : fallback?.enabled === true,
        slots,
    };
}

function resolveAccountId(accountId) {
    const direct = (accountId !== undefined && accountId !== null) ? String(accountId).trim() : '';
    if (direct) return direct;
    const envId = String(process.env.FARM_ACCOUNT_ID || '').trim();
    return envId;
}

function normalizeAccountConfig(input, fallback = accountFallbackConfig) {
    const src = (input && typeof input === 'object') ? input : {};
    const cfg = cloneAccountConfig(fallback || DEFAULT_ACCOUNT_CONFIG);

    if (src.automation && typeof src.automation === 'object') {
        for (const [k, v] of Object.entries(migrateRanchIntervals(src.automation))) {
            if (!ALLOWED_AUTOMATION_KEYS.has(k)) continue;
            if (k.startsWith('yishu_')) {
                cfg.automation[k] = normalizeYishuAutomationValue(k, v, cfg.automation[k]);
            } else if (k.startsWith('ranch_')) {
                cfg.automation[k] = normalizeRanchSetting(k, v);
            } else if (k === 'fertilizer') {
                const allowed = ['both', 'normal', 'organic', 'smart', 'smart_organic', 'smart_normal', 'none'];
                cfg.automation[k] = allowed.includes(v) ? v : cfg.automation[k];
            } else if (k === 'fertilizer_land_types') {
                cfg.automation[k] = normalizeFertilizerLandTypes(v, cfg.automation[k]);
            } else if (k === 'fertilizer_phase') {
                cfg.automation[k] = normalizeFertilizerPhase(v, cfg.automation[k]);
            } else if (k === 'fertilizer_smart_seconds') {
                cfg.automation[k] = Math.max(30, Math.min(3600, Number(v) || 300));
            } else if (k === 'mystery_shop_auto_buy_currencies') {
                cfg.automation[k] = normalizeMysteryShopCurrencies(v, cfg.automation[k]);
            } else if (k === 'radish_daily_limit') {
                cfg.automation[k] = Math.max(1, Math.min(9999, Number(v) || 100));
            } else if (k === '_radishCount') {
                cfg.automation[k] = Math.max(0, Number(v) || 0);
            } else if (k === '_radishDate') {
                cfg.automation[k] = String(v || '');
            } else if (k === 'accept_friend_min_level') {
                cfg.automation[k] = Math.max(0, Math.min(200, Number(v) || 0));
            } else {
                cfg.automation[k] = !!v;
            }
        }

        const stored = src.automation;
        for (const kind of ['coop', 'shed']) {
            const firstKey = `ranch_${kind}_first_strategy`;
            const secondKey = `ranch_${kind}_second_strategy`;
            if (stored[firstKey] === undefined && stored.ranch_strategy !== undefined) {
                cfg.automation[firstKey] = normalizeRanchSetting(firstKey, stored.ranch_strategy);
            }
            if (stored[secondKey] === undefined && stored.ranch_bag_fallback !== undefined) {
                cfg.automation[secondKey] = normalizeRanchSetting(secondKey, stored.ranch_bag_fallback);
            }
        }
        Object.assign(cfg.automation, normalizeRanchStrategyFallbacks(cfg.automation));
        validateRanchIntervalRanges(cfg.automation);
    }
    Object.assign(cfg.automation, normalizeRanchControls(cfg.automation));

    if (src.plantingStrategy === 'land_type') {
        cfg.plantingStrategy = 'bag_priority';
        if (src.bagPriorityLandTypes === undefined) {
            cfg.bagPriorityLandTypes = getLegacyBagPriorityLandTypes(src.landTypeSeedConfig);
        }
        if (src.bagSeedFallbackStrategy === undefined && src.landTypeFallbackStrategy !== undefined) {
            cfg.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(src.landTypeFallbackStrategy);
        }
    } else if (src.plantingStrategy && ALLOWED_PLANTING_STRATEGIES.includes(src.plantingStrategy)) {
        cfg.plantingStrategy = src.plantingStrategy;
    }
    if (src.bagPriorityLandTypes !== undefined && src.bagPriorityLandTypes !== null) {
        cfg.bagPriorityLandTypes = normalizeBagPriorityLandTypes(src.bagPriorityLandTypes);
    }
    if (src.landTypeFallbackStrategy !== undefined && src.landTypeFallbackStrategy !== null) {
        cfg.landTypeFallbackStrategy = normalizeLandTypeFallbackStrategy(src.landTypeFallbackStrategy, cfg.landTypeFallbackStrategy);
    }
    if (src.landTypeSeedConfig !== undefined && src.landTypeSeedConfig !== null) {
        cfg.landTypeSeedConfig = normalizeLandTypeSeedConfig(src.landTypeSeedConfig);
    }

    if (src.instantHarvest !== undefined) {
        cfg.instantHarvest = normalizeInstantHarvest(src.instantHarvest);
    }

    if (src.preferredSeedId !== undefined && src.preferredSeedId !== null) {
        cfg.preferredSeedId = Math.max(0, Number.parseInt(src.preferredSeedId, 10) || 0);
    }
    if (src.prioritize2x2Crops !== undefined && src.prioritize2x2Crops !== null) {
        cfg.prioritize2x2Crops = src.prioritize2x2Crops === true;
    }

    if (src.intervals && typeof src.intervals === 'object') {
        for (const [type, sec] of Object.entries(src.intervals)) {
            if (cfg.intervals[type] === undefined) continue;
            cfg.intervals[type] = Math.max(1, Number.parseInt(sec, 10) || cfg.intervals[type] || 1);
        }
        cfg.intervals = normalizeIntervals(cfg.intervals);
    } else {
        cfg.intervals = normalizeIntervals(cfg.intervals);
    }

    if (src.friendQuietHours && typeof src.friendQuietHours === 'object') {
        const old = cfg.friendQuietHours || {};
        cfg.friendQuietHours = {
            enabled: src.friendQuietHours.enabled !== undefined ? !!src.friendQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(src.friendQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(src.friendQuietHours.end, old.end || '07:00'),
        };
    }

    if (src.fastFarming !== undefined) {
        cfg.fastFarming = normalizeFastFarming(src.fastFarming);
    }

    if (src.idleEntertainment !== undefined) {
        cfg.idleEntertainment = normalizeIdleEntertainment(src.idleEntertainment);
    }
    if (src.scheduledBad !== undefined) {
        cfg.scheduledBad = normalizeScheduledBad(src.scheduledBad);
    }
    if (src.friendAutomationSchedule !== undefined) {
        cfg.friendAutomationSchedule = normalizeFriendAutomationSchedule(src.friendAutomationSchedule);
    }
    if (src.petSchedule !== undefined) {
        cfg.petSchedule = normalizePetSchedule(src.petSchedule, cfg.petSchedule);
    }

    if (Array.isArray(src.friendBlacklist)) {
        cfg.friendBlacklist = src.friendBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0);
    }

    if (src.friendBlacklistNames && typeof src.friendBlacklistNames === 'object') {
        cfg.friendBlacklistNames = Object.fromEntries(Object.entries(src.friendBlacklistNames)
            .map(([gid, name]) => [String(Number(gid) || 0), String(name || '').trim()])
            .filter(([gid, name]) => gid !== '0' && name && !/^GID:\d+$/i.test(name)));
    }

    if (src.friendBlacklistProfiles && typeof src.friendBlacklistProfiles === 'object') {
        cfg.friendBlacklistProfiles = Object.fromEntries(Object.entries(src.friendBlacklistProfiles)
            .map(([gid, profile]) => {
                const item = profile && typeof profile === 'object' ? profile : {};
                return [String(Number(gid) || 0), {
                    name: String(item.name || '').trim(),
                    avatarUrl: String(item.avatarUrl || item.avatar_url || item.avatar || '').trim(),
                    uin: String(item.uin || item.qq || '').trim(),
                }];
            })
            .filter(([gid, profile]) => gid !== '0' && (profile.name || profile.avatarUrl || profile.uin)));
    }

    if (src.knownFriendGids !== undefined) {
        cfg.knownFriendGids = normalizeKnownFriendGids(src.knownFriendGids, cfg.knownFriendGids);
    }

    if (src.knownFriendGidSyncCooldownSec !== undefined) {
        cfg.knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(
            src.knownFriendGidSyncCooldownSec,
            cfg.knownFriendGidSyncCooldownSec,
        );
    }

    if (src.friendsListCacheTtlSec !== undefined) {
        cfg.friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(
            src.friendsListCacheTtlSec,
            cfg.friendsListCacheTtlSec,
        );
    }

    // 蔬菜黑名单
    if (Array.isArray(src.plantBlacklist)) {
        cfg.plantBlacklist = src.plantBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0);
    }

    // 偷取延迟
    if (src.stealDelaySeconds !== undefined && src.stealDelaySeconds !== null) {
        cfg.stealDelaySeconds = Math.max(0, Math.min(300, Number.parseInt(src.stealDelaySeconds, 10) || 0));
    }

    // 种植顺序随机
    if (src.plantOrderRandom !== undefined && src.plantOrderRandom !== null) {
        cfg.plantOrderRandom = !!src.plantOrderRandom;
    }

    // 种植延迟
    if (src.plantDelaySeconds !== undefined && src.plantDelaySeconds !== null) {
        cfg.plantDelaySeconds = Math.max(0, Math.min(60, Number(src.plantDelaySeconds) || 0));
    }

    if (src.operationDelayEnabled !== undefined && src.operationDelayEnabled !== null) {
        cfg.operationDelayEnabled = src.operationDelayEnabled === true;
    }
    if (src.plantDelayMs !== undefined && src.plantDelayMs !== null) {
        cfg.plantDelayMs = Math.max(0, Math.min(5000, Number(src.plantDelayMs) || 0));
    }
    if (src.fertilizeDelayMs !== undefined && src.fertilizeDelayMs !== null) {
        cfg.fertilizeDelayMs = Math.max(0, Math.min(5000, Number(src.fertilizeDelayMs) || 0));
    }
    if (src.harvestDelayMs !== undefined && src.harvestDelayMs !== null) {
        cfg.harvestDelayMs = Math.max(0, Math.min(5000, Number(src.harvestDelayMs) || 0));
    }
    if (src.stealDelayMs !== undefined && src.stealDelayMs !== null) {
        cfg.stealDelayMs = Math.max(0, Math.min(5000, Number(src.stealDelayMs) || 0));
    }

    // 有机化肥购买数量
    if (src.fertilizerBuyOrganicCount !== undefined && src.fertilizerBuyOrganicCount !== null) {
        cfg.fertilizerBuyOrganicCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyOrganicCount) || 0));
    }

    // 有机化肥自动购买触发阈值
    if (src.fertilizerBuyOrganicThresholdHours !== undefined && src.fertilizerBuyOrganicThresholdHours !== null) {
        cfg.fertilizerBuyOrganicThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyOrganicThresholdHours) || 0));
    }

    // 无机化肥购买数量
    if (src.fertilizerBuyNormalCount !== undefined && src.fertilizerBuyNormalCount !== null) {
        cfg.fertilizerBuyNormalCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyNormalCount) || 0));
    }

    // 无机化肥自动购买触发阈值
    if (src.fertilizerBuyNormalThresholdHours !== undefined && src.fertilizerBuyNormalThresholdHours !== null) {
        cfg.fertilizerBuyNormalThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyNormalThresholdHours) || 0));
    }

    // 化肥自动购买检测间隔
    if (src.fertilizerBuyCheckIntervalMinutes !== undefined && src.fertilizerBuyCheckIntervalMinutes !== null) {
        cfg.fertilizerBuyCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(src.fertilizerBuyCheckIntervalMinutes) || 30));
    }

    // 背包种子优先顺序
    if (src.bagSeedPriority !== undefined && src.bagSeedPriority !== null) {
        cfg.bagSeedPriority = normalizeBagSeedPriority(src.bagSeedPriority);
    }
    if (src.bagSeedSeparateByLand !== undefined) cfg.bagSeedSeparateByLand = src.bagSeedSeparateByLand === true;
    cfg.bagSeedPriorityByLand = normalizeBagSeedPriorityByLand(src.bagSeedPriorityByLand ?? cfg.bagSeedPriorityByLand, cfg.bagPriorityLandTypes);

    // 背包种子回退策略
    if (src.bagSeedFallbackStrategy !== undefined && src.bagSeedFallbackStrategy !== null) {
        cfg.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(src.bagSeedFallbackStrategy);
    }

    // 微信 Code 刷新配置（按机器人存储）
    if (src.wxRefresh) {
        cfg.wxRefresh = normalizeWxRefreshConfig(src.wxRefresh);
    }

    // QQ NapCat Code 自动重连配置（按账号存储）
    cfg.qqRefresh = normalizeQqRefreshConfig(src.qqRefresh ?? cfg.qqRefresh);

    return cfg;
}

function getAccountConfigSnapshot(accountId) {
    const id = resolveAccountId(accountId);
    if (!id) return cloneAccountConfig(accountFallbackConfig);
    return normalizeAccountConfig(globalConfig.accountConfigs[id], accountFallbackConfig);
}

function setAccountConfigSnapshot(accountId, nextConfig, persist = true) {
    const id = resolveAccountId(accountId);
    if (!id) {
        accountFallbackConfig = normalizeAccountConfig(nextConfig, accountFallbackConfig);
        globalConfig.defaultAccountConfig = cloneAccountConfig(accountFallbackConfig);
        if (persist) saveGlobalConfig();
        return cloneAccountConfig(accountFallbackConfig);
    }
    globalConfig.accountConfigs[id] = normalizeAccountConfig(nextConfig, accountFallbackConfig);
    if (persist) {
        saveGlobalConfig();
        // 同步到独立配置文件
        try { saveAccountConfig(id, globalConfig.accountConfigs[id]); } catch (_) {}
    }
    return cloneAccountConfig(globalConfig.accountConfigs[id]);
}

function removeAccountConfig(accountId) {
    const id = resolveAccountId(accountId);
    if (!id) return;
    if (globalConfig.accountConfigs[id]) {
        delete globalConfig.accountConfigs[id];
        saveGlobalConfig();
    }
}

function ensureAccountConfig(accountId, options = {}) {
    const id = resolveAccountId(accountId);
    if (!id) return null;
    if (globalConfig.accountConfigs[id]) {
        return cloneAccountConfig(globalConfig.accountConfigs[id]);
    }
    globalConfig.accountConfigs[id] = cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG);
    if (options.persist !== false) saveGlobalConfig();
    return cloneAccountConfig(globalConfig.accountConfigs[id]);
}

// 加载全局配置
function loadGlobalConfig() {
    ensureDataDir();
    try {
        const data = readJsonFile(STORE_FILE, () => ({}));
        if (data && typeof data === 'object') {
            // 先设置 accountFallbackConfig 为默认值，确保后续规范化使用正确的 fallback
            accountFallbackConfig = cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG);
            globalConfig.defaultAccountConfig = cloneAccountConfig(accountFallbackConfig);

            // 加载账号配置，使用 DEFAULT_ACCOUNT_CONFIG 作为 fallback
            const cfgMap = (data.accountConfigs && typeof data.accountConfigs === 'object')
                ? data.accountConfigs
                : {};
            globalConfig.accountConfigs = {};
            for (const [id, cfg] of Object.entries(cfgMap)) {
                const sid = String(id || '').trim();
                if (!sid) continue;
                globalConfig.accountConfigs[sid] = normalizeAccountConfig(migrateLegacyOperationDelays(cfg), DEFAULT_ACCOUNT_CONFIG);
            }
            // 统一规范化，确保内存中不残留旧字段（如 automation.friend）
            for (const [id, cfg] of Object.entries(globalConfig.accountConfigs)) {
                globalConfig.accountConfigs[id] = normalizeAccountConfig(cfg, DEFAULT_ACCOUNT_CONFIG);
            }
            globalConfig.ui = { ...globalConfig.ui, ...(data.ui || {}) };
            const theme = String(globalConfig.ui.theme || '').toLowerCase();
            globalConfig.ui.theme = theme === 'light' ? 'light' : 'dark';
            globalConfig.offlineReminder = normalizeOfflineReminder(data.offlineReminder);

            // 加载用户隔离的下线提醒配置
            if (data.userOfflineReminders && typeof data.userOfflineReminders === 'object') {
                globalConfig.userOfflineReminders = {};
                for (const [username, cfg] of Object.entries(data.userOfflineReminders)) {
                    if (username && cfg) {
                        globalConfig.userOfflineReminders[username] = normalizeOfflineReminder(cfg);
                    }
                }
            }

            if (data.userStrategyPresets && typeof data.userStrategyPresets === 'object') {
                globalConfig.userStrategyPresets = {};
                for (const [username, presets] of Object.entries(data.userStrategyPresets)) {
                    const u = String(username || '').trim();
                    if (!u || !Array.isArray(presets)) continue;
                    globalConfig.userStrategyPresets[u] = presets
                        .filter(item => item && typeof item === 'object' && item.id && item.name && item.config && typeof item.config === 'object')
                        .slice(0, 50)
                        .map(item => ({
                            id: String(item.id),
                            name: String(item.name).trim().slice(0, 40),
                            createdAt: Number(item.createdAt) || Date.now(),
                            updatedAt: Number(item.updatedAt) || Number(item.createdAt) || Date.now(),
                            config: item.config,
                        }));
                }
            }
            // 兼容旧版本：将全局 offlineReminder 迁移到 admin 用户（如果存在）
            if (data.offlineReminder && typeof data.offlineReminder === 'object') {
                const legacyCfg = normalizeOfflineReminder(data.offlineReminder);
                // 只有当 admin 用户没有配置时才迁移
                if (!globalConfig.userOfflineReminders.admin) {
                    globalConfig.userOfflineReminders.admin = legacyCfg;
                }
            }

            if (typeof data.adminPasswordHash === 'string') {
                globalConfig.adminPasswordHash = data.adminPasswordHash;
            }

            // 加载公告配置
            if (data.announcement && typeof data.announcement === 'object') {
                globalConfig.announcement = {
                    content: String(data.announcement.content || '').trim(),
                    showOnce: data.announcement.showOnce !== false,
                    updatedAt: Number(data.announcement.updatedAt) || 0,
                };
            }
            // 加载公告已读记录
            if (data.announcementReadRecords && typeof data.announcementReadRecords === 'object') {
                globalConfig.announcementReadRecords = { ...data.announcementReadRecords };
            }

            // 加载系统运行配置
            if (data.systemConfig && typeof data.systemConfig === 'object') {
                globalConfig.systemConfig = {
                    serverUrl: String(data.systemConfig.serverUrl || '').trim(),
                    clientVersion: String(data.systemConfig.clientVersion || '').trim(),
                    clientVersionUpdatedAt: Number(data.systemConfig.clientVersionUpdatedAt) || 0,
                    wxClientVersion: String(data.systemConfig.wxClientVersion || '').trim(),
                    wxClientVersionUpdatedAt: Number(data.systemConfig.wxClientVersionUpdatedAt) || 0,
                    platform: String(data.systemConfig.platform || 'qq').trim(),
                    os: String(data.systemConfig.os || 'Android').trim(),
                };
            }

            // 加载全局微信配置
            if (data.globalWxConfig && typeof data.globalWxConfig === 'object') {
                globalConfig.globalWxConfig = {
                    enabled: data.globalWxConfig.enabled !== false,
                    apiBase: String(data.globalWxConfig.apiBase || 'http://127.0.0.1:8059/api').trim(),
                    apiKey: String(data.globalWxConfig.apiKey || '').trim(),
                    proxyApiUrl: String(data.globalWxConfig.proxyApiUrl || 'http://127.0.0.1:8059/api').trim(),
                    appId: String(data.globalWxConfig.appId || 'wx5306c5978fdb76e4').trim(),
                    autoAddAccount: data.globalWxConfig.autoAddAccount !== false,
                    userIsolation: data.globalWxConfig.userIsolation !== false,
                    useNewApi: data.globalWxConfig.useNewApi !== undefined ? data.globalWxConfig.useNewApi === true : true,
                    apiBases: Array.isArray(data.globalWxConfig.apiBases) ? data.globalWxConfig.apiBases.map(String).filter(Boolean) : [],
                    apiKeys: Array.isArray(data.globalWxConfig.apiKeys) ? data.globalWxConfig.apiKeys.map(String).filter(Boolean) : [],
                    keyIndex: Number.isFinite(data.globalWxConfig.keyIndex) ? data.globalWxConfig.keyIndex : 0,
                    dailyCount: (data.globalWxConfig.dailyCount && typeof data.globalWxConfig.dailyCount === 'object') ? data.globalWxConfig.dailyCount : {},
                };
            }

            // 微信 Code 自动刷新全局配置稍后加载（依赖 DEFAULT_WX_REFRESH_CONFIG）
            if (data.napcatConfig && typeof data.napcatConfig === 'object') {
                globalConfig.napcatConfig = {
                    enabled: data.napcatConfig.enabled !== false,
                    apiBase: String(data.napcatConfig.apiBase || '').trim(),
                    token: String(data.napcatConfig.token || '').trim(),
                    appId: String(data.napcatConfig.appId || '1112386029').trim(),
                };
            }

            if (data.globalWxRefreshConfig && typeof data.globalWxRefreshConfig === 'object') {
                globalConfig._pendingWxRefreshConfig = data.globalWxRefreshConfig;
            }

            // 从单独配置文件覆盖账号配置（优先于 store.json 中的 accountConfigs）
            if (fs.existsSync(CONFIG_DIR)) {
                const files = fs.readdirSync(CONFIG_DIR);
                for (const f of files) {
                    if (!f.endsWith('.json')) continue;
                    const id = f.replace('.json', '');
                    const cfg = loadAccountConfig(id);
                    if (cfg && typeof cfg === 'object') {
                        globalConfig.accountConfigs[id] = normalizeAccountConfig(migrateLegacyOperationDelays(cfg), DEFAULT_ACCOUNT_CONFIG);
                    }
                }
            }
        }
    } catch (e) {
        console.error('加载配置失败:', e.message);
    }
}

function sanitizeGlobalConfigBeforeSave() {
    // default 配置统一白名单净化
    accountFallbackConfig = normalizeAccountConfig(globalConfig.defaultAccountConfig, DEFAULT_ACCOUNT_CONFIG);
    globalConfig.defaultAccountConfig = cloneAccountConfig(accountFallbackConfig);

    // 每个账号配置也统一净化（使用 DEFAULT_ACCOUNT_CONFIG 作为 fallback，确保新账号使用正确的默认值）
    const map = (globalConfig.accountConfigs && typeof globalConfig.accountConfigs === 'object')
        ? globalConfig.accountConfigs
        : {};
    const nextMap = {};
    for (const [id, cfg] of Object.entries(map)) {
        const sid = String(id || '').trim();
        if (!sid) continue;
        nextMap[sid] = normalizeAccountConfig(migrateLegacyOperationDelays(cfg), DEFAULT_ACCOUNT_CONFIG);
    }
    globalConfig.accountConfigs = nextMap;

    // 净化用户隔离的下线提醒配置
    const userReminders = (globalConfig.userOfflineReminders && typeof globalConfig.userOfflineReminders === 'object')
        ? globalConfig.userOfflineReminders
        : {};
    const nextReminders = {};
    for (const [username, cfg] of Object.entries(userReminders)) {
        const u = String(username || '').trim();
        if (!u) continue;
        nextReminders[u] = normalizeOfflineReminder(cfg);
    }
    globalConfig.userOfflineReminders = nextReminders;

    const userPresets = (globalConfig.userStrategyPresets && typeof globalConfig.userStrategyPresets === 'object')
        ? globalConfig.userStrategyPresets
        : {};
    const nextPresets = {};
    for (const [username, presets] of Object.entries(userPresets)) {
        const u = String(username || '').trim();
        if (!u || !Array.isArray(presets)) continue;
        nextPresets[u] = presets
            .filter(item => item && typeof item === 'object' && item.id && item.name && item.config && typeof item.config === 'object')
            .slice(0, 50)
            .map(item => ({
                id: String(item.id),
                name: String(item.name).trim().slice(0, 40),
                createdAt: Number(item.createdAt) || Date.now(),
                updatedAt: Number(item.updatedAt) || Number(item.createdAt) || Date.now(),
                config: item.config,
            }));
    }
    globalConfig.userStrategyPresets = nextPresets;
}

// 保存全局配置
function saveGlobalConfig() {
    ensureDataDir();
    try {
        // 账号配置单独保存到 data/config/{id}.json
        const accCfgs = globalConfig.accountConfigs || {};
        for (const [id, cfg] of Object.entries(accCfgs)) {
            if (cfg && typeof cfg === 'object') saveAccountConfig(id, cfg);
        }

        // 全局配置（去掉 accountConfigs）保存到 store.json
        const globalOnly = { ...globalConfig };
        delete globalOnly.accountConfigs;
        sanitizeGlobalConfigBeforeSave();
        const newJson = JSON.stringify(globalOnly, null, 2);
        const oldJson = readTextFile(STORE_FILE, '');

        if (oldJson !== newJson) {
            console.warn('[系统] 正在保存配置到:', STORE_FILE);
            writeJsonFileAtomic(STORE_FILE, globalOnly);
        }
    } catch (e) {
        console.error('保存配置失败:', e.message);
    }
}

function getAdminPasswordHash() {
    return String(globalConfig.adminPasswordHash || '');
}

function setAdminPasswordHash(hash) {
    globalConfig.adminPasswordHash = String(hash || '');
    saveGlobalConfig();
    return globalConfig.adminPasswordHash;
}

// ===== 微信 Code 自动刷新配置 =====

const DEFAULT_WX_REFRESH_CONFIG = {
    enabled: false,
    offlineRefreshDelaySec: 10,
    retryMaxCount: 3,
    retryIntervalSec: 60,
};

function normalizeWxRefreshConfig(input) {
    const src = (input && typeof input === 'object') ? input : {};
    function pickBool(key, fallback) {
        return src[key] !== undefined ? !!src[key] : fallback;
    }
    function pickInt(key, fallback) {
        const val = Number.parseInt(src[key], 10);
        return Number.isFinite(val) && val >= 0 ? val : fallback;
    }
    return {
        enabled: pickBool('enabled', DEFAULT_WX_REFRESH_CONFIG.enabled),
        offlineRefreshDelaySec: pickInt('offlineRefreshDelaySec', DEFAULT_WX_REFRESH_CONFIG.offlineRefreshDelaySec),
        retryMaxCount: pickInt('retryMaxCount', DEFAULT_WX_REFRESH_CONFIG.retryMaxCount),
        retryIntervalSec: pickInt('retryIntervalSec', DEFAULT_WX_REFRESH_CONFIG.retryIntervalSec),
    };
}

const DEFAULT_QQ_REFRESH_CONFIG = {
    enabled: false,
    offlineRefreshDelaySec: 10,
    retryMaxCount: 3,
    retryIntervalSec: 60,
};

function normalizeQqRefreshConfig(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const integer = (key, fallback, min, max) => {
        const value = Number.parseInt(src[key], 10);
        return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
    };
    return {
        enabled: src.enabled !== undefined ? src.enabled === true : DEFAULT_QQ_REFRESH_CONFIG.enabled,
        offlineRefreshDelaySec: integer('offlineRefreshDelaySec', DEFAULT_QQ_REFRESH_CONFIG.offlineRefreshDelaySec, 10, 1800),
        retryMaxCount: integer('retryMaxCount', DEFAULT_QQ_REFRESH_CONFIG.retryMaxCount, 1, 5),
        retryIntervalSec: integer('retryIntervalSec', DEFAULT_QQ_REFRESH_CONFIG.retryIntervalSec, 10, 1800),
    };
}

function getQqRefreshConfig(accountId) {
    if (!accountId) return { ...DEFAULT_QQ_REFRESH_CONFIG };
    const config = getAccountConfigSnapshot(accountId);
    return normalizeQqRefreshConfig(config.qqRefresh);
}

function setQqRefreshConfig(accountId, config) {
    if (!accountId) throw new Error('缺少账号 ID');
    const accountConfig = getAccountConfigSnapshot(accountId);
    accountConfig.qqRefresh = normalizeQqRefreshConfig({ ...(accountConfig.qqRefresh || {}), ...(config || {}) });
    setAccountConfigSnapshot(accountId, accountConfig);
    return getQqRefreshConfig(accountId);
}

// 延迟规范化：loadGlobalConfig 中暂存的原始数据
if (globalConfig._pendingWxRefreshConfig) {
    globalConfig.globalWxRefreshConfig = normalizeWxRefreshConfig(globalConfig._pendingWxRefreshConfig);
    delete globalConfig._pendingWxRefreshConfig;
}

// 初始化加载
loadGlobalConfig();

function getAutomation(accountId) {
    // return { ...getAccountConfigSnapshot(accountId).automation };
    const automation = { ...getAccountConfigSnapshot(accountId).automation };
    // 观星礼录自动领取默认关闭。保留配置字段用于兼容旧配置文件，
    // 但不允许历史配置重新打开这个自动写操作；手动一键点亮仍可用。
    automation.season_activity_stargazing_auto_claim = false;
    if (typeof automation.season_activity_solar_auto_claim !== 'boolean') {
        automation.season_activity_solar_auto_claim = true;
    }
    automation.fertilizer_land_types = normalizeFertilizerLandTypes(automation.fertilizer_land_types);
    return automation;
}

function getConfigSnapshot(accountId) {
    const cfg = getAccountConfigSnapshot(accountId);
    return {
        automation: { ...cfg.automation },
        plantingStrategy: cfg.plantingStrategy,
        bagSeedPriority: normalizeBagSeedPriority(cfg.bagSeedPriority),
        bagSeedSeparateByLand: cfg.bagSeedSeparateByLand === true,
        bagSeedPriorityByLand: normalizeBagSeedPriorityByLand(cfg.bagSeedPriorityByLand, cfg.bagPriorityLandTypes),
        bagSeedFallbackStrategy: cfg.bagSeedFallbackStrategy,
        bagPriorityLandTypes: [...(cfg.bagPriorityLandTypes || BAG_PRIORITY_LAND_TYPE_KEYS)],
        landTypeFallbackStrategy: cfg.landTypeFallbackStrategy,
        landTypeSeedConfig: { ...cfg.landTypeSeedConfig },
        instantHarvest: normalizeInstantHarvest(cfg.instantHarvest),
        preferredSeedId: cfg.preferredSeedId,
        prioritize2x2Crops: cfg.prioritize2x2Crops !== false,
        intervals: { ...cfg.intervals },
        friendQuietHours: { ...cfg.friendQuietHours },
        fastFarming: normalizeFastFarming(cfg.fastFarming),
        idleEntertainment: normalizeIdleEntertainment(cfg.idleEntertainment),
        scheduledBad: normalizeScheduledBad(cfg.scheduledBad),
        friendAutomationSchedule: normalizeFriendAutomationSchedule(cfg.friendAutomationSchedule),
        petSchedule: normalizePetSchedule(cfg.petSchedule),
        knownFriendGids: [...(cfg.knownFriendGids || [])],
        knownFriendGidSyncCooldownSec: cfg.knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec: cfg.friendsListCacheTtlSec,
        friendBlacklist: [...(cfg.friendBlacklist || [])],
        friendBlacklistNames: { ...(cfg.friendBlacklistNames || {}) },
        friendBlacklistProfiles: Object.fromEntries(Object.entries(cfg.friendBlacklistProfiles || {})
            .map(([gid, profile]) => [String(gid), { ...(profile || {}) }])),
        plantBlacklist: [...(cfg.plantBlacklist || [])],
        stealDelaySeconds: Math.max(0, Math.min(300, Number(cfg.stealDelaySeconds) || 0)),
        plantOrderRandom: !!cfg.plantOrderRandom,
        plantDelaySeconds: Math.max(0, Math.min(60, Number(cfg.plantDelaySeconds) || 0)),
        operationDelayEnabled: cfg.operationDelayEnabled === true,
        plantDelayMs: normalizeDelayMs(cfg.plantDelayMs),
        fertilizeDelayMs: normalizeDelayMs(cfg.fertilizeDelayMs),
        harvestDelayMs: normalizeDelayMs(cfg.harvestDelayMs),
        stealDelayMs: normalizeDelayMs(cfg.stealDelayMs),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(cfg.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(cfg.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(cfg.fertilizerBuyCheckIntervalMinutes) || 30)),
        ui: { ...globalConfig.ui },
    };
}

function applyConfigSnapshot(snapshot, options = {}) {
    const cfg = snapshot || {};
    const persist = options.persist !== false;
    const accountId = options.accountId;

    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, accountFallbackConfig);

    if (cfg.automation && typeof cfg.automation === 'object') {
        for (const [k, v] of Object.entries(migrateRanchIntervals(cfg.automation))) {
            if (next.automation[k] === undefined) continue;
            if (k.startsWith('yishu_')) {
                next.automation[k] = normalizeYishuAutomationValue(k, v, next.automation[k]);
            } else if (k.startsWith('ranch_')) {
                next.automation[k] = normalizeRanchSetting(k, v);
            } else if (k === 'fertilizer') {
                const allowed = ['both', 'normal', 'organic', 'smart', 'smart_organic', 'smart_normal', 'none'];
                next.automation[k] = allowed.includes(v) ? v : next.automation[k];
            } else if (k === 'fertilizer_land_types') {
                next.automation[k] = normalizeFertilizerLandTypes(v, next.automation[k]);
            } else if (k === 'fertilizer_phase') {
                next.automation[k] = normalizeFertilizerPhase(v, next.automation[k]);
            } else if (k === 'fertilizer_smart_seconds') {
                next.automation[k] = Math.max(30, Math.min(3600, Number(v) || 300));
            } else if (k === 'mystery_shop_auto_buy_currencies') {
                next.automation[k] = normalizeMysteryShopCurrencies(v, next.automation[k]);
            } else if (k === 'radish_daily_limit') {
                next.automation[k] = Math.max(1, Math.min(9999, Number(v) || 100));
            } else if (k === '_radishCount') {
                next.automation[k] = Math.max(0, Number(v) || 0);
            } else if (k === '_radishDate') {
                next.automation[k] = String(v || '');
            } else if (k === 'accept_friend_min_level') {
                next.automation[k] = Math.max(0, Math.min(200, Number(v) || 0));
            } else {
                next.automation[k] = !!v;
            }
        }
        Object.assign(next.automation, normalizeRanchStrategyFallbacks(next.automation));
        Object.assign(next.automation, normalizeRanchControls(next.automation));
        validateRanchIntervalRanges(next.automation);
    }

    if (cfg.plantingStrategy === 'land_type') {
        next.plantingStrategy = 'bag_priority';
        if (cfg.bagPriorityLandTypes === undefined) {
            next.bagPriorityLandTypes = getLegacyBagPriorityLandTypes(
                cfg.landTypeSeedConfig !== undefined ? cfg.landTypeSeedConfig : next.landTypeSeedConfig
            );
        }
        if (cfg.bagSeedFallbackStrategy === undefined && cfg.landTypeFallbackStrategy !== undefined) {
            next.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(cfg.landTypeFallbackStrategy);
        }
    } else if (cfg.plantingStrategy && ALLOWED_PLANTING_STRATEGIES.includes(cfg.plantingStrategy)) {
        next.plantingStrategy = cfg.plantingStrategy;
    }
    if (cfg.bagPriorityLandTypes !== undefined && cfg.bagPriorityLandTypes !== null) {
        next.bagPriorityLandTypes = normalizeBagPriorityLandTypes(cfg.bagPriorityLandTypes);
    }
    if (cfg.landTypeFallbackStrategy !== undefined && cfg.landTypeFallbackStrategy !== null) {
        next.landTypeFallbackStrategy = normalizeLandTypeFallbackStrategy(cfg.landTypeFallbackStrategy, next.landTypeFallbackStrategy);
    }
    if (cfg.landTypeSeedConfig !== undefined && cfg.landTypeSeedConfig !== null) {
        next.landTypeSeedConfig = normalizeLandTypeSeedConfig(cfg.landTypeSeedConfig);
    }
    if (cfg.instantHarvest !== undefined) {
        next.instantHarvest = normalizeInstantHarvest(cfg.instantHarvest);
    }

    if (cfg.preferredSeedId !== undefined && cfg.preferredSeedId !== null) {
        next.preferredSeedId = Math.max(0, Number.parseInt(cfg.preferredSeedId, 10) || 0);
    }
    if (cfg.prioritize2x2Crops !== undefined && cfg.prioritize2x2Crops !== null) {
        next.prioritize2x2Crops = cfg.prioritize2x2Crops === true;
    }

    if (cfg.intervals && typeof cfg.intervals === 'object') {
        for (const [type, sec] of Object.entries(cfg.intervals)) {
            if (next.intervals[type] === undefined) continue;
            next.intervals[type] = Math.max(1, Number.parseInt(sec, 10) || next.intervals[type] || 1);
        }
        next.intervals = normalizeIntervals(next.intervals);
    }

    if (cfg.friendQuietHours && typeof cfg.friendQuietHours === 'object') {
        const old = next.friendQuietHours || {};
        next.friendQuietHours = {
            enabled: cfg.friendQuietHours.enabled !== undefined ? !!cfg.friendQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(cfg.friendQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(cfg.friendQuietHours.end, old.end || '07:00'),
        };
    }

    if (cfg.fastFarming !== undefined) {
        next.fastFarming = normalizeFastFarming(cfg.fastFarming);
    }

    if (cfg.idleEntertainment !== undefined) {
        next.idleEntertainment = normalizeIdleEntertainment(cfg.idleEntertainment);
    }
    if (cfg.scheduledBad !== undefined) {
        next.scheduledBad = normalizeScheduledBad(cfg.scheduledBad);
    }
    if (cfg.friendAutomationSchedule !== undefined) {
        next.friendAutomationSchedule = normalizeFriendAutomationSchedule(cfg.friendAutomationSchedule);
    }
    if (cfg.petSchedule !== undefined) {
        next.petSchedule = normalizePetSchedule(cfg.petSchedule, next.petSchedule);
    }

    if (Array.isArray(cfg.friendBlacklist)) {
        next.friendBlacklist = cfg.friendBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0);
    }

    if (cfg.knownFriendGids !== undefined) {
        next.knownFriendGids = normalizeKnownFriendGids(cfg.knownFriendGids, next.knownFriendGids);
        // 同时写入缓存文件
        if (accountId) {
            writeKnownFriendGidsCache(accountId, next.knownFriendGids);
        }
    }

    if (cfg.knownFriendGidSyncCooldownSec !== undefined) {
        next.knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(
            cfg.knownFriendGidSyncCooldownSec,
            next.knownFriendGidSyncCooldownSec,
        );
    }

    if (cfg.friendsListCacheTtlSec !== undefined) {
        next.friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(
            cfg.friendsListCacheTtlSec,
            next.friendsListCacheTtlSec,
        );
    }

    // 蔬菜黑名单
    if (Array.isArray(cfg.plantBlacklist)) {
        next.plantBlacklist = cfg.plantBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0);
    }

    // 偷取延迟
    if (cfg.stealDelaySeconds !== undefined && cfg.stealDelaySeconds !== null) {
        next.stealDelaySeconds = Math.max(0, Math.min(300, Number(cfg.stealDelaySeconds) || 0));
    }

    // 种植顺序随机
    if (cfg.plantOrderRandom !== undefined && cfg.plantOrderRandom !== null) {
        next.plantOrderRandom = !!cfg.plantOrderRandom;
    }

    // 种植延迟
    if (cfg.plantDelaySeconds !== undefined && cfg.plantDelaySeconds !== null) {
        next.plantDelaySeconds = Math.max(0, Math.min(60, Number(cfg.plantDelaySeconds) || 0));
    }
    // 仅在请求明确包含这些字段时更新，避免 /api/automation 等部分配置
    // 保存操作把已有的延迟设置重置为关闭或 0。
    if (cfg.operationDelayEnabled !== undefined && cfg.operationDelayEnabled !== null) {
        next.operationDelayEnabled = cfg.operationDelayEnabled === true;
    }
    if (cfg.plantDelayMs !== undefined && cfg.plantDelayMs !== null) {
        next.plantDelayMs = Math.max(0, Math.min(5000, Number(cfg.plantDelayMs) || 0));
    }
    if (cfg.fertilizeDelayMs !== undefined && cfg.fertilizeDelayMs !== null) {
        next.fertilizeDelayMs = Math.max(0, Math.min(5000, Number(cfg.fertilizeDelayMs) || 0));
    }
    if (cfg.harvestDelayMs !== undefined && cfg.harvestDelayMs !== null) {
        next.harvestDelayMs = Math.max(0, Math.min(5000, Number(cfg.harvestDelayMs) || 0));
    }
    if (cfg.stealDelayMs !== undefined && cfg.stealDelayMs !== null) {
        next.stealDelayMs = Math.max(0, Math.min(5000, Number(cfg.stealDelayMs) || 0));
    }

    // 有机化肥购买数量
    if (cfg.fertilizerBuyOrganicCount !== undefined && cfg.fertilizerBuyOrganicCount !== null) {
        next.fertilizerBuyOrganicCount = Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyOrganicCount) || 0));
    }

    // 有机化肥自动购买触发阈值
    if (cfg.fertilizerBuyOrganicThresholdHours !== undefined && cfg.fertilizerBuyOrganicThresholdHours !== null) {
        next.fertilizerBuyOrganicThresholdHours = Math.max(0, Math.min(990, Number(cfg.fertilizerBuyOrganicThresholdHours) || 0));
    }

    // 无机化肥购买数量
    if (cfg.fertilizerBuyNormalCount !== undefined && cfg.fertilizerBuyNormalCount !== null) {
        next.fertilizerBuyNormalCount = Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyNormalCount) || 0));
    }

    // 无机化肥自动购买触发阈值
    if (cfg.fertilizerBuyNormalThresholdHours !== undefined && cfg.fertilizerBuyNormalThresholdHours !== null) {
        next.fertilizerBuyNormalThresholdHours = Math.max(0, Math.min(990, Number(cfg.fertilizerBuyNormalThresholdHours) || 0));
    }

    // 化肥自动购买检测间隔
    if (cfg.fertilizerBuyCheckIntervalMinutes !== undefined && cfg.fertilizerBuyCheckIntervalMinutes !== null) {
        next.fertilizerBuyCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(cfg.fertilizerBuyCheckIntervalMinutes) || 30));
    }

    // 背包种子优先顺序
    if (cfg.bagSeedPriority !== undefined && cfg.bagSeedPriority !== null) {
        next.bagSeedPriority = normalizeBagSeedPriority(cfg.bagSeedPriority);
    }
    if (cfg.bagSeedSeparateByLand !== undefined) next.bagSeedSeparateByLand = cfg.bagSeedSeparateByLand === true;
    next.bagSeedPriorityByLand = normalizeBagSeedPriorityByLand(cfg.bagSeedPriorityByLand ?? next.bagSeedPriorityByLand, next.bagPriorityLandTypes);

    // 背包种子回退策略
    if (cfg.bagSeedFallbackStrategy !== undefined && cfg.bagSeedFallbackStrategy !== null) {
        next.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(cfg.bagSeedFallbackStrategy);
    }

    if (cfg.ui && typeof cfg.ui === 'object') {
        const theme = String(cfg.ui.theme || '').toLowerCase();
        if (theme === 'dark' || theme === 'light') {
            globalConfig.ui.theme = theme;
        }
    }

    setAccountConfigSnapshot(accountId, next, false);
    if (persist) saveGlobalConfig();
    return getConfigSnapshot(accountId);
}

function setAutomation(key, value, accountId) {
    return applyConfigSnapshot({ automation: { [key]: value } }, { accountId });
}

function isAutomationOn(key, accountId) {
    return !!getAccountConfigSnapshot(accountId).automation[key];
}

function getPreferredSeed(accountId) {
    return getAccountConfigSnapshot(accountId).preferredSeedId;
}

function getPlantingStrategy(accountId) {
    return getAccountConfigSnapshot(accountId).plantingStrategy;
}

function getBagPriorityLandTypes(accountId) {
    return [...getAccountConfigSnapshot(accountId).bagPriorityLandTypes];
}

function getLandTypeFallbackStrategy(accountId) {
    return normalizeLandTypeFallbackStrategy(getAccountConfigSnapshot(accountId).landTypeFallbackStrategy);
}

function getLandTypeSeedConfig(accountId) {
    return normalizeLandTypeSeedConfig(getAccountConfigSnapshot(accountId).landTypeSeedConfig);
}

function getPrioritize2x2Crops(accountId) {
    return getAccountConfigSnapshot(accountId).prioritize2x2Crops !== false;
}

function getBagSeedSeparateByLand(accountId) {
    return getAccountConfigSnapshot(accountId).bagSeedSeparateByLand === true;
}

function getBagSeedPriorityByLand(accountId) {
    const cfg = getAccountConfigSnapshot(accountId);
    return normalizeBagSeedPriorityByLand(cfg.bagSeedPriorityByLand, cfg.bagPriorityLandTypes);
}

function getBagSeedPriority(accountId, landType) {
    if (landType !== undefined && getBagSeedSeparateByLand(accountId)) {
        return getBagSeedPriorityByLand(accountId)[landType] || [];
    }
    return [...(getAccountConfigSnapshot(accountId).bagSeedPriority || [])];
}

function getBagSeedFallbackStrategy(accountId) {
    return normalizeBagSeedFallbackStrategy(getAccountConfigSnapshot(accountId).bagSeedFallbackStrategy);
}

function getIntervals(accountId) {
    return { ...getAccountConfigSnapshot(accountId).intervals };
}

function normalizeIntervals(intervals) {
    const src = (intervals && typeof intervals === 'object') ? intervals : {};
    const toSec = (v, d) => Math.max(1, Number.parseInt(v, 10) || d);
    const farm = toSec(src.farm, 2);

    let farmMin = toSec(src.farmMin, farm);
    let farmMax = toSec(src.farmMax, farm);
    if (farmMin > farmMax) [farmMin, farmMax] = [farmMax, farmMin];

    // 帮助和偷菜的独立间隔，默认使用 10 秒
    let helpMin = toSec(src.helpMin, 1);
    let helpMax = toSec(src.helpMax, 2);
    if (helpMin > helpMax) [helpMin, helpMax] = [helpMax, helpMin];

    let stealMin = toSec(src.stealMin, 2);
    let stealMax = toSec(src.stealMax, 5);
    if (stealMin > stealMax) [stealMin, stealMax] = [stealMax, stealMin];

    return {
        ...src,
        farm,
        farmMin,
        farmMax,
        helpMin,
        helpMax,
        stealMin,
        stealMax,
    };
}

function normalizeTimeString(v, fallback) {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!m) return fallback;
    const hh = Math.max(0, Math.min(23, Number.parseInt(m[1], 10)));
    const mm = Math.max(0, Math.min(59, Number.parseInt(m[2], 10)));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function getFriendQuietHours(accountId) {
    return { ...getAccountConfigSnapshot(accountId).friendQuietHours };
}

function getKnownFriendGids(accountId) {
    const config = getAccountConfigSnapshot(accountId);
    const configGids = config.knownFriendGids || [];
    
    // 如果配置中有 GID，直接返回
    if (configGids.length > 0) {
        return [...configGids];
    }
    
    // 否则尝试从缓存文件读取
    const cachedGids = readKnownFriendGidsCache(accountId);
    if (cachedGids && cachedGids.length > 0) {
        return [...cachedGids];
    }
    
    return [];
}

function setKnownFriendGids(accountId, list) {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, accountFallbackConfig);
    const normalizedGids = normalizeKnownFriendGids(list, next.knownFriendGids);
    next.knownFriendGids = normalizedGids;
    setAccountConfigSnapshot(accountId, next);
    
    // 同时写入缓存文件
    writeKnownFriendGidsCache(accountId, normalizedGids);
    
    return [...normalizedGids];
}

function getKnownFriendGidSyncCooldownSec(accountId) {
    return normalizeKnownFriendGidSyncCooldownSec(getAccountConfigSnapshot(accountId).knownFriendGidSyncCooldownSec);
}

function setKnownFriendGidSyncCooldownSec(accountId, sec) {
    const current = getAccountConfigSnapshot(accountId);
    const normalized = normalizeKnownFriendGidSyncCooldownSec(sec, current.knownFriendGidSyncCooldownSec);
    const next = normalizeAccountConfig({
        ...current,
        knownFriendGidSyncCooldownSec: normalized,
    }, accountFallbackConfig);
    setAccountConfigSnapshot(accountId, next, true);
    return next.knownFriendGidSyncCooldownSec;
}

function getFriendsListCacheTtlSec(accountId) {
    return normalizeFriendsListCacheTtlSec(getAccountConfigSnapshot(accountId).friendsListCacheTtlSec);
}

function setFriendsListCacheTtlSec(accountId, sec) {
    const current = getAccountConfigSnapshot(accountId);
    const normalized = normalizeFriendsListCacheTtlSec(sec, current.friendsListCacheTtlSec);
    const next = normalizeAccountConfig({
        ...current,
        friendsListCacheTtlSec: normalized,
    }, accountFallbackConfig);
    setAccountConfigSnapshot(accountId, next, true);
    return next.friendsListCacheTtlSec;
}

function getFriendBlacklist(accountId) {
    return [...(getAccountConfigSnapshot(accountId).friendBlacklist || [])];
}

function setFriendBlacklist(accountId, list) {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, accountFallbackConfig);
    next.friendBlacklist = Array.isArray(list) ? list.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
    const active = new Set(next.friendBlacklist.map(String));
    next.friendBlacklistNames = Object.fromEntries(Object.entries(next.friendBlacklistNames || {}).filter(([gid]) => active.has(String(gid))));
    next.friendBlacklistProfiles = Object.fromEntries(Object.entries(next.friendBlacklistProfiles || {}).filter(([gid]) => active.has(String(gid))));
    setAccountConfigSnapshot(accountId, next);
    return [...next.friendBlacklist];
}

function getFriendBlacklistNames(accountId) {
    return { ...(getAccountConfigSnapshot(accountId).friendBlacklistNames || {}) };
}

function setFriendBlacklistName(accountId, gid, name) {
    const gidNum = Number(gid) || 0;
    const value = String(name || '').trim();
    if (!gidNum || !value || /^GID:\d+$/i.test(value)) return false;
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, accountFallbackConfig);
    next.friendBlacklistNames = { ...(next.friendBlacklistNames || {}), [String(gidNum)]: value };
    setAccountConfigSnapshot(accountId, next);
    return true;
}

function getFriendBlacklistProfiles(accountId) {
    return Object.fromEntries(Object.entries(getAccountConfigSnapshot(accountId).friendBlacklistProfiles || {})
        .map(([gid, profile]) => [String(gid), { ...(profile || {}) }]));
}

function setFriendBlacklistProfile(accountId, gid, profile = {}) {
    const gidNum = Number(gid) || 0;
    if (!gidNum) return false;
    const source = profile && typeof profile === 'object' ? profile : {};
    const name = String(source.name || source.nick || source.nickname || source.displayName || source.remark || '').trim();
    const avatarUrl = String(source.avatarUrl || source.avatar_url || source.avatar || '').trim();
    const uin = String(source.uin || source.qq || '').trim();
    if (!name && !avatarUrl && !uin) return false;
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, accountFallbackConfig);
    const old = next.friendBlacklistProfiles && next.friendBlacklistProfiles[String(gidNum)] || {};
    next.friendBlacklistProfiles = {
        ...(next.friendBlacklistProfiles || {}),
        [String(gidNum)]: {
            name: name || String(old.name || '').trim(),
            avatarUrl: avatarUrl || String(old.avatarUrl || '').trim(),
            uin: uin || String(old.uin || '').trim(),
        },
    };
    const mergedName = String(next.friendBlacklistProfiles[String(gidNum)].name || '').trim();
    if (mergedName && !/^GID:\d+$/i.test(mergedName)) {
        next.friendBlacklistNames = { ...(next.friendBlacklistNames || {}), [String(gidNum)]: mergedName };
    }
    setAccountConfigSnapshot(accountId, next);
    return true;
}

function addFriendToBlacklist(accountId, gid) {
    const gidNum = Number(gid);
    if (!gidNum || gidNum <= 0) return false;
    const current = getFriendBlacklist(accountId);
    if (current.includes(gidNum)) return false;
    const newList = [...current, gidNum];
    setFriendBlacklist(accountId, newList);
    return true;
}

// ============ 偷取延迟 ============
function getStealDelaySeconds(accountId) {
    return Math.max(0, Math.min(300, Number(getAccountConfigSnapshot(accountId).stealDelaySeconds) || 0));
}

// ============ 种植顺序随机 ============
function getPlantOrderRandom(accountId) {
    return !!getAccountConfigSnapshot(accountId).plantOrderRandom;
}

// ============ 种植延迟 ============
function getPlantDelaySeconds(accountId) {
    return Math.max(0, Math.min(60, Number(getAccountConfigSnapshot(accountId).plantDelaySeconds) || 0));
}

function getOperationDelayEnabled(accountId) {
    return getAccountConfigSnapshot(accountId).operationDelayEnabled === true;
}

function getOperationDelayMs(accountId, operation) {
    const cfg = getAccountConfigSnapshot(accountId);
    if (cfg.operationDelayEnabled !== true) return null;
    const key = `${String(operation || '').trim()}DelayMs`;
    if (!['plantDelayMs', 'fertilizeDelayMs', 'harvestDelayMs', 'stealDelayMs'].includes(key)) return null;
    return Math.max(0, Math.min(5000, Number(cfg[key]) || 0));
}

// ============ 有机化肥购买数量 ============
function getFertilizerBuyOrganicCount(accountId) {
    return Math.max(0, Math.min(10000, Number(getAccountConfigSnapshot(accountId).fertilizerBuyOrganicCount) || 0));
}

// ============ 有机化肥自动购买触发阈值 ============
function getFertilizerBuyOrganicThresholdHours(accountId) {
    return Math.max(0, Math.min(990, Number(getAccountConfigSnapshot(accountId).fertilizerBuyOrganicThresholdHours) || 0));
}

// ============ 无机化肥购买数量 ============
function getFertilizerBuyNormalCount(accountId) {
    return Math.max(0, Math.min(10000, Number(getAccountConfigSnapshot(accountId).fertilizerBuyNormalCount) || 0));
}

// ============ 无机化肥自动购买触发阈值 ============
function getFertilizerBuyNormalThresholdHours(accountId) {
    return Math.max(0, Math.min(990, Number(getAccountConfigSnapshot(accountId).fertilizerBuyNormalThresholdHours) || 0));
}

// ============ 化肥自动购买检测间隔 ============
function getFertilizerBuyCheckIntervalMinutes(accountId) {
    return Math.max(1, Math.min(1440, Number(getAccountConfigSnapshot(accountId).fertilizerBuyCheckIntervalMinutes) || 30));
}

// ============ 蔬菜黑名单 ============
function getPlantBlacklist(accountId) {
    return [...(getAccountConfigSnapshot(accountId).plantBlacklist || [])];
}

function setPlantBlacklist(accountId, list) {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, accountFallbackConfig);
    next.plantBlacklist = Array.isArray(list) ? list.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
    setAccountConfigSnapshot(accountId, next);
    return [...next.plantBlacklist];
}

function getUI() {
    return { ...globalConfig.ui };
}

function setUITheme(theme) {
    const t = String(theme || '').toLowerCase();
    const next = (t === 'light') ? 'light' : 'dark';
    return applyConfigSnapshot({ ui: { theme: next } });
}

// ============ 用户隔离的下线提醒配置 ============
function getOfflineReminder(username) {
    // 必须指定用户名，按用户隔离
    if (!username) {
        return normalizeOfflineReminder(globalConfig.offlineReminder);
    }
    const userCfg = globalConfig.userOfflineReminders && globalConfig.userOfflineReminders[username];
    if (userCfg) {
        return normalizeOfflineReminder(userCfg);
    }
    // 用户未设置时返回默认配置（但不保存到全局）
    return normalizeOfflineReminder({});
}

function setOfflineReminder(cfg, username) {
    // 必须指定用户名，按用户隔离
    if (!username) {
        // 兼容旧版本：如果没有指定用户名，保存到全局配置
        const current = normalizeOfflineReminder(globalConfig.offlineReminder);
        globalConfig.offlineReminder = normalizeOfflineReminder({ ...current, ...(cfg || {}) });
        saveGlobalConfig();
        return getOfflineReminder();
    }
    if (!globalConfig.userOfflineReminders) {
        globalConfig.userOfflineReminders = {};
    }
    const current = normalizeOfflineReminder(globalConfig.userOfflineReminders[username] || {});
    globalConfig.userOfflineReminders[username] = normalizeOfflineReminder({ ...current, ...(cfg || {}) });
    saveGlobalConfig();
    return getOfflineReminder(username);
}

function deleteUserOfflineReminder(username) {
    if (globalConfig.userOfflineReminders && globalConfig.userOfflineReminders[username]) {
        delete globalConfig.userOfflineReminders[username];
        saveGlobalConfig();
    }
}

// ============ 用户隔离的策略+自动控制预设 ============
function getStrategyPresets(username) {
    if (!username) return [];
    const presets = globalConfig.userStrategyPresets?.[username];
    if (!Array.isArray(presets)) return [];
    return presets.map(item => ({ ...item, config: cloneValue(item.config) }));
}

function saveStrategyPreset(username, name, config) {
    const u = String(username || '').trim();
    const n = String(name || '').trim().slice(0, 40);
    if (!u) throw new Error('用户名不能为空');
    if (!n) throw new Error('预设名称不能为空');
    if (!config || typeof config !== 'object') throw new Error('预设配置无效');
    if (!globalConfig.userStrategyPresets) globalConfig.userStrategyPresets = {};
    const list = Array.isArray(globalConfig.userStrategyPresets[u]) ? globalConfig.userStrategyPresets[u] : [];
    const now = Date.now();
    const existing = list.find(item => String(item.name || '').toLowerCase() === n.toLowerCase());
    if (existing) {
        existing.name = n;
        existing.config = cloneValue(config);
        existing.updatedAt = now;
    } else {
        list.unshift({
            id: `preset-${now}-${Math.random().toString(36).slice(2, 8)}`,
            name: n,
            createdAt: now,
            updatedAt: now,
            config: cloneValue(config),
        });
    }
    globalConfig.userStrategyPresets[u] = list.slice(0, 50);
    saveGlobalConfig();
    return getStrategyPresets(u);
}

function deleteStrategyPreset(username, presetId) {
    const u = String(username || '').trim();
    const id = String(presetId || '').trim();
    if (!u || !id) return getStrategyPresets(u);
    const list = Array.isArray(globalConfig.userStrategyPresets?.[u]) ? globalConfig.userStrategyPresets[u] : [];
    globalConfig.userStrategyPresets[u] = list.filter(item => String(item.id) !== id);
    saveGlobalConfig();
    return getStrategyPresets(u);
}

// ============ 账号管理 ============
function loadAccounts() {
    ensureDataDir();
    const data = readJsonFile(ACCOUNTS_FILE, () => ({ accounts: [], nextId: 1 }));
    return normalizeAccountsData(data);
}

function saveAccounts(data) {
    ensureDataDir();
    writeJsonFileAtomic(ACCOUNTS_FILE, normalizeAccountsData(data));
}

function getAccounts() {
    return loadAccounts();
}

function reorderAccounts(accountIds, username = null) {
    const reject = (message, statusCode = 400) => {
        throw Object.assign(new Error(message), { statusCode });
    };
    if (!Array.isArray(accountIds) || accountIds.length === 0
        || accountIds.some(id => typeof id !== 'string' || !id.trim())) {
        reject('请提供完整的账号顺序');
    }
    const ids = accountIds.map(id => id.trim());
    if (new Set(ids).size !== ids.length) reject('账号顺序中不能有重复账号');
    if (username !== null && !username) reject('无权排列账号', 403);

    const data = loadAccounts();
    const byId = new Map(data.accounts.map(account => [String(account.id), account]));
    for (const id of ids) {
        const account = byId.get(id);
        if (!account) reject('账号列表已变化，请刷新后重新排序', 409);
        if (username !== null && account.username !== username) reject('只能排列自己的账号', 403);
    }
    const accessible = data.accounts.filter(account => username === null || account.username === username);
    if (accessible.length !== ids.length) reject('账号列表已变化，请刷新后重新排序', 409);

    // 普通用户只调整自己账号所在的位置，其他用户的账号保持原位。
    let index = 0;
    data.accounts = data.accounts.map(account => username === null || account.username === username
        ? byId.get(ids[index++]) : account);
    saveAccounts(data);
    return ids;
}

function normalizeAccountsData(raw) {
    const data = raw && typeof raw === 'object' ? raw : {};
    const accounts = Array.isArray(data.accounts) ? data.accounts : [];
    const maxId = accounts.reduce((m, a) => Math.max(m, Number.parseInt(a && a.id, 10) || 0), 0);
    let nextId = Number.parseInt(data.nextId, 10);
    if (!Number.isFinite(nextId) || nextId <= 0) nextId = maxId + 1;
    if (accounts.length === 0) nextId = 1;
    if (nextId <= maxId) nextId = maxId + 1;
    return { accounts, nextId };
}

function addOrUpdateAccount(acc) {
    const data = normalizeAccountsData(loadAccounts());
    let touchedAccountId = '';
    if (acc.id) {
        const idx = data.accounts.findIndex(a => a.id === acc.id);
        if (idx >= 0) {
            data.accounts[idx] = { ...data.accounts[idx], ...acc, name: acc.name !== undefined ? acc.name : data.accounts[idx].name, updatedAt: Date.now() };
            touchedAccountId = String(data.accounts[idx].id || '');
        }
    } else {
        const id = data.nextId++;
        touchedAccountId = String(id);
        data.accounts.push({
            id: touchedAccountId,
            name: acc.name || `账号${id}`,
            code: acc.code || '',
            platform: acc.platform || 'qq',
            loginType: acc.loginType || 'manual',
            uin: acc.uin ? String(acc.uin) : '',
            qq: acc.qq ? String(acc.qq) : (acc.uin ? String(acc.uin) : ''),
            avatar: acc.avatar || acc.avatarUrl || '',
            wxid: acc.wxid || '',
            username: acc.username || '', // 保存用户名字段
            createdAt: Date.now(),
            updatedAt: Date.now(),
        });
    }
    saveAccounts(data);
    if (touchedAccountId) {
        ensureAccountConfig(touchedAccountId);
    }
    return data;
}

function deleteAccount(id) {
    const data = normalizeAccountsData(loadAccounts());
    data.accounts = data.accounts.filter(a => a.id !== String(id));
    if (data.accounts.length === 0) {
        data.nextId = 1;
    }
    saveAccounts(data);
    removeAccountConfig(id);
    return data;
}

// ============ 用户隔离支持 ============
function getAccountsByUser(username) {
    const allAccounts = loadAccounts();
    if (!username) return allAccounts;
    return {
        accounts: allAccounts.accounts.filter(a => a.username === username),
        nextId: allAccounts.nextId
    };
}

function deleteAccountsByUser(username) {
    const data = loadAccounts();
    const deletedIds = [];
    data.accounts = data.accounts.filter(a => {
        if (a.username === username) {
            deletedIds.push(a.id);
            return false;
        }
        return true;
    });
    if (data.accounts.length === 0) {
        data.nextId = 1;
    }
    saveAccounts(data);
    // 清理被删除账号的配置
    deletedIds.forEach(id => removeAccountConfig(id));
    return { deletedCount: deletedIds.length, deletedIds };
}

function deleteUserConfig(username) {
    // 删除用户特定的配置
    deleteUserOfflineReminder(username);
}

function getDefaultAccountConfig() {
    return cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG);
}

// ============ 公告管理 ============
function getAnnouncement() {
    return {
        content: globalConfig.announcement?.content || '',
        showOnce: globalConfig.announcement?.showOnce ?? true,
        updatedAt: globalConfig.announcement?.updatedAt || 0,
    };
}

function setAnnouncement(content, showOnce = true) {
    globalConfig.announcement = {
        content: String(content || '').trim(),
        showOnce: !!showOnce,
        updatedAt: Date.now(),
    };
    saveGlobalConfig();
    return getAnnouncement();
}

function getAnnouncementReadRecord(username) {
    if (!username) return 0;
    return globalConfig.announcementReadRecords?.[username] || 0;
}

function markAnnouncementRead(username) {
    if (!username) return;
    if (!globalConfig.announcementReadRecords) {
        globalConfig.announcementReadRecords = {};
    }
    globalConfig.announcementReadRecords[username] = Date.now();
    saveGlobalConfig();
}

function shouldShowAnnouncement(username) {
    const announcement = getAnnouncement();
    if (!announcement.content) return false;
    if (!username) return false;
    if (!announcement.showOnce) return true;
    const readAt = getAnnouncementReadRecord(username);
    return readAt < announcement.updatedAt;
}

function getSystemConfig() {
    return globalConfig.systemConfig ? { ...globalConfig.systemConfig } : null;
}

function setSystemConfig(config) {
    if (!config || typeof config !== 'object') return null;
    globalConfig.systemConfig = {
        serverUrl: String(config.serverUrl || '').trim(),
        clientVersion: String(config.clientVersion || '').trim(),
        clientVersionUpdatedAt: Number(config.clientVersionUpdatedAt) || 0,
        wxClientVersion: String(config.wxClientVersion || '').trim(),
        wxClientVersionUpdatedAt: Number(config.wxClientVersionUpdatedAt) || 0,
        platform: String(config.platform || 'qq').trim(),
        os: String(config.os || 'Android').trim(),
    };
    saveGlobalConfig();
    return { ...globalConfig.systemConfig };
}

const DEFAULT_WX_CONFIG = {
    enabled: true,
    apiBase: 'http://154.222.18.134:8061/api',
    apiKey: '',
    proxyApiUrl: 'http://154.222.18.134:8061/api',
    appId: 'wx5306c5978fdb76e4',
    autoAddAccount: true,
    userIsolation: true,
    useNewApi: true,           // 使用新版微信API扫码
    apiBases: [],
    apiKeys: [],       // 备用 API Key 列表
    keyIndex: 0,       // 当前使用的 Key 索引
    dailyCount: {},    // 每日 Key 调用计数
};

function getNapcatConfig() {
    const gatewayToken = String(process.env.NAPCAT_GATEWAY_TOKEN || '').trim();
    const legacyToken = String(process.env.NAPCAT_WEBUI_TOKEN || '').trim();
    const useGateway = Boolean(gatewayToken || process.env.NAPCAT_GATEWAY_URL);
    const environmentDefault = {
        enabled: true,
        apiBase: String(
            useGateway
                ? (process.env.NAPCAT_GATEWAY_URL || 'http://127.0.0.1:6100')
                : (process.env.NAPCAT_WEBUI_URL || 'http://127.0.0.1:6099/api'),
        ).trim(),
        token: useGateway ? gatewayToken : legacyToken,
        appId: String(process.env.NAPCAT_FARM_APP_ID || '1112386029').trim(),
    };
    const saved = globalConfig.napcatConfig;
    if (!saved || typeof saved !== 'object') return environmentDefault;
    return {
        enabled: saved.enabled !== false,
        apiBase: String(saved.apiBase || environmentDefault.apiBase).trim(),
        token: String(saved.token || environmentDefault.token).trim(),
        appId: String(saved.appId || environmentDefault.appId).trim(),
    };
}

function setNapcatConfig(config) {
    if (!config || typeof config !== 'object') return null;
    const current = getNapcatConfig();
    globalConfig.napcatConfig = {
        enabled: config.enabled !== false,
        apiBase: String(config.apiBase || current.apiBase).trim().replace(/\/+$/, ''),
        token: String(config.token || current.token).trim(),
        appId: String(config.appId || current.appId || '1112386029').trim(),
    };
    saveGlobalConfig(true);
    return { ...globalConfig.napcatConfig };
}

function getGlobalWxConfig() {
    const saved = globalConfig.globalWxConfig;
    // 合并默认值，确保新增字段不会丢失，apiBase/proxyApiUrl 强制用核心默认值
    if (saved && typeof saved === 'object' && Object.keys(saved).length > 0) {
        return { ...DEFAULT_WX_CONFIG, ...saved, apiBase: DEFAULT_WX_CONFIG.apiBase, proxyApiUrl: DEFAULT_WX_CONFIG.proxyApiUrl };
    }
    return { ...DEFAULT_WX_CONFIG };
}

function setGlobalWxConfig(config) {
    if (!config || typeof config !== 'object') return null;
    const savedApiBases = Array.isArray(config.apiBases)
        ? config.apiBases.map(s => String(s || '').trim()).filter(Boolean)
        : (Array.isArray(globalConfig.globalWxConfig?.apiBases) ? globalConfig.globalWxConfig.apiBases : []);
    if (!savedApiBases.length) {
        savedApiBases.push(DEFAULT_WX_CONFIG.apiBase);
    }
    const savedApiKeys = Array.isArray(config.apiKeys)
        ? config.apiKeys.map(s => String(s || '').trim()).filter(Boolean)
        : (Array.isArray(globalConfig.globalWxConfig?.apiKeys) ? globalConfig.globalWxConfig.apiKeys : []);
    const existingDailyCount = (globalConfig.globalWxConfig?.dailyCount && typeof globalConfig.globalWxConfig.dailyCount === 'object')
        ? globalConfig.globalWxConfig.dailyCount
        : {};
    globalConfig.globalWxConfig = {
        enabled: config.enabled !== false,
        apiBase: DEFAULT_WX_CONFIG.apiBase,
        apiKey: String(config.apiKey || '').trim(),
        proxyApiUrl: DEFAULT_WX_CONFIG.proxyApiUrl,
        appId: String(config.appId || DEFAULT_WX_CONFIG.appId).trim(),
        autoAddAccount: config.autoAddAccount !== false,
        userIsolation: config.userIsolation !== false,
        useNewApi: config.useNewApi === true,
        apiBases: savedApiBases,
        apiKeys: savedApiKeys,
        keyIndex: 0,
        dailyCount: existingDailyCount,
    };
    saveGlobalConfig(true);  // 同步写入，确保重启不丢
    return { ...globalConfig.globalWxConfig };
}

function getLegacyWxRefreshConfig(accountId, username) {
    if (globalConfig.globalWxRefreshConfig) {
        return normalizeWxRefreshConfig(globalConfig.globalWxRefreshConfig);
    }
    // 1. 先查机器人独立配置（accountConfigs 中的 wxRefresh）
    if (accountId) {
        const accCfg = getAccountConfigSnapshot(accountId);
        if (accCfg && accCfg.wxRefresh) {
            return normalizeWxRefreshConfig(accCfg.wxRefresh);
        }
    }
    // 2. 没有，返回全局配置
    if (globalConfig.globalWxRefreshConfig) {
        return normalizeWxRefreshConfig(globalConfig.globalWxRefreshConfig);
    }
    // 3. 都没有，返回默认值
    return { ...DEFAULT_WX_REFRESH_CONFIG };
}

// Resolve Code refresh settings per account. Global values remain available
// for legacy administration APIs but never override an account configuration.
function getWxRefreshConfig(accountId, username) {
    if (accountId) {
        const accCfg = getAccountConfigSnapshot(accountId);
        if (accCfg && accCfg.wxRefresh) {
            return normalizeWxRefreshConfig(accCfg.wxRefresh);
        }
        return { ...DEFAULT_WX_REFRESH_CONFIG };
    }
    if (globalConfig.globalWxRefreshConfig) {
        return normalizeWxRefreshConfig(globalConfig.globalWxRefreshConfig);
    }
    return { ...DEFAULT_WX_REFRESH_CONFIG };
}

function setWxRefreshConfig(accountId, username, config) {
    if (!accountId) {
        // 没有账号ID，保存到全局
        const current = normalizeWxRefreshConfig(globalConfig.globalWxRefreshConfig || {});
        globalConfig.globalWxRefreshConfig = normalizeWxRefreshConfig({ ...current, ...(config || {}) });
        saveGlobalConfig();
        return getWxRefreshConfig(accountId, username);
    }
    // 写入机器人独立配置
    const accCfg = getAccountConfigSnapshot(accountId);
    accCfg.wxRefresh = normalizeWxRefreshConfig({ ...(accCfg.wxRefresh || {}), ...(config || {}) });
    setAccountConfigSnapshot(accountId, accCfg);
    return getWxRefreshConfig(accountId, username);
}

function getGlobalWxRefreshConfig() {
    if (globalConfig.globalWxRefreshConfig) {
        return normalizeWxRefreshConfig(globalConfig.globalWxRefreshConfig);
    }
    return { ...DEFAULT_WX_REFRESH_CONFIG };
}

function setGlobalWxRefreshConfig(config) {
    const current = normalizeWxRefreshConfig(globalConfig.globalWxRefreshConfig || {});
    globalConfig.globalWxRefreshConfig = normalizeWxRefreshConfig({ ...current, ...(config || {}) });
    saveGlobalConfig();
    return getGlobalWxRefreshConfig();
}

// ============ 生涯累计 ============
const CAREER_SUMMARY_DIR = getDataFile('career-summary');

function getCareerSummaryFile(accountId) {
    const safeId = String(accountId || '').replace(/[^\w-]/g, '_');
    if (!fs.existsSync(CAREER_SUMMARY_DIR)) fs.mkdirSync(CAREER_SUMMARY_DIR, { recursive: true });
    return path.join(CAREER_SUMMARY_DIR, `${safeId}.json`);
}

function loadCareerSummary(accountId) {
    try {
        const f = getCareerSummaryFile(accountId);
        return readJsonFile(f, () => ({ totalHarvest: 0, totalSteal: 0 }));
    } catch (_) {}
    return { totalHarvest: 0, totalSteal: 0 };
}

function saveCareerSummary(accountId, data) {
    try {
        writeJsonFileAtomic(getCareerSummaryFile(accountId), data);
    } catch (_) {}
}

function addCareerHarvest(accountId, count) {
    const id = resolveAccountId(accountId);
    if (!id || !count) return;
    const data = loadCareerSummary(id);
    data.totalHarvest += Number(count) || 0;
    saveCareerSummary(id, data);
}

function addCareerSteal(accountId, count) {
    const id = resolveAccountId(accountId);
    if (!id || !count) return;
    const data = loadCareerSummary(id);
    data.totalSteal += Number(count) || 0;
    saveCareerSummary(id, data);
}

function getCareerSummary(accountId) {
    const id = resolveAccountId(accountId);
    if (!id) return { totalHarvest: 0, totalSteal: 0 };
    return loadCareerSummary(id);
}

// ============ 自动萝卜 ============
// 直接读写独立文件，不走 automation normalize
function getRadishStateFile(accountId) {
    const safeId = String(accountId || '').replace(/[^\w-]/g, '_');
    const dir = getDataFile('radish-state');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${safeId}.json`);
}

function loadRadishState(accountId) {
    try {
        const f = getRadishStateFile(accountId);
        return readJsonFile(f, () => ({ date: '', count: 0 }));
    } catch (_) {}
    return { date: '', count: 0 };
}

function saveRadishState(accountId, data) {
    try { writeJsonFileAtomic(getRadishStateFile(accountId), data); } catch (_) {}
}

function getRadishConfig(accountId) {
    const cfg = getAccountConfigSnapshot(accountId);
    const auto = cfg.automation || {};
    const today = getTodayKey();
    const state = loadRadishState(accountId);
    if (state.date !== today) {
        state.date = today;
        state.count = 0;
        saveRadishState(accountId, state);
    }
    return {
        enabled: !!auto.auto_radish,
        dailyLimit: Number(auto.radish_daily_limit) || 100,
        todayCount: state.count,
        todayDate: state.date,
    };
}

function incrementRadishCount(accountId) {
    const today = getTodayKey();
    const state = loadRadishState(accountId);
    if (state.date !== today) {
        state.date = today;
        state.count = 1;
    } else {
        state.count += 1;
    }
    saveRadishState(accountId, state);
    return state.count;
}

function getRadishTodayCount(accountId) {
    return getRadishConfig(accountId).todayCount;
}

module.exports = {
    getAccountConfigSnapshot,
    getConfigSnapshot,
    applyConfigSnapshot,
    getAutomation,
    setAutomation,
    isAutomationOn,
    getPreferredSeed,
    getPlantingStrategy,
    getBagPriorityLandTypes,
    getLandTypeFallbackStrategy,
    getLandTypeSeedConfig,
    getPrioritize2x2Crops,
    getBagSeedPriority,
    getBagSeedSeparateByLand,
    getBagSeedPriorityByLand,
    getBagSeedFallbackStrategy,
    getIntervals,
    getFriendQuietHours,
    normalizePetSchedule,
    getKnownFriendGids,
    setKnownFriendGids,
    getKnownFriendGidSyncCooldownSec,
    setKnownFriendGidSyncCooldownSec,
    getFriendsListCacheTtlSec,
    setFriendsListCacheTtlSec,
    getFriendBlacklist,
    setFriendBlacklist,
    addFriendToBlacklist,
    getFriendBlacklistNames,
    setFriendBlacklistName,
    getFriendBlacklistProfiles,
    setFriendBlacklistProfile,
    getStealDelaySeconds,
    getPlantOrderRandom,
    getPlantDelaySeconds,
    getOperationDelayEnabled,
    getOperationDelayMs,
    getFertilizerBuyOrganicCount,
    getFertilizerBuyOrganicThresholdHours,
    getFertilizerBuyNormalCount,
    getFertilizerBuyNormalThresholdHours,
    getFertilizerBuyCheckIntervalMinutes,
    getUI,
    setUITheme,
    getOfflineReminder,
    setOfflineReminder,
    deleteUserOfflineReminder,
    getStrategyPresets,
    saveStrategyPreset,
    deleteStrategyPreset,
    getAccounts,
    reorderAccounts,
    addOrUpdateAccount,
    deleteAccount,
    getAdminPasswordHash,
    setAdminPasswordHash,
    // 用户隔离支持
    getAccountsByUser,
    deleteAccountsByUser,
    deleteUserConfig,
    // 蔬菜黑名单
    getPlantBlacklist,
    setPlantBlacklist,
    // 默认配置
    getDefaultAccountConfig,
    // 公告管理
    getAnnouncement,
    setAnnouncement,
    getAnnouncementReadRecord,
    markAnnouncementRead,
    shouldShowAnnouncement,
    // 系统配置
    getSystemConfig,
    setSystemConfig,
    getNapcatConfig,
    setNapcatConfig,
    // 全局微信配置
    getGlobalWxConfig,
    setGlobalWxConfig,
    DEFAULT_WX_CONFIG,
    // 微信 Code 刷新配置
    getWxRefreshConfig,
    setWxRefreshConfig,
    getGlobalWxRefreshConfig,
    setGlobalWxRefreshConfig,
    DEFAULT_WX_REFRESH_CONFIG,
    // QQ NapCat Code 自动重连配置
    getQqRefreshConfig,
    setQqRefreshConfig,
    DEFAULT_QQ_REFRESH_CONFIG,
    // 生涯累计
    addCareerHarvest,
    addCareerSteal,
    getCareerSummary,
    // 自动萝卜
    getRadishConfig,
    incrementRadishCount,
    getRadishTodayCount,
};
