const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { loadWithMocks } = require('./helpers/session-harness');

const mall = require('../src/services/mall');
const vip = require('../src/services/qqvip');
const { getShopGoods } = require('../src/services/shop');

test('QQ VIP service exports the membership reader used by the mall', () => {
  assert.equal(typeof vip.getQQVipRewardsStatus, 'function');
});

test('SVIP catalog, purchase and daily gift use the real membership reader', async () => {
  const root = new protobuf.Root();
  await root.load([
    path.join(__dirname, '../src/proto/qqvippb.proto'),
    path.join(__dirname, '../src/proto/mallpb.proto'),
  ], { keepCase: true });
  const types = Object.fromEntries([
    ['qqvippb', ['GetQQVipRewardsStatusRequest', 'GetQQVipRewardsStatusReply']],
    ['mallpb', ['GetMallListBySlotTypeRequestOfficial', 'GetMallListBySlotTypeResponseOfficial',
      'PurchaseRequest', 'PurchaseResponseOfficial']],
  ].flatMap(([namespace, names]) => names.map(name => [name, root.lookupType(`gamepb.${namespace}.${name}`)])));
  let isMember = true;
  let membershipError = null;
  const purchases = [];
  const bought = new Map();
  const network = {
    getUserState: () => ({ gid: 42, diamond: 1000 }),
    sendMsgAsync: async (service, method, body) => {
      if (method === 'GetQQVipRewardsStatus') {
        assert.equal(service, 'gamepb.qqvippb.QQVipService');
        types.GetQQVipRewardsStatusRequest.decode(body);
        if (membershipError) throw membershipError;
        return { body: types.GetQQVipRewardsStatusReply.encode({ is_qq_vip: isMember }).finish() };
      }
      assert.equal(service, 'gamepb.mallpb.MallService');
      if (method === 'GetMallListBySlotType') {
        const request = types.GetMallListBySlotTypeRequestOfficial.decode(body);
        assert.equal(request.slot_type, 4);
        assert.equal(request.is_manual_open, true);
        return { body: types.GetMallListBySlotTypeResponseOfficial.encode({
          goods_list: [1053, 1054].map(goodsId => ({
            goods_id: goodsId,
            name: goodsId === 1053 ? 'SVIP daily gift' : 'SVIP diamond gift',
            reward_items: [{ id: 1, count: 1 }],
            price: { id: 1004, count: goodsId === 1053 ? 0 : 110 },
            is_free: goodsId === 1053,
            is_available: true,
            purchase_limit: { limit_type: 1, limit_count: 1, bought_count: bought.get(goodsId) || 0 },
          })),
        }).finish() };
      }
      assert.equal(method, 'Purchase');
      const request = types.PurchaseRequest.decode(body);
      purchases.push(request.goods_id);
      bought.set(request.goods_id, (bought.get(request.goods_id) || 0) + request.count);
      return { body: types.PurchaseResponseOfficial.encode({ goods_id: request.goods_id, success: true }).finish() };
    },
  };
  const membership = loadWithMocks('services/qqvip.js', {
    '../utils/network': network,
    '../utils/proto': { types },
  });
  const mallService = loadWithMocks('services/mall.js', {
    '../utils/network': network,
    '../utils/proto': { types },
    '../utils/utils': { toNum: Number, log() {}, sleep: async () => {} },
    '../utils/client-profile': { getClientVersion: () => '1.16.3.8_20261028' },
    './qqvip': membership,
  });
  const shop = loadWithMocks('services/shop.js', { './qqvip': membership, './mall': mallService }, {
    __dirname: path.dirname(require.resolve('../src/services/shop')),
  });

  const memberGoods = await shop.getShopGoods('svip');
  assert.equal(memberGoods.length, 2);
  assert.ok(memberGoods.every(good => good.membershipStatusKnown && good.canBuy && !good.membershipRequired));
  assert.equal((await shop.buyMallGoods(1054, 1, { id: 1004, count: 110 }, 4)).ok, true);
  assert.equal(await mallService.buySvipDailyFreeGift(true), true);
  assert.deepEqual(purchases, [1054, 1053]);

  isMember = false;
  const nonMemberGoods = await shop.getShopGoods('svip');
  assert.ok(nonMemberGoods.every(good => good.membershipStatusKnown && !good.canBuy && good.membershipRequired));
  assert.equal((await shop.buyMallGoods(1054, 1, null, 4)).ok, false);
  assert.equal(await mallService.buySvipDailyFreeGift(true), false);

  membershipError = new Error('membership query unavailable');
  const unknownGoods = await shop.getShopGoods('svip');
  assert.ok(unknownGoods.every(good => !good.membershipStatusKnown && !good.canBuy && !good.membershipRequired));
  assert.equal((await shop.buyMallGoods(1054, 1, null, 4)).ok, false);
  assert.equal(await mallService.buySvipDailyFreeGift(true), false);
  assert.deepEqual(purchases, [1054, 1053]);
});

test('SVIP catalog requires account membership in addition to server availability', async () => {
  const originalGetMallCatalog = mall.getMallCatalog;
  const originalGetVipStatus = vip.getQQVipRewardsStatus;
  let catalogGood = {
    goods_id: 72001,
    name: 'SVIP 专属装扮',
    reward_items: [{ id: 1, count: 1 }],
    price: { id: 1002, count: 20 },
    is_available: true,
  };
  let vipStatusCalls = 0;

  mall.getMallCatalog = async (slotType) => {
    assert.equal(slotType, 4);
    return { goods: [catalogGood], refreshCountdown: 0 };
  };
  vip.getQQVipRewardsStatus = async () => {
    vipStatusCalls++;
    return { is_qq_vip: false };
  };

  try {
    const [availableGood] = await getShopGoods('svip');
    assert.equal(availableGood.canBuy, false);
    assert.equal(availableGood.membershipRequired, true);
    assert.equal(vipStatusCalls, 1);

    vip.getQQVipRewardsStatus = async () => ({ is_qq_vip: true });
    const [memberGood] = await getShopGoods('svip');
    assert.equal(memberGood.canBuy, true);
    assert.equal(memberGood.membershipRequired, false);

    catalogGood = { ...catalogGood, is_available: false };
    const [unavailableGood] = await getShopGoods('svip');
    assert.equal(unavailableGood.canBuy, false);
    assert.equal(unavailableGood.available, false);
  } finally {
    mall.getMallCatalog = originalGetMallCatalog;
    vip.getQQVipRewardsStatus = originalGetVipStatus;
  }
});

test('SVIP purchase endpoint rejects non-members before sending a purchase request', async () => {
  const mallService = require('../src/services/mall');
  const originalGetVipStatus = vip.getQQVipRewardsStatus;
  const originalPurchase = mallService.purchaseMallGoods;
  let purchaseCalls = 0;
  vip.getQQVipRewardsStatus = async () => ({ is_qq_vip: false });
  mallService.purchaseMallGoods = async () => {
    purchaseCalls++;
    return {};
  };

  try {
    const result = await require('../src/services/shop').buyMallGoods(72001, 1, null, 4);
    assert.equal(result.ok, false);
    assert.match(result.error, /需要开通/);
    assert.equal(purchaseCalls, 0);
  } finally {
    vip.getQQVipRewardsStatus = originalGetVipStatus;
    mallService.purchaseMallGoods = originalPurchase;
  }
});

test('SVIP daily free gift is claimable only for an eligible member and the unclaimed free item', () => {
  const { isSvipDailyFreeGiftClaimable } = mall._test;
  const status = { is_qq_vip: true };
  const freeGift = {
    goods_id: 1053,
    is_free: true,
    is_available: true,
    purchase_limit: { limit_type: 1, limit_count: 1, bought_count: 0 },
  };

  assert.equal(isSvipDailyFreeGiftClaimable(status, freeGift), true);
  assert.equal(isSvipDailyFreeGiftClaimable({ is_qq_vip: false }, freeGift), false);
  assert.equal(isSvipDailyFreeGiftClaimable(status, { ...freeGift, goods_id: 999 }), false);
  assert.equal(isSvipDailyFreeGiftClaimable(status, {
    ...freeGift,
    purchase_limit: { limit_type: 1, limit_count: 1, bought_count: 1 },
  }), false);
  assert.equal(isSvipDailyFreeGiftClaimable(status, { ...freeGift, is_available: false }), false);
  assert.equal(isSvipDailyFreeGiftClaimable(status, {
    ...freeGift,
    is_free: false,
    price: { id: 1004, count: 5 },
  }), false);
  assert.equal(isSvipDailyFreeGiftClaimable(status, {
    ...freeGift,
    is_free: false,
    price: null,
  }), false);
});
