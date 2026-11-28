'use strict';

// 运行时协议自检。它只检查当前已加载的消息类型和基础编解码能力，不会
// 发起游戏请求，因此可以在启动、导入新协议或诊断时安全执行。
const REQUIRED_TYPES = [
    'GateMessage', 'HeartbeatRequest', 'HeartbeatReply',
    'LoginRequest', 'LoginReply', 'PlayerLoginRequest', 'PlayerLoginReply',
    'PlayerSceneLoginRequest', 'PlayerSceneLoginReply',
    'AllLandsRequest', 'AllLandsReply', 'HarvestRequest', 'HarvestReply',
    'FarmingRequest', 'FarmingReply', 'BagRequest', 'BagReply',
    'SyncAllFriendsRequest', 'SyncAllFriendsReply',
    'VisitEnterRequest', 'VisitEnterReply', 'VisitLeaveRequest', 'VisitLeaveReply',
    'PurchaseRequest', 'PurchaseResponse', 'CheckCanShareRequest',
    'ClaimShareRewardRequest', 'ClaimShareRewardReply',
    'DeployDogRequest', 'DeployDogReply',
    'CareerInfoGetRequest', 'CareerInfoGetReply',
];

function checkProtocolCompatibility(types = {}) {
    const missing = [];
    const invalid = [];
    for (const name of REQUIRED_TYPES) {
        const type = types[name];
        if (!type || typeof type.encode !== 'function' || typeof type.decode !== 'function') {
            missing.push(name);
            continue;
        }
        try {
            const payload = typeof type.create === 'function' ? type.create({}) : {};
            const encoded = type.encode(payload).finish();
            type.decode(encoded);
        } catch (error) {
            invalid.push({ name, error: String(error && error.message || error) });
        }
    }
    return {
        ok: missing.length === 0 && invalid.length === 0,
        checked: REQUIRED_TYPES.length,
        missing,
        invalid,
        checkedAt: Date.now(),
    };
}

module.exports = { REQUIRED_TYPES, checkProtocolCompatibility };
