const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadAvatarTypes() {
    const root = new protobuf.Root();
    await root.load(path.join(__dirname, '..', 'src', 'proto', 'avatarframepb.proto'), {
        keepCase: true,
    });
    return {
        ownedRequest: root.lookupType('gamepb.avatarframepb.AvatarFramesOwnedRequest'),
        ownedReply: root.lookupType('gamepb.avatarframepb.AvatarFramesOwnedReply'),
        equipRequest: root.lookupType('gamepb.avatarframepb.NameplateEquipRequest'),
    };
}

test('nameplate owned and equip requests match captured wire bodies', async () => {
    const { ownedRequest, equipRequest } = await loadAvatarTypes();
    const encodeHex = (type, value) => Buffer.from(
        type.encode(type.create(value)).finish(),
    ).toString('hex');

    assert.equal(encodeHex(ownedRequest, { type: 2 }), '0802');
    assert.equal(encodeHex(equipRequest, { frame_cfg_id: 401002 }), '08eabc18');
});

test('captured nameplate owned reply keeps ids, type and counts', async () => {
    const { ownedReply } = await loadAvatarTypes();
    const reply = ownedReply.decode(Buffer.from(
        '0a0a08ebbc181002180120040a0a08eabc18100218012003',
        'hex',
    ));

    assert.deepEqual(reply.frames.map(frame => ({
        id: Number(frame.frame_cfg_id),
        type: Number(frame.level),
        count: Number(frame.count),
    })), [
        { id: 401003, type: 2, count: 4 },
        { id: 401002, type: 2, count: 3 },
    ]);
});
