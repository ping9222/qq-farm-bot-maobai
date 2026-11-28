'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');
const test = require('node:test');

test('CareerInfoGet uses gid request and authoritative harvest/steal fields', async () => {
    const root = new protobuf.Root();
    await root.load([path.join(__dirname, '../src/proto/careerpb.proto')], { keepCase: true });
    const requestType = root.lookupType('gamepb.careerpb.CareerInfoGetRequest');
    const replyType = root.lookupType('gamepb.careerpb.CareerInfoGetReply');

    const request = requestType.encode(requestType.create({ gid: 123456789 })).finish();
    assert.deepEqual([...request], [0x08, 0x95, 0x9a, 0xef, 0x3a]);

    const replyBytes = replyType.encode(replyType.create({
        total_harvest_count: 1234,
        total_steal_count: 56,
        level: 42,
        harvest_items: [{ fruit_id: 1001, harvest_count: 9 }],
        ranch: {
            harvest_items: [{ item_id: 80012, harvest_count: 75 }],
            total_harvest_count: 1200,
            total_mature_count: 842,
            total_steal_count: 63,
            level: 8,
            exp: 910,
        },
    })).finish();
    const reply = replyType.toObject(replyType.decode(replyBytes), { longs: Number, defaults: true });
    assert.equal(reply.total_harvest_count, 1234);
    assert.equal(reply.total_steal_count, 56);
    assert.equal(reply.level, 42);
    assert.equal(reply.harvest_items[0].fruit_id, 1001);
    assert.equal(reply.harvest_items[0].harvest_count, 9);
    assert.equal(reply.ranch.total_harvest_count, 1200);
    assert.equal(reply.ranch.total_mature_count, 842);
    assert.equal(reply.ranch.total_steal_count, 63);
    assert.equal(reply.ranch.harvest_items[0].item_id, 80012);
});
