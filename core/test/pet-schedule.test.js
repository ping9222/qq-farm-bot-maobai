const test = require('node:test');
const assert = require('node:assert/strict');

const { getPetScheduleSlot, getPetScheduleNextDelayMs } = require('../src/services/pet-schedule');
const store = require('../src/models/store');
const { loadProto, types } = require('../src/utils/proto');
const { resetServerTime, syncServerTime } = require('../src/utils/utils');

test.afterEach(() => resetServerTime());

function gameDate(hour, minute) {
  return new Date(Date.UTC(2026, 9, 26, hour - 8, minute));
}

test('pet schedule matches ordinary and cross-midnight time ranges', () => {
  const schedule = {
    enabled: true,
    slots: [
      { start: '10:00', end: '15:00', dogId: 90021 },
      { start: '15:00', end: '10:00', dogId: 90031 },
    ],
  };
  assert.equal(getPetScheduleSlot(schedule, gameDate(12, 30)).dogId, 90021);
  assert.equal(getPetScheduleSlot(schedule, gameDate(18, 0)).dogId, 90031);
  assert.equal(getPetScheduleSlot(schedule, gameDate(9, 59)).dogId, 90031);
});

test('pet schedule waits for the next boundary instead of polling every minute', () => {
  const schedule = { enabled: true, slots: [{ start: '10:00', end: '15:00', dogId: 90021 }] };
  const delay = getPetScheduleNextDelayMs(schedule, gameDate(12, 0));
  assert.ok(delay >= (3 * 60 * 60 * 1000));
  assert.ok(delay < (3 * 60 * 60 * 1000) + 5000);
});

test('daily pet switch points select the most recent pet and wait for the next point', () => {
  const schedule = {
    enabled: true,
    slots: [{ time: '00:00', dogId: 90021 }, { time: '00:30', dogId: 90031 }],
  };
  assert.equal(getPetScheduleSlot(schedule, gameDate(0, 0)).dogId, 90021);
  assert.equal(getPetScheduleSlot(schedule, gameDate(0, 29)).dogId, 90021);
  assert.equal(getPetScheduleSlot(schedule, gameDate(0, 30)).dogId, 90031);
  assert.equal(getPetScheduleSlot(schedule, gameDate(23, 59)).dogId, 90031);
  assert.equal(getPetScheduleNextDelayMs(schedule, gameDate(0, 15)), 15 * 60 * 1000 + 1000);
});

test('saving a future first switch point keeps the current pet until that time', () => {
  const schedule = { enabled: true, slots: [{ time: '14:17', dogId: 90031 }] };
  assert.equal(getPetScheduleSlot(schedule, gameDate(14, 16)), null);
  assert.equal(getPetScheduleSlot(schedule, gameDate(14, 17)).dogId, 90031);
});

test('pet schedule uses China time from the host clock, independent of synced server time', () => {
  const realDateNow = Date.now;
  const hostTime = Date.parse('2026-10-26T05:00:00Z'); // 13:00 in China, 12:00 in Thailand.
  Date.now = () => hostTime;
  try {
    syncServerTime(Date.parse('2026-10-26T04:00:00Z'));
    const schedule = { enabled: true, slots: [{ time: '13:00', dogId: 90031 }] };
    assert.equal(getPetScheduleSlot(schedule).dogId, 90031);
  } finally {
    Date.now = realDateNow;
  }
});

test('a no-switch point ends a migrated legacy pet window', () => {
  const schedule = { enabled: true, slots: [
    { time: '10:00', dogId: 90021 }, { time: '15:00', dogId: 0 },
  ] };
  assert.equal(getPetScheduleSlot(schedule, gameDate(12, 0)).dogId, 90021);
  assert.equal(getPetScheduleSlot(schedule, gameDate(18, 0)), null);
});

test('pet schedules remain isolated per account', () => {
  const first = `pet-schedule-a-${Date.now()}`;
  const second = `pet-schedule-b-${Date.now()}`;
  store.applyConfigSnapshot({ petSchedule: { enabled: true, slots: [{ start: '10:00', end: '15:00', dogId: 90021 }] } }, { accountId: first, persist: false });
  store.applyConfigSnapshot({ petSchedule: { enabled: false, slots: [] } }, { accountId: second, persist: false });
  assert.equal(store.getConfigSnapshot(first).petSchedule.enabled, true);
  assert.deepEqual(store.getConfigSnapshot(first).petSchedule.slots, [
    { time: '10:00', dogId: 90021 }, { time: '15:00', dogId: 0 },
  ]);
  assert.equal(store.getConfigSnapshot(second).petSchedule.enabled, false);
  assert.deepEqual(store.getConfigSnapshot(second).petSchedule.slots, []);
});

test('DeployDog request protobuf is registered for scheduled and manual switches', async () => {
  await loadProto();
  const body = types.DeployDogRequest.encode(types.DeployDogRequest.create({ dog_id: 90031 })).finish();
  assert.equal(String(types.DeployDogRequest.decode(body).dog_id), '90031');
});
