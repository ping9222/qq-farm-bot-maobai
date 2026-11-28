const assert = require('node:assert/strict');
const test = require('node:test');

const store = require('../src/models/store');
const { GOLDEN_MUTATION_ID, shouldSkipBlacklistedPlant } = require('../src/services/friend-steal-policy');

test('golden-fruit steal option is off by default and isolated by account', () => {
    assert.equal(store.getDefaultAccountConfig().automation.friend_steal_gold, false);

    store.applyConfigSnapshot({ automation: { friend_steal_gold: true } }, {
        persist: false,
        accountId: 'golden-fruit-enabled-account',
    });

    assert.equal(store.isAutomationOn('friend_steal_gold', 'golden-fruit-enabled-account'), true);
    assert.equal(store.isAutomationOn('friend_steal_gold', 'golden-fruit-other-account'), false);
});

test('golden mutation bypasses only its seed blacklist when the option is enabled', () => {
    const blacklistedSeed = 20002;
    const blacklist = [blacklistedSeed];
    const goldenPlant = { mutant_config_ids: [GOLDEN_MUTATION_ID] };
    const ordinaryPlant = { mutant_config_ids: [2] };

    assert.equal(shouldSkipBlacklistedPlant({
        seedId: blacklistedSeed,
        plant: goldenPlant,
        plantBlacklist: blacklist,
        allowGoldenFruitSteal: true,
    }), false);
    assert.equal(shouldSkipBlacklistedPlant({
        seedId: blacklistedSeed,
        plant: goldenPlant,
        plantBlacklist: blacklist,
        allowGoldenFruitSteal: false,
    }), true);
    assert.equal(shouldSkipBlacklistedPlant({
        seedId: blacklistedSeed,
        plant: ordinaryPlant,
        plantBlacklist: blacklist,
        allowGoldenFruitSteal: true,
    }), true);
    assert.equal(shouldSkipBlacklistedPlant({
        seedId: 20003,
        plant: ordinaryPlant,
        plantBlacklist: blacklist,
        allowGoldenFruitSteal: true,
    }), false);
});

test('golden mutation is recognized from top-level, phase, and extended protocol fields', () => {
    const plants = [
        { mutant_config_ids: [GOLDEN_MUTATION_ID] },
        { phases: [{ mutants: [{ mutant_config_id: GOLDEN_MUTATION_ID }] }] },
        { extended_mutations: [{ mutant_config_id: GOLDEN_MUTATION_ID }] },
    ];

    for (const plant of plants) {
        assert.equal(shouldSkipBlacklistedPlant({
            seedId: 20002,
            plant,
            plantBlacklist: [20002],
            allowGoldenFruitSteal: true,
        }), false);
    }
});

test('pending golden mutation does not bypass the blacklist before it becomes active', () => {
    const pendingPlant = {
        phases: [{
            mutants: [{ mutant_config_id: GOLDEN_MUTATION_ID, mutant_time: Date.now() + 60_000 }],
        }],
    };

    assert.equal(shouldSkipBlacklistedPlant({
        seedId: 20002,
        plant: pendingPlant,
        plantBlacklist: [20002],
        allowGoldenFruitSteal: true,
    }), true);
});
