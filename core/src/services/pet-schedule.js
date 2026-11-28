'use strict';

const { getGameClockMinutes, parseClockMinutes, isGameTimeInRange } = require('../utils/date-utils');

function resolveScheduleTime(now) {
    // Use the host's absolute clock, then convert it to UTC+8 in date-utils.
    // The game's synchronized server_time can drift from the clock shown in-game.
    return now === null || now === undefined ? Date.now() : now;
}

function getPetScheduleSlot(schedule, now = null) {
    if (!schedule?.enabled || !Array.isArray(schedule.slots)) return null;
    const scheduleTime = resolveScheduleTime(now);
    if (schedule.slots.some(slot => slot && Object.prototype.hasOwnProperty.call(slot, 'time'))) {
        const current = getGameClockMinutes(scheduleTime);
        const slots = schedule.slots
            .map(slot => ({ ...slot, minute: parseClockMinutes(slot?.time) }))
            .filter(slot => slot.minute !== null)
            .sort((a, b) => a.minute - b.minute);
        if (!slots.length) return null;
        const selected = [...slots].reverse().find(slot => slot.minute <= current);
        return Number(selected?.dogId) > 0 ? selected : null;
    }
    return schedule.slots.find(slot => Number(slot?.dogId) > 0 && isGameTimeInRange(slot.start, slot.end, scheduleTime)) || null;
}

function getPetScheduleNextDelayMs(schedule, now = null) {
    const slots = Array.isArray(schedule?.slots) ? schedule.slots : [];
    const current = getGameClockMinutes(resolveScheduleTime(now));
    const isTimeline = slots.some(slot => slot && Object.prototype.hasOwnProperty.call(slot, 'time'));
    const boundaries = slots.flatMap(slot => isTimeline
        ? [parseClockMinutes(slot?.time)]
        : [parseClockMinutes(slot?.start), parseClockMinutes(slot?.end)])
        .filter(value => value !== null);
    if (!boundaries.length) return 5 * 60 * 1000;
    let minMinutes = 24 * 60;
    for (const boundary of boundaries) {
        const delta = (boundary - current + 24 * 60) % (24 * 60);
        if (delta > 0) minMinutes = Math.min(minMinutes, delta);
    }
    return Math.max(1000, Math.min(24 * 60 * 60 * 1000, minMinutes * 60 * 1000 + 1000));
}

module.exports = { getPetScheduleSlot, getPetScheduleNextDelayMs };
