'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

// One account worker owns one lock. AsyncLocalStorage makes nested calls from
// the same automation task re-entrant while still serializing unrelated tasks.
const storage = new AsyncLocalStorage();
let tail = Promise.resolve();
let active = null;
let waiting = 0;

function runExclusiveAutomationTask(name, task, options = {}) {
    if (typeof task !== 'function') throw new TypeError('automation task must be a function');
    const current = storage.getStore();
    if (!options.detached && current && current.lockToken === active) return Promise.resolve().then(task);

    const lockToken = Symbol(String(name || 'automation'));
    const previous = tail;
    let release;
    tail = new Promise(resolve => { release = resolve; });
    waiting++;
    return previous.then(async () => {
        waiting--;
        active = lockToken;
        try {
            return await storage.run({ lockToken }, task);
        } finally {
            if (active === lockToken) active = null;
            release();
        }
    });
}

function isAutomationTaskRunning() {
    return active !== null;
}

function resetAutomationLock() {
    // The queue is intentionally not force-cancelled; callers should await the
    // current task. This hook is for tests and worker shutdown diagnostics.
    return { running: isAutomationTaskRunning() };
}

module.exports = {
    hasWaitingAutomationTasks: () => waiting > 0,
    runExclusiveAutomationTask,
    isAutomationTaskRunning,
    resetAutomationLock,
};
