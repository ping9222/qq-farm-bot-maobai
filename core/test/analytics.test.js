const test = require('node:test');
const assert = require('node:assert/strict');

const plants = require('../src/gameConfig/Plant.json');
const items = require('../src/gameConfig/ItemInfo.json');
const { getPlantRankings } = require('../src/services/analytics');

test('crop analytics includes every configured plant with calculable growth data', () => {
    const expectedSeedIds = new Set(
        plants
            .filter(plant => plant.seed_id && plant.grow_phases)
            .map(plant => Number(plant.seed_id)),
    );
    const results = getPlantRankings('level');
    const actualSeedIds = new Set(results.map(item => Number(item.seedId)));

    assert.equal(results.length, expectedSeedIds.size);
    assert.deepEqual(actualSeedIds, expectedSeedIds);
    assert.ok(actualSeedIds.has(20329), 'recent crop 发财红包 should not be filtered out');
    assert.ok(actualSeedIds.has(29003), 'recent crop 星语铃花 should not be filtered out');
});

test('crop analytics uses the synchronized seed level from ItemInfo', () => {
    const itemById = new Map(items.map(item => [Number(item.id), item]));
    const results = getPlantRankings('level');

    for (const result of results) {
        const seedItem = itemById.get(Number(result.seedId));
        assert.ok(seedItem, `missing ItemInfo for seed ${result.seedId}`);
        assert.equal(result.level, Number(seedItem.level));
    }

    assert.equal(results.find(item => item.seedId === 20329).level, 30);
    assert.equal(results.find(item => item.seedId === 20132).level, 162);
    assert.equal(results.find(item => item.seedId === 20016).level, 134);
});
