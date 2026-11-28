'use strict';

const DEFAULT_GAMEPLAYS = Object.freeze([
    Object.freeze({ gameplayKey: 'wish', detailTarget: 'wish', priority: 1, activityIds: Object.freeze(['2026092400', '2026092401']) }),
    Object.freeze({ gameplayKey: 'happy', detailTarget: 'happy', priority: 2, activityIds: Object.freeze(['2026092500', '2026092501']) }),
    Object.freeze({ gameplayKey: 'milk', detailTarget: 'milk', priority: 5, activityIds: Object.freeze(['2026110100', '2026110101', '2026110102', '2026110103', '2026110104']) }),
    Object.freeze({
        gameplayKey: 'pet',
        detailTarget: 'pet',
        priority: 10,
        activityIds: Object.freeze(['2026090100', '2026090101', '2026090102', '2026090103']),
    }),
    Object.freeze({ gameplayKey: 'stellar', detailTarget: 'travel', priority: 20, activityIds: Object.freeze(['2026072700', '2026072701']) }),
    Object.freeze({ gameplayKey: 'qixi', detailTarget: 'qixi', priority: 30, activityIds: Object.freeze(['2026081800', '2026081801', '2026081802']) }),
    Object.freeze({ gameplayKey: 'qingmei', detailTarget: 'qingmei', priority: 40, activityIds: Object.freeze(['2026081200', '2026081201', '2026081202']) }),
    Object.freeze({ gameplayKey: 'charity', detailTarget: 'charity', priority: 50, activityIds: Object.freeze(['2026090900', '2026090901']) }),
    Object.freeze({ gameplayKey: 'weather', detailTarget: 'weather', priority: 60, activityIds: Object.freeze(['2026070300', '2026070301', '2026070302', '2026070303', '2026070304', '2026070305']) }),
]);

function normalizeActivityId(value) {
    if (value === undefined || value === null) return '';
    const id = String(value && typeof value.toString === 'function' ? value.toString() : value).trim();
    return /^\d+$/.test(id) && id !== '0' ? id : '';
}

function createActivityGameplayRegistry(definitions = DEFAULT_GAMEPLAYS) {
    const bindings = new Map();
    for (const definition of definitions) {
        const ids = typeof definition.activityIds === 'function'
            ? definition.activityIds(definition.context || {})
            : definition.activityIds;
        for (const rawId of Array.isArray(ids) ? ids : []) {
            const activityId = normalizeActivityId(rawId);
            if (!activityId) continue;
            const rows = bindings.get(activityId) || [];
            if (!rows.some(row => row.gameplayKey === definition.gameplayKey && row.detailTarget === definition.detailTarget)) {
                rows.push(Object.freeze({
                    gameplayKey: String(definition.gameplayKey || ''),
                    detailTarget: String(definition.detailTarget || ''),
                    priority: Number(definition.priority) || 0,
                }));
                rows.sort((left, right) => left.priority - right.priority);
            }
            bindings.set(activityId, Object.freeze(rows));
        }
    }

    function resolve(...activityIds) {
        const matches = activityIds
            .flat()
            .flatMap(activityId => bindings.get(normalizeActivityId(activityId)) || [])
            .filter((binding, index, list) => list.findIndex(item =>
                item.gameplayKey === binding.gameplayKey
                && item.detailTarget === binding.detailTarget,
            ) === index)
            .sort((left, right) => left.priority - right.priority);
        const gameplayKeys = [...new Set(matches.map(binding => binding.gameplayKey))];
        return {
            gameplayKey: gameplayKeys[0] || null,
            gameplayKeys,
            detailTarget: matches[0]?.detailTarget || null,
            detailTargets: matches.map(binding => binding.detailTarget),
        };
    }

    return {
        resolve,
        has(activityId) {
            return bindings.has(normalizeActivityId(activityId));
        },
        list() {
            return [...bindings.entries()].map(([activityId, value]) => ({ activityId, bindings: [...value] }));
        },
    };
}

const defaultRegistry = createActivityGameplayRegistry();

function resolveActivityGameplayWithContext(context = {}, ...activityIds) {
    const definitions = [
        ...DEFAULT_GAMEPLAYS,
        { gameplayKey: 'stellar', detailTarget: 'travel', priority: 20, activityIds: [context.season?.pass?.activityId] },
        { gameplayKey: 'stellar', detailTarget: 'constellation', priority: 21, activityIds: [context.constellation?.activityId] },
        { gameplayKey: 'stellar', detailTarget: 'shop', priority: 22, activityIds: [context.shop?.activityId] },
        { gameplayKey: 'stellar', detailTarget: 'solar', priority: 23, activityIds: [context.solarTerms?.currentConfig?.activityId, ...(Array.isArray(context.solarTerms?.configs) ? context.solarTerms.configs.map(item => item?.activityId) : [])] },
        { gameplayKey: 'qixi', detailTarget: 'qixi', priority: 30, activityIds: [context.qixi?.groupId, context.qixi?.bridgeActivityId, context.qixi?.giftActivityId] },
        { gameplayKey: 'qingmei', detailTarget: 'qingmei', priority: 40, activityIds: [context.qingMei?.dailyActivityId, context.qingMei?.activityId] },
        { gameplayKey: 'charity', detailTarget: 'charity', priority: 50, activityIds: [context.charity?.groupId, context.charity?.activityId] },
        { gameplayKey: 'weather', detailTarget: 'weather', priority: 60, activityIds: [context.weather?.groupId, context.weather?.catalogActivityId, context.weather?.taskActivityId, context.weather?.researchActivityId] },
    ];
    return createActivityGameplayRegistry(definitions).resolve(...activityIds);
}

module.exports = {
    DEFAULT_GAMEPLAYS,
    normalizeActivityId,
    createActivityGameplayRegistry,
    resolveActivityGameplay: (...activityIds) => defaultRegistry.resolve(...activityIds),
    resolveActivityGameplayWithContext,
    getActivityGameplayRegistry: () => defaultRegistry,
};
