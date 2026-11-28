const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { getLimitedGoods, _test } = require('../src/services/shop');
const mall = require('../src/services/mall');

const CORE_SRC = path.resolve(__dirname, '..', 'src');

test('limited shop contains the supplied Qianxing and thunderstorm gift packs', () => {
  const goods = getLimitedGoods();
  assert.deepEqual(goods.map(item => item.goodsId), [1027, 1028, 1029, 1031, 1032]);
  assert.deepEqual(goods.map(item => [item.currencyId, item.price]), [
    [1004, 25],
    [1004, 25],
    [1002, 25],
    [1004, 36],
    [1004, 36],
  ]);
});

test('limited shop resolves every bundled item image', () => {
  const expectedContents = new Map([
    [1027, [[29003, 1], [80011, 2], [80001, 2]]],
    [1028, [[29003, 1], [80011, 2], [80001, 2]]],
    [1029, [[29003, 1], [80011, 2], [80001, 2]]],
    [1031, [[5002, 1]]],
    [1032, [[5002, 1]]],
  ]);
  for (const goods of getLimitedGoods()) {
    assert.deepEqual(goods.contents.map(item => [item.id, item.count]), expectedContents.get(goods.goodsId));
    assert.equal(goods.images.length, goods.contents.length);
    for (const image of goods.images) {
      const relativePath = image.replace('/game-config/', 'gameConfig/');
      assert.equal(fs.existsSync(path.join(CORE_SRC, relativePath)), true, image);
    }
  }
});

test('thunderstorm gift packs preserve captured activity limits and discount', () => {
  const thunderstormGoods = getLimitedGoods().filter(item => item.goodsId === 1031 || item.goodsId === 1032);
  assert.deepEqual(thunderstormGoods.map(item => ({
    goodsId: item.goodsId,
    name: item.name,
    restrictionType: item.restrictionType,
    limitCount: item.limitCount,
    discount: item.discount,
    startTime: item.startTime,
    endTime: item.endTime,
  })), [
    {
      goodsId: 1031,
      name: '雷雨每日礼包',
      restrictionType: 1,
      limitCount: 2,
      discount: '5折',
      startTime: '2026-08-26 10:00:00',
      endTime: '2026-09-08 23:59:59',
    },
    {
      goodsId: 1032,
      name: '雷雨礼包',
      restrictionType: 4,
      limitCount: 5,
      discount: '5折',
      startTime: '2026-08-26 10:00:00',
      endTime: '2026-09-08 23:59:59',
    },
  ]);
});

test('limited mall parser extracts bought count from embedded limit payload', () => {
  // LimitInfo(type=1, limit=2, bought=1)
  const parsed = _test.parseMallLimit(Buffer.from([0x08, 0x01, 0x10, 0x02, 0x18, 0x01]), 2);
  assert.deepEqual(parsed, { known: true, boughtNum: 1, remainingNum: 1 });
});

test('limited mall parser keeps state unknown when payload has no quota pair', () => {
  const parsed = _test.parseMallLimit(Buffer.from([0x08, 0x01]), 2);
  assert.deepEqual(parsed, { known: false, boughtNum: 0, remainingNum: 2 });
});

test('limited mall parser accepts a usage-only payload when catalog supplies the quota', () => {
  // LimitInfo(type=1, bought=0), with the quota supplied by LimitedMall.json.
  const parsed = _test.parseMallLimit(Buffer.from([0x08, 0x01, 0x10, 0x00]), 2);
  assert.deepEqual(parsed, { known: true, boughtNum: 0, remainingNum: 2 });
});

test('captured Qianxing restrictions expose live remaining purchase counts', () => {
  assert.deepEqual(
    _test.parseMallLimit(Buffer.from('08011802', 'hex'), 2),
    { known: true, boughtNum: 0, remainingNum: 2 },
  );
  assert.deepEqual(
    _test.parseMallLimit(Buffer.from('0804100a180a', 'hex'), 10),
    { known: true, boughtNum: 10, remainingNum: 0 },
  );
  assert.deepEqual(
    _test.parseMallLimit(Buffer.from('080410031803', 'hex'), 3),
    { known: true, boughtNum: 3, remainingNum: 0 },
  );
});

test('structured purchase limit is accepted without the legacy bytes parser', () => {
  assert.deepEqual(
    _test.parseMallLimit({ limit_type: 1, bought_count: 1, limit_count: 2 }, 2),
    { known: true, boughtNum: 1, remainingNum: 1 },
  );
});

test('unlimited server limits never appear sold out even when a stale fallback has a quota', () => {
  const goods = _test.mapServerMallGood({
    goods_id: 19002,
    name: '不限购测试礼包',
    reward_items: [{ id: 29003, count: 1 }],
    price: { id: 1004, count: 25 },
    purchase_limit: { limit_type: 0, bought_count: 99, limit_count: 1 },
    is_limited: true,
    is_available: true,
  }, { goodsId: 19002, limitCount: 1, boughtNum: 1, remainingNum: 0, isSoldOut: true, canBuy: false }, 0);
  assert.equal(goods.purchaseStateKnown, false);
  assert.equal(goods.isSoldOut, false);
  assert.equal(goods.limitCount, 0);
  assert.equal(goods.canBuy, true);
  assert.equal(_test.parseMallLimit({ bought_count: 99, limit_count: 1 }, 1).known, false);
  assert.equal(mall.hasActivePurchaseLimit({ bought_count: 99, limit_count: 1 }), false);
});

test('captured thunderstorm purchase exposes four remaining purchases', () => {
  assert.deepEqual(
    _test.parseMallLimit({ limit_type: 4, bought_count: 1, limit_count: 5 }, 5),
    { known: true, boughtNum: 1, remainingNum: 4 },
  );
});

test('server mall goods keep V2 reward items, price and live purchase state', () => {
  const goods = _test.mapServerMallGood({
    goods_id: 19001,
    name: '测试活动礼包',
    goods_type: 2,
    reward_items: [
      { id: 29003, count: 1 },
      { id: 80011, count: 2 },
    ],
    price: { id: 1004, count: 25 },
    purchase_limit: { limit_type: 1, bought_count: 1, limit_count: 2 },
    is_limited: true,
    discount_text: '7折',
    is_discounted: true,
    is_available: true,
  }, null, 3600);

  assert.equal(goods.goodsId, 19001);
  assert.equal(goods.price, 25);
  assert.equal(goods.currencyId, 1004);
  assert.deepEqual(goods.contents.map(item => [item.id, item.count]), [[29003, 1], [80011, 2]]);
  assert.deepEqual([goods.limitCount, goods.boughtNum, goods.remainingNum], [2, 1, 1]);
  assert.equal(goods.discountText, '7折');
  assert.equal(goods.canBuy, true);
  assert.equal(goods.refreshCountdown, 3600);
});

test('daily purchase state follows each account live reply instead of a shared sold-out flag', () => {
  const catalog = limit => _test.mapServerMallGood({
    goods_id: 72001,
    name: 'SVIP 每日礼包',
    reward_items: [{ id: 29003, count: 1 }],
    price: { id: 1004, count: 25 },
    purchase_limit: limit,
    is_available: true,
  });
  const firstAccount = catalog({ limit_type: 1, bought_count: 1, limit_count: 1 });
  const secondAccount = catalog({ limit_type: 1, bought_count: 0, limit_count: 1 });
  assert.equal(firstAccount.isSoldOut, true);
  assert.equal(firstAccount.canBuy, false);
  assert.equal(secondAccount.isSoldOut, false);
  assert.equal(secondAccount.canBuy, true);
  assert.deepEqual([secondAccount.boughtNum, secondAccount.remainingNum], [0, 1]);
});

test('legacy serialized mall item lists remain readable', () => {
  // ItemBag(items=[{id: 29003, count: 1}, {id: 80011, count: 2}]).
  const bytes = Buffer.from('0a0608cb e2011001 0a06088b f1041002'.replace(/\s/g, ''), 'hex');
  assert.deepEqual(_test.parseLegacyItemBytes(bytes), [
    { id: 29003, count: 1 },
    { id: 80011, count: 2 },
  ]);
});

test('limited mall name filter keeps only the requested activity products', () => {
  assert.equal(_test.isNamedLimitedActivity({ name: '绅士时装礼包' }), true);
  assert.equal(_test.isNamedLimitedActivity({ name: '比熊钻石礼包（限时）' }), true);
  assert.equal(_test.isNamedLimitedActivity({ name: '高级挑战书' }), true);
  assert.equal(_test.isNamedLimitedActivity({ name: '雷雨礼包' }), false);
  assert.equal(_test.isNamedLimitedActivity({ name: '有机化肥' }), false);
});

test('live slot 5 limited goods do not depend on the legacy product-name list', async () => {
  const { getLimitedGoodsLive } = require('../src/services/shop');
  const originalGetMallCatalog = mall.getMallCatalog;
  const requestedSlots = [];
  mall.getMallCatalog = async (slotType) => {
    requestedSlots.push(slotType);
    return {
      goods: slotType === 5 ? [{
        goods_id: 19003,
        name: '霜降当期礼包',
        reward_items: [{ id: 29003, count: 1 }],
        price: { id: 1004, count: 12 },
        is_available: true,
      }] : [],
      refreshCountdown: 120,
    };
  };

  try {
    const goods = await getLimitedGoodsLive();
    assert.deepEqual(requestedSlots, [5]);
    assert.equal(goods.length, 1);
    assert.equal(goods[0].goodsId, 19003);
    assert.equal(goods[0].name, '霜降当期礼包');
    assert.equal(goods[0].isLimited, true);
  } finally {
    mall.getMallCatalog = originalGetMallCatalog;
  }
});

test('slot 1 fallback does not leak ordinary mall products into the limited shop', async () => {
  const { getLimitedGoodsLive } = require('../src/services/shop');
  const originalGetMallCatalog = mall.getMallCatalog;
  mall.getMallCatalog = async (slotType) => ({
    goods: slotType === 1 ? [{
      goods_id: 19004,
      name: '普通化肥',
      reward_items: [{ id: 80011, count: 1 }],
      price: { id: 1001, count: 10 },
      is_available: true,
    }] : [],
    refreshCountdown: 0,
  });

  try {
    assert.deepEqual(await getLimitedGoodsLive(), []);
  } finally {
    mall.getMallCatalog = originalGetMallCatalog;
  }
});

test('pet shop recognizes V2 dog-food gift packs after legacy ShopInfo is empty', () => {
  assert.equal(_test.isPetMallGood({ goods_id: 1006, name: '狗粮礼包' }), true);
  assert.equal(_test.isPetMallGood({ goods_id: 1015, reward_items: [{ id: 90004, count: 1 }] }), true);
  assert.equal(_test.isPetMallGood({ goods_id: 19001, reward_items: [{ id: 29003, count: 1 }] }), false);
});

test('pet shop keeps the three purchasable legacy pets as an empty-response fallback', () => {
  assert.deepEqual(_test.buildFallbackPetGoods().map(item => [item.goodsId, item.itemId, item.price]), [
    [13, 90002, 500000],
    [14, 90003, 1000000],
    [90011, 90011, 4800],
  ]);
});
