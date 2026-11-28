'use strict';

const { EventEmitter } = require('node:events');
const { PriorityCommandBus } = require('./command-bus');
const { VersionedStateStore } = require('./state-store');
const { runWithRequestClass } = require('../utils/request-context');

function asFunction(value, fallback) {
    return typeof value === 'function' ? value : () => value === undefined ? fallback : value;
}

class AccountRuntime extends EventEmitter {
    constructor(options = {}) {
        super();
        this.accountId = String(options.accountId || '');
        this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
        this.getMode = typeof options.getMode === 'function' ? options.getMode : () => 'normal';
        this.state = options.state || new VersionedStateStore({ clock: this.clock });
        this.commands = options.commands || new PriorityCommandBus({
            clock: this.clock,
            lanes: { automation: 1 },
        });
        this.jobs = new Map();
        this.running = false;
        this.timer = null;
        this.history = [];
        this.active = null;
        this.mode = String(this.getMode() || 'normal');
        this.commands.on('changed', () => this.emit('changed'));
        this.state.on('changed', () => this.emit('changed'));
    }

    register(spec = {}) {
        if (!spec.key || typeof spec.run !== 'function') throw new TypeError('invalid V4 job');
        const now = this.clock();
        const job = {
            key: String(spec.key),
            label: String(spec.label || spec.key),
            group: String(spec.group || 'automation'),
            priority: Number(spec.priority) || 0,
            enabled: asFunction(spec.enabled, true),
            interval: asFunction(spec.interval, 10000),
            retryInterval: asFunction(spec.retryInterval, 0),
            run: spec.run,
            recordHistory: typeof spec.recordHistory === 'function'
                ? spec.recordHistory
                : () => spec.recordHistory !== false,
            showSchedule: spec.showSchedule !== false,
            showActive: spec.showActive !== false,
            modes: Array.isArray(spec.modes) && spec.modes.length
                ? new Set(spec.modes.map(String))
                : null,
            nextAt: now + Math.max(0, Number(
                typeof spec.initialDelay === 'function' ? spec.initialDelay() : spec.initialDelay,
            ) || 0),
            lastAt: 0,
            lastDurationMs: 0,
            lastResult: 'waiting',
            failures: 0,
            running: false,
            queued: false,
            pendingTrigger: null,
        };
        this.jobs.set(job.key, job);
        this._arm();
        return job;
    }

    start() {
        if (this.running) return;
        this.running = true;
        this.mode = String(this.getMode() || 'normal');
        this.state.update('runtime', { mode: this.mode, running: true }, { source: 'start' });
        this._collectDue();
    }

    stop() {
        this.running = false;
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.commands.cancelAll('account runtime stopped');
        for (const job of this.jobs.values()) {
            job.queued = false;
            job.pendingTrigger = null;
        }
        this.active = null;
        this.state.update('runtime', { mode: this.mode, running: false }, { source: 'stop' });
        this.emit('changed');
    }

    setMode(mode, reason = 'config-changed') {
        const next = String(mode || 'normal');
        if (next === this.mode) return false;
        const previous = this.mode;
        this.mode = next;
        this.commands.cancelWhere((item) => {
            const job = this.jobs.get(item.key);
            return !!job && !this._isModeAllowed(job);
        }, `mode changed: ${previous} -> ${next}`);
        this.state.update('runtime', { mode: next, running: this.running, previousMode: previous }, { source: reason });
        this._collectDue();
        return true;
    }

    trigger(key, options = {}) {
        const job = this.jobs.get(String(key));
        if (!job || !this.running) return false;
        const priority = Number.isFinite(Number(options.priority)) ? Number(options.priority) : job.priority;
        const reason = String(options.reason || 'event');
        if (job.running) {
            const pending = job.pendingTrigger;
            if (!pending || priority >= pending.priority) {
                job.pendingTrigger = { priority, reason, requestedAt: this.clock() };
            }
            this.emit('changed');
            return true;
        }
        this._enqueue(job, priority, reason);
        return true;
    }

    _isModeAllowed(job) {
        return !job.modes || job.modes.has(this.mode);
    }

    _isEnabled(job) {
        if (!this._isModeAllowed(job)) return false;
        try {
            return !!job.enabled();
        } catch {
            return false;
        }
    }

    _enqueue(job, priority, reason) {
        if (!this.running || job.running) return;
        job.queued = true;
        const promise = this.commands.enqueue({
            lane: 'automation',
            key: job.key,
            dedupeKey: `job:${job.key}`,
            label: job.label,
            group: job.group,
            priority,
            reason,
            meta: { priority },
            execute: context => this._runJob(job, context),
        });
        promise.catch(() => null).finally(() => {
            job.queued = false;
            const pending = job.lastResult === 'ok' ? job.pendingTrigger : null;
            job.pendingTrigger = null;
            if (pending && this.running) {
                setImmediate(() => this.trigger(job.key, pending));
            } else {
                this._arm();
            }
        });
    }

    async _runJob(job, context) {
        if (!this.running || !this._isEnabled(job)) {
            job.nextAt = this.clock() + Math.max(1000, Number(job.interval()) || 10000);
            return undefined;
        }
        const startedAt = this.clock();
        let output;
        job.running = true;
        job.lastAt = startedAt;
        job.lastResult = 'running';
        this.active = {
            key: job.key,
            label: job.label,
            group: job.group,
            priority: Number(context && context.meta && context.meta.priority) || job.priority,
            reason: context.reason,
            startedAt,
        };
        this.emit('changed');
        try {
            const requestClass = job.group === 'control' ? 'critical'
                : job.group === 'maintenance' ? 'background'
                    : job.key === 'own-farm' ? 'farm'
                        : (/friend|scheduled-bad|leisure/.test(job.key) ? 'friend' : 'farm');
            output = await runWithRequestClass(requestClass, () => job.run({
                reason: context.reason,
                queuedAt: context.queuedAt,
                startedAt,
                signal: context.signal,
                state: this.state,
                mode: this.mode,
            }));
            job.lastResult = 'ok';
            job.failures = 0;
            return output;
        } catch (error) {
            job.lastResult = String(error && error.message || 'error');
            job.failures++;
            throw error;
        } finally {
            job.running = false;
            job.lastDurationMs = Math.max(0, this.clock() - startedAt);
            const retryMs = job.lastResult === 'ok' ? 0 : Number(job.retryInterval());
            job.nextAt = this.clock() + Math.max(250, retryMs || Number(job.interval()) || 10000);
            let shouldRecord = true;
            try {
                shouldRecord = !!job.recordHistory({ output, result: job.lastResult, reason: context.reason });
            } catch {}
            if (shouldRecord) {
                this.history.unshift({
                    key: job.key,
                    label: job.label,
                    group: job.group,
                    result: job.lastResult,
                    startedAt,
                    durationMs: job.lastDurationMs,
                    reason: context.reason,
                    mode: this.mode,
                });
                if (this.history.length > 50) this.history.length = 50;
            }
            this.active = null;
            this.emit('changed');
        }
    }

    _collectDue() {
        if (!this.running) return;
        const nextMode = String(this.getMode() || 'normal');
        if (nextMode !== this.mode) this.setMode(nextMode, 'mode-resolver');
        const now = this.clock();
        for (const job of this.jobs.values()) {
            if (job.running || job.queued) continue;
            const enabled = this._isEnabled(job);
            if (enabled && job.nextAt <= now) this._enqueue(job, job.priority, 'schedule');
            if (!enabled && job.nextAt <= now) {
                job.nextAt = now + Math.max(1000, Number(job.interval()) || 10000);
            }
        }
        this._arm();
    }

    _arm() {
        if (!this.running) return;
        if (this.timer) clearTimeout(this.timer);
        const now = this.clock();
        let nextAt = now + 30000;
        for (const job of this.jobs.values()) {
            if (job.running || job.queued) continue;
            nextAt = Math.min(nextAt, job.nextAt || nextAt);
        }
        this.timer = setTimeout(() => this._collectDue(), Math.max(50, nextAt - now));
    }

    snapshot() {
        const now = this.clock();
        const commandSnapshot = this.commands.snapshot();
        const automation = commandSnapshot.lanes.automation || { active: [], queue: [] };
        return {
            version: 4,
            accountId: this.accountId,
            running: this.running,
            mode: this.mode,
            active: this.active && this.jobs.get(this.active.key)?.showActive !== false ? {
                key: this.active.key,
                label: this.active.label,
                group: this.active.group,
                priority: this.active.priority,
                reason: this.active.reason,
                runningMs: Math.max(0, now - this.active.startedAt),
                rerunPending: !!this.jobs.get(this.active.key)?.pendingTrigger,
            } : null,
            queue: automation.queue.filter((item) => this.jobs.get(item.key)?.showActive !== false),
            jobs: [...this.jobs.values()].map(job => {
                const enabled = this._isEnabled(job);
                return {
                    key: job.key,
                    label: job.label,
                    group: job.group,
                    priority: job.priority,
                    enabled,
                    showSchedule: job.showSchedule,
                    nextAt: enabled ? job.nextAt : 0,
                    remainMs: enabled ? Math.max(0, job.nextAt - now) : 0,
                    lastAt: job.lastAt,
                    lastDurationMs: enabled ? job.lastDurationMs : 0,
                    lastResult: enabled ? job.lastResult : 'disabled',
                    failures: enabled ? job.failures : 0,
                    rerunPending: enabled && !!job.pendingTrigger,
                };
            }),
            history: this.history.slice(),
            state: this.state.snapshot(),
            commandBus: commandSnapshot,
        };
    }
}

module.exports = { AccountRuntime };
