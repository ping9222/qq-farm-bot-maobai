'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const root = new protobuf.Root().loadSync([
  path.join(__dirname, '../src/proto/corepb.proto'),
  path.join(__dirname, '../src/proto/milk-tea.proto'),
  path.join(__dirname, '../src/proto/shoppb.proto'),
], { keepCase: true });

test('奶茶排行、互动奖励和活动头字段可以往返编解码', () => {
  const rankType = root.lookupType('gamepb.activitypb.MilkTeaRankItem');
  const rank = rankType.decode(rankType.encode({ shop_opened: true }).finish());
  assert.equal(rank.shop_opened, true);

  const interactType = root.lookupType('gamepb.activitypb.MilkTeaHireInteract');
  const interact = interactType.decode(interactType.encode({
    type: 4,
    interaction_id: 90009,
    items_gained: [{ id: 1042, count: 3 }],
  }).finish());
  assert.equal(interact.items_gained.length, 1);
  assert.equal(Number(interact.items_gained[0].id), 1042);
  assert.equal(Number(interact.items_gained[0].count), 3);

  const headType = root.lookupType('gamepb.activitypb.MilkTeaActivityHead');
  const head = headType.decode(headType.encode({
    activity_id: 2026110101,
    client_id: 42,
    status: 2,
    splash_order: 7,
    splashed: true,
    has_red_dot: true,
    settle_start_time: 1800000000,
  }).finish());
  assert.equal(Number(head.client_id), 42);
  assert.equal(head.status, 2);
  assert.equal(Number(head.splash_order), 7);
  assert.equal(head.splashed, true);
  assert.equal(head.has_red_dot, true);
  assert.equal(Number(head.settle_start_time), 1800000000);
});

test('商店扩展保留既有编号并解码 owned 状态', () => {
  const enumValues = root.lookupEnum('gamepb.shoppb.ShopType').values;
  assert.deepEqual(enumValues, {
    SHOP_TYPE_UNKNOWN: 0,
    ITEM: 1,
    SEED: 2,
    PET: 3,
    SKIN: 4,
    CUB: 5,
    FEED: 6,
  });

  const profileType = root.lookupType('gamepb.shoppb.ShopProfile');
  const profile = profileType.decode(profileType.encode({ shop_id: 3, shop_type: enumValues.PET }).finish());
  assert.equal(Number(profile.shop_id), 3);
  assert.equal(profile.shop_type, 3);

  const goodsType = root.lookupType('gamepb.shoppb.GoodsInfo');
  const goods = goodsType.decode(goodsType.encode({ id: 90001, owned: true }).finish());
  assert.equal(Number(goods.id), 90001);
  assert.equal(goods.owned, true);
});
