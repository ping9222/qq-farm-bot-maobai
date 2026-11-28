'use strict';

const { EventEmitter } = require('node:events');

function createDeferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function cancellationError(reason) {
    const error = new Error(String(reason || 'command cancelled'));
    error.code = 'COMMAND_CANCELLED';
    return error;
}

class PriorityCommandBus extends EventEmitter {
    constructor(options = {}) {
        super();
        this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
        this.sequence = 0;
        this.lanes = new Map();
        this.metrics = new Map();
        const lanes = options.lanes || { default: 1 };
        for (const [name, concurrency] of Object.entries(lanes)) {
            this.defineLane(name, concurrency);
        }
    }

    defineLane(name, concurrency = 1) {
        const key = String(name || 'default');
        const existing = this.lanes.get(key);
        if (existing) {
            existing.concurrency = Math.max(1, Number(concurrency) || 1);
            return existing;
        }
        const lane = {
            name: key,
            concurrency: Math.max(1, Number(concurrency) || 1),
            queue: [],
            active: new Map(),
            byKey: new Map(),
        };
        this.lanes.set(key, lane);
        return lane;
    }

    _metricFor(specOrItem) {
        const lane = String(specOrItem.lane || 'default');
        const group = String(specOrItem.group || '');
        const key = String(specOrItem.key || 'command');
        const metricKey = `${lane}:${group}:${key}`;
        let metric = this.metrics.get(metricKey);
        if (!metric) {
            metric = {
                key,
                lane,
                group,
                submitted: 0,
                coalesced: 0,
                started: 0,
                completed: 0,
                failed: 0,
                cancelled: 0,
                expired: 0,
                queueWaitMsTotal: 0,
                queueWaitMsMax: 0,
                executionMsTotal: 0,
                executionMsMax: 0,
                lastAt: 0,
                lastResult: 'idle',
            };
            this.metrics.set(metricKey, metric);
            if (this.metrics.size > 200) {
                const oldest = [...this.metrics.entries()].sort((a, b) => a[1].lastAt - b[1].lastAt)[0];
                if (oldest && oldest[0] !== metricKey) this.metrics.delete(oldest[0]);
            }
        }
        return metric;
    }

    enqueue(spec = {}) {
        if (typeof spec.execute !== 'function') throw new TypeError('command execute function is required');
        const lane = this.lanes.get(String(spec.lane || 'default')) || this.defineLane(spec.lane || 'default');
        const key = String(spec.key || `command-${this.sequence + 1}`);
        const dedupeKey = String(spec.dedupeKey || key);
        const existing = lane.byKey.get(dedupeKey);
        if (existing) {
            const metric = this._metricFor(spec);
            metric.coalesced += 1;
            metric.lastAt = this.clock();
            metric.lastResult = 'coalesced';
            const priority = Number(spec.priority) || 0;
            if (existing.state === 'queued' && priority > existing.priority) {
                existing.priority = priority;
                existing.reason = String(spec.reason || existing.reason || 'promoted');
                this._sortQueue(lane);
                this.emit('changed');
            }
            return existing.deferred.promise;
        }

        const deferred = createDeferred();
        const now = this.clock();
        const deadlineAt = Number(spec.deadlineAt) || 0;
        const item = {
            id: `${lane.name}:${++this.sequence}`,
            key,
            dedupeKey,
            label: String(spec.label || key),
            lane: lane.name,
            priority: Number(spec.priority) || 0,
            reason: String(spec.reason || 'scheduled'),
            group: String(spec.group || ''),
            sequence: this.sequence,
            queuedAt: now,
            startedAt: 0,
            deadlineAt,
            execute: spec.execute,
            meta: spec.meta || {},
            state: 'queued',
            controller: new AbortController(),
            deferred,
        };
        const metric = this._metricFor(item);
        metric.submitted += 1;
        metric.lastAt = now;
        metric.lastResult = 'queued';
        lane.queue.push(item);
        lane.byKey.set(dedupeKey, item);
        this._sortQueue(lane);
        this.emit('changed');
        this._drain(lane);
        return deferred.promise;
    }

    cancelWhere(predicate, reason = 'command cancelled') {
        if (typeof predicate !== 'function') return 0;
        let count = 0;
        for (const lane of this.lanes.values()) {
            const keep = [];
            for (const item of lane.queue) {
                if (!predicate(item)) {
                    keep.push(item);
                    continue;
                }
                count++;
                item.state = 'cancelled';
                const metric = this._metricFor(item);
                metric.cancelled += 1;
                metric.lastAt = this.clock();
                metric.lastResult = 'cancelled';
                lane.byKey.delete(item.dedupeKey);
                item.controller.abort(reason);
                item.deferred.reject(cancellationError(reason));
            }
            lane.queue = keep;
            for (const item of lane.active.values()) {
                if (!predicate(item)) continue;
                count++;
                item.controller.abort(reason);
            }
        }
        if (count > 0) this.emit('changed');
        return count;
    }

    cancelAll(reason = 'command bus stopped') {
        return this.cancelWhere(() => true, reason);
    }

    async _run(lane, item) {
        const now = this.clock();
        if (item.deadlineAt > 0 && now > item.deadlineAt) {
            item.state = 'expired';
            const metric = this._metricFor(item);
            metric.expired += 1;
            metric.lastAt = now;
            metric.lastResult = 'expired';
            lane.byKey.delete(item.dedupeKey);
            item.deferred.reject(cancellationError('command deadline exceeded'));
            this.emit('changed');
            return;
        }

        item.state = 'running';
        item.startedAt = now;
        const metric = this._metricFor(item);
        const queueWaitMs = Math.max(0, now - item.queuedAt);
        metric.started += 1;
        metric.queueWaitMsTotal += queueWaitMs;
        metric.queueWaitMsMax = Math.max(metric.queueWaitMsMax, queueWaitMs);
        metric.lastAt = now;
        metric.lastResult = 'running';
        lane.active.set(item.id, item);
        this.emit('changed');
        try {
            const result = await item.execute({
                signal: item.controller.signal,
                queuedAt: item.queuedAt,
                startedAt: item.startedAt,
                reason: item.reason,
                meta: item.meta,
            });
            item.state = 'done';
            metric.completed += 1;
            metric.lastAt = this.clock();
            metric.lastResult = 'completed';
            item.deferred.resolve(result);
        } catch (error) {
            item.state = item.controller.signal.aborted ? 'cancelled' : 'failed';
            if (item.state === 'cancelled') metric.cancelled += 1;
            else metric.failed += 1;
            metric.lastAt = this.clock();
            metric.lastResult = item.state;
            item.deferred.reject(error);
        } finally {
            const executionMs = Math.max(0, this.clock() - item.startedAt);
            metric.executionMsTotal += executionMs;
            metric.executionMsMax = Math.max(metric.executionMsMax, executionMs);
            lane.active.delete(item.id);
            lane.byKey.delete(item.dedupeKey);
            this.emit('changed');
            this._drain(lane);
        }
    }

    _drain(lane) {
        this._sortQueue(lane);
        while (lane.active.size < lane.concurrency && lane.queue.length > 0) {
            const item = lane.queue.shift();
            this._run(lane, item).catch(() => null);
        }
    }

    _sortQueue(lane) {
        const now = this.clock();
        lane.queue.sort((a, b) => {
            const aPriority = a.priority + Math.floor(Math.max(0, now - a.queuedAt) / 10000) * 10;
            const bPriority = b.priority + Math.floor(Math.max(0, now - b.queuedAt) / 10000) * 10;
            return bPriority - aPriority || a.sequence - b.sequence;
        });
    }

    hasQueuedGroup(lane, group) {
        return this.lanes.get(lane)?.queue.some(item => item.group === group) || false;
    }

    hasQueuedCommandAbove(lane, key, priority) {
        return this.lanes.get(lane)?.queue.some(item => item.key === key && item.priority > priority) || false;
    }

    snapshot() {
        const now = this.clock();
        const lanes = {};
        for (const [name, lane] of this.lanes.entries()) {
            lanes[name] = {
                concurrency: lane.concurrency,
                active: [...lane.active.values()].map(item => ({
                    key: item.key,
                    label: item.label,
                    priority: item.priority,
                    reason: item.reason,
                    group: item.group,
                    runningMs: Math.max(0, now - item.startedAt),
                })),
                queue: lane.queue.map(item => ({
                    key: item.key,
                    label: item.label,
                    priority: item.priority,
                    reason: item.reason,
                    group: item.group,
                    waitingMs: Math.max(0, now - item.queuedAt),
                })),
            };
        }
        return {
            lanes,
            metrics: [...this.metrics.values()]
                .sort((a, b) => b.lastAt - a.lastAt)
                .map(metric => ({ ...metric })),
        };
    }
}

module.exports = { PriorityCommandBus, cancellationError };
