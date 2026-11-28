'use strict';

function persistStatusSnapshot(database, accountId, status) {
    if (!database || !accountId || !status) return status;
    try {
        const entry = database.putState(accountId, 'status', status, {
            source: 'worker-status',
            complete: true,
            observedAt: Date.now(),
        });
        if (!entry) return status;
        return {
            ...status,
            _state: {
                revision: entry.revision,
                updatedAt: entry.updatedAt,
                observedAt: entry.observedAt,
                source: entry.source,
                complete: entry.complete,
                stale: false,
            },
        };
    } catch {
        return status;
    }
}

function createStatusPublisher(options) {
    const clock = options.clock || Date.now;
    const setTimer = options.setTimer || setTimeout;
    const clearTimer = options.clearTimer || clearTimeout;
    const minIntervalMs = options.minIntervalMs ?? 1000;
    const batchDelayMs = options.batchDelayMs ?? 50;
    let timer = null;
    let lastPublishedAt = -Infinity;
    let publishing = false;

    function cancel() {
        if (timer !== null) clearTimer(timer);
        timer = null;
    }

    function flush() {
        if (publishing) return;
        cancel();
        publishing = true;
        lastPublishedAt = clock();
        try {
            return options.publish();
        } finally {
            publishing = false;
        }
    }

    function schedule() {
        // Building a snapshot can update state domains and emit changed again.
        if (publishing || timer !== null) return;
        const delay = Math.max(batchDelayMs, lastPublishedAt + minIntervalMs - clock());
        timer = setTimer(() => {
            timer = null;
            flush();
        }, delay);
        timer?.unref?.();
    }

    return { schedule, flush, cancel };
}

module.exports = { createStatusPublisher, persistStatusSnapshot };
