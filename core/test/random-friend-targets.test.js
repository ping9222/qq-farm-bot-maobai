const assert = require('node:assert/strict');
const test = require('node:test');

const {
    MAX_STAY_MS,
    MIN_STAY_MS,
    buildRandomFriendDeck,
    randomStayDurationMs,
} = require('../src/services/random-friend-targets');

test('random friend deck excludes duplicates, blacklist and cooldown targets', () => {
    const now = 1000;
    const deck = buildRandomFriendDeck([
        { gid: 1, name: 'A' },
        { gid: 1, name: 'duplicate' },
        { gid: 2, name: 'blocked' },
        { gid: 3, name: 'cooldown' },
        { gid: 4, name: 'D' },
    ], {
        blacklist: [2],
        cooldowns: new Map([[3, now + 1000]]),
        now,
        random: () => 0,
    });
    assert.deepEqual(deck.map(friend => friend.gid).sort((a, b) => a - b), [1, 4]);
});

test('random friend deck avoids immediately repeating the previous target', () => {
    const deck = buildRandomFriendDeck([{ gid: 1 }, { gid: 2 }, { gid: 3 }], {
        lastGid: 1,
        random: () => 0,
    });
    assert.notEqual(deck[0].gid, 1);
});

test('random friend stay duration is bounded between 30 and 60 minutes', () => {
    assert.equal(randomStayDurationMs(() => 0), MIN_STAY_MS);
    assert.equal(randomStayDurationMs(() => 1), MAX_STAY_MS);
    assert.equal(randomStayDurationMs(() => 0.5), 45 * 60 * 1000);
});
