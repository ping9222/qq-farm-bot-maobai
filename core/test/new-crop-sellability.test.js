'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
    getEffectiveSellInfo,
    getItemById,
} = require('../src/config/gameConfig');

const normalSeedPrices = new Map([
    [26038, 2000],
    [26084, 2000],
    [20883, 1000],
    [20516, 1000],
    [25995, 2000],
    [21625, 2000],
    [21072, 2000],
    [20522, 2000],
    [20523, 2000],
    [29004, 12000],
]);

const normalFruitPrices = new Map([
    [46038, 280],
    [46084, 280],
    [40883, 240],
    [40516, 240],
    [45995, 280],
    [41625, 280],
    [41072, 280],
    [40522, 504],
    [40523, 56],
    [49004, 320],
]);

const goldenFruitPrices = new Map([
    [1046038, 6],
    [1046084, 6],
    [1040516, 3],
    [1045995, 6],
    [1041625, 6],
    [1041072, 6],
    [1049004, 30],
]);

function assertSellInfo(id, currencyId, price) {
    const item = getItemById(id);
    assert.ok(item, `missing ItemInfo row for ${id}`);
    const sellInfo = getEffectiveSellInfo(item);
    assert.equal(sellInfo.sellable, true, `${id} should be sellable`);
    assert.deepEqual(sellInfo.sells, [{ currencyId, price }]);
}

test('new pet diary seeds and normal fruits are sellable for gold', () => {
    for (const [id, price] of normalSeedPrices) assertSellInfo(id, 1001, price);
    for (const [id, price] of normalFruitPrices) assertSellInfo(id, 1001, price);
});

test('new pet diary golden fruits are sellable for golden beans', () => {
    for (const [id, price] of goldenFruitPrices) assertSellInfo(id, 1005, price);
});

test('partially synchronized seed and fruit rows infer gold without opening other item types', () => {
    assert.deepEqual(getEffectiveSellInfo({ type: 5, price: 10 }), {
        sellable: true,
        status: 'legacy_available',
        sells: [{ currencyId: 1001, price: 10 }],
    });
    assert.deepEqual(getEffectiveSellInfo({ type: 6, price: 20 }), {
        sellable: true,
        status: 'legacy_available',
        sells: [{ currencyId: 1001, price: 20 }],
    });
    assert.equal(getEffectiveSellInfo({ type: 11, price: 20 }).sellable, false);
});
