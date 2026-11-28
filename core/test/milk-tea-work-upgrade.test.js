'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeMilkTeaWork } = require('../src/services/milk-tea-work');

function workForHours(hours, interact = undefined) {
  return normalizeMilkTeaWork({
    my_shift: {
      begin_at: 1000,
      end_at: 1000 + hours * 3600,
      ...(interact ? { interact } : {}),
    },
  });
}

test('划水摸鱼预览按已知班次显示喇叭数量', () => {
  for (const [hours, count] of [[4, 1], [12, 3], [24, 6]]) {
    const preview = workForHours(hours).interactions.find(value => value.interaction_id === 4);
    assert.equal(preview.ready, true);
    assert.match(preview.description, new RegExp(`宣传喇叭x${count}`));
  }
});

test('未知班次不推测划水摸鱼奖励数量', () => {
  const preview = workForHours(8).interactions.find(value => value.interaction_id === 4);
  assert.equal(preview.ready, false);
  assert.match(preview.description, /宣传喇叭x—/);
});

test('完成互动优先展示服务器实际 items_gained', () => {
  const result = workForHours(12, {
    type: 4,
    success: true,
    interaction_id: 90009,
    items_gained: [{ id: 1042, count: 5 }],
  });
  assert.equal(result.work.my_shift.interactionResult.reward.count, 5);
});

test('旧互动回包只使用与 interaction_id 匹配的已知班次奖励', () => {
  const known = workForHours(12, { type: 4, success: true, interaction_id: 90009 });
  assert.equal(known.work.my_shift.interactionResult.reward.count, 3);

  const unknown = workForHours(12, { type: 4, success: true, interaction_id: 99999 });
  assert.equal(unknown.work.my_shift.interactionResult, null);
});

test('服务器明确返回空奖励时不套用旧回包推测值', () => {
  const result = workForHours(12, {
    type: 4,
    success: true,
    interaction_id: 90009,
    items_gained: [],
  });
  assert.equal(result.work.my_shift.interactionResult, null);
});
