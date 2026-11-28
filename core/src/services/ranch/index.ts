export {};

const { getState } = require('./state');
const { prepareAction, operate } = require('./actions');

const reads = new Map<string, Promise<any>>();
let socket: any = null;
function getRanchState(view = 'animals', shopId?: number, hostGid?: string): Promise<any> {
    const currentSocket = require('../../utils/network').getWs();
    if (socket !== currentSocket) { socket = currentSocket; reads.clear(); }
    const key = JSON.stringify([view, shopId, hostGid]);
    if (reads.has(key)) return reads.get(key)!;
    const promise = getState(view, shopId, hostGid).finally(() => { if (reads.get(key) === promise) reads.delete(key); });
    reads.set(key, promise);
    return promise;
}
module.exports = { getRanchState, prepareRanchAction: prepareAction, operateRanch: operate };
