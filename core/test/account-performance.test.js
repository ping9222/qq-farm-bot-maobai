'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { addSample, counterDelta, finalizeReport, metricKey } = require('../../scripts/account-performance');

test('performance sampler converts cumulative protocol and queue metrics to run deltas', () => {
    const report = { durationSec: 60, endpoints: {}, queue: {} };
    const previous = {
        v4: {
            protocol: { endpoints: [{ key: 'PlantService.Harvest', count: 10, success: 9, failed: 1, timeouts: 1, p50Ms: 30, p95Ms: 60 }] },
            commandBus: { metrics: [{ key: 'harvest', lane: 'write', group: 'farm', submitted: 8, coalesced: 1, started: 7, completed: 6, failed: 1, cancelled: 0, expired: 0, queueWaitMsTotal: 40, executionMsTotal: 180 }] },
        },
    };
    const current = {
        v4: {
            protocol: { endpoints: [{ key: 'PlantService.Harvest', count: 15, success: 14, failed: 1, timeouts: 1, p50Ms: 25, p95Ms: 55 }] },
            commandBus: { metrics: [{ key: 'harvest', lane: 'write', group: 'farm', submitted: 13, coalesced: 2, started: 11, completed: 10, failed: 1, cancelled: 0, expired: 0, queueWaitMsTotal: 60, executionMsTotal: 290 }] },
        },
    };

    addSample(report, current, previous);
    finalizeReport(report);

    assert.equal(report.endpoints['PlantService.Harvest'].count, 5);
    assert.equal(report.endpoints['PlantService.Harvest'].successRate, 1);
    assert.equal(report.endpoints['PlantService.Harvest'].latestP95Ms, 55);
    assert.equal('previous' in report.endpoints['PlantService.Harvest'], false);
    const queue = report.queue[metricKey({ key: 'harvest', lane: 'write', group: 'farm' })];
    assert.equal(queue.submitted, 5);
    assert.equal(queue.completed, 4);
    assert.equal(queue.avgQueueWaitMs, 20 / 4);
    assert.equal(queue.avgExecutionMs, 110 / 4);
});

test('performance sampler treats a worker restart as a new counter epoch', () => {
    assert.equal(counterDelta(100, 7), 7);
    const report = { durationSec: 120, endpoints: {}, queue: {} };
    addSample(report,
        { v4: { protocol: { endpoints: [{ key: 'FriendService.Enter', count: 3, success: 3, failed: 0, timeouts: 0, p50Ms: 20, p95Ms: 30 }] }, commandBus: { metrics: [] } } },
        { v4: { protocol: { endpoints: [{ key: 'FriendService.Enter', count: 98, success: 96, failed: 2, timeouts: 1 }] }, commandBus: { metrics: [] } } },
    );
    assert.equal(report.endpoints['FriendService.Enter'].count, 3);
    assert.equal(report.endpoints['FriendService.Enter'].workerResets, 1);
});
