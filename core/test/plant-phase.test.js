const assert = require('node:assert/strict');
const test = require('node:test');

const {
  getPlantGrowPhases,
  resolvePlantPhaseName,
} = require('../src/config/gameConfig');

test('parses configured detailed crop phases', () => {
  assert.deepEqual(getPlantGrowPhases(1020129), [
    { name: '种子', durationSec: 8640 },
    { name: '发芽', durationSec: 8640 },
    { name: '小叶子', durationSec: 8640 },
    { name: '大叶子', durationSec: 8640 },
    { name: '花蕾', durationSec: 8640 },
    { name: '盛开', durationSec: 0 },
  ]);
});

test('resolves detailed stage from server-adjusted growth timing', () => {
  assert.equal(resolvePlantPhaseName(1020129, 6912, 34560, 2), '花蕾');
  assert.equal(resolvePlantPhaseName(1020108, 6912, 34560, 2), '初熟');
});

test('uses the next stage at exact timing boundaries', () => {
  assert.equal(resolvePlantPhaseName(1020129, 34560, 34560, 2), '种子');
  assert.equal(resolvePlantPhaseName(1020129, 27648, 34560, 2), '发芽');
  assert.equal(resolvePlantPhaseName(1020129, 0, 34560, 2), '盛开');
});

test('mature and dead protocol states take precedence', () => {
  assert.equal(resolvePlantPhaseName(1020108, null, 0, 6), '成熟');
  assert.equal(resolvePlantPhaseName(1020129, 1000, 34560, 7), '枯死');
});

test('falls back to protocol stage when detailed timing is unavailable', () => {
  assert.equal(resolvePlantPhaseName(1020129, null, 0, 2), '发芽');
  assert.equal(resolvePlantPhaseName(999999999, 1000, 34560, 3), '小叶');
});
