const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadPayTypes() {
  const root = new protobuf.Root();
  await root.load(path.join(__dirname, '..', 'src', 'proto', 'paypb.proto'), {
    keepCase: true,
  });
  return {
    request: root.lookupType('gamepb.paypb.GetRechargeInfoRequest'),
    reply: root.lookupType('gamepb.paypb.GetRechargeInfoReply'),
  };
}

test('recharge request matches the captured MallUI wire body', async () => {
  const { request } = await loadPayTypes();
  const body = request.encode(request.create({ scene: 'MallUI' })).finish();
  assert.equal(Buffer.from(body).toString('hex'), '0a064d616c6c5549');
});

test('captured recharge reply decodes the real diamond balance', async () => {
  const { reply } = await loadPayTypes();
  const body = Buffer.from('0a1508e80718a4122084072a0abb17ba17bc17b917bd17', 'hex');
  const decoded = reply.decode(body);

  assert.equal(Number(decoded.info.diamond_balance), 1000);
  assert.equal(Number(decoded.info.unknown_3), 2340);
  assert.equal(Number(decoded.info.unknown_4), 900);
  assert.deepEqual(decoded.info.recharge_product_ids.map(Number), [3003, 3002, 3004, 3001, 3005]);
});
