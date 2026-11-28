'use strict';

function parseSellConditions(value) {
    return String(value || '')
        .split(';')
        .map(part => part.trim())
        .filter(Boolean)
        .map((part) => {
            const separator = part.indexOf(':');
            if (separator < 0) return { type: part, value: '' };
            return {
                type: part.slice(0, separator).trim(),
                value: part.slice(separator + 1).trim(),
            };
        });
}

function isActivityEnded(window, nowSec) {
    return !window || Number(window.endTime) <= nowSec;
}

function isActivityActive(window, nowSec) {
    return !!window
        && Number(window.beginTime) <= nowSec
        && nowSec <= Number(window.endTime);
}

function isSingleSellConditionSatisfied(condition, context) {
    const nowSec = Number(context && context.nowSec) || 0;
    if (condition.type === '道具过期后') {
        const expireTime = Number(context && context.expireTime) || 0;
        return expireTime > 0 && nowSec >= expireTime;
    }

    if (!context || !context.activityWindowsLoaded || !condition.value) return false;
    const window = context.activityWindows && context.activityWindows.get(condition.value);
    if (condition.type === '活动结束后') return isActivityEnded(window, nowSec);
    if (condition.type === '活动结束前') return !isActivityEnded(window, nowSec);
    if (condition.type === '活动区间外') return !isActivityActive(window, nowSec);
    return false;
}

function isSellConditionSatisfied(value, context) {
    const conditions = parseSellConditions(value);
    return conditions.length > 0
        && conditions.every(condition => isSingleSellConditionSatisfied(condition, context));
}

module.exports = {
    parseSellConditions,
    isSellConditionSatisfied,
};
