// @ts-nocheck
/**
 * Typed runtime scheduler.  The generated scheduler.js is consumed by the
 * CommonJS worker, while this source provides the single typed implementation
 * for timer lifecycle, overlap protection and diagnostics.
 */
const { createModuleLogger } = require('./logger');
const schedulerLogger = createModuleLogger('scheduler');
const schedulerRegistry = new Map();
function toDelayMs(value, fallbackMs = 0) {
    const n = Number(value);
    if (!Number.isFinite(n))
        return Math.max(0, fallbackMs | 0);
    return Math.max(0, Math.floor(n));
}
function ensureNamespaceStore(namespace) {
    const key = String(namespace || 'default');
    const existed = schedulerRegistry.get(key);
    if (existed)
        return existed;
    const created = { namespace: key, createdAt: Date.now(), timers: new Map() };
    schedulerRegistry.set(key, created);
    return created;
}
function normalizeTaskSnapshot(taskName, meta) {
    const item = meta || {};
    return {
        name: String(taskName || ''),
        kind: item.kind || 'timeout',
        delayMs: Math.max(0, Number(item.delayMs) || 0),
        createdAt: Number(item.createdAt) || 0,
        nextRunAt: Number(item.nextRunAt) || 0,
        lastRunAt: Number(item.lastRunAt) || 0,
        runCount: Number(item.runCount) || 0,
        running: !!item.running,
        preventOverlap: item.preventOverlap !== false,
    };
}
function getSchedulerRegistrySnapshot(namespace = '') {
    const ns = String(namespace || '').trim();
    const list = [];
    for (const [name, store] of schedulerRegistry.entries()) {
        if (ns && name !== ns)
            continue;
        const tasks = [...store.timers.entries()]
            .map(([taskName, meta]) => normalizeTaskSnapshot(taskName, meta))
            .sort((a, b) => a.name.localeCompare(b.name));
        list.push({ namespace: name, createdAt: Number(store.createdAt) || 0, taskCount: tasks.length, tasks });
    }
    list.sort((a, b) => a.namespace.localeCompare(b.namespace));
    return { generatedAt: Date.now(), schedulerCount: list.length, schedulers: list };
}
function createScheduler(namespace = 'default') {
    const name = String(namespace || 'default');
    const store = ensureNamespaceStore(name);
    const timers = store.timers;
    function clear(taskName) {
        const key = String(taskName || '');
        const entry = timers.get(key);
        if (!entry)
            return false;
        timers.delete(key);
        if (entry.kind === 'interval')
            clearInterval(entry.handle);
        else
            clearTimeout(entry.handle);
        return true;
    }
    function clearAll() {
        for (const key of [...timers.keys()])
            clear(key);
    }
    function setTimeoutTask(taskName, delayMs, taskFn) {
        const key = String(taskName || '');
        if (!key)
            throw new Error('taskName 不能为空');
        if (typeof taskFn !== 'function')
            throw new Error(`timeout 任务 ${key} 缺少回调函数`);
        clear(key);
        const delay = toDelayMs(delayMs);
        const entry = {
            kind: 'timeout', delayMs: delay, createdAt: Date.now(), nextRunAt: Date.now() + delay,
            lastRunAt: 0, runCount: 0, running: false, preventOverlap: true, handle: null,
        };
        const handle = setTimeout(async () => {
            const current = timers.get(key);
            if (!current || current.handle !== handle)
                return;
            current.running = true;
            current.lastRunAt = Date.now();
            current.runCount += 1;
            try {
                await taskFn();
            }
            catch (error) {
                schedulerLogger.warn(`[${name}] timeout 任务执行失败: ${key}`, {
                    module: 'scheduler', scope: name, task: key,
                    error: error && error.message ? error.message : String(error),
                });
            }
            finally {
                const after = timers.get(key);
                if (after && after.handle === handle)
                    timers.delete(key);
            }
        }, delay);
        entry.handle = handle;
        timers.set(key, entry);
        return handle;
    }
    function setIntervalTask(taskName, intervalMs, taskFn, options = {}) {
        const key = String(taskName || '');
        if (!key)
            throw new Error('taskName 不能为空');
        if (typeof taskFn !== 'function')
            throw new Error(`interval 任务 ${key} 缺少回调函数`);
        clear(key);
        const delay = Math.max(1, toDelayMs(intervalMs, 1000));
        const preventOverlap = options.preventOverlap !== false;
        const entry = {
            kind: 'interval', delayMs: delay, createdAt: Date.now(), nextRunAt: Date.now() + delay,
            lastRunAt: 0, runCount: 0, running: false, preventOverlap, handle: null,
        };
        const runner = async () => {
            const current = timers.get(key);
            if (!current || (preventOverlap && current.running))
                return;
            current.running = true;
            current.lastRunAt = Date.now();
            current.runCount += 1;
            try {
                await taskFn();
            }
            catch (error) {
                schedulerLogger.warn(`[${name}] interval 任务执行失败: ${key}`, {
                    module: 'scheduler', scope: name, task: key,
                    error: error && error.message ? error.message : String(error),
                });
            }
            finally {
                const updated = timers.get(key);
                if (updated) {
                    updated.running = false;
                    updated.nextRunAt = Date.now() + delay;
                }
            }
        };
        if (options.runImmediately)
            Promise.resolve().then(runner).catch(() => null);
        entry.handle = setInterval(runner, delay);
        timers.set(key, entry);
        return entry.handle;
    }
    return {
        setTimeoutTask, setIntervalTask, clear, clearAll,
        has: taskName => timers.has(String(taskName || '')),
        getTaskNames: () => [...timers.keys()],
        getSnapshot: () => getSchedulerRegistrySnapshot(name).schedulers[0] || {
            namespace: name, createdAt: Date.now(), taskCount: 0, tasks: [],
        },
    };
}
module.exports = { createScheduler, getSchedulerRegistrySnapshot };
