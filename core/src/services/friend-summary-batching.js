"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSummaryBatches = createSummaryBatches;
exports.findMissingSummaryGids = findMissingSummaryGids;
function createSummaryBatches(items, requestedBatchSize) {
    const source = Array.isArray(items) ? items : [];
    const parsedSize = Math.trunc(Number(requestedBatchSize));
    const batchSize = Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : 1;
    const batches = [];
    for (let index = 0; index < source.length; index += batchSize) {
        batches.push({ index, batchIndex: batches.length, batch: source.slice(index, index + batchSize) });
    }
    return batches;
}
function findMissingSummaryGids(requestedGids, returnedGids) {
    const returned = returnedGids instanceof Set ? returnedGids : new Set(returnedGids || []);
    return (Array.isArray(requestedGids) ? requestedGids : []).filter(gid => !returned.has(gid));
}
module.exports = { createSummaryBatches, findMissingSummaryGids };
