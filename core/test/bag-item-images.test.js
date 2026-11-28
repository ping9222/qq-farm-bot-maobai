const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { getItemById, getItemImageById } = require('../src/config/gameConfig');
const { getResourcePath } = require('../src/config/runtime-paths');

function assertLocalImageExists(itemId) {
    const image = getItemImageById(itemId);
    assert.match(image, /^\/game-config\//, `item ${itemId} should have a local image URL`);

    const relative = decodeURIComponent(image.slice('/game-config/'.length));
    const filePath = path.join(getResourcePath('gameConfig'), relative);
    assert.equal(fs.existsSync(filePath), true, `item ${itemId} image should exist: ${image}`);
}

test('new crop fruits fall back to categorized image assets', () => {
    for (const itemId of [41134, 41135, 40243, 40267]) {
        assertLocalImageExists(itemId);
    }
});

test('server-only item 101304 has a packaged display image fallback', () => {
    assertLocalImageExists(101304);
    assert.equal(getItemById(101304)?.name, '千星游记礼包');
    assert.equal(getItemById(101304)?.type, 11);
});

test('Qixi event items resolve the supplied local images', () => {
    for (const itemId of [1024, 1025, 1026]) {
        assertLocalImageExists(itemId);
    }
});

test('newly synchronized item metadata has matching local images', () => {
    const itemIds = [
        5001, 5002, 5003, 5004, 5005, 5006, 5007, 5008, 5009, 5010,
        10020, 101324, 101325, 101326, 301103, 401004,
    ];

    for (const itemId of itemIds) {
        assertLocalImageExists(itemId);
    }
});

test('unlock cards share their configured seed image after legacy loose images are removed', () => {
    for (const [cardId, seedId] of [[30184, 20184], [30193, 20193], [30263, 20263]]) {
        assert.equal(getItemImageById(cardId), `/game-config/seed_images_named/seed_images/${seedId}.png`);
        assertLocalImageExists(cardId);
    }
    // Matching the last digits is not evidence that an unknown item is a crop.
    assert.equal(getItemImageById(9990184), '');
});
