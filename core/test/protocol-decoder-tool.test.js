'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const { resolveRpcTypes, loadProtocolRoot } = require('../../scripts/lib/protocol-schema');
const { decodeCaptureBuffer, methodMatches, normalizeValue } = require('../../scripts/decode-protocol-capture');

test('shared protocol registry covers friend, farm, shop and activity RPCs', () => {
    assert.equal(resolveRpcTypes('gamepb.friendpb.FriendService', 'SyncAll', 2).typeName, 'gamepb.friendpb.SyncAllReply');
    assert.equal(resolveRpcTypes('gamepb.plantpb.PlantService', 'AllLands', 2).typeName, 'gamepb.plantpb.AllLandsReply');
    assert.equal(resolveRpcTypes('gamepb.mallpb.MallService', 'GetMallListBySlotType', 2).known, undefined);
    assert.equal(resolveRpcTypes('gamepb.activitypb.ActivityService', 'List', 1).typeName, 'gamepb.activitypb.ListRequest');
    assert.equal(methodMatches('gamepb.friendpb.FriendService.SyncAll', 'SyncAll'), true);
});

test('capture decoder emits readable JSON for a gate response', async () => {
    const protoDir = path.resolve(__dirname, '../src/proto');
    const root = await loadProtocolRoot(protobuf, protoDir);
    const replyType = root.lookupType('gamepb.plantpb.AllLandsReply');
    const gateType = root.lookupType('gatepb.Message');
    const body = replyType.encode(replyType.create({ lands: [] })).finish();
    const gate = gateType.encode(gateType.create({
        meta: {
            service_name: 'gamepb.plantpb.PlantService',
            method_name: 'AllLands',
            message_type: 2,
            server_seq: 7,
        },
        body,
    })).finish();
    const decoded = await decodeCaptureBuffer(gate, { root, decrypt: false }, { file: 'reply.bin' });
    assert.equal(decoded.known, true);
    assert.equal(decoded.typeName, 'gamepb.plantpb.AllLandsReply');
    assert.deepEqual(decoded.decoded, {});
});

test('capture decoder preserves unknown payloads as hex and base64', async () => {
    const value = normalizeValue(Buffer.from([1, 2, 3]));
    assert.deepEqual(value, { bytes: 3, base64: 'AQID', hex: '010203' });
});
