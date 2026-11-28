'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { getItemImageById } = require('../src/config/gameConfig');
const { getMutationCatalog, normalizeCollections } = require('../src/services/collections');

const configRoot = path.join(__dirname, '..', 'src', 'gameConfig');
const collectionConfig = name => JSON.parse(fs.readFileSync(path.join(configRoot, 'collections', `${name}.json`), 'utf8'));

test('collection configs preserve all five series and thirty collection items', () => {
    const series = collectionConfig('CollectionSeries').filter(row => Number(row.category) === 1);
    const items = collectionConfig('CollectionItem').filter(row => Number(row.category) === 1);

    assert.equal(series.length, 5);
    assert.equal(items.length, 30);
    assert.equal(new Set(items.map(item => item.series_id)).size, 5);
});

test('blue-crystal land and its regular and mutant illustrated entries are bundled', () => {
    const landLevels = JSON.parse(fs.readFileSync(path.join(configRoot, 'LandLevel.json'), 'utf8'));
    const illustrated = JSON.parse(fs.readFileSync(path.join(configRoot, 'Illustrated.json'), 'utf8'));
    const blueCrystalLand = landLevels.find(row => Number(row.land_level) === 6);

    assert.equal(blueCrystalLand?.level_name, '蓝晶土地');
    assert.equal(blueCrystalLand?.enable_time, '2026-11-02 10:00:00');
    assert.ok(illustrated.some(row => Number(row.id) === 4053001 && row.illustrated_type === '普通图鉴'));
    assert.ok(illustrated.some(row => Number(row.id) === 104053001 && row.illustrated_type === '超变图鉴'));
});

test('mutation catalog follows display and hidden-event rules and reports official odds', () => {
    const configSeries = collectionConfig('CollectionSeries').filter(row => Number(row.category) === 1);
    const catalog = getMutationCatalog();
    const expectedSeries = configSeries.filter(row => !row.display).map(row => Number(row.series_id));

    assert.deepEqual(catalog.collections.map(row => row.id), expectedSeries);
    assert.equal(catalog.collections.some(row => row.id === 2002), false);
    assert.equal(catalog.collections.reduce((count, row) => count + row.items.length, 0), 24);
    assert.equal(catalog.normal.some(row => row.id === 13), false);
    assert.equal(catalog.normal.every(row => row.tag === '无'), true);
    assert.equal(catalog.decoration.every(row => row.tag === '装扮'), true);

    const ordinarySeries = catalog.collections.find(row => row.id === 1001);
    assert.deepEqual(ordinarySeries.mutationRules.map(rule => [rule.probability, rule.guarantee]), [
        [1.2, 120], [2.3, 60], [3.3, 40], [6.5, 20],
    ]);
});

test('collection and pedestal images resolve from the bundled seed item assets', () => {
    const itemIds = collectionConfig('CollectionItem').map(row => Number(row.item_id));
    const pedestalIds = collectionConfig('CollectionPedestal').map(row => Number(row.pedestal_id));

    for (const id of [...itemIds, ...pedestalIds]) {
        const image = getItemImageById(id);
        assert.equal(image, `/game-config/seed_images_named/seed_images/${id}.png`);
        assert.equal(fs.existsSync(path.join(configRoot, 'seed_images_named', 'seed_images', `${id}.png`)), true);
    }
});

test('snapshot normalization preserves full collection state and rejects missing category data', () => {
    const snapshot = normalizeCollections({
        details: [{
            category: 1,
            collections: [{ collection_id: 700001, star_level: 2, is_new: true, own_count: 3 }],
            pedestals: [{ pedestal_id: 610201 }],
            wished: [{ series_id: 2002, collection_id: 700001 }],
            claimed_reward_score: 0,
            current_score: 120,
        }],
        display_slots: [{ slot_type: 1, display: { category: 1, item_id: 700001, pedestal_id: 610100 } }],
    });
    const item = snapshot.series.flatMap(row => row.items).find(row => row.id === 700001);

    assert.equal(snapshot.series.length, 5);
    assert.equal(snapshot.totalCount, 30);
    assert.equal(item.activated, true);
    assert.equal(item.starLevel, 2);
    assert.equal(item.ownCount, '3');
    assert.equal(item.displayed, true);
    assert.equal(item.wished, true);
    assert.equal(item.isNew, true);
    assert.equal(item.image, '/game-config/seed_images_named/seed_images/700001.png');
    assert.equal(snapshot.pedestals.find(row => row.id === 610201)?.owned, true);

    assert.throws(() => normalizeCollections({ details: [{ category: 2 }] }), /未返回蓝晶藏品信息/);
});
