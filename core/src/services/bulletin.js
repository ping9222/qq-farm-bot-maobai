const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function normalizeItem(item) {
  return {
    id: numberValue(item?.id),
    title: String(item?.title || ''),
    status: numberValue(item?.status),
    type: numberValue(item?.type),
  };
}

async function getBulletinList(count = 0, pageSize = 6) {
  const request = types.GetBulletinListRequest.create({ count: numberValue(count), page_size: Math.max(1, numberValue(pageSize) || 6) });
  const { body } = await sendMsgAsync(
    'gamepb.bulletinboardpb.BulletinBoardService',
    'GetBulletinList',
    Buffer.from(types.GetBulletinListRequest.encode(request).finish()),
    15000,
  );
  const reply = types.GetBulletinListReply.decode(body);
  return (reply.bulletins || []).map(normalizeItem);
}

async function getBulletinDetail(id) {
  const bulletinId = numberValue(id);
  if (bulletinId <= 0) throw new Error('缺少公告 ID');
  const request = types.GetBulletinDetailRequest.create({ id: bulletinId });
  const { body } = await sendMsgAsync(
    'gamepb.bulletinboardpb.BulletinBoardService',
    'GetBulletinDetail',
    Buffer.from(types.GetBulletinDetailRequest.encode(request).finish()),
    15000,
  );
  const reply = types.GetBulletinDetailReply.decode(body);
  return {
    id: bulletinId,
    title: String(reply.title || ''),
    content: String(reply.content || ''),
    beginTime: String(reply.begin_time || ''),
    endTime: String(reply.end_time || ''),
    imageUrl: String(reply.image_url || ''),
  };
}

module.exports = { getBulletinList, getBulletinDetail };
