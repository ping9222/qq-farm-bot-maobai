const assert = require('node:assert/strict');
const test = require('node:test');
const { getItemCategoryById } = require('../src/config/gameConfig');
const { _test: warehouseTest } = require('../src/services/warehouse');
const { mergeAvailableSeedsWithBag } = require('../src/services/planting-service');

const NEW_SEEDS = [
    [26038, '款冬花'],
    [26084, '山茶花'],
    [20329, '发财红包'],
    [20375, '木槿'],
    [21037, '银星海棠'],
    [21050, '萱草'],
    [21221, '青梅'],
    [21251, '紫茉莉'],
    [21353, '紫薇'],
    [21380, '梧桐'],
    [21404, '月光花'],
    [26032, '月见草'],
    [29003, '星语铃花'],
];

test('new Plant and ItemInfo seeds do not depend on the stale itemTypes map', () => {
    for (const [seedId] of NEW_SEEDS) {
        assert.equal(getItemCategoryById(seedId), 'seed');
    }
});

test('bag seed list recognizes and merges newly configured seeds', () => {
    const rawItems = NEW_SEEDS.map(([id], index) => ({
        id,
        count: index + 1,
    }));
    rawItems.push({ id: 1001, count: 999 });

    const bagSeeds = warehouseTest.buildBagSeedList(rawItems);
    assert.equal(bagSeeds.length, NEW_SEEDS.length);
    for (const [seedId, name] of NEW_SEEDS) {
        const seed = bagSeeds.find(item => item.seedId === seedId);
        assert.ok(seed, `missing seed ${seedId}`);
        assert.equal(seed.name, name);
        assert.ok(seed.count > 0);
    }

    const merged = mergeAvailableSeedsWithBag([], bagSeeds, 200);
    assert.equal(merged.length, NEW_SEEDS.length);
    assert.ok(merged.every(seed => seed.fromBag && seed.bagCount > 0));
});

test('locked seed stacks are excluded while unlocked stacks remain plantable', () => {
    const seedId = NEW_SEEDS[0][0];
    const bagSeeds = warehouseTest.buildBagSeedList([
        { id: seedId, count: 4, uid: 100, is_locked: true },
        { id: seedId, count: 3, uid: 101, is_locked: false },
    ]);

    assert.equal(bagSeeds.length, 1);
    assert.equal(bagSeeds[0].seedId, seedId);
    assert.equal(bagSeeds[0].count, 3);
});
