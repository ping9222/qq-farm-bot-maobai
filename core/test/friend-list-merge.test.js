'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeKnownFriends } = require('../src/services/friend-list-merge');

test('known GIDs are visible as placeholders until a full friend record arrives', () => {
    const result = mergeKnownFriends(
        [{ gid: 1001, name: '已同步' }],
        [1001, 1002],
    );

    assert.deepEqual(result.map(friend => friend.gid), [1001, 1002]);
    assert.equal(result[0].profilePending, undefined);
    assert.equal(result[1].name, 'GID:1002');
    assert.equal(result[1].knownGidOnly, true);
});

test('the current account GID is never re-added as a friend', () => {
    const result = mergeKnownFriends([], [1216294156, 1002], { selfGid: 1216294156 });
    assert.deepEqual(result.map(friend => friend.gid), [1002]);
});

test('managed account metadata gives a useful name and avatar to a placeholder', () => {
    const result = mergeKnownFriends([], [1216294156], {
        accounts: [{ gid: 1216294156, nick: '莫名', avatar: 'avatar.png' }],
    });
    assert.equal(result[0].name, '莫名');
    assert.equal(result[0].avatarUrl, 'avatar.png');
});

test('live friend data is supplemented by imported profile fields', () => {
    const result = mergeKnownFriends(
        [{ gid: 1001, name: 'GID:1001', level: 8, onlineStatus: 'offline' }],
        [],
        { registryFriends: [{ gid: 1001, name: '小禾', avatar_url: 'friend.png', level: 3 }] },
    );

    assert.equal(result[0].name, '小禾');
    assert.equal(result[0].avatarUrl, 'friend.png');
    assert.equal(result[0].level, 8);
    assert.equal(result[0].onlineStatus, 'offline');
});

test('imported profiles are shown while online status stays unknown until confirmed', () => {
    const result = mergeKnownFriends([], [1002], {
        registryFriends: [{ gid: 1002, name: '春日', avatarUrl: 'spring.png', open_id: 'open-1002' }],
    });

    assert.equal(result.length, 1);
    assert.equal(result[0].name, '春日');
    assert.equal(result[0].avatarUrl, 'spring.png');
    assert.equal(result[0].onlineStatus, 'unknown');
    assert.equal(result[0].profilePending, false);
});

test('an imported OpenID without profile details keeps the GID placeholder', () => {
    const result = mergeKnownFriends([], [1003], {
        registryFriends: [{ gid: 1003, open_id: 'open-1003' }],
    });

    assert.equal(result.length, 1);
    assert.equal(result[0].name, 'GID:1003');
    assert.equal(result[0].profilePending, true);
});
