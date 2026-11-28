interface SchedulerLike {
    setTimeoutTask: (name: string, delayMs: number, task: () => any) => any;
    clear: (name: string) => boolean;
    clearAll: () => void;
    has: (name: string) => boolean;
    getSnapshot: () => any;
}

function createFriendScanScheduler(scheduler: SchedulerLike) {
    if (!scheduler || typeof scheduler.setTimeoutTask !== 'function') {
        throw new Error('Friend scan scheduler requires a runtime scheduler');
    }
    return {
        raw: scheduler,
        schedulePatrol(delayMs: number, task: () => any) {
            return scheduler.setTimeoutTask('friend_check_loop', Math.max(0, Number(delayMs) || 0), task);
        },
        scheduleApplicationBootstrap(delayMs: number, task: () => any) {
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
export {};
