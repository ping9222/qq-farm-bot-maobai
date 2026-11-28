const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadTypes() {
  const root = new protobuf.Root();
  await root.load(path.join(__dirname, '..', 'src', 'proto', 'mallpb.proto'), {
    keepCase: true,
  });
  return {
    request: root.lookupType('gamepb.mallpb.GetMallListBySlotTypeRequestV2'),
    response: root.lookupType('gamepb.mallpb.GetMallListBySlotTypeResponseV2'),
  };
}

test('new mall request omits the zero sub-slot field like the captured request', async () => {
  const { request } = await loadTypes();
  const body = request.encode(request.create({ slot_type: 1 })).finish();
  assert.equal(Buffer.from(body).toString('hex'), '0801');
});

test('new mall response exposes structured limit, discount, availability and countdown fields', async () => {
  const { response } = await loadTypes();
  const body = response.encode(response.create({
    refresh_countdown: 36244,
    goods_list: [{
      goods_id: 1027,
      name: '千星每日礼包',
      reward_items: [{ id: 29003, count: 1 }, { id: 80011, count: 2 }, { id: 80001, count: 2 }],
      price: { id: 1004, count: 25 },
      purchase_limit: { limit_type: 1, bought_count: 0, limit_count: 2 },
      is_limited: true,
      discount_text: '7.4折',
      is_discounted: true,
      discount_end_time: 1787846399,
      is_available: true,
    }],
  })).finish();
  const decoded = response.decode(body);
  const goods = decoded.goods_list[0];
  assert.equal(Number(decoded.refresh_countdown), 36244);
  assert.deepEqual({
    id: Number(goods.goods_id),
    price: Number(goods.price.count),
    currency: Number(goods.price.id),
    bought: Number(goods.purchase_limit.bought_count),
    limit: Number(goods.purchase_limit.limit_count),
    discount: goods.discount_text,
    discounted: goods.is_discounted,
    end: Number(goods.discount_end_time),
    available: goods.is_available,
  }, {
    id: 1027,
    price: 25,
    currency: 1004,
    bought: 0,
    limit: 2,
    discount: '7.4折',
    discounted: true,
    end: 1787846399,
    available: true,
  });
});
