'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-skin-ownership-'));
process.env.FARM_DATA_DIR = dataDir;

const { getSkinList, parseOwnedSkinSnapshot, saveSkinData } = require('../src/services/skin');
const { resetStateDatabaseForTests } = require('../src/persistence/sqlite-state');

const QINGYE_SKIN_IDS = [201007, 202006, 203007, 205006, 206006, 207007, 208007];

test.after(() => {
    resetStateDatabaseForTests();
    fs.rmSync(dataDir, { recursive: true, force: true });
    delete process.env.FARM_DATA_DIR;
});

test('SkinsOwned treats each returned Pair id as an owned skin', async () => {
    const root = new protobuf.Root();
    await root.load(path.join(__dirname, '..', 'src', 'proto', 'skinpb.proto'), { keepCase: true });
    const replyType = root.lookupType('gamepb.skinpb.SkinsOwnedReply');
    const capturedReply = Buffer.from(
        'CggIt8kMEAYYAQoGCMzBDBAFCggIgbIMEAMYAQoICICyDBADGAEKCAiYqgwQAhgB'
        + 'CggIl6oMEAIYAQoGCJSqDBACCggIidkMEAgYAQoICOa5DBAEGAEKCAig0QwQBxgB'
        + 'CggIsaIMEAEYAQoICLCiDBABGAEKBgi0yQwQBgoGCJ3RDBAHCgYI5bkMEAQKBgiF'
        + '2QwQCAoGCK2iDBABCgYI5LkMEAQKCAih0QwQBxgBCgYI/bEMEAMKCAi4yQwQBhgB'
        + 'CggIz8EMEAUYAQoICIjZDBAIGAEKCAjQwQwQBRgBCggI57kMEAQYAQ==',
        'base64',
    );
    const pairs = replyType.decode(capturedReply).pairs;
    const snapshot = parseOwnedSkinSnapshot(pairs);

    assert.equal(snapshot.loaded, true);
    assert.ok(snapshot.ownedIds.includes(206007));
    assert.ok(snapshot.ownedIds.includes(205004));
});

test('empty SkinsOwned response is not treated as a complete snapshot', () => {
    assert.deepEqual(parseOwnedSkinSnapshot([]), { loaded: false, ownedIds: [] });
});

test('Qingye farm outfit is visible and keeps per-account ownership and equipment', async () => {
    saveSkinData('qingye-account', {
        owned: QINGYE_SKIN_IDS.slice(0, 3),
        equipped: [{ slot: 1, skinId: QINGYE_SKIN_IDS[0] }],
    });

    const result = await getSkinList('qingye-account', QINGYE_SKIN_IDS.slice(3));

    for (const id of QINGYE_SKIN_IDS) {
        const skin = result.data.skins.find(item => item.id === id);
        assert.ok(skin, `missing Qingye skin ${id}`);
        assert.match(skin.name, /青野农家/);
        assert.match(skin.image, new RegExp(`/game-config/seed_images_named/seed_images/${id}\\.png`));
        assert.equal(skin.owned, true);
        assert.equal(result.data.owned.includes(id), true);
    }

    assert.equal(result.data.skins.find(item => item.id === QINGYE_SKIN_IDS[0])?.equipped, true);
});

test('an equipped skin is always treated as owned', async () => {
    saveSkinData('equipped-account', {
        owned: [],
        equipped: [{ slot: 6, skinId: 206007 }],
    });

    const result = await getSkinList('equipped-account', []);
    const skin = result.data.skins.find(item => item.id === 206007);

    assert.equal(skin?.equipped, true);
    assert.equal(skin?.owned, true);
});

test('only the basic skins are unlocked by default', async () => {
    const result = await getSkinList('new-account', []);

    assert.equal(result.data.skins.find(skin => skin.id === 201001)?.owned, true);
    assert.equal(result.data.skins.some(skin => skin.id === 201007), true);
    assert.equal(result.data.skins.find(skin => skin.id === 201007)?.owned, false);
});
