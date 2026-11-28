const { normalizePlantMutants } = require('./farm-land-analyzer');

const GOLDEN_MUTATION_ID = 5;

function shouldSkipBlacklistedPlant({
    seedId,
    plant,
    currentPhase,
    plantBlacklist,
    allowGoldenFruitSteal = false,
} = {}) {
    const normalizedSeedId = Number(seedId) || 0;
    if (normalizedSeedId <= 0 || !Array.isArray(plantBlacklist) || !plantBlacklist.includes(normalizedSeedId)) {
        return false;
    }

    if (!allowGoldenFruitSteal) return true;

    const hasActiveGoldenMutation = normalizePlantMutants(plant, currentPhase)
        .some(effect => Number(effect.id) === GOLDEN_MUTATION_ID && effect.pending !== true);
    return !hasActiveGoldenMutation;
}

module.exports = {
    GOLDEN_MUTATION_ID,
    shouldSkipBlacklistedPlant,
};
