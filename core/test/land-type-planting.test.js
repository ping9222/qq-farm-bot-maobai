'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-land-type-'));
const coreDir = path.resolve(__dirname, '..');

test.after(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
});

test('bag-priority land selection is account-scoped and legacy land-type settings migrate', () => {
    const storePath = path.join(coreDir, 'src', 'models', 'store.js');
    const plantingPath = path.join(coreDir, 'src', 'services', 'planting-service.js');
    const script = `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const store = require(${JSON.stringify(storePath)});
const { build2x2LandGroups, getEmptyLandGroupsForType, getLandTypeByLevel, removePlanted2x2Target, splitLandsByBagPriorityTypes, getBagPriority2x2Groups } = require(${JSON.stringify(plantingPath)});

store.applyConfigSnapshot({
  plantingStrategy: 'bag_priority',
  bagPriorityLandTypes: ['red', 'blue-crystal'],
  bagSeedFallbackStrategy: 'max_exp',
}, { accountId: 'land-a' });
assert.equal(store.getPlantingStrategy('land-a'), 'bag_priority');
assert.deepEqual(store.getBagPriorityLandTypes('land-a'), ['blue-crystal', 'red']);
assert.equal(store.getBagSeedFallbackStrategy('land-a'), 'max_exp');
assert.deepEqual(store.getBagPriorityLandTypes('land-b'), ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal']);

store.applyConfigSnapshot({
  plantingStrategy: 'land_type',
  landTypeFallbackStrategy: 'max_profit',
  landTypeSeedConfig: { normal: 10001, purple: 10005 },
}, { accountId: 'legacy-land' });
assert.equal(store.getPlantingStrategy('legacy-land'), 'bag_priority');
assert.deepEqual(store.getBagPriorityLandTypes('legacy-land'), ['purple-gold', 'normal']);
assert.equal(store.getBagSeedFallbackStrategy('legacy-land'), 'max_profit');
assert.ok(fs.existsSync(path.join(process.env.FARM_DATA_DIR, 'config', 'land-a.json')));

store.applyConfigSnapshot({
  bagSeedPriority: [10001, 10002],
  bagSeedSeparateByLand: true,
  bagPriorityLandTypes: ['blue-crystal', 'purple-gold'],
  bagSeedPriorityByLand: { 'blue-crystal': [10001, 10001], 'purple-gold': [10001, 10003], normal: [10004] },
}, { accountId: 'land-a' });
assert.deepEqual(store.getBagSeedPriority('land-a', 'blue-crystal'), [10001]);
assert.deepEqual(store.getBagSeedPriority('land-a', 'purple-gold'), [10003]);
assert.deepEqual(store.getBagSeedPriority('land-a', 'normal'), []);
assert.deepEqual(store.getBagSeedPriority('land-a'), [10001, 10002]);
assert.equal(store.getBagSeedSeparateByLand('land-b'), false);
const snapshot = store.getConfigSnapshot('land-a');
store.applyConfigSnapshot(snapshot, { accountId: 'worker-copy' });
assert.deepEqual(store.getBagSeedPriority('worker-copy', 'purple-gold'), [10003]);
assert.deepEqual(store.getBagSeedPriority('worker-copy'), [10001, 10002]);
store.applyConfigSnapshot({ bagSeedSeparateByLand: false }, { accountId: 'land-a' });
assert.deepEqual(store.getBagSeedPriority('land-a', 'purple-gold'), [10001, 10002]);
store.applyConfigSnapshot({ bagSeedSeparateByLand: true }, { accountId: 'land-a' });
assert.deepEqual(store.getBagSeedPriority('land-a', 'purple-gold'), [10003]);
store.applyConfigSnapshot({ bagPriorityLandTypes: ['purple-gold'] }, { accountId: 'land-a' });
assert.deepEqual(store.getBagSeedPriorityByLand('land-a')['blue-crystal'], []);
store.applyConfigSnapshot({ bagSeedPriorityByLand: { 'purple-gold': [10003, 10001] } }, { accountId: 'land-a' });
assert.deepEqual(store.getBagSeedPriority('land-a', 'purple-gold'), [10003, 10001]);
const saved = JSON.parse(fs.readFileSync(path.join(process.env.FARM_DATA_DIR, 'config', 'land-a.json'), 'utf8'));
assert.deepEqual(saved.bagSeedPriorityByLand['purple-gold'], [10003, 10001]);

assert.deepEqual([1, 2, 3, 4, 5, 6].map(getLandTypeByLevel), [
  'normal', 'red', 'black', 'gold', 'purple-gold', 'blue-crystal',
]);
assert.equal(getLandTypeByLevel(0), null);
assert.equal(getLandTypeByLevel(7), null);

const lands = Array.from({ length: 24 }, (_, index) => ({ id: index + 1, level: 1, unlocked: true }));
assert.deepEqual(
  getEmptyLandGroupsForType(lands, [1, 2, 5, 6], 'normal').map(group => group.landIds),
  [[5, 6, 1, 2]],
);
assert.deepEqual(getEmptyLandGroupsForType(lands, [1, 2, 5], 'normal'), []);
assert.deepEqual(getBagPriority2x2Groups(lands, ['normal']).map(group => group.landIds), build2x2LandGroups(lands).map(group => group.landIds));
assert.deepEqual(getBagPriority2x2Groups(lands, ['blue-crystal']), []);
assert.deepEqual(splitLandsByBagPriorityTypes([1, 2, 3, 4, 5, 6, 99], [
  { id: 1, level: 1 }, { id: 2, level: 2 }, { id: 3, level: 3 },
  { id: 4, level: 4 }, { id: 5, level: 5 }, { id: 6, level: 6 },
], ['red', 'blue-crystal']), {
  bagPriorityLandIds: [2, 6],
  secondPriorityLandIds: [1, 3, 4, 5, 99],
  unknownLandIds: [99],
});
const pendingGroups = [
  { key: '1-2-5-6', landIds: [1, 2, 5, 6] },
  { key: '3-4-7-8', landIds: [3, 4, 7, 8] },
];
assert.deepEqual(removePlanted2x2Target(pendingGroups, pendingGroups[0]), [pendingGroups[1]]);
lands[1].level = 2;
assert.ok(build2x2LandGroups(lands).some(group => group.masterLandId === 5));
assert.deepEqual(getEmptyLandGroupsForType(lands, [1, 2, 5, 6], 'normal'), []);
assert.deepEqual(getEmptyLandGroupsForType(lands, [1, 2, 5, 6], 'red'), []);
`;
    const result = spawnSync(process.execPath, ['-e', script], {
        cwd: coreDir,
        env: { ...process.env, FARM_DATA_DIR: dataDir },
        encoding: 'utf8',
    });

    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('runtime config sync preserves separate land seed assignments through actual planting', () => {
    const script = `
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');
const store = require('./src/models/store');
const { loadWithMocks } = require('./test/helpers/session-harness');
const { createRuntimeState } = loadWithMocks('runtime/runtime-state.js', {
  '../services/logger': { createModuleLogger: () => ({}) },
  '../persistence/sqlite-state': { getStateDatabase: () => null },
});

async function main() {
  const guava = 10001;
  const purpleSeeds = [10002, 10003, 10004, 10005];
  const accountId = 'land-sync-source';
  const workerId = 'land-sync-worker';
  store.applyConfigSnapshot({
    plantingStrategy: 'bag_priority',
    bagPriorityLandTypes: ['blue-crystal', 'purple-gold'],
    bagSeedPriority: [guava],
    bagSeedSeparateByLand: true,
    bagSeedPriorityByLand: { 'blue-crystal': [guava], 'purple-gold': purpleSeeds },
    bagSeedFallbackStrategy: 'level',
    prioritize2x2Crops: false,
  }, { accountId });
  const runtime = createRuntimeState({ store });
  const snapshot = runtime.buildConfigSnapshotForAccount(accountId);
  assert.equal(snapshot.bagSeedSeparateByLand, true);
  assert.deepEqual(snapshot.bagSeedPriorityByLand['blue-crystal'], [guava]);
  assert.deepEqual(snapshot.bagSeedPriorityByLand['purple-gold'], purpleSeeds);
  store.applyConfigSnapshot(snapshot, { persist: false, accountId: workerId });
  assert.equal(store.getBagSeedSeparateByLand(workerId), true);
  assert.deepEqual(store.getBagSeedPriority(workerId, 'purple-gold'), purpleSeeds);
  assert.equal(runtime.buildConfigSnapshotForAccount('land-sync-other').bagSeedSeparateByLand, false);

  const root = new protobuf.Root();
  await root.load(path.join(process.cwd(), 'src/proto/plantpb.proto'), { keepCase: true });
  const types = Object.fromEntries(['PlantRequest', 'PlantReply'].map(name => [name, root.lookupType('gamepb.plantpb.' + name)]));
  const lands = Array.from({ length: 24 }, (_, index) => ({ id: index + 1, level: index < 9 ? 6 : 5, unlocked: true }));
  const bagSeeds = [guava, ...purpleSeeds].map((seedId, index) => ({ seedId, name: 'seed-' + seedId,
    count: index === 0 ? 41 : [1, 24, 24, 35][index - 1], plantSize: 1, requiredLevel: 1 }));
  const requests = [];
  const planting = loadWithMocks('services/planting-service.js', {
    '../models/store': store,
    '../utils/proto': { types },
    '../utils/network': {
      getUserState: () => ({ accountId: workerId, level: 200, gold: 1000000 }),
      sendMsgAsync: async (_service, method, body) => {
        assert.equal(method, 'Plant');
        const request = types.PlantRequest.decode(body);
        for (const item of request.items) {
          const seedId = Number(item.seed_id);
          const ids = item.land_ids.map(Number);
          const seed = bagSeeds.find(value => value.seedId === seedId);
          assert.ok(seed.count >= ids.length);
          seed.count -= ids.length;
          requests.push(...ids.map(landId => ({ seedId, landId })));
        }
        return { body: types.PlantReply.encode({}).finish() };
      },
    },
    './warehouse': { getBagSeeds: async () => bagSeeds.map(seed => ({ ...seed })) },
    './farm-fertilizer': { runFertilizerByConfig: async () => {} },
    '../utils/operation-delay': { getConfiguredOperationDelayMs: () => 0 },
  });
  await planting.autoPlantEmptyLands([], lands.map(land => land.id), lands);
  assert.equal(requests.length, 24);
  assert.ok(requests.filter(request => request.landId <= 9).every(request => request.seedId === guava));
  assert.equal(requests.find(request => request.landId === 10).seedId, purpleSeeds[0]);
  assert.ok(requests.filter(request => request.landId > 10).every(request => request.seedId === purpleSeeds[1]));

  store.applyConfigSnapshot({ bagSeedSeparateByLand: false }, { accountId });
  const sharedSnapshot = runtime.buildConfigSnapshotForAccount(accountId);
  assert.equal(sharedSnapshot.bagSeedSeparateByLand, false);
  store.applyConfigSnapshot(sharedSnapshot, { persist: false, accountId: workerId });
  assert.deepEqual(store.getBagSeedPriority(workerId, 'purple-gold'), [guava]);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
`;
    const result = spawnSync(process.execPath, ['-e', script], {
        cwd: coreDir,
        env: { ...process.env, FARM_DATA_DIR: dataDir },
        encoding: 'utf8',
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
