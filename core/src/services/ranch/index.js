"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const { getState } = require('./state');
const { prepareAction, operate } = require('./actions');
const reads = new Map();
let socket = null;
function getRanchState(view = 'animals', shopId, hostGid) {
    const currentSocket = require('../../utils/network').getWs();
    if (socket !== currentSocket) {
        socket = currentSocket;
        reads.clear();
    }
    const key = JSON.stringify([view, shopId, hostGid]);
    if (reads.has(key))
        return reads.get(key);
    const promise = getState(view, shopId, hostGid).finally(() => { if (reads.get(key) === promise)
        reads.delete(key); });
    reads.set(key, promise);
    return promise;
}
module.exports = { getRanchState, prepareRanchAction: prepareAction, operateRanch: operate };
