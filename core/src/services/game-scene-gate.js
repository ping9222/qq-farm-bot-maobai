'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const context = new AsyncLocalStorage();
const waiting = [];
let readers = 0;
let writer = null;

function drain() {
    if (writer || !waiting.length) return;
    if (waiting[0].exclusive) {
        if (readers) return;
        const entry = waiting.shift();
        writer = entry.token;
        entry.start();
    } else {
        while (waiting.length && !waiting[0].exclusive) {
            readers++;
            waiting.shift().start();
        }
    }
}

function run(exclusive, task) {
    // Only the scene owner may bypass the barrier; unrelated callbacks wait.
    if (writer && context.getStore() === writer) return Promise.resolve().then(task);
    const token = Symbol('game-scene');
    let start;
    const admitted = new Promise(resolve => { start = resolve; });
    // Register continuations in the caller's async context. Running the task
    // directly from drain() inherits the previous request's automation lock
    // and can make a nested ranch friend visit wait on its own outer task.
    const result = admitted.then(() => {
        const execute = () => Promise.resolve().then(task);
        return exclusive ? context.run(token, execute) : execute();
    }).finally(() => {
        if (exclusive) writer = null;
        else readers--;
        drain();
    });
    waiting.push({ exclusive, token, start });
    drain();
    return result;
}

module.exports = {
    hasWaitingSceneRequests: () => waiting.length > 0,
    runSceneRpc: task => run(false, task),
    runSceneTransition: task => run(true, task),
};
