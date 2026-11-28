/**
 * 粽香大比拼 - 协议编码、发送和响应解码
 */

const { sendMsgAsync } = require('../../utils/network');
const { types } = require('../../utils/proto');

async function getActivityList() {
    const body = types.ActivityListRequest.encode(
        types.ActivityListRequest.create({}),
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.activitypb.ActivityService',
        'List',
        body,
    );
    return types.ZongxiangListReply.decode(replyBody);
}

async function operateActivity(command, payload) {
    const request = {
        activity_id: 2026061901,
        operate_type: command,
    };
    if (command === 11) request.camp_cheer_join = payload;
    else if (command === 12) request.camp_cheer_submit = payload;
    else if (command === 13) request.camp_cheer_claim_reward = payload;
    else throw new Error(`不支持的粽香大比拼操作: ${command}`);

    const body = types.ActivityOperateRequest.encode(
        types.ActivityOperateRequest.create(request),
    ).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.activitypb.ActivityService',
        'Operate',
        body,
    );
    return types.ZongxiangOperateReply.decode(replyBody);
}

module.exports = { getActivityList, operateActivity };
