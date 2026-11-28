'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { FAST_FARMING_PROFILE } = require('../src/services/fast-farming-profile');

test('reliable fast farming profile keeps aggressive timeouts within the agreed bounds', () => {
    assert.deepEqual(FAST_FARMING_PROFILE, {
        scanIntervalMs: 250,
        enterTimeoutMs: 1200,
        farmingTimeoutMs: 1000,
        leaveTimeoutMs: 600,
        summaryProbeBatchSize: 100,
        summaryFallbackBatchSize: 50,
        summaryThrottleMs: 320,
        summaryMinThrottleMs: 300,
        summaryMaxThrottleMs: 600,
        summaryRequestTimeoutMs: 2500,
        summaryMaxInFlight: 2,
        summaryFailureCooldownMs: 3000,
        summaryFailureMaxCooldownMs: 15000,
        actionCooldownMs: 250,
        unchangedCooldownMs: 500,
        failureBaseCooldownMs: 500,
        failureMaxCooldownMs: 2000,
    });
});
