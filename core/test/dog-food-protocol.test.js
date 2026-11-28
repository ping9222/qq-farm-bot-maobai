const assert = require('node:assert/strict');
const test = require('node:test');

const {
    encodeAddDogFoodRequest,
    normalizeDogFoodRequest,
} = require('../src/services/dog-food');

test('batch dog feeding encodes food id and count as protobuf varints', () => {
    assert.equal(encodeAddDogFoodRequest(90004, 3).toString('hex'), '0894bf051003');
    assert.equal(encodeAddDogFoodRequest(90006, 6).toString('hex'), '0896bf051006');
});

test('batch dog feeding accepts only known food ids and bounded positive counts', () => {
    assert.deepEqual(
        normalizeDogFoodRequest(90005, 4),
        { ok: true, foodId: 90005, count: 4, durationDays: 3, totalDays: 12, maxCount: 10 },
    );
    assert.equal(normalizeDogFoodRequest(99999, 1).ok, false);
    assert.equal(normalizeDogFoodRequest(90004, 0).ok, false);
    assert.equal(normalizeDogFoodRequest(90006, 7).ok, false);
});
