'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

const requestContext = new AsyncLocalStorage();

function normalizeRequestClass(value) {
    return ['critical', 'foreground', 'farm', 'friend', 'background'].includes(value) ? value : 'foreground';
}

function runWithRequestClass(requestClass, task) {
    return requestContext.run({ requestClass: normalizeRequestClass(requestClass) }, task);
}

function getRequestClass() {
    const store = requestContext.getStore();
    return normalizeRequestClass(store && store.requestClass);
}

module.exports = { runWithRequestClass, getRequestClass, normalizeRequestClass };

