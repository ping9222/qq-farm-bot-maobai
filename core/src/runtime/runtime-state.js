const EventEmitter = require('node:events');
const { createModuleLogger } = require('../services/logger');
const { loadPersistedStats } = require('../services/stats');
const { formatLocalDateTime24, getTodayKey } = require('../utils/date-utils');
const { getStateDatabase } = require('../persistence/sqlite-state');

// The broadcast buffer is global; the database retains this many rows per account.
const RUNTIME_LOG_MEMORY_LIMIT = 1000;
const RUNTIME_LOG_CATEGORY_LIMIT = 100;
const RUNTIME_LOG_ACCOUNT_LIMIT = RUNTIME_LOG_CATEGORY_LIMIT * 3;
const ACCOUNT_LOG_MEMORY_LIMIT = 2000;

function pruneLogEntries(entries, max = RUNTIME_LOG_MEMORY_LIMIT) {
    if (entries.length > max) entries.splice(0, entries.length - max);
}

function matchesLogModule(log, moduleName) {
    const logModule = String(log?.meta?.module || log?.module || '');
    if (moduleName === 'system') {
        const isSystemTag = String(log?.tag || '') === '系统' || String(log?.tag || '') === '错误';
        return logModule === 'system' || isSystemTag;
    }
    if (logModule === moduleName) return true;
    return (moduleName === 'ranch' && String(log?.tag || '') === '牧场')
        || (moduleName === 'farm' && String(log?.tag || '') === '农场');
}

function createRuntimeState(options) {
    const {
        store,
        operationKeys = [],
    } = options;

    const workers = {};
    let stateDatabase = null;
    try {
        stateDatabase = getStateDatabase();
    } catch {
        stateDatabase = null;
    }
    const restoreEvents = (stream, limit) => {
        if (!stateDatabase) return [];
        return stateDatabase.listEvents(stream, '', limit).map(event => ({
            ...(event.value || {}),
            id: event.id,
            ts: Number((event.value || {}).ts) || event.createdAt,
        }));
    };
    const globalLogs = restoreEvents('runtime-log', RUNTIME_LOG_MEMORY_LIMIT);
    const accountLogs = restoreEvents('account-log', ACCOUNT_LOG_MEMORY_LIMIT);
    if (stateDatabase) {
        try {
            stateDatabase.trimRuntimeLogsPerAccount('runtime-log', RUNTIME_LOG_CATEGORY_LIMIT);
        } catch {
            // Retention must not prevent runtime startup.
        }
    }
    const runtimeEvents = new EventEmitter();
    let configRevision = Date.now();
    const runtimeLogger = createModuleLogger('runtime');
    let persistedLogWrites = 0;

    function persistEvent(stream, entry, accountId = '') {
        if (!stateDatabase) return 0;
        try {
            const id = stateDatabase.appendEvent(stream, accountId, entry, entry.ts || Date.now());
            persistedLogWrites++;
            if (persistedLogWrites % 100 === 0) {
                stateDatabase.trimRuntimeLogsPerAccount('runtime-log', RUNTIME_LOG_CATEGORY_LIMIT);
                stateDatabase.trimEvents('account-log', ACCOUNT_LOG_MEMORY_LIMIT);
            }
            return id;
        } catch {
            return 0;
        }
    }

    function appendWorkerLog(entry) {
        const payload = (entry && typeof entry === 'object') ? entry : {};
        const id = persistEvent('runtime-log', payload, payload.accountId);
        if (id) payload.id = id;
        globalLogs.push(payload);
        pruneLogEntries(globalLogs, RUNTIME_LOG_MEMORY_LIMIT);
        return payload;
    }

    function nextConfigRevision() {
        configRevision += 1;
        return configRevision;
    }

    function buildConfigSnapshotForAccount(accountId) {
        return {
            automation: store.getAutomation(accountId),
            plantingStrategy: store.getPlantingStrategy(accountId),
            bagPriorityLandTypes: store.getBagPriorityLandTypes(accountId),
            landTypeFallbackStrategy: store.getLandTypeFallbackStrategy(accountId),
            landTypeSeedConfig: store.getLandTypeSeedConfig(accountId),
            preferredSeedId: store.getPreferredSeed(accountId),
            intervals: store.getIntervals(accountId),
            friendQuietHours: store.getFriendQuietHours(accountId),
            fastFarming: store.getConfigSnapshot(accountId).fastFarming,
            idleEntertainment: store.getConfigSnapshot(accountId).idleEntertainment,
            scheduledBad: store.getConfigSnapshot(accountId).scheduledBad,
            friendAutomationSchedule: store.getConfigSnapshot(accountId).friendAutomationSchedule,
            petSchedule: store.getConfigSnapshot(accountId).petSchedule,
            friendBlacklist: store.getFriendBlacklist(accountId),
            plantBlacklist: store.getPlantBlacklist(accountId),
            knownFriendGids: store.getKnownFriendGids(accountId),
            knownFriendGidSyncCooldownSec: store.getKnownFriendGidSyncCooldownSec(accountId),
            bagSeedPriority: store.getBagSeedPriority(accountId),
            bagSeedSeparateByLand: store.getBagSeedSeparateByLand(accountId),
            bagSeedPriorityByLand: store.getBagSeedPriorityByLand(accountId),
            bagSeedFallbackStrategy: store.getBagSeedFallbackStrategy(accountId),
            prioritize2x2Crops: store.getPrioritize2x2Crops(accountId),
            operationDelayEnabled: store.getOperationDelayEnabled(accountId),
            plantDelayMs: store.getConfigSnapshot(accountId).plantDelayMs,
            fertilizeDelayMs: store.getConfigSnapshot(accountId).fertilizeDelayMs,
            harvestDelayMs: store.getConfigSnapshot(accountId).harvestDelayMs,
            stealDelayMs: store.getConfigSnapshot(accountId).stealDelayMs,
            __revision: configRevision,
        };
    }

    function log(tag, msg, extra = {}) {
        const time = formatLocalDateTime24(new Date());
        const level = tag === '错误' ? 'error' : 'info';
        runtimeLogger[level](msg, { tag, ...extra });
        const moduleName = (tag === '系统' || tag === '错误') ? 'system' : '';
        const entry = {
            time,
            tag,
            msg,
            meta: moduleName ? { module: moduleName } : {},
            ts: Date.now(),
            ...extra,
        };
        entry._searchText = `${entry.msg || ''} ${entry.tag || ''} ${JSON.stringify(entry.meta || {})}`.toLowerCase();
        appendWorkerLog(entry);
        runtimeEvents.emit('log', entry);
    }

    function addAccountLog(action, msg, accountId = '', accountName = '', extra = {}) {
        const entry = {
            time: formatLocalDateTime24(new Date()),
            ts: Date.now(),
            action,
            msg,
            accountId: accountId ? String(accountId) : '',
            accountName: accountName || '',
            ...extra,
        };
        const persistedId = persistEvent('account-log', entry, entry.accountId);
        if (persistedId) entry.id = persistedId;
        accountLogs.push(entry);
        pruneLogEntries(accountLogs, ACCOUNT_LOG_MEMORY_LIMIT);
        runtimeEvents.emit('account_log', entry);
    }

    function clearPersistedLogs(accountId = '', moduleName = '') {
        if (!stateDatabase) return 0;
        try {
            return stateDatabase.clearEvents('runtime-log', String(accountId || ''), moduleName);
        } catch {
            return 0;
        }
    }

    function getPersistedLogs(accountId = '', limit = RUNTIME_LOG_ACCOUNT_LIMIT) {
        if (!stateDatabase) return [];
        try {
            const max = Math.max(1, Math.min(RUNTIME_LOG_ACCOUNT_LIMIT, Number(limit) || RUNTIME_LOG_ACCOUNT_LIMIT));
            return stateDatabase.listEvents('runtime-log', String(accountId || ''), max).map(event => ({
                ...(event.value || {}),
                id: event.id,
                accountId: event.accountId,
                ts: Number((event.value || {}).ts) || event.createdAt,
            }));
        } catch {
            return [];
        }
    }

    function normalizeStatusForPanel(data, accountId, accountName) {
        const src = (data && typeof data === 'object') ? data : {};
        const ops = (src.operations && typeof src.operations === 'object') ? { ...src.operations } : {};
        for (const k of operationKeys) {
            if (ops[k] === undefined || ops[k] === null || Number.isNaN(Number(ops[k]))) {
                ops[k] = 0;
            } else {
                ops[k] = Number(ops[k]);
            }
        }
        return {
            ...src,
            accountId,
            accountName,
            operations: ops,
        };
    }

    function buildDefaultOperations() {
        const ops = {};
        for (const k of operationKeys) ops[k] = 0;
        return ops;
    }

    function buildDefaultStatus(accountId) {
        const id = String(accountId || '');
        const operations = buildDefaultOperations();
        let totalSteal = 0;

        if (id) {
            const saved = loadPersistedStats(id);
            const todayKey = getTodayKey();
            if (saved) {
                if (saved.date === todayKey && saved.operations) {
                    for (const k of operationKeys) {
                        if (saved.operations[k] !== undefined) {
                            operations[k] = Number(saved.operations[k]) || 0;
                        }
                    }
                }
                if (typeof saved.totalSteal === 'number') {
                    totalSteal = saved.totalSteal;
                }
            }
        }

        return {
            connection: { connected: false },
            status: { name: '', level: 0, gold: 0, exp: 0, platform: 'qq' },
            uptime: 0,
            operations,
            totalSteal,
            sessionExpGained: 0,
            sessionGoldGained: 0,
            sessionCouponGained: 0,
            lastExpGain: 0,
            lastGoldGain: 0,
            tongQiGiftCount: operations.tongQiGift || 0,
            limits: {},
            wsError: null,
            connectionDiagnostics: null,
            loginSessionId: '',
            automation: store.getAutomation(accountId),
            preferredSeed: store.getPreferredSeed(accountId),
            expProgress: { current: 0, needed: 0, level: 0 },
            configRevision,
            accountId: id,
        };
    }

    function filterLogs(list, filters = {}) {
        const f = filters || {};
        const keyword = String(f.keyword || '').trim().toLowerCase();
        const keywordTerms = keyword ? keyword.split(/\s+/).filter(Boolean) : [];
        const tag = String(f.tag || '').trim();
        const moduleName = String(f.module || '').trim();
        const eventName = String(f.event || '').trim();
        const isWarn = f.isWarn;
        const timeFromMs = f.timeFrom ? Date.parse(String(f.timeFrom)) : Number.NaN;
        const timeToMs = f.timeTo ? Date.parse(String(f.timeTo)) : Number.NaN;
        return (list || []).filter((l) => {
            const logMs = Number(l && l.ts) || Date.parse(String((l && l.time) || ''));
            if (Number.isFinite(timeFromMs) && Number.isFinite(logMs) && logMs < timeFromMs) return false;
            if (Number.isFinite(timeToMs) && Number.isFinite(logMs) && logMs > timeToMs) return false;
            if (tag && String(l.tag || '') !== tag) return false;
            if (moduleName && !matchesLogModule(l, moduleName)) return false;
            if (eventName && String((l.meta || {}).event || '') !== eventName) return false;
            if (isWarn !== undefined && isWarn !== null && String(isWarn) !== '') {
                const expected = String(isWarn) === '1' || String(isWarn).toLowerCase() === 'true';
                if (!!l.isWarn !== expected) return false;
            }
            if (keywordTerms.length > 0) {
                const text = String(l._searchText || `${l.msg || ''} ${l.tag || ''}`).toLowerCase();
                for (const term of keywordTerms) {
                    if (!text.includes(term)) return false;
                }
            }
            return true;
        });
    }

    return {
        workers,
        globalLogs,
        accountLogs,
        runtimeEvents,
        nextConfigRevision,
        buildConfigSnapshotForAccount,
        log,
        addAccountLog,
        normalizeStatusForPanel,
        buildDefaultStatus,
        filterLogs,
        appendWorkerLog,
        clearPersistedLogs,
        getPersistedLogs,
    };
}

module.exports = {
    createRuntimeState,
    matchesLogModule,
};
