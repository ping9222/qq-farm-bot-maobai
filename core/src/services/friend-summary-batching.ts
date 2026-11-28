// @ts-nocheck
export interface SummaryBatch<T = number> {
  index: number;
  batchIndex: number;
  batch: T[];
}

export function createSummaryBatches<T>(items: T[], requestedBatchSize: number): SummaryBatch<T>[] {
  const source = Array.isArray(items) ? items : [];
  const parsedSize = Math.trunc(Number(requestedBatchSize));
  const batchSize = Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : 1;
  const batches: SummaryBatch<T>[] = [];
  for (let index = 0; index < source.length; index += batchSize) {
    batches.push({ index, batchIndex: batches.length, batch: source.slice(index, index + batchSize) });
  }
  return batches;
}

export function findMissingSummaryGids<T>(requestedGids: T[], returnedGids: Set<T> | T[]): T[] {
  const returned = returnedGids instanceof Set ? returnedGids : new Set(returnedGids || []);
  return (Array.isArray(requestedGids) ? requestedGids : []).filter(gid => !returned.has(gid));
}

module.exports = { createSummaryBatches, findMissingSummaryGids };
