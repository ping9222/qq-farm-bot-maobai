"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
function createFriendScanScheduler(scheduler) {
    if (!scheduler || typeof scheduler.setTimeoutTask !== 'function') {
        throw new Error('Friend scan scheduler requires a runtime scheduler');
    }
    return {
        raw: scheduler,
        schedulePatrol(delayMs, task) {
            return scheduler.setTimeoutTask('friend_check_loop', Math.max(0, Number(delayMs) || 0), task);
        },
        scheduleApplicationBootstrap(delayMs, task) {
            return scheduler.setTimeoutTask('friend_check_bootstrap_applications', Math.max(0, Number(delayMs) || 0), task);
        },
        clearPatrol() {
            return scheduler.clear('friend_check_loop');
        },
        clearAll() {
            scheduler.clearAll();
        },
        snapshot() {
            return scheduler.getSnapshot();
        },
    };
}
module.exports = { createFriendScanScheduler };
