const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const protobuf = require('protobufjs');
const test = require('node:test');

const { getMutantEffectsByIds } = require('../src/config/gameConfig');
const {
  normalizePlantMutants,
  hasOwnerCleanableInteraction,
  getPurpleCrystalResonanceExpBonus,
  getLandTypeByLevel: getLandTypeByLevelFromAnalyzer,
} = require('../src/services/farm-land-analyzer');
const {
  _test: {
    getLandTypeByLevel: getFertilizerLandTypeByLevel,
    normalizeFertilizerLandTypes,
  },
} = require('../src/services/farm-fertilizer');

test('mutant effect config includes all supplied effects and local images', () => {
  const effects = getMutantEffectsByIds([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14]);

  assert.equal(effects.length, 13);
  assert.equal(effects.find(effect => effect.id === 8).name, '荷华');
  assert.equal(effects.find(effect => effect.id === 11).name, '蝶梦');
  assert.equal(effects.find(effect => effect.id === 11).image, '/game-config/seed_images_named/mutant/11.png');
  assert.equal(effects.find(effect => effect.id === 12).effectLabel, '售价 x4');
  assert.equal(effects.find(effect => effect.id === 14).effectLabel, '产量 x4');
  assert.equal(effects.find(effect => effect.id === 12).image, '/game-config/seed_images_named/mutant/12.png');
  assert.equal(effects.find(effect => effect.id === 14).image, '/game-config/seed_images_named/mutant/14.png');
});

test('land mutations are recovered from phase records when plant config ids are empty', () => {
  const plant = {
    mutant_config_ids: [],
    phases: [
      {
        phase: 2,
        mutants: [
          { mutant_time: 900, mutant_config_id: 1, weather_id: 0 },
          { mutant_time: 900, mutant_config_id: 3, weather_id: 0 },
        ],
      },
      {
        phase: 6,
        mutants: [
          { mutant_time: 1200, mutant_config_id: 5, weather_id: 7 },
        ],
      },
    ],
  };

  const effects = normalizePlantMutants(plant, plant.phases[0], 1000);

  assert.deepEqual(effects.map(effect => effect.id), [1, 3, 5]);
  assert.equal(effects.find(effect => effect.id === 1).name, '冰冻');
  assert.equal(effects.find(effect => effect.id === 3).pending, false);
  assert.equal(effects.find(effect => effect.id === 5).pending, true);
  assert.equal(effects.find(effect => effect.id === 5).etaSec, 200);
  assert.equal(effects.find(effect => effect.id === 5).phaseName, '成熟');
});

test('plant-level mutant ids remain supported', () => {
  const effects = normalizePlantMutants({ mutant_config_ids: [11], phases: [] }, null, 1000);

  assert.equal(effects.length, 1);
  assert.equal(effects[0].name, '蝶梦');
  assert.equal(effects[0].effectLabel, '产出蝶梦星铃');
});

test('collection mutations expose only captured collection identity and deduplicate records', () => {
  const plant = {
    mutant_config_ids: [18],
    extended_mutations: [
      { mutant_config_id: 18, collection_series_id: 1001, collection_item_id: 700001 },
      { mutant_config_id: 18, collection_series_id: 1001, collection_item_id: 700001 },
    ],
    phases: [{ phase: 6, mutants: [{ mutant_config_id: 18, collection_series_id: 1001, collection_item_id: 700001 }] }],
  };

  const collectionMutation = normalizePlantMutants(plant, plant.phases[0], 1000).find(effect => effect.id === 18);

  assert.equal(collectionMutation.name, '藏品');
  assert.equal(collectionMutation.image, '');
  assert.deepEqual(collectionMutation.collections, [{
    seriesId: 1001,
    itemId: 700001,
    name: '棉芽',
    image: '/game-config/seed_images_named/seed_images/700001.png',
  }]);
});

test('collection identity decodes from the PlantInfo wire fields and phase MutantInfo fields', () => {
  const plantProto = path.join(__dirname, '../src/proto/plantpb.proto');
  const root = protobuf.parse(fs.readFileSync(plantProto, 'utf8')).root;
  const plantType = root.lookupType('gamepb.plantpb.PlantInfo');
  const mutantType = root.lookupType('gamepb.plantpb.MutantInfo');
  const mutationRecordType = root.lookupType('gamepb.plantpb.PlantMutationRecord');
  const bytes = plantType.encode({
    extendedMutations: [{ mutantConfigId: 18, collectionSeriesId: 1001, collectionItemId: 700001 }],
    phases: [{
      phase: 6,
      mutants: [{ mutantConfigId: 18, collectionSeriesId: 1001, collectionItemId: 700001 }],
    }],
  }).finish();
  const decoded = plantType.decode(bytes);

  assert.ok(Object.values(mutantType.fields).some(field => field.id === 7));
  assert.ok(Object.values(mutantType.fields).some(field => field.id === 8));
  assert.ok(Object.values(mutationRecordType.fields).some(field => field.id === 7));
  assert.ok(Object.values(mutationRecordType.fields).some(field => field.id === 8));
  assert.deepEqual(normalizePlantMutants(decoded, decoded.phases[0], 1000)
    .find(effect => effect.id === 18).collections, [{
    seriesId: 1001,
    itemId: 700001,
    name: '棉芽',
    image: '/game-config/seed_images_named/seed_images/700001.png',
  }]);
});

test('collection mutation without an item id uses a generic collection marker', () => {
  const effects = normalizePlantMutants({ mutant_config_ids: [18], phases: [] }, null, 1000);
  const collectionMutation = effects.find(effect => effect.id === 18);

  assert.deepEqual(collectionMutation.collections, [{
    seriesId: 0,
    itemId: 0,
    name: '藏品变异',
    image: '',
  }]);
  assert.equal(collectionMutation.image, '');
});

test('unknown server mutation ids are not mislabeled as known effects', () => {
  const effects = getMutantEffectsByIds([13]);

  assert.deepEqual(effects.map(effect => effect.name), ['变异#13']);
  assert.deepEqual(effects.map(effect => effect.canonicalId), [13]);
  assert.equal(effects[0].image, '');
});

test('purple land alone does not imply crystal resonance', () => {
  const mutants = [{ id: 12 }];
  assert.equal(getPurpleCrystalResonanceExpBonus({ level: 5, buff: {} }, null, mutants), 0);
  assert.equal(getPurpleCrystalResonanceExpBonus({ level: 5, buff: { plant_exp_bonus: 25 } }, null, []), 0);
  assert.equal(getPurpleCrystalResonanceExpBonus({ level: 5, buff: { plant_exp_bonus: 25 } }, null, mutants), 25);
});

test('level six is blue-crystal land and is opt-in for fertilizer', () => {
  assert.equal(getLandTypeByLevelFromAnalyzer(6), 'blue-crystal');
  assert.equal(getFertilizerLandTypeByLevel(6), 'blue-crystal');
  assert.equal(getLandTypeByLevelFromAnalyzer(5), 'purple');
  assert.equal(getFertilizerLandTypeByLevel(5), 'purple');
  assert.deepEqual(normalizeFertilizerLandTypes(), ['purple', 'gold', 'black', 'red', 'normal']);
  assert.deepEqual(normalizeFertilizerLandTypes(['blue-crystal', 'purple']), ['blue-crystal', 'purple']);
});

test('interaction cleanup uses live targets and ignores historical field 40', () => {
  assert.equal(hasOwnerCleanableInteraction({ field_40: [{ value_1: 8, value_2: 1 }] }), false);
  assert.equal(hasOwnerCleanableInteraction({ interaction_targets: [{ item_id: 5006, land_id: 3 }] }), true);
});
