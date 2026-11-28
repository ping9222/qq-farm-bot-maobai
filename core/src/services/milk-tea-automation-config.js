'use strict';

function integer(value, fallback = 0, max = 1000000000) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0 ? Math.min(number, max) : fallback;
}

function ids(values) {
    return [...new Set((Array.isArray(values) ? values : []).map(String)
        .filter(value => /^[1-9]\d*$/.test(value)))].slice(0, 200);
}

function normalizeMilkTeaAutomation(value) {
    const source = value && typeof value === 'object' ? value : {};
    const boost = source.boost || {};
    const craft = source.craft || {};
    const hire = source.hire || {};
    const exchange = source.exchange || {};
    const goods = [];
    for (const entry of Array.isArray(exchange.goods) ? exchange.goods : []) {
        const id = String(entry?.id || '');
        if (!/^[1-9]\d*$/.test(id) || goods.some(row => row.id === id)) continue;
        goods.push({
            id, name: String(entry.name || '').slice(0, 100), count: 1,
            costs: (Array.isArray(entry.costs) ? entry.costs : []).slice(0, 10)
                .map(cost => ({ id: integer(cost?.id), count: integer(cost?.count) })),
        });
        if (goods.length >= 100) break;
    }
    return {
        manage: source.manage === true,
        work: source.work === true,
        interactionType: [1, 2, 3, 4, 5].includes(Number(source.interactionType)) ? Number(source.interactionType) : 2,
        boost: { enabled: boost.enabled === true, dailyLimit: integer(boost.dailyLimit, 0, 9999), reserve: integer(boost.reserve) },
        craft: { enabled: craft.enabled === true },
        hire: {
            enabled: hire.enabled === true, source: ['friends', 'all_friends'].includes(hire.source) ? hire.source : 'robots',
            friendGids: ids(hire.friendGids), durationId: [1, 2, 3].includes(Number(hire.durationId)) ? Number(hire.durationId) : 1,
        },
        exchange: { enabled: exchange.enabled === true, autoByLevel: exchange.autoByLevel !== false, goods },
    };
}

function isMilkTeaAutomationEnabled(value) {
    const config = normalizeMilkTeaAutomation(value);
    return config.manage || config.work || ['boost', 'craft', 'hire', 'exchange'].some(key => config[key].enabled);
}

module.exports = { normalizeMilkTeaAutomation, isMilkTeaAutomationEnabled };
