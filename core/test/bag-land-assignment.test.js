'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function loadPlanting(separate = true, failBlue = false) {
    const planted = [];
    const fallback = [];
    const priorities = { 'blue-crystal': [101], 'purple-gold': [102] };
    const noop = () => {};
    const modules = {
        '../utils/network': { getUserState: () => ({ accountId: 'test', level: 99 }) },
        '../utils/utils': { toNum: Number, log: noop, logWarn: noop, randomDelay: async () => {} },
        '../models/store': {
            getPlantingStrategy: () => 'bag_priority',
            getBagPriorityLandTypes: () => ['blue-crystal', 'purple-gold'],
            getBagSeedSeparateByLand: () => separate,
            getBagSeedPriorityByLand: () => priorities,
            getBagSeedPriority: (_account, landType) => separate && landType !== undefined ? priorities[landType] || [] : [101, 102],
            getBagSeedFallbackStrategy: () => 'level',
            getPrioritize2x2Crops: () => false,
        },
        './warehouse': { getBagSeeds: async () => [
            { seedId: 101, name: 'A', count: 1, plantSize: 1 },
            { seedId: 102, name: 'B', count: 3, plantSize: 1 },
            { seedId: 103, name: 'Unassigned', count: 99, plantSize: 1 },
        ] },
        './farm-fertilizer': { runFertilizerByConfig: async () => {} },
    };
    const module = { exports: {} };
    const context = vm.createContext({ module, exports: module.exports, require: name => modules[name] || {}, process, planted, fallback, failBlue });
    const source = fs.readFileSync(path.join(__dirname, '../src/services/planting-service.js'), 'utf8');
    vm.runInContext(source + `
expandRemoved2x2Lands = empty => empty;
plantSeeds = async (seedId, landIds, options) => {
  if (failBlue && seedId === 101) throw new Error('network failure');
  const ids = landIds.slice(0, options.maxPlantCount);
  planted.push({ seedId, landIds: ids });
  return { planted: ids.length, plantedLandIds: ids, occupiedLandIds: ids, stockExhausted: ids.length < options.maxPlantCount };
};
plantFromShop = async landIds => { fallback.push(...landIds); return { plantedLands: [] }; };
`, context);
    return { api: context.module.exports, context, planted, fallback, priorities, modules };
}

const lands = [{ id: 1, level: 6 }, { id: 2, level: 5 }, { id: 3, level: 6 }, { id: 4, level: 1 }, { id: 5, level: 0 }];
const plain = value => JSON.parse(JSON.stringify(value));

test('separate mode plants only each land allocation and sends exhaustion/unselected/unknown lands to fallback', async () => {
    const harness = loadPlanting();
    await harness.api.autoPlantEmptyLands([], [1, 2, 3, 4, 5], lands);
    assert.deepEqual(plain(harness.planted), [{ seedId: 101, landIds: [1] }, { seedId: 102, landIds: [2] }]);
    assert.deepEqual([...harness.fallback].sort(), [3, 4, 5]);
});

test('shared mode retains one common priority across selected lands', async () => {
    const harness = loadPlanting(false);
    await harness.api.autoPlantEmptyLands([], [1, 2, 3], lands);
    assert.deepEqual(plain(harness.planted), [{ seedId: 101, landIds: [1] }, { seedId: 102, landIds: [2, 3] }]);
});

test('empty allocation falls back without consuming unassigned bag seeds', async () => {
    const harness = loadPlanting();
    harness.priorities['purple-gold'] = [];
    await harness.api.autoPlantEmptyLands([], [2], lands);
    assert.deepEqual(harness.planted, []);
    assert.deepEqual(harness.fallback, [2]);
});

test('failure on one land does not prevent other land allocations or trigger purchase for failed land', async () => {
    const harness = loadPlanting(true, true);
    await harness.api.autoPlantEmptyLands([], [1, 2], lands);
    assert.deepEqual(plain(harness.planted), [{ seedId: 102, landIds: [2] }]);
    assert.deepEqual(harness.fallback, []);
});

test('UI allocation filtering releases deselected land seeds and rejects duplicates', () => {
    const ts = require('../../web/node_modules/typescript');
    const file = path.join(__dirname, '../../web/src/composables/settings/bagSeedAssignments.ts');
    const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    const context = vm.createContext({ exports: {} });
    vm.runInContext(output, context);
    const { normalizeSeedAssignments, assignedToOtherLand } = context.exports;
    const allocations = normalizeSeedAssignments({ blue: [1, 1, 2], purple: [1, 3] }, ['blue', 'purple']);
    assert.deepEqual(plain(allocations), { blue: [1, 2], purple: [3] });
    assert.equal(assignedToOtherLand(allocations, 'purple', 1), true);
    assert.equal(assignedToOtherLand(allocations, 'blue', 1), false);
    const released = normalizeSeedAssignments(allocations, ['purple']);
    assert.equal(assignedToOtherLand(released, 'purple', 1), false);
});
