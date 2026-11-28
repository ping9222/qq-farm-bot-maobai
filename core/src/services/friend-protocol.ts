/**
 * Typed protocol boundary for friend visits and remote farm operations.
 * Business decisions stay in friend.ts; protobuf names and transport details
 * are kept here so a protocol update does not require changing the patrol.
 */
type RpcSender = (
    service: string,
    method: string,
    body: Uint8Array | Buffer,
    timeoutMs?: number,
    options?: Record<string, unknown>,
) => Promise<{ body: Uint8Array | Buffer }>;

interface FriendProtocolDependencies {
    types: Record<string, any>;
    sendMsgAsync: RpcSender;
    toLong: (value: unknown) => any;
}

interface RpcOptions {
    timeoutMs?: number;
    requestOptions?: Record<string, unknown>;
}

function requireCodec(types: Record<string, any>, name: string): any {
    const codec = types[name];
    if (!codec || typeof codec.encode !== 'function' || typeof codec.decode !== 'function') {
        throw new Error(`Protocol type is not loaded: ${name}`);
    }
    return codec;
}

function createFriendProtocolClient({ types, sendMsgAsync, toLong }: FriendProtocolDependencies) {
    async function request(
        service: string,
        method: string,
        requestType: string,
        replyType: string,
        payload: Record<string, unknown>,
        options: RpcOptions = {},
    ): Promise<any> {
        const RequestType = requireCodec(types, requestType);
        const ReplyType = requireCodec(types, replyType);
        const body = RequestType.encode(RequestType.create(payload)).finish();
        const reply = await sendMsgAsync(service, method, body, options.timeoutMs, options.requestOptions);
        return ReplyType.decode(reply.body);
    }

    return {
        getAll(options: RpcOptions = {}) {
            return request(
                'gamepb.friendpb.FriendService', 'GetAll',
                'GetAllFriendsRequest', 'GetAllFriendsReply', {}, options,
            );
        },

        getRanchGameFriends(gids: unknown[], options: RpcOptions = {}) {
            return request(
                'gamepb.friendpb.FriendService', 'GetGameFriends',
                'RanchGetGameFriendsRequest', 'RanchGetGameFriendsReply',
                { friend_gids: (Array.isArray(gids) ? gids : []).map(toLong), global_scene_id: 2 },
                options,
            );
        },

        async getApplications(options: RpcOptions = {}) {
            const replyType = requireCodec(types, 'GetApplicationsReply');
            // The live server currently requires these extension fields. Keep
            // the compatibility envelope inside the protocol boundary.
            const body = Buffer.from([0x08, 0x02, 0x20, 0x92, 0x01, 0x28, 0x92, 0x01]);
            const reply = await sendMsgAsync(
                'gamepb.friendpb.FriendService', 'GetApplications', body,
                options.timeoutMs || 15000, options.requestOptions,
            );
            return replyType.decode(reply.body);
        },

        acceptFriends(gids: unknown[], options: RpcOptions = {}) {
            return request(
                'gamepb.friendpb.FriendService', 'AcceptFriends',
                'AcceptFriendsRequest', 'AcceptFriendsReply',
                { friend_gids: (Array.isArray(gids) ? gids : []).map(toLong) }, options,
            );
        },

        enter(friendGid: unknown, options: RpcOptions = {}) {
            return request(
                'gamepb.visitpb.VisitService', 'Enter',
                'VisitEnterRequest', 'VisitEnterReply',
                { host_gid: toLong(friendGid), reason: 2 }, options,
            );
        },

        leave(friendGid: unknown, options: RpcOptions = {}) {
            return request(
                'gamepb.visitpb.VisitService', 'Leave',
                'VisitLeaveRequest', 'VisitLeaveReply',
                { host_gid: toLong(friendGid) }, options,
            );
        },

        plantAction(
            method: string,
            requestType: string,
            replyType: string,
            friendGid: unknown,
            landIds: unknown[],
            options: RpcOptions & { extra?: Record<string, unknown> } = {},
        ) {
            return request(
                'gamepb.plantpb.PlantService', method, requestType, replyType,
                {
                    land_ids: (Array.isArray(landIds) ? landIds : []).map(toLong),
                    host_gid: toLong(friendGid),
                    ...(options.extra || {}),
                },
                options,
            );
        },
    };
}

module.exports = { createFriendProtocolClient, requireCodec };
export {};
