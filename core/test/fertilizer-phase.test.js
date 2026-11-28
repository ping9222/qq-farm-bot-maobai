'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { PlantPhase } = require('../src/config/config');
const { _test } = require('../src/services/farm-fertilizer');

test('missing configured fertilizer phase falls back to the last growth phase', () => {
    const plant = {
        phases: [
            { phase: PlantPhase.SEED },
            { phase: PlantPhase.GERMINATION },
            { phase: PlantPhase.LARGE_LEAVES },
            { phase: PlantPhase.MATURE },
        ],
    };

    assert.equal(_test.resolveFertilizerPhaseForPlant(plant, 'blooming'), PlantPhase.LARGE_LEAVES);
    assert.equal(_test.resolveFertilizerPhaseForPlant(plant, 'germination'), PlantPhase.GERMINATION);
});

test('mature and dead are never selected as the fallback fertilizer phase', () => {
    assert.equal(_test.getLastGrowthPhase([
        { phase: PlantPhase.SEED },
        { phase: PlantPhase.MATURE },
        { phase: PlantPhase.DEAD },
    ]), PlantPhase.SEED);
});

test('phase filter keeps only lands currently at their resolved target phase', () => {
    const lands = [
        { id: 1, plant: { phases: [{ phase: PlantPhase.SEED, begin_time: 1 }, { phase: PlantPhase.MATURE, begin_time: 9999999999 }] } },
        { id: 2, plant: { phases: [{ phase: PlantPhase.SEED, begin_time: 1 }, { phase: PlantPhase.GERMINATION, begin_time: 1 }, { phase: PlantPhase.MATURE, begin_time: 9999999999 }] } },
    ];

    assert.deepEqual(_test.filterLandsByFertilizerPhase([1, 2], lands, 'germination'), [1, 2]);
});
