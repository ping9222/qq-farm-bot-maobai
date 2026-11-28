'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const {
    FRIEND_ONLINE_WINDOW_SECONDS,
    getFriendStatus,
} = require('../src/services/friend-status');

async function loadFriendType() {
    const root = new protobuf.Root();
    await root.load(path.join(__dirname, '..', 'src', 'proto', 'friendpb.proto'), { keepCase: true });
    return root.lookupType('gamepb.friendpb.GameFriend');
}

test('friend schema decodes captured last-active and month-card fields', async () => {
    const type = await loadFriendType();
    const capturedFields = Buffer.from('82010308d10f98018ac1aad406', 'hex');
    const friend = type.decode(capturedFields);

    assert.equal(friend.month_card.type, 2001);
    assert.equal(Number(friend.last_active_time), 1787469962);
});

test('friend status uses a five-minute online window and keeps missing activity unknown', () => {
    const nowSec = 2_000_000_000;
    const online = getFriendStatus({
        last_active_time: nowSec - FRIEND_ONLINE_WINDOW_SECONDS,
        month_card: { type: 2001 },
    }, nowSec);
    const offline = getFriendStatus({ last_active_time: nowSec - FRIEND_ONLINE_WINDOW_SECONDS - 1 }, nowSec);
    const unknown = getFriendStatus({}, nowSec);

    assert.equal(online.onlineStatus, 'online');
    assert.equal(online.hasMonthCard, true);
    assert.equal(offline.onlineStatus, 'offline');
    assert.equal(unknown.onlineStatus, 'unknown');
    assert.equal(unknown.isOnline, null);
    assert.equal(unknown.hasMonthCard, false);
});
