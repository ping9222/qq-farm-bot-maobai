const { getGameClockMinutes, isGameTimeInRange, parseClockMinutes } = require('../utils/date-utils');

const FAST_FARMING_MODE_FAST = 'fast';
const FAST_FARMING_MODE_IMMERSIVE = 'immersive';

function normalizeFastFarmingMode(mode) {
    return mode === FAST_FARMING_MODE_IMMERSIVE
        ? FAST_FARMING_MODE_IMMERSIVE
        : FAST_FARMING_MODE_FAST;
}

function getServerClockMinutes(now = null) {
    return getGameClockMinutes(now);
}

function isFastFarmingActive(config = {}, now = null) {
    if (!config || config.enabled !== true) return false;
    const periods = Array.isArray(config.periods) ? config.periods : [];
    if (periods.length === 0) return true;

    return periods.some((period) => {
        const start = parseClockMinutes(period && period.start);
        const end = parseClockMinutes(period && period.end);
        if (start === null || end === null) return false;
        return isGameTimeInRange(period.start, period.end, now);
    });
}

function isImmersiveFarmingActive(config = {}, now = null) {
    return normalizeFastFarmingMode(config && config.mode) === FAST_FARMING_MODE_IMMERSIVE
        && isFastFarmingActive(config, now);
}

module.exports = {
    FAST_FARMING_MODE_FAST,
    FAST_FARMING_MODE_IMMERSIVE,
    normalizeFastFarmingMode,
    isFastFarmingActive,
    isImmersiveFarmingActive,
    getServerClockMinutes,
    parseClockMinutes,
};
