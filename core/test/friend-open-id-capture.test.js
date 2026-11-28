'use strict';

const assert = require('node:assert/strict');
const protobuf = require('protobufjs');
const test = require('node:test');

const { parseFriendOpenIdInput } = require('../src/services/friend-open-id-capture');

test('parses a plain open_id list and removes duplicates', async () => {
    const parsed = await parseFriendOpenIdInput('OPEN-ID-A\nOPEN-ID-B, OPEN-ID-A');

    assert.equal(parsed.format, 'open-id-list');
    assert.deepEqual(parsed.records, []);
    assert.deepEqual(parsed.openIds, ['OPEN-ID-A', 'OPEN-ID-B']);
});

test('parses JSON friend records', async () => {
    const parsed = await parseFriendOpenIdInput(JSON.stringify({
        game_friends: [
            { gid: 1001, open_id: 'OPEN-ID-A', name: 'A' },
            { gid: 1002, openId: 'OPEN-ID-B', name: 'B' },
        ],
    }));

    assert.equal(parsed.format, 'json-capture');
    assert.deepEqual(parsed.openIds, ['OPEN-ID-A', 'OPEN-ID-B']);
    assert.deepEqual(parsed.records.map(record => [record.gid, record.open_id, record.name]), [
        [1001, 'OPEN-ID-A', 'A'],
        [1002, 'OPEN-ID-B', 'B'],
    ]);
});

test('extracts open_ids from a printable SyncAll dump without importing the trace id', async () => {
    const parsed = await parseFriendOpenIdInput([
        'gamepb.friendpb.FriendService SyncAll x-traceid ec99cef73dc6459f5af6a00bf5409f59',
        'https://thirdqq.qlogo.cn/qqapp/1112386029/b82240a4aae1bf8525ae3c22364223d4/1000',
        'https://thirdqq.qlogo.cn/qqapp/1112386029/B82240A4AAE1BF8525AE3C22364223D4/100',
        'https://thirdqq.qlogo.cn/qqapp/1112386029/BC0672BA9C25AC433107AB9DCC65F0B3/1000',
    ].join('..'));

    assert.equal(parsed.format, 'syncall-text');
    assert.deepEqual(parsed.records, []);
    assert.deepEqual(parsed.openIds, [
        'B82240A4AAE1BF8525AE3C22364223D4',
        'BC0672BA9C25AC433107AB9DCC65F0B3',
    ]);
});

test('decodes a Base64 gatepb SyncAll capture', async () => {
    const root = await protobuf.load([
        require('node:path').join(__dirname, '..', 'src', 'proto', 'game.proto'),
        require('node:path').join(__dirname, '..', 'src', 'proto', 'friendpb.proto'),
    ]);
    const replyType = root.lookupType('gamepb.friendpb.SyncAllReply');
    const gateType = root.lookupType('gatepb.Message');
    const body = replyType.encode(replyType.create({
        gameFriends: [
            { gid: 1216294156, openId: 'DAB1F47B5336F581B8E8BF9A9FDD2E8D', name: '莫名' },
        ],
    })).finish();
    const capture = gateType.encode(gateType.create({
        meta: {
            serviceName: 'gamepb.friendpb.FriendService',
            methodName: 'SyncAll',
            messageType: 2,
        },
        body,
    })).finish().toString('base64');

    const parsed = await parseFriendOpenIdInput(capture);

    assert.equal(parsed.format, 'syncall-capture');
    assert.deepEqual(parsed.records, [{
        gid: 1216294156,
        open_id: 'DAB1F47B5336F581B8E8BF9A9FDD2E8D',
        name: '莫名',
        avatar_url: '',
        level: 0,
        gold: 0,
    }]);
    assert.deepEqual(parsed.openIds, ['DAB1F47B5336F581B8E8BF9A9FDD2E8D']);
});
