'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
    GATEWAY_DEGRADED_SILENCE_MS,
    GATEWAY_SILENCE_MS,
    getGatewayBusinessBlockReason,
    isGatewayBackoffActive,
    isGatewayHealthyForBusiness,
} = require('../src/utils/low-priority-gate');

function healthyLoad(overrides = {}) {
    return {
        connected: true,
        loggedIn: true,
        heartbeatMisses: 0,
        lastInboundAgeMs: 1000,
        oldestPendingAgeMs: 1000,
        ...overrides,
    };
}

test('business gate yields when the socket has been silent beyond the heartbeat window', () => {
    assert.equal(
        isGatewayHealthyForBusiness(healthyLoad({ lastInboundAgeMs: GATEWAY_SILENCE_MS })),
        false,
    );
    assert.equal(
        isGatewayHealthyForBusiness(healthyLoad({ lastInboundAgeMs: GATEWAY_SILENCE_MS - 1 })),
        true,
    );
});

test('recent inbound traffic keeps business running despite a slow RPC or missed heartbeat', () => {
    assert.equal(isGatewayHealthyForBusiness(healthyLoad({ oldestPendingAgeMs: 20000 })), true);
    assert.equal(isGatewayHealthyForBusiness(healthyLoad({ heartbeatMisses: 1 })), true);
    assert.equal(isGatewayHealthyForBusiness(healthyLoad({ consecutiveRequestTimeouts: 3 })), true);
});

test('repeated timeouts only pause business after sustained connection silence', () => {
    const load = healthyLoad({
        consecutiveRequestTimeouts: 2,
        lastInboundAgeMs: GATEWAY_DEGRADED_SILENCE_MS,
    });
    assert.equal(isGatewayHealthyForBusiness(load), false);
    assert.match(getGatewayBusinessBlockReason(load), /连续 2 次请求超时且 15s/);
    assert.equal(isGatewayHealthyForBusiness({ ...load, consecutiveRequestTimeouts: 1 }), true);
    assert.equal(isGatewayHealthyForBusiness({ ...load, lastInboundAgeMs: GATEWAY_DEGRADED_SILENCE_MS - 1 }), true);
});

test('missed heartbeats pause business only when inbound traffic has also stopped', () => {
    assert.equal(isGatewayHealthyForBusiness(healthyLoad({
        heartbeatMisses: 1, lastInboundAgeMs: GATEWAY_DEGRADED_SILENCE_MS,
    })), false);
});

test('business gate honors server throttling until its deadline even with recent replies', () => {
    const now = Date.now();
    const load = healthyLoad({ backoffUntil: now + 30000 });
    assert.equal(isGatewayBackoffActive(load, now), true);
    assert.equal(isGatewayHealthyForBusiness(load, now), false);
    assert.equal(getGatewayBusinessBlockReason(load, now), '服务器限流退避中');
    assert.equal(isGatewayBackoffActive(load, now + 30000), false);
    assert.equal(isGatewayHealthyForBusiness(load, now + 30000), true);
});

test('offline and incomplete login sessions remain blocked', () => {
    assert.equal(isGatewayHealthyForBusiness(null), false);
    assert.equal(isGatewayHealthyForBusiness(healthyLoad({ connected: false })), false);
    assert.equal(isGatewayHealthyForBusiness(healthyLoad({ loggedIn: false })), false);
});
