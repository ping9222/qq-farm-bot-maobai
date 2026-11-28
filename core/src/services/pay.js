const { types } = require('../utils/proto');
const { sendMsgAsync } = require('../utils/network');
const { toNum } = require('../utils/utils');

async function getRechargeInfo(scene = 'MallUI') {
  const body = types.GetRechargeInfoRequest.encode(
    types.GetRechargeInfoRequest.create({ scene: String(scene || 'MallUI') }),
  ).finish();
  const { body: replyBody } = await sendMsgAsync(
    'gamepb.paypb.PayService',
    'GetRechargeInfo',
    body,
  );
  return types.GetRechargeInfoReply.decode(replyBody);
}

async function getDiamondBalance() {
  const reply = await getRechargeInfo('MallUI');
  return Math.max(0, toNum(reply?.info?.diamond_balance) || 0);
}

module.exports = { getRechargeInfo, getDiamondBalance };
