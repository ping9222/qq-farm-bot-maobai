const assert = require('node:assert/strict');
const test = require('node:test');
const {
    _test: gameConfigTest,
    getCategorizedSeedImageById,
    getSeedImageBySeedId,
} = require('../src/config/gameConfig');
const { _test } = require('../src/services/illustrated');
const { loadProto, types } = require('../src/utils/proto');

const NEW_CROPS = [
    [26038, '款冬花', 41],
    [26084, '山茶花', 41],
    [21037, '银星海棠', 41],
    [21050, '萱草', 41],
    [21251, '紫茉莉', 21],
    [21353, '紫薇', 41],
    [21380, '梧桐', 41],
    [21404, '月光花', 41],
    [26032, '月见草', 21],
    [29003, '星语铃花', 200],
];

test('new flowers resolve both fruit and internal plant IDs without a static illustrated mapping', () => {
    _test.resetLocalCaches();
    for (const [seedId, name, suffix] of [[26038, '款冬花', 6038], [26084, '山茶花', 6084]]) {
        for (const serverId of [seedId, 40000 + suffix, 1020000 + suffix]) {
            const item = _test.buildServerIllustratedItem({ seedId: serverId, illustratedTier: 3, unlocked: true }, 'crop', 240);
            assert.equal(item.name, name);
            assert.equal(item.image, `/game-config/seed_images_named/seed_images/${seedId}.png`);
            assert.equal(item.exp, 1680);
            assert.equal(item.fruitCount, 48);
            assert.equal(item.growTimeSeconds, 43200);
        }
        for (const serverId of [1040000 + suffix, 1120000 + suffix]) {
            const item = _test.buildServerIllustratedItem({ seedId: serverId, illustratedTier: 3, unlocked: false }, 'mutant', 240);
            assert.equal(item.name, `黄金·${name}`);
            assert.equal(item.image, `/game-config/seed_images_named/seed_images/${1040000 + suffix}.png`);
            assert.equal(item.exp, 1680);
            assert.equal(item.fruitCount, 10);
            assert.equal(item.unlocked, false);
            assert.equal(item.canBuy, false);
        }
    }
});

test('illustrated fallback resolves new crop names, levels and images dynamically', () => {
    _test.resetLocalCaches();

    for (const [seedId, expectedName, expectedLevel] of NEW_CROPS) {
        const item = _test.fallbackItem(seedId, {
            unlocked: false,
            planted_count: 0,
            harvest_count: 0,
        });
        assert.equal(item.name, expectedName);
        assert.equal(item.level, expectedLevel);
        assert.match(item.image, new RegExp(`${seedId}.*\\.png$`, 'i'));
        assert.ok(item.exp > 0);
    }

    assert.equal(_test.fallbackItem(20002, { unlocked: true }).sort, 10011);
});

test('illustrated category folders accept ID based cover filenames', () => {
    assert.equal(gameConfigTest.parseSeedImageId('21037.png'), 21037);
    assert.equal(gameConfigTest.parseSeedImageId('21037_银星海棠.png'), 21037);
    assert.equal(gameConfigTest.parseSeedImageId('21037_Crop_1037_Seed.png'), 21037);
    assert.equal(gameConfigTest.parseSeedImageId('Crop_1037_Seed.png'), 0);
    assert.equal(gameConfigTest.normalizeSeedImageCategory('golden_mutant'), 'mutant');

    // 分类目录未放图片时仍兼容原来的通用图片。
    assert.ok(getSeedImageBySeedId(21037, 'crop'));
    assert.ok(getSeedImageBySeedId(21037, 'mutant'));
    assert.equal(gameConfigTest.isImageReferenceAvailable(
        '/game-config/seed_images_named/seed_images/20002.png',
    ), true);
    assert.equal(gameConfigTest.isImageReferenceAvailable(
        '/game-config/seed_images_named/plant/Crop_2_Seed.png',
    ), false);
});

test('ordinary crop covers use shared numeric images including migrated missing crops', () => {
    for (const id of [20002, 20016, 20113, 20265, 20266, 40016, 40113, 40265, 40266]) {
        const image = getCategorizedSeedImageById(id, 'crop');
        assert.equal(image, `/game-config/seed_images_named/seed_images/${id}.png`);
        assert.equal(gameConfigTest.isImageReferenceAvailable(image), true);
    }
});

test('new crop seed and fruit images fall back to numeric seed image assets', () => {
    assert.equal(
        getSeedImageBySeedId(21097, 'crop'),
        '/game-config/seed_images_named/seed_images/21097.png',
    );
    assert.equal(
        getSeedImageBySeedId(21100, 'crop'),
        '/game-config/seed_images_named/seed_images/21100.png',
    );
    assert.equal(
        getSeedImageBySeedId(41097, 'crop'),
        '/game-config/seed_images_named/seed_images/41097.png',
    );
    assert.equal(
        getSeedImageBySeedId(41100, 'crop'),
        '/game-config/seed_images_named/seed_images/41100.png',
    );
});

test('special mutant illustrated entries resolve covers from shared numeric assets', () => {
    const ids = [1021135, 204004, 204005, 204006, 204007, 40804, 46109, 49001, 1040416, 204011, 204012];
    for (const id of ids) {
        const image = getCategorizedSeedImageById(id, 'mutant');
        assert.equal(image, `/game-config/seed_images_named/seed_images/${id}.png`);
        assert.equal(gameConfigTest.isImageReferenceAvailable(image), true);
    }
});

test('server fields keep quality, unlock state and displayed grade separate', () => {
    _test.resetLocalCaches();

    const normalized = _test.normalizeIllustratedServerItem({
        seedId: { toNumber: () => 1040046 },
        illustratedTier: 4,
        unlocked: false,
        rewardScore: 80,
        illustratedGrade: 34,
        hasReward: true,
    });
    assert.equal(normalized.seed_id, 1040046);
    assert.equal(normalized.illustrated_tier, 4);
    assert.equal(normalized.unlocked, false);
    assert.equal(normalized.reward_score, 80);
    assert.equal(normalized.illustrated_grade, 34);
    assert.equal(normalized.has_reward, true);

    const tieredButLocked = _test.buildServerIllustratedItem({
        seedId: 1040046,
        illustratedTier: 4,
        unlocked: false,
    }, 'mutant', 200);
    assert.equal(tieredButLocked.unlocked, false);
    assert.equal(tieredButLocked.illustratedTier, 4);

    const unlocked = _test.buildServerIllustratedItem({
        seedId: 1040046,
        illustratedTier: 4,
        unlocked: true,
    }, 'mutant', 200);
    assert.equal(unlocked.unlocked, true);

    const groupedCrop = _test.buildServerIllustratedItem({
        seedId: 40064,
        illustratedTier: 1,
        illustratedGrade: 2,
        unlocked: true,
    }, 'crop', 200);
    assert.equal(groupedCrop.name, '大葱');
    assert.equal(groupedCrop.illustratedTier, 1);
    assert.equal(groupedCrop.illustratedGrade, 2);

    const oilCrop = _test.buildServerIllustratedItem({
        seedId: 40099,
        illustratedTier: 1,
        illustratedGrade: 4,
        unlocked: true,
    }, 'crop', 200);
    assert.equal(oilCrop.name, '油菜');
    assert.equal(oilCrop.illustratedGrade, 4);

    const pumpkin = _test.buildServerIllustratedItem({
        seedId: 49002,
        illustratedTier: 4,
        unlocked: true,
    }, 'crop', 200);
    assert.equal(pumpkin.name, '哈哈南瓜');
    assert.equal(pumpkin.illustratedGrade, 4);
});

test('manual wire decoder does not mistake illustrated tier for unlocked', () => {
    function varint(value) {
        const bytes = [];
        let current = Number(value);
        do {
            let byte = current & 0x7F;
            current = Math.floor(current / 128);
            if (current > 0) byte |= 0x80;
            bytes.push(byte);
        } while (current > 0);
        return Buffer.from(bytes);
    }

    const lockedWire = Buffer.concat([
        Buffer.from([0x08]), varint(1040046),
        Buffer.from([0x10, 0x04]), // field 2: illustrated_tier=4
        Buffer.from([0x20, 0x50]), // field 4: reward_score=80
        Buffer.from([0x28, 0x22]), // field 5: illustrated_grade=34
    ]);
    const locked = _test.decodeIllustratedItem(lockedWire, [0xB9, 0x17]);
    assert.equal(locked.illustrated_tier, 4);
    assert.equal(locked.unlocked, false);
    assert.equal(locked.reward_score, 80);
    assert.equal(locked.illustrated_grade, 34);

    const unlockedWire = Buffer.concat([lockedWire, Buffer.from([0x18, 0x01])]);
    assert.equal(_test.decodeIllustratedItem(unlockedWire, [0xB9, 0x17]).unlocked, true);
});

test('server tier survives when a new illustrated item has no local mapping yet', () => {
    _test.resetLocalCaches();
    const item = _test.buildServerIllustratedItem({
        seedId: 987654321,
        illustratedTier: 3,
        unlocked: true,
        rewardScore: 80,
    }, 'crop', 200);
    assert.equal(item.illustratedTier, 3);
    assert.equal(item.tierName, '★珍品');
});

test('protobuf schema decodes tier, unlock state and displayed grade independently', async () => {
    await loadProto();
    const replyBody = types.GetIllustratedListV2Reply.encode(
        types.GetIllustratedListV2Reply.create({
            items: [
                { seed_id: 20002, illustrated_tier: 1, unlocked: false, reward_score: 10, illustrated_grade: 9 },
                { seed_id: 20003, illustrated_tier: 2, unlocked: true, reward_score: 40 },
            ],
        }),
    ).finish();
    const decoded = types.GetIllustratedListV2Reply.decode(replyBody);
    assert.equal(decoded.items[0].illustrated_tier, 1);
    assert.equal(decoded.items[0].unlocked, false);
    assert.equal(decoded.items[0].illustrated_grade, 9);
    assert.equal(decoded.items[1].illustrated_tier, 2);
    assert.equal(decoded.items[1].unlocked, true);

    const mutantRequest = types.GetIllustratedListV2Request.encode(
        types.GetIllustratedListV2Request.create({ refresh: false, illustrated_type: 2 }),
    ).finish();
    assert.deepEqual(Buffer.from(mutantRequest), Buffer.from([0x08, 0x00, 0x10, 0x02]));
});

test('extracted illustrated level thresholds are absolute and include both books', () => {
    _test.resetLocalCaches();
    const cropLevels = _test.getLevelSource('crop', null);
    const mutantLevels = _test.getLevelSource('mutant', null);

    assert.equal(cropLevels.length, 30);
    assert.equal(cropLevels.find(item => item.level === 25).requiredPoints, 4230);
    assert.equal(cropLevels.find(item => item.level === 26).requiredPoints, 4640);
    assert.equal(_test.calculateIllustratedLevel(cropLevels, 4240), 25);

    assert.equal(mutantLevels.length, 25);
    assert.equal(mutantLevels.find(item => item.level === 20).requiredPoints, 5340);
    assert.equal(mutantLevels.find(item => item.level === 21).requiredPoints, 5880);
    assert.equal(_test.calculateIllustratedLevel(mutantLevels, 5360), 20);
});

test('mutant illustrated bonuses resolve the effective and next-level values', () => {
    const current = _test.deriveMutantAttributes(20);
    const nextChanged = _test.deriveMutantAttributes(21, true);

    assert.deepEqual(current.map(item => [item.id, item.displayValue]), [
        [1001, '4.5%'],
        [1004, '8%'],
        [1002, '2.5%'],
        [1003, '+3'],
    ]);
    assert.deepEqual(nextChanged.map(item => [item.id, item.displayValue]), [[1001, '5%']]);
});

test('protobuf schema decodes level rewards and mutant attribute bonuses', async () => {
    await loadProto();
    const request = types.GetIllustratedLevelListV2Request.encode(
        types.GetIllustratedLevelListV2Request.create({ illustrated_type: 2 }),
    ).finish();
    assert.deepEqual(Buffer.from(request), Buffer.from([0x08, 0x02]));

    const levelsBody = types.GetIllustratedLevelListV2Reply.encode(
        types.GetIllustratedLevelListV2Reply.create({
            current_level: 25,
            current_points: 4240,
            levels: [{ level: 25, required_points: 4230, rewards: [{ id: 1002, count: 200 }], reward_claimed: true }],
        }),
    ).finish();
    const levels = types.GetIllustratedLevelListV2Reply.decode(levelsBody);
    assert.equal(levels.current_level, 25);
    assert.equal(levels.levels[0].required_points, 4230);
    assert.equal(levels.levels[0].reward_claimed, true);

    const listBody = types.GetIllustratedListV2Reply.encode(
        types.GetIllustratedListV2Reply.create({
            current_attributes: [{ id: 1001, value: 450 }],
            next_level_attributes: [{ id: 1001, value: 500 }],
        }),
    ).finish();
    const list = types.GetIllustratedListV2Reply.decode(listBody);
    assert.equal(list.current_attributes[0].value, 450);
    assert.equal(list.next_level_attributes[0].value, 500);
});

test('special mutant internal plant IDs resolve to their illustrated fruit entries', () => {
    _test.resetLocalCaches();
    const ref = _test.findOnlineSeedRef(1028002, 'mutant');
    assert.equal(ref.id, 204004);

    const item = _test.buildServerIllustratedItem({
        seedId: 1028002,
        illustratedTier: 4,
        unlocked: true,
    }, 'mutant', 200);
    assert.equal(item.id, 204004);
    assert.equal(item.name, '月华宝荷');
    assert.equal(item.unlocked, true);
});

test('golden Haha pumpkin resolves to the canonical lit mutant entry', () => {
    _test.resetLocalCaches();
    const goldenPumpkin = _test.buildServerIllustratedItem({
        seedId: 1040416,
        illustratedTier: 4,
        unlocked: true,
    }, 'mutant', 200);
    assert.equal(goldenPumpkin.id, 1040416);
    assert.equal(goldenPumpkin.name, '黄金·哈哈南瓜');
    assert.equal(goldenPumpkin.unlocked, true);
    assert.match(goldenPumpkin.image, /1040416.*\.png$/i);
});
