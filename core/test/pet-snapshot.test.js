'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPetSnapshot } = require('../src/services/pets');

test('buildPetSnapshot normalizes pet ownership, active state and real bag stock', () => {
  const snapshot = buildPetSnapshot({
    current_dog_id: 90021,
    dogs: [
      { id: 90021, name: '护主犬', owned: 1 },
      { id: 90031, field_6: 0 },
    ],
    protect_time: 120,
    max_protect_time: 600,
    pending_gift_count: 2,
    skill_usages: [{ skill_id: 2001, used_count: 4, daily_limit: 30, dog_id: 90021 }],
  }, { items: [{ id: 90004, count: 3 }, { id: 90031, count: 1 }] });

  const active = snapshot.dogs.find(dog => dog.id === 90021);
  const activatable = snapshot.dogs.find(dog => dog.id === 90031);
  assert.equal(active.active, true);
  assert.equal(active.owned, true);
  assert.equal(activatable.activatable, true);
  assert.equal(snapshot.foods.find(food => food.id === 90004).count, 3);
  assert.equal(snapshot.remainingDuration, 120);
  assert.equal(snapshot.maxProtectSeconds, 600);
  assert.equal(snapshot.pendingGiftCount, 2);
  assert.equal(snapshot.skillStates[0].dailyRemaining, 26);
});
