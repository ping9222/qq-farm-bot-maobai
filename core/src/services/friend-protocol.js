"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
function requireCodec(types, name) {
    const codec = types[name];
    if (!codec || typeof codec.encode !== 'function' || typeof codec.decode !== 'function') {
        throw new Error(`Protocol type is not loaded: ${name}`);
    }
    return codec;
}
function createFriendProtocolClient({ types, sendMsgAsync, toLong }) {
    async function request(service, method, requestType, replyType, payload, options = {}) {
        const RequestType = requireCodec(types, requestType);
        const ReplyType = requireCodec(types, replyType);
        const body = RequestType.encode(RequestType.create(payload)).finish();
        const reply = await sendMsgAsync(service, method, body, options.timeoutMs, options.requestOptions);
        return ReplyType.decode(reply.body);
    }
    return {
        getAll(options = {}) {
            return request('gamepb.friendpb.FriendService', 'GetAll', 'GetAllFriendsRequest', 'GetAllFriendsReply', {}, options);
        },
        getRanchGameFriends(gids, options = {}) {
            return request('gamepb.friendpb.FriendService', 'GetGameFriends', 'RanchGetGameFriendsRequest', 'RanchGetGameFriendsReply', { friend_gids: (Array.isArray(gids) ? gids : []).map(toLong), global_scene_id: 2 }, options);
        },
        async getApplications(options = {}) {
            const replyType = requireCodec(types, 'GetApplicationsReply');
            // The live server currently requires these extension fields. Keep
            // the compatibility envelope inside the protocol boundary.
            const body = Buffer.from([0x08, 0x02, 0x20, 0x92, 0x01, 0x28, 0x92, 0x01]);
            const reply = await sendMsgAsync('gamepb.friendpb.FriendService', 'GetApplications', body, options.timeoutMs || 15000, options.requestOptions);
            return replyType.decode(reply.body);
        },
        acceptFriends(gids, options = {}) {
            return request('gamepb.friendpb.FriendService', 'AcceptFriends', 'AcceptFriendsRequest', 'AcceptFriendsReply', { friend_gids: (Array.isArray(gids) ? gids : []).map(toLong) }, options);
        },
        enter(friendGid, options = {}) {
            return request('gamepb.visitpb.VisitService', 'Enter', 'VisitEnterRequest', 'VisitEnterReply', { host_gid: toLong(friendGid), reason: 2 }, options);
        },
        leave(friendGid, options = {}) {
            return request('gamepb.visitpb.VisitService', 'Leave', 'VisitLeaveRequest', 'VisitLeaveReply', { host_gid: toLong(friendGid) }, options);
        },
        plantAction(method, requestType, replyType, friendGid, landIds, options = {}) {
            return request('gamepb.plantpb.PlantService', method, requestType, replyType, {
                land_ids: (Array.isArray(landIds) ? landIds : []).map(toLong),
                host_gid: toLong(friendGid),
                ...(options.extra || {}),
            }, options);
        },
    };
}
module.exports = { createFriendProtocolClient, requireCodec };
