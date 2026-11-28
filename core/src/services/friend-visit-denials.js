'use strict';

// Each account worker owns its own instance. A failed visit only affects that scene.
const RETRY_AFTER_MS = 10 * 60_000;

function createVisitDenials(now = Date.now) {
    const until = new Map();
    function has(gid) {
        const key = String(gid);
        if (!until.has(key)) return false;
        if (until.get(key) > now()) return true;
        until.delete(key);
        return false;
    }
    return {
        has,
        record(gid) {
            if (has(gid)) return false;
            const time = now();
            for (const [key, expires] of until) if (expires <= time) until.delete(key);
            until.set(String(gid), time + RETRY_AFTER_MS);
            return true;
        },
        forget: gid => until.delete(String(gid)),
        clear: () => until.clear(),
    };
}

module.exports = { createVisitDenials };
