'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

test('backpack item use sends the concrete item stack including its UID', async () => {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '..', 'src', 'proto', 'corepb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'itempb.proto'),
    ], { keepCase: true });
    const type = root.lookupType('gamepb.itempb.UseRequest');
    const body = type.encode(type.create({
        item: { id: 80001, count: 2, uid: 12345 },
    })).finish();
    const decoded = type.decode(body);

    assert.equal(Number(decoded.item.id), 80001);
    assert.equal(Number(decoded.item.count), 2);
    assert.equal(Number(decoded.item.uid), 12345);
});
