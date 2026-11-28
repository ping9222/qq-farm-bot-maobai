const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isDogSkillGiftClaimWindow,
  shouldRunDogSkillGiftAuto,
} = require('../src/services/dog-skill-gifts-auto');

function gameDate(hour, minute) {
  return new Date(`2026-10-26T${String(hour - 8).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`);
}

test('护主犬技能奖励自动领取窗口为每天 23:00 到 23:30', () => {
  assert.equal(isDogSkillGiftClaimWindow(gameDate(22, 59)), false);
  assert.equal(isDogSkillGiftClaimWindow(gameDate(23, 0)), true);
  assert.equal(isDogSkillGiftClaimWindow(gameDate(23, 29)), true);
  assert.equal(isDogSkillGiftClaimWindow(gameDate(23, 30)), false);
});

test('护主犬技能奖励自动领取按日期只执行一次并按开关控制', () => {
  const now = gameDate(23, 10);
  assert.equal(shouldRunDogSkillGiftAuto({ enabled: false, state: {}, now }), false);
  assert.equal(shouldRunDogSkillGiftAuto({ enabled: true, state: {}, now }), true);
  assert.equal(shouldRunDogSkillGiftAuto({ enabled: true, state: { date: '2026-10-26' }, now }), false);
});
