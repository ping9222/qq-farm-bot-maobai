'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { RANCH_NEAR_HARVEST_MS } = require('../src/config/ranch-automation');
const { animalMap } = require('../src/services/ranch/model');
const { matchesFeedStage } = require('../src/services/ranch/actions');

test('ranch feed stage policies target growth and the 10-minute harvest window', () => {
    const now = 1_000_000;
    assert.equal(matchesFeedStage({ stage: 2 }, 'to_production', now), true);
    assert.equal(matchesFeedStage({ stage: 3 }, 'to_production', now), false);
    assert.equal(matchesFeedStage({ stage: 4, mature_ready_at_ms: now + RANCH_NEAR_HARVEST_MS }, 'near_harvest', now), true);
    assert.equal(matchesFeedStage({ stage: 4, mature_ready_at_ms: now + RANCH_NEAR_HARVEST_MS + 1 }, 'near_harvest', now), false);
    assert.equal(matchesFeedStage({ stage: 4, mature_ready_at_ms: now }, 'near_harvest', now), false);
});

test('ranch longest-stage policy follows each animal config', () => {
    const animal = [...animalMap.values()].map((config) => {
        const durations = [0, config.infant_sec, config.grow_sec, config.product_round_sec, config.mature_sec];
        const longest = Math.max(...durations);
        return { config, durations, longest };
    }).find(({ durations, longest }) => longest > 0 && durations.some((duration, index) => index > 0 && duration === longest));

    assert.ok(animal, 'expected at least one configured animal with a longest growth stage');
    const stage = animal.durations.indexOf(animal.longest);
    assert.equal(matchesFeedStage({ animal_id: animal.config.id, stage }, 'longest', 0), true);
    assert.equal(matchesFeedStage({ animal_id: animal.config.id, stage: stage === 1 ? 2 : 1 }, 'longest', 0), false);
    assert.equal(matchesFeedStage({ animal_id: -1, stage }, 'longest', 0), false);
});
