const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const { resolveDecorationImage, _test } = require('../src/services/shop');

test('avatar shop resolves the 2130 frame from shared numeric assets', () => {
  assert.equal(
    resolveDecorationImage(2130, '萌宠柯基头像框'),
    '/game-config/seed_images_named/seed_images/2130.png',
  );
});

test('avatar shop resolves the 2131 frame from shared numeric assets', () => {
  assert.equal(
    resolveDecorationImage(2131, '春耕纪头像框'),
    '/game-config/seed_images_named/seed_images/2131.png',
  );
});

test('mall bundle previews and pet goods keep usable images after retiring the item directory', () => {
  const bundles = [
    [1002, [80011, 80013]],
    [1003, [80001, 80003]],
    [1006, [90004, 90005, 90006]],
  ];
  const goods = bundles.map(([goodsId, ids]) => {
    const good = _test.mapServerMallGood({ goods_id: goodsId });
    assert.deepEqual(good.images, ids.map(id => `/game-config/seed_images_named/seed_images/${id}.png`));
    return good;
  });
  goods.push(..._test.buildFallbackPetGoods());
  for (const good of goods) {
    assert.equal(good.image, good.images[0]);
    for (const image of good.images) {
      assert.match(image, /^\/game-config\/seed_images_named\/seed_images\/\d+\.png$/);
      assert.equal(fs.existsSync(path.join(__dirname, '../src/gameConfig', image.slice('/game-config/'.length))), true);
    }
  }
});

test('seed shop responses resolve numeric images for both existing and new seeds', async (t) => {
  const network = require('../src/utils/network');
  const { loadProto, types } = require('../src/utils/proto');
  await loadProto();
  t.mock.method(network, 'waitForSessionReady', async () => {});
  t.mock.method(network, 'sendMsgAsync', async (service, method) => {
    assert.equal(service, 'gamepb.shoppb.ShopService');
    assert.equal(method, 'ShopInfo');
    return { body: types.ShopInfoReply.encode(types.ShopInfoReply.create({
      goods_list: [20002, 26084].map(itemId => ({ item_id: itemId, unlocked: true })),
    })).finish() };
  });
  const shopPath = require.resolve('../src/services/shop');
  const originalModule = require.cache[shopPath];
  delete require.cache[shopPath];
  try {
    const goods = await require(shopPath).getShopGoods('seed');
    assert.equal(goods.length, 2);
    for (const good of goods) {
      assert.equal(good.image, `/game-config/seed_images_named/seed_images/${good.itemId}.png`);
      assert.equal(fs.existsSync(path.join(__dirname, '../src/gameConfig', good.image.slice('/game-config/'.length))), true);
    }
  } finally {
    require.cache[shopPath] = originalModule;
  }
});
