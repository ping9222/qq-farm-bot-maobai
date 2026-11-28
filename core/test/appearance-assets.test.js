const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const crypto = require('node:crypto');
const { getItemImageById } = require('../src/config/gameConfig');

const {
    getAvatarFrameId,
    getSkinSlotFromId,
    isNameplateItem,
    resolveAvatarFrameImage,
    resolveNameplateImage,
    resolveSkinImage,
} = require('../src/utils/appearance-assets');

const gameConfigDir = path.join(__dirname, '..', 'src', 'gameConfig');
const detailDir = path.join(gameConfigDir, 'seed_images_named', 'seed_images');
const itemInfo = JSON.parse(fs.readFileSync(path.join(gameConfigDir, 'ItemInfo.json'), 'utf8'));
const frameMap = JSON.parse(fs.readFileSync(path.join(gameConfigDir, 'avatarFrameMap.json'), 'utf8'));

test('new decoration images resolve to the existing ID-only PNG files', () => {
    const ids = [
        201008, 201009, 202007, 202008, 203008, 203009, 204006, 204007,
        205007, 205008, 206007, 206008, 207008, 207009, 208008, 208009,
    ];

    for (const id of ids) {
        const item = itemInfo.find(entry => entry.id === id);
        assert.ok(item, `missing ItemInfo entry ${id}`);
        assert.equal(
            resolveSkinImage(item, detailDir),
            `/game-config/seed_images_named/seed_images/${id}.png`,
        );
    }
});

test('fence decorations stay in slot 8', () => {
    assert.equal(getSkinSlotFromId(208008), 8);
    assert.equal(getSkinSlotFromId(208009), 8);
});

test('new avatar frame keeps a usable frame ID and resolves its numeric image', () => {
    const item = itemInfo.find(entry => entry.id === 2157);
    assert.ok(item);
    assert.equal(getAvatarFrameId(item, frameMap), 2157);
    assert.equal(
        resolveAvatarFrameImage(item, detailDir),
        '/game-config/seed_images_named/seed_images/2157.png',
    );
});

test('red flower avatar frame resolves the supplied image', () => {
    const item = itemInfo.find(entry => entry.id === 2158);
    assert.ok(item);
    assert.equal(getAvatarFrameId(item, frameMap), 2158);
    assert.equal(
        resolveAvatarFrameImage(item, detailDir),
        '/game-config/seed_images_named/seed_images/2158.png',
    );
});

test('weather bottle avatar frame resolves the supplied image', () => {
    const item = itemInfo.find(entry => entry.id === 2159);
    assert.ok(item);
    assert.equal(getAvatarFrameId(item, frameMap), 2159);
    assert.equal(
        resolveAvatarFrameImage(item, detailDir),
        '/game-config/seed_images_named/seed_images/2159.png',
    );
});

test('new Bichon season avatar frames are included and resolve their images', () => {
    const expected = new Map([
        [2161, '2161_%E6%AF%94%E7%86%8A%E4%B9%90%E5%9B%AD%E5%A4%B4%E5%83%8F%E6%A1%86_img_avatar_S3_1.png'],
        [2162, '2162_%E6%81%90%E9%BE%99%E5%AE%9D%E5%AE%9D%E5%A4%B4%E5%83%8F%E6%A1%86_img_avatar_bichon.png'],
    ]);

    for (const [id, filename] of expected) {
        const item = itemInfo.find(entry => entry.id === id);
        assert.ok(item, `missing avatar frame ${id}`);
        assert.equal(getAvatarFrameId(item, frameMap), id);
        assert.equal(
            resolveAvatarFrameImage(item, detailDir),
            `/game-config/seed_images_named/seed_images/${id}.png`,
        );
    }
});

test('Bichon shop decorations use the same transparent previews as the decoration page', () => {
    const expectedIds = [201010, 202009, 203010, 205009, 206009, 207010, 208010];
    for (const id of expectedIds) {
        const item = itemInfo.find(entry => entry.id === id);
        assert.ok(item, `missing Bichon decoration ${id}`);
        const image = resolveSkinImage(item, detailDir);
        assert.match(image, new RegExp(`/seed_images/${id}\\.png$`));
        assert.equal(fs.existsSync(path.join(detailDir, decodeURIComponent(image.split('/').pop()))), true);
    }
});

test('Bichon tower mutant covers use shared numeric assets', () => {
    for (const id of [204008, 204009]) {
        assert.equal(getItemImageById(id), `/game-config/seed_images_named/seed_images/${id}.png`);
        assert.equal(fs.existsSync(path.join(detailDir, `${id}.png`)), true);
    }
});

test('activity item icons resolve from shared numeric assets', () => {
    for (const id of [1027, 1029, 1040, 1041, 1042]) {
        const item = itemInfo.find(entry => entry.id === id);
        assert.ok(item, `missing ItemInfo entry ${id}`);
        assert.equal(getItemImageById(id), `/game-config/seed_images_named/seed_images/${id}.png`);
        assert.equal(fs.existsSync(path.join(detailDir, `${id}.png`)), true);
    }
});

test('September 2026 fragment icons resolve from shared numeric assets', () => {
    for (const id of [1901, 1902]) {
        assert.equal(getItemImageById(id), `/game-config/seed_images_named/seed_images/${id}.png`);
        assert.equal(fs.existsSync(path.join(detailDir, `${id}.png`)), true);
    }
});

test('September 2026 appearance assets resolve from the shared numeric image directory', () => {
    const expected = new Map([
        [2121, '2121_幻彩流焰SVIP框_img_avatar_svip.png'],
        [401006, '401006_幻彩流焰SVIP铭牌_icon_nameplate_svip_1.png'],
        [201011, '201011_桂月华庭小屋_icon_skin_house_10.png'],
        [202010, '202010_桂月华庭木牌_icon_skin_board_9.png'],
        [203011, '203011_桂月华庭栅栏_icon_skin_barrier_10.png'],
        [204010, '204010_玉兔邀月_icon_skin_tower_5.png'],
        [205010, '205010_桂月华庭狗屋_icon_skin_doghouse_9.png'],
        [206010, '206010_桂月华庭仓库_icon_skin_warehouse_9.png'],
        [207011, '207011_桂月华庭街道_icon_skin_road_10.png'],
        [208011, '208011_桂月华庭围栏_icon_skin_fence_10.png'],
    ]);
    for (const [id, filename] of expected) {
        const item = itemInfo.find(entry => entry.id === id);
        assert.ok(item, `missing new appearance ${id}`);
        const image = isNameplateItem(item)
            ? resolveNameplateImage(item, detailDir)
            : resolveAvatarFrameImage(item, detailDir);
        const expectedUrl = `/game-config/seed_images_named/seed_images/${id}.png`;
        if (Number(item.type) === 18) assert.equal(resolveSkinImage(item, detailDir), expectedUrl);
        else assert.equal(image, expectedUrl);
        assert.equal(fs.existsSync(path.join(detailDir, `${id}.png`)), true);
    }
});

test('September 2026 SVIP avatar frame is listed in the frame map', () => {
    const item = itemInfo.find(entry => entry.id === 2121);
    assert.ok(item);
    assert.equal(getAvatarFrameId(item, frameMap), 204);
    assert.equal(
        resolveAvatarFrameImage(item, detailDir),
        '/game-config/seed_images_named/seed_images/2121.png',
    );
});

test('October 2026 milk tea avatar frame is listed with its supplied image', () => {
    const item = itemInfo.find(entry => entry.id === 2163);
    assert.ok(item);
    assert.equal(getAvatarFrameId(item, frameMap), 2163);
    assert.equal(
        resolveAvatarFrameImage(item, detailDir),
        '/game-config/seed_images_named/seed_images/2163.png',
    );
});

test('October 2026 milk tea tower previews use the replacement tower_6 assets', () => {
    const expected = new Map([
        [204011, 'e45ac88e17f64d86730d2de1f183f72b4325f9a847bebf48e9896dfe28bf96bf'],
        [204012, '73eba20bf27202b33bd2da142b2228950167e42d5bd864d2da3d4719d35a150a'],
    ]);
    for (const [id, expectedHash] of expected) {
        const item = itemInfo.find(entry => entry.id === id);
        assert.ok(item);
        assert.equal(resolveSkinImage(item, detailDir), `/game-config/seed_images_named/seed_images/${id}.png`);
        assert.equal(fs.existsSync(path.join(detailDir, `${id}.png`)), true);
        const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        assert.equal(
            digest(path.join(detailDir, `${id}.png`)),
            expectedHash,
        );
    }
});

test('nameplates are not treated as avatar frames', () => {
    const item = itemInfo.find(entry => entry.id === 401003);
    assert.ok(item);
    assert.equal(getAvatarFrameId(item, frameMap), 0);
});

test('nameplates resolve their dedicated images', () => {
    const expected = new Map([
        [401001, '401001_icon_nameplate_saiji_1.png'],
        [401002, '401002_icon_nameplate_saiji_2.png'],
        [401003, '401003_icon_nameplate_S2_1.png'],
        [401004, '401004_%E9%B9%8A%E6%A1%A5%E5%AF%84%E6%83%85%E9%93%AD%E7%89%8C_icon_nameplate_qixi_1.png'],
    ]);

    for (const [id, filename] of expected) {
        const item = itemInfo.find(entry => entry.id === id);
        assert.ok(item, `missing nameplate ${id}`);
        assert.equal(isNameplateItem(item), true);
        assert.equal(
            resolveNameplateImage(item, detailDir),
            `/game-config/seed_images_named/seed_images/${id}.png`,
        );
    }
});

test('unmapped legacy item IDs do not create duplicate avatar-frame cards', () => {
    const item = itemInfo.find(entry => entry.id === 2151);
    assert.ok(item);
    assert.equal(getAvatarFrameId(item, frameMap), 0);
});

test('retired image directories are absent while all three illustrated level images remain', () => {
    const root = path.join(gameConfigDir, 'seed_images_named');
    assert.equal(fs.existsSync(path.join(root, 'crop')), false);
    assert.equal(fs.existsSync(path.join(root, 'skinDetail')), false);
    assert.equal(fs.existsSync(path.join(root, 'item')), false);
    assert.deepEqual(
        fs.readdirSync(path.join(root, 'mutant')).sort(),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18].map(id => `${id}.png`).sort(),
    );
    for (const name of ['img_icon_1.png', 'img_level_bg.png', 'icon_coin_gold.png']) {
        assert.equal(fs.existsSync(path.join(root, 'illustratedLevel', name)), true);
    }
    assert.equal(resolveSkinImage({ id: 987654321 }, detailDir), '');
});
