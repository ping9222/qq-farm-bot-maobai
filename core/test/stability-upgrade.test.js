'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { ProtocolGateway } = require('../src/v4/protocol-gateway');
const { runExclusiveAutomationTask } = require('../src/services/automation-lock');
const { nextReconnectDelay } = require('../src/utils/reconnect-policy');

test('reconnect policy grows with a bounded jittered backoff', () => {
    assert.equal(nextReconnectDelay(1, { random: () => 0 }), 2000);
    assert.equal(nextReconnectDelay(2, { random: () => 0 }), 4000);
    assert.equal(nextReconnectDelay(99, { random: () => 1 }), 61000);
});

test('automation lock serializes unrelated account tasks and allows re-entry', async () => {
    const events = [];
    const first = runExclusiveAutomationTask('first', async () => {
        events.push('first-start');
        await runExclusiveAutomationTask('nested', async () => events.push('nested'));
        await new Promise(resolve => setTimeout(resolve, 10));
        events.push('first-end');
    });
    const second = runExclusiveAutomationTask('second', async () => events.push('second'));
    await Promise.all([first, second]);
    assert.deepEqual(events, ['first-start', 'nested', 'first-end', 'second']);
});

test('gateway handles a 200-request friend burst without cross-account interference', async () => {
    const calls = { a: 0, b: 0 };
    const makeGateway = account => new ProtocolGateway({
        sender: async () => {
            calls[account] += 1;
            return { account, body: Buffer.alloc(0) };
        },
    });
    const a = makeGateway('a');
    const b = makeGateway('b');
    const requestsA = Array.from({ length: 200 }, (_, i) => a.request('friend', 'GetInfo', Buffer.from(String(i)), 2000, {
        requestClass: 'friend',
        singleFlight: false,
    }));
    const requestsB = Array.from({ length: 20 }, (_, i) => b.request('friend', 'GetInfo', Buffer.from(String(i)), 2000, {
        requestClass: 'friend',
        singleFlight: false,
    }));
    await Promise.all([...requestsA, ...requestsB]);
    assert.equal(calls.a, 200);
    assert.equal(calls.b, 20);
    assert.equal(a.snapshot().bus.lanes.friend, undefined);
    assert.equal(a.snapshot().endpoints[0].success, 200);
});
