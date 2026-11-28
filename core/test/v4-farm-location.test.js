'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { FarmLocationState } = require('../src/v4/farm-location');

test('V4 farm location explicitly tracks home, friend, and unknown state', () => {
    const location = new FarmLocationState({ clock: () => 100 });
    assert.equal(location.snapshot().kind, 'unknown');
    location.setFriend(123);
    assert.deepEqual(location.snapshot(), {
        revision: 1, updatedAt: 100, kind: 'friend', friendGid: 123, source: 'enter',
    });
    location.setHome();
    assert.equal(location.snapshot().kind, 'home');
    location.setUnknown();
    assert.equal(location.snapshot().kind, 'unknown');
});
