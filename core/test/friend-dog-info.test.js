const assert = require('node:assert/strict');
const test = require('node:test');

const {
    parseBriefDogInfo,
    selectDogDiscoveryCandidates,
} = require('../src/services/friend-dog-info');

function encodeVarint(value) {
    let current = BigInt(value);
    const bytes = [];
    do {
        let byte = Number(current & 0x7Fn);
        current >>= 7n;
        if (current > 0n) byte |= 0x80;
        bytes.push(byte);
    } while (current > 0n);
    return bytes;
}

test('parses guard-dog id, level and name from brief_dog_info', () => {
    const name = Buffer.from('护主犬');
    const raw = Buffer.from([
        0x08, ...encodeVarint(90021),
        0x10, ...encodeVarint(8),
        0x3A, ...encodeVarint(name.length), ...name,
    ]);
    assert.deepEqual(parseBriefDogInfo(raw), {
        dogId: 90021,
        dogName: '护主犬',
        dogLevel: 8,
        dogChecked: true,
    });
});

test('an empty brief_dog_info is a confirmed no-pet result', () => {
    assert.deepEqual(parseBriefDogInfo(Buffer.alloc(0)), {
        dogId: 0,
        dogName: '',
        dogLevel: 0,
        dogChecked: true,
    });
});

test('rolling discovery prefers unknown friends and then the stalest cache', () => {
    const now = 1_800_000;
    const friends = [{ gid: 1 }, { gid: 2 }, { gid: 3 }, { gid: 4 }];
    const cache = {
        1: { dogChecked: true, updatedAt: now - 30_000 },
        2: { dogChecked: true, updatedAt: now - 700_000 },
        3: { dogChecked: true, updatedAt: now - 900_000 },
    };
    const selected = selectDogDiscoveryCandidates(friends, cache, {
        now,
        staleMs: 600_000,
        limit: 3,
    });
    assert.deepEqual(selected.map(friend => friend.gid), [4, 3, 2]);
});

test('rolling discovery excludes blacklisted friends', () => {
    const selected = selectDogDiscoveryCandidates([{ gid: 1 }, { gid: 2 }], {}, {
        blacklist: new Set([1]),
        limit: 5,
    });
    assert.deepEqual(selected.map(friend => friend.gid), [2]);
});
