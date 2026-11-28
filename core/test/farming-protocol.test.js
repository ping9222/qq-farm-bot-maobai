const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { IMMERSIVE_FARMING_LAND_IDS } = require('../src/services/immersive-farming');

async function loadFarmingTypes() {
    const root = new protobuf.Root();
    await root.load(path.join(__dirname, '..', 'src', 'proto', 'plantpb.proto'), {
        keepCase: true,
    });
    return {
        request: root.lookupType('gamepb.plantpb.FarmingRequest'),
        reply: root.lookupType('gamepb.plantpb.FarmingReply'),
    };
}

test('one-click farming request matches the captured official wire body', async () => {
    const { request } = await loadFarmingTypes();
    const body = request.encode(request.create({
        land_ids: [22, 23],
        host_gid: 1092056254,
        unknown_3: 0,
        unknown_4: 2,
    })).finish();

    assert.equal(
        Buffer.from(body).toString('hex'),
        '0a02161710bee9dd880418002002',
    );
});

test('immersive farming encodes one direct request for lands 1 through 24', async () => {
    const { request } = await loadFarmingTypes();
    const decoded = request.decode(request.encode(request.create({
        land_ids: IMMERSIVE_FARMING_LAND_IDS,
        host_gid: 1092056254,
        unknown_3: 0,
        unknown_4: 2,
    })).finish());

    assert.deepEqual(decoded.land_ids.map(Number), Array.from({ length: 24 }, (_, index) => index + 1));
    assert.equal(Number(decoded.host_gid), 1092056254);
    assert.equal(decoded.unknown_3, 0);
    assert.equal(decoded.unknown_4, 2);
});

test('one-click farming reply decodes captured lands, limits and results', async () => {
    const { reply } = await loadFarmingTypes();
    const body = Buffer.from(
        'Cs0BCBYQARgEIAVCGQgBEJkBGgkI6QcQgMOO4AEaBwjtBxCArwFKDQiw6gEQ0A8Y0A8ouBdSlQEI0qI+EgzkvLzooYDmnZzpuYMiEAgCENy43dMGGAgwuvzd0wYiHAgCENyS3tMGGAwwxsbe0wY4jfve0wZAkZTf0wYiEAgCENyZ39MGGBU4sqff0wYiCggGENyg4NMGGBgoAVCyugJYoAZ4gJwEgAEBiAEBkAGgBrABzDLQAbK6AtgBoAaSAgoI6QcQwgMY0qI+qAKRAYABBArBAQgXEAEYBCAFQhkIARCcARoJCOkHEICd0+kBGgcI7QcQgNIBSg0IsOoBENAPGNAPKLgXUokBCNKiPhIM5Ly86KGA5p2c6bmDIgoIAhDcuN3TBhgIIhAIAhDckt7TBhgMMJq03tMGIhYIAhDcmd/TBhgVMMaK4NMGQLaS4NMGIgoIBhDcoODTBhgYKAFQsroCWKAGeICcBIABAYgBAZABoAawAcwy0AGyugLYAaAGkgIKCOkHEMIDGNKiPqgCkQGAAQQSEQiXThCoBRj/k+vcAygeOJVOEhIIlU4Q9iAY/5Pr3AMolgE4lU4SEQiWThC/Dhj/k+vcAyglOJVOGgIIFhoCCBc=',
        'base64',
    );
    const decoded = reply.decode(body);

    assert.deepEqual(decoded.lands.map(land => Number(land.id)), [22, 23]);
    assert.deepEqual(decoded.operation_limits.map(limit => Number(limit.id)), [10007, 10005, 10006]);
    assert.deepEqual(decoded.results.map(result => Number(result.land_id)), [22, 23]);
});
