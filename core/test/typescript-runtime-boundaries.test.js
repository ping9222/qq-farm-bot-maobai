'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

test('typed network scheduling boundary is used by the runtime', () => {
    const scheduling = require('../src/v4/network-scheduling');
    assert.equal(scheduling.isControlMethod('Heartbeat'), true);
    assert.equal(scheduling.getThrottleMs('gamepb.friendpb.FriendService', 'SyncAll'), 500);
    assert.equal(scheduling.getThrottleMs('gamepb.userpb.UserService', 'Heartbeat', { criticalLane: 'heartbeat' }), 0);
});

test('typed connection lifecycle isolates stale socket generations', () => {
    const { ConnectionLifecycle } = require('../src/v4/connection-lifecycle');
    const lifecycle = new ConnectionLifecycle();
    const socketA = {};
    const generationA = lifecycle.begin();
    assert.equal(lifecycle.isCurrent(socketA, socketA, generationA), true);
    const socketB = {};
    const generationB = lifecycle.begin();
    assert.notEqual(generationA, generationB);
    assert.equal(lifecycle.isCurrent(socketA, socketB, generationA), false);
    assert.equal(lifecycle.isCurrent(socketB, socketB, generationB), true);
});

test('typed friend synchronization boundaries load through existing services', () => {
    const batching = require('../src/services/friend-summary-batching');
    const workState = require('../src/services/friend-work-state');
    assert.equal(batching.createSummaryBatches([1, 2, 3], 2).length, 2);
    const state = new workState.FriendWorkState({ clock: () => 1000 });
    assert.equal(state.shouldVisit(42, 'help').allowed, true);
    state.record(42, 'help', { entered: true, acted: true, signal: 'help:1:0:0', now: 1000 });
    assert.equal(state.shouldVisit(42, 'help', { signal: 'help:1:0:0', now: 1001 }).allowed, false);
});
