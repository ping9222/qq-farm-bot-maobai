'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { FriendWorkState, makeFriendWorkSignal } = require('../src/services/friend-work-state');

test('friend work state skips unchanged successful help briefly but accepts a changed summary', () => {
    let now = 10_000;
    const state = new FriendWorkState({ clock: () => now });
    const initial = makeFriendWorkSignal('help', { dryNum: 1, weedNum: 0, insectNum: 0 });
    const changed = makeFriendWorkSignal('help', { dryNum: 1, weedNum: 1, insectNum: 0 });

    assert.equal(state.shouldVisit(10001, 'help', { signal: initial, fast: true }).allowed, true);
    state.record(10001, 'help', { signal: initial, fast: true, entered: true, acted: true });
    assert.equal(state.shouldVisit(10001, 'help', { signal: initial, fast: true }).reason, 'unchanged-cooldown');
    assert.equal(state.shouldVisit(10001, 'help', { signal: changed, fast: true }).allowed, true);
    now += 300;
    assert.equal(state.shouldVisit(10001, 'help', { signal: initial, fast: true }).allowed, true);
});

test('fast help uses short cooldowns and changed summaries bypass a temporary failure', () => {
    let now = 20_000;
    const state = new FriendWorkState({ clock: () => now });
    const initial = makeFriendWorkSignal('help', { dryNum: 1, weedNum: 0, insectNum: 0 });
    const changed = makeFriendWorkSignal('help', { dryNum: 1, weedNum: 1, insectNum: 0 });

    state.record(10002, 'help', { signal: initial, fast: true, entered: false });
    assert.equal(state.shouldVisit(10002, 'help', { signal: initial, fast: true }).remainingMs, 500);
    assert.deepEqual(
        state.shouldVisit(10002, 'help', { signal: changed, fast: true }),
        { allowed: true, reason: 'state-changed', remainingMs: 0 },
    );

    now += 500;
    for (let i = 0; i < 4; i++) {
        state.record(10002, 'help', { signal: initial, fast: true, entered: false });
        now += 2_000;
    }
    state.record(10002, 'help', { signal: initial, fast: true, entered: false });
    assert.equal(state.shouldVisit(10002, 'help', { signal: initial, fast: true }).remainingMs, 2_000);
});

test('friend work state backs off failed visits exponentially and clears failures after a successful visit', () => {
    let now = 1_000;
    const state = new FriendWorkState({ clock: () => now });
    const signal = makeFriendWorkSignal('steal', { stealNum: 2 });
    state.record(20002, 'steal', { signal, entered: false });
    const first = state.shouldVisit(20002, 'steal', { signal });
    assert.equal(first.reason, 'failure-cooldown');
    assert.equal(first.remainingMs, 5_000);

    now += 5_000;
    state.record(20002, 'steal', { signal, entered: false });
    const second = state.shouldVisit(20002, 'steal', { signal });
    assert.equal(second.remainingMs, 10_000);

    now += 10_000;
    state.record(20002, 'steal', { signal, entered: true, acted: true });
    const snapshot = state.snapshot(now);
    assert.equal(snapshot.failures, 0);
    assert.equal(state.shouldVisit(20002, 'steal', { signal }).reason, 'unchanged-cooldown');
});

test('friend work state maintains separate help and steal cooldowns', () => {
    const state = new FriendWorkState({ clock: () => 50_000 });
    const helpSignal = makeFriendWorkSignal('help', { dryNum: 1 });
    const stealSignal = makeFriendWorkSignal('steal', { stealNum: 1 });
    state.record(30003, 'help', { signal: helpSignal, entered: true, acted: true });
    assert.equal(state.shouldVisit(30003, 'help', { signal: helpSignal }).allowed, false);
    assert.equal(state.shouldVisit(30003, 'steal', { signal: stealSignal }).allowed, true);
});

test('a successful action is not treated as a failed visit', () => {
    const state = new FriendWorkState({ clock: () => 70_000 });
    const signal = makeFriendWorkSignal('help', { dryNum: 1 });
    const recorded = state.record(40004, 'help', {
        signal,
        fast: true,
        entered: false,
        acted: true,
    });
    assert.equal(recorded.failures, 0);
    assert.equal(state.shouldVisit(40004, 'help', { signal, fast: true }).reason, 'unchanged-cooldown');
});
