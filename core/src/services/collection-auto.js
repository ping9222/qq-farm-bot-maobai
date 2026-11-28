'use strict';

function selectCollectionCandidates(snapshot) {
    const candidates = [];
    for (const [seriesIndex, series] of (snapshot?.series || []).entries()) {
        for (const [itemIndex, item] of (series?.items || []).entries()) {
            const starLevel = Number(item?.starLevel);
            if (!item?.unlocked || !item?.canUpgrade || !Array.isArray(item.nextStarCosts)
                || item.nextStarCosts.length === 0 || !Number.isInteger(starLevel)
                || starLevel < 0 || starLevel >= Number(item.maxStarLevel || 5)) continue;
            candidates.push({ item, seriesIndex, itemIndex, starLevel });
        }
    }

    return candidates.sort((a, b) => {
        const aActivation = a.starLevel === 0 ? 0 : 1;
        const bActivation = b.starLevel === 0 ? 0 : 1;
        return aActivation - bActivation
            || a.starLevel - b.starLevel
            || a.seriesIndex - b.seriesIndex
            || a.itemIndex - b.itemIndex;
    }).map(entry => entry.item);
}

async function runCollectionAutoStep(options = {}) {
    const getSnapshot = options.getSnapshot;
    const upgrade = options.upgrade;
    if (typeof getSnapshot !== 'function' || typeof upgrade !== 'function')
        throw new TypeError('collection auto step requires snapshot and upgrade functions');

    const snapshot = await getSnapshot({ fresh: true });
    const candidates = selectCollectionCandidates(snapshot);
    let insufficientCount = 0;
    for (const item of candidates) {
        if (options.shouldYield?.()) return { changed: false, yielded: true };
        try {
            const result = await upgrade({
                collectionId: Number(item.id),
                expectedStarLevel: Number(item.starLevel) || 0,
                expectedCosts: item.nextStarCosts.map(cost => ({
                    itemId: Number(cost.itemId),
                    count: String(cost.count),
                })),
            });
            return {
                changed: true,
                item: { id: Number(item.id), name: item.name, from: Number(item.starLevel) || 0, to: (Number(item.starLevel) || 0) + 1 },
                snapshot: result?.snapshot || null,
            };
        } catch (error) {
            if (String(error?.code || '') === 'INSUFFICIENT_BALANCE') {
                insufficientCount++;
                continue;
            }
            return {
                changed: false,
                stopped: true,
                code: String(error?.code || 'COLLECTION_OPERATION_FAILED'),
                error: String(error?.message || '藏品操作失败'),
                item: { id: Number(item.id), name: item.name },
            };
        }
    }

    return { changed: false, exhausted: true, insufficientCount, candidateCount: candidates.length };
}

module.exports = { selectCollectionCandidates, runCollectionAutoStep };
