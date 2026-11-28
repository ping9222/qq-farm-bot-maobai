'use strict';

const FAST_FARMING_PROFILE = Object.freeze({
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

module.exports = { FAST_FARMING_PROFILE };
