const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadMonthCardTypes() {
  const root = new protobuf.Root();
  await root.load(path.join(__dirname, '..', 'src', 'proto', 'mallpb.proto'), {
    keepCase: true,
  });
  return {
    request: root.lookupType('gamepb.mallpb.GetMonthCardInfosRequest'),
    reply: root.lookupType('gamepb.mallpb.GetMonthCardInfosReply'),
  };
}

test('month card info request matches the captured empty body', async () => {
  const { request } = await loadMonthCardTypes();
  const body = request.encode(request.create({})).finish();
  assert.equal(Buffer.from(body).length, 0);
});

test('captured month card reply exposes the remaining and total days', async () => {
  const { reply } = await loadMonthCardTypes();
  const body = Buffer.from(
    '0a2708d10f120508ea071078201228d87c30901c380140b401481e5204323030315a0608ec0710b40110929b02',
    'hex',
  );
  const decoded = reply.decode(body);
  const info = decoded.infos[0];

  assert.equal(Number(info.goods_id), 2001);
  assert.equal(Number(info.remaining_days), 18);
  assert.equal(Number(info.total_days), 30);
  assert.equal(Number(info.daily_reward.id), 1002);
  assert.equal(Number(info.daily_reward.count), 120);
});
