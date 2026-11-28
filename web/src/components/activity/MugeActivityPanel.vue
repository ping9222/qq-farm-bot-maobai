<script setup lang="ts">
import type { MugeAction, MugeTier } from '@/stores/muge'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useMugeStore } from '@/stores/muge'

type Tab = 'celebration' | 'friends' | 'handbook' | 'personality'
const store = useMugeStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const { state, busy, error, needsRefresh, autoClaimRewards, loadingAutomation, savingAutomation } = storeToRefs(store)
const tab = ref<Tab>('celebration')
const questionIndex = ref(0)
const rulesOpen = ref(false)
const answering = ref(false)
const blocked = computed(() => busy.value || needsRefresh.value || !state.value?.active)
const claimableCount = (tiers: MugeTier[] = []) => tiers.filter(tier => tier.status === 2).length
const activeTierSection = computed(() => {
  if (tab.value === 'celebration' && state.value?.celebration)
    return { label: '全服累计饲养', unit: '只', value: state.value.celebration.total, tiers: state.value.celebration.tiers, action: 'claimCelebration' as MugeAction }
  if (tab.value === 'friends' && state.value?.friends)
    return { label: '已开启牧场的好友', unit: '位', value: state.value.friends.count, tiers: state.value.friends.tiers, action: 'claimFriends' as MugeAction }
  return null
})
const handbook = computed(() => state.value?.handbook || null)
const unansweredIndex = computed(() => state.value?.questions.findIndex(question => !state.value?.personality?.answers[String(question.id)]) ?? -1)
const currentQuestionIndex = computed(() => Math.max(0, unansweredIndex.value >= 0 ? unansweredIndex.value : questionIndex.value))
const question = computed(() => state.value?.questions[currentQuestionIndex.value] || null)
const allAnswered = computed(() => !!state.value?.questions.length && state.value.questions.every(item => !!state.value?.personality?.answers[String(item.id)]))
const rules = computed(() => (state.value?.rules || []).flatMap((line) => {
  try {
    const parsed = JSON.parse(line)
    if (Array.isArray(parsed?.tips?.txt))
      return parsed.tips.txt.map((item: string) => String(item).replace(/<[^>]+>/g, '').trim()).filter(Boolean)
  }
  catch {}
  return [String(line).replace(/<[^>]+>/g, '').trim()].filter(Boolean)
}))
const tabItems = computed(() => [
  { key: 'celebration' as const, label: '兴牧庆典', count: claimableCount(state.value?.celebration?.tiers || []) },
  { key: 'friends' as const, label: '牧友同行', count: claimableCount(state.value?.friends?.tiers || []) },
  { key: 'handbook' as const, label: '成长手册', count: handbook.value ? claimableCount(handbook.value.tiers) + handbook.value.tasks.filter(task => task.status === 2).length : 0 },
  { key: 'personality' as const, label: '牧场人格', count: state.value?.personality?.personalityId && !state.value.personality.shareRewardClaimed ? 1 : 0 },
])
const taskDays = computed(() => {
  const days = new Map<number, NonNullable<typeof handbook.value>['tasks']>()
  for (const task of handbook.value?.tasks || [])
    days.set(task.unlockDay, [...(days.get(task.unlockDay) || []), task])
  return [...days].sort(([a], [b]) => a - b)
})

function tierStatus(status: number) {
  return status === 3 ? '已领取' : status === 2 ? '可领取' : '未达成'
}
function compact(value: number) {
  if (value >= 100_000_000)
    return `${Number((value / 100_000_000).toFixed(1))} 亿`
  if (value >= 10_000)
    return `${Number((value / 10_000).toFixed(1))} 万`
  return value.toLocaleString('zh-CN')
}
function progressText(value: number, tiers: MugeTier[], unit: string) {
  const next = tiers.find(tier => tier.status === 1 && tier.threshold > value)
  return next ? `距 ${compact(next.threshold)}${unit} 还差 ${compact(next.threshold - value)}` : '全部档位已达成'
}
function resetQuestionCursor() {
  questionIndex.value = Math.max(0, unansweredIndex.value)
}
async function answer(value: number) {
  if (!question.value || blocked.value)
    return
  const selectedQuestion = question.value
  if (await store.request('saveAnswers', { answers: { [selectedQuestion.id]: value } }))
    questionIndex.value = Math.min(selectedQuestion.id, (state.value?.questions.length || 1) - 1)
}
async function clearAnswers() {
  if (blocked.value)
    return false
  if (await store.request('saveAnswers', { answers: {}, clear: true }))
    resetQuestionCursor()
  else
    return false
  return true
}
async function restartTest() {
  if (await clearAnswers())
    answering.value = true
}
async function settleTest() {
  if (await store.request('settle'))
    answering.value = false
}

watch(currentAccountId, () => {
  tab.value = 'celebration'
  questionIndex.value = 0
  answering.value = false
  void store.fetchAutomationSettings()
  void store.request()
}, { immediate: true })
</script>

<template>
  <div class="muge-panel">
    <header class="muge-heading">
      <div class="muge-title">
        <img src="/activity-assets/muge/icon.png" alt="">
        <div>
          <h2>牧歌初启</h2>
          <p v-if="state">
            {{ new Date(state.startTime).toLocaleDateString('zh-CN') }} 至 {{ new Date(state.endTime).toLocaleDateString('zh-CN') }}
          </p>
          <p v-else>
            牧场活动进度与奖励
          </p>
        </div>
      </div>
      <div class="muge-actions">
        <BaseSwitch
          :model-value="autoClaimRewards"
          label="自动领取奖励"
          :disabled="loadingAutomation || savingAutomation || !currentAccountId"
          @update:model-value="value => store.setAutoClaimRewards(!!value)"
        />
        <button class="icon-button" type="button" :disabled="busy" title="活动说明" aria-label="活动说明" @click="rulesOpen = !rulesOpen">
          <i class="i-carbon-information" />
        </button>
        <button class="icon-button" type="button" :disabled="busy" title="刷新牧歌初启" aria-label="刷新牧歌初启" @click="store.request()">
          <i class="i-carbon-renew" :class="{ spinning: busy }" />
        </button>
      </div>
    </header>
    <div class="muge-tabs" role="tablist" aria-label="牧歌初启内容">
      <button v-for="item in tabItems" :key="item.key" type="button" role="tab" :aria-selected="tab === item.key" :class="{ active: tab === item.key }" @click="tab = item.key">
        {{ item.label }}<span v-if="item.count" class="tab-count">{{ item.count }}</span>
      </button>
    </div>
    <p v-if="error" class="muge-message" role="alert">
      {{ error }}
    </p>
    <p v-if="needsRefresh" class="muge-message">
      操作结果需要刷新确认；刷新后才能继续提交活动操作。
    </p>
    <section v-if="rulesOpen" class="muge-rules">
      <p v-for="(line, index) in rules" :key="index">
        {{ line }}
      </p><p v-if="!rules.length">
        暂无活动说明
      </p>
    </section>
    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请选择账号后读取牧歌初启进度" compact />
    <UiStatePanel v-else-if="busy && !state" kind="loading" title="正在读取" description="正在读取当前账号的活动进度" compact />
    <UiStatePanel v-else-if="!state" kind="empty" title="暂时无法读取活动" description="确认账号在线后重试" action-label="重新读取" compact @retry="store.request()" />
    <template v-else>
      <p v-if="!state.active" class="muge-notice">
        活动尚未开始或已经结束，奖励暂不可领取。
      </p>
      <section v-if="activeTierSection" class="tier-section">
        <div class="progress-summary">
          <div><small>{{ activeTierSection.label }}</small><strong>{{ activeTierSection.value.toLocaleString('zh-CN') }}<span>{{ activeTierSection.unit }}</span></strong></div>
          <div class="progress-copy">
            <div class="progress-track">
              <i :style="{ width: activeTierSection.tiers.length ? `${Math.min(100, activeTierSection.value / Math.max(1, activeTierSection.tiers[activeTierSection.tiers.length - 1]?.threshold || 1) * 100)}%` : '0%' }" />
            </div><small>{{ progressText(activeTierSection.value, activeTierSection.tiers, activeTierSection.unit) }}</small>
          </div>
          <BaseButton size="sm" :disabled="blocked || !claimableCount(activeTierSection.tiers)" @click="store.request(activeTierSection.action)">
            {{ claimableCount(activeTierSection.tiers) ? `领取 ${claimableCount(activeTierSection.tiers)} 档奖励` : '暂无可领取' }}
          </BaseButton>
        </div>
        <div class="reward-grid">
          <article v-for="tier in activeTierSection.tiers" :key="tier.id" class="reward-row" :class="{ ready: tier.status === 2 }">
            <span class="reward-threshold">{{ compact(tier.threshold) }}{{ activeTierSection.unit }}</span>
            <span class="reward-items"><span v-for="reward in tier.rewards" :key="reward.id"><img v-if="reward.image" :src="reward.image" alt="">{{ reward.name }} ×{{ Number(reward.count).toLocaleString('zh-CN') }}</span></span>
            <span class="reward-status">{{ tierStatus(tier.status) }}</span>
          </article>
        </div>
      </section>
      <template v-else-if="tab === 'handbook'">
        <UiStatePanel v-if="!handbook" kind="empty" title="成长手册未开启" description="牧场达到活动要求后会显示任务和档位奖励" compact />
        <template v-else>
          <div class="progress-summary handbook-summary">
            <div><small>成长积分</small><strong>{{ handbook.points.toLocaleString('zh-CN') }}<span>分</span></strong></div><div class="progress-copy">
              <div class="progress-track">
                <i :style="{ width: handbook.tiers.length ? `${Math.min(100, handbook.points / Math.max(1, handbook.tiers[handbook.tiers.length - 1]?.threshold || 1) * 100)}%` : '0%' }" />
              </div><small>{{ progressText(handbook.points, handbook.tiers, ' 分') }}</small>
            </div><div class="handbook-actions">
              <BaseButton size="sm" :disabled="blocked || !handbook.tasks.some(task => task.status === 2)" @click="store.request('claimTask')">
                领取任务奖励
              </BaseButton><BaseButton size="sm" variant="secondary" :disabled="blocked || !claimableCount(handbook.tiers)" @click="store.request('claimHandbook')">
                领取积分奖励
              </BaseButton>
            </div>
          </div>
          <section class="handbook-section">
            <header><strong>积分档位</strong><small>{{ handbook.tiers.filter(tier => tier.status === 3).length }} / {{ handbook.tiers.length }} 已领取</small></header><div class="reward-grid">
              <article v-for="tier in handbook.tiers" :key="tier.id" class="reward-row" :class="{ ready: tier.status === 2 }">
                <span class="reward-threshold">{{ tier.threshold }} 分</span><span class="reward-items"><span v-for="reward in tier.rewards" :key="reward.id"><img v-if="reward.image" :src="reward.image" alt="">{{ reward.name }} ×{{ reward.count }}</span></span><span class="reward-status">{{ tierStatus(tier.status) }}</span>
              </article>
            </div>
          </section>
          <details v-for="[day, tasks] in taskDays" :key="day" class="handbook-section" :open="tasks.some(task => task.status !== 4)">
            <summary><strong>第 {{ day }} 天任务</strong><small>{{ tasks.filter(task => task.status === 3).length }} / {{ tasks.length }} 已领取</small></summary><div class="task-list">
              <article v-for="task in tasks" :key="task.id" class="task-row">
                <div class="task-copy">
                  <strong>{{ task.description }}</strong><small>{{ task.status === 3 ? '已领取' : task.status === 2 ? '可领取' : task.status === 4 ? '未解锁' : `${task.progress} / ${task.target}` }} · {{ task.points }} 积分</small><span class="reward-items"><span v-for="reward in task.rewards" :key="reward.id"><img v-if="reward.image" :src="reward.image" alt="">{{ reward.name }} ×{{ reward.count }}</span></span>
                </div><BaseButton v-if="task.status === 2" size="sm" variant="secondary" :disabled="blocked" @click="store.request('claimTask')">
                  领取
                </BaseButton>
              </article>
            </div>
          </details>
        </template>
      </template>
      <section v-else class="personality-section">
        <template v-if="state.personality?.personalityId && !answering">
          <div class="personality-result">
            <img :src="state.personality.image" alt="牧场人格结果"><div>
              <strong>牧场人格已生成</strong><p>已完成 {{ state.personality.settleCount }} 次测试</p><BaseButton size="sm" :disabled="blocked || state.personality.shareRewardClaimed" @click="store.request('claimShare')">
                {{ state.personality.shareRewardClaimed ? '分享奖励已领取' : '领取分享奖励' }}
              </BaseButton>
            </div>
          </div>
          <BaseButton size="sm" variant="secondary" :disabled="blocked" @click="restartTest">
            重新测试
          </BaseButton>
        </template>
        <template v-else-if="question">
          <div class="question-card">
            <small>第 {{ currentQuestionIndex + 1 }} / {{ state.questions.length }} 题</small><h3>{{ question.title }}</h3><button v-for="option in question.options" :key="option.value" type="button" class="answer-option" :disabled="blocked" @click="answer(option.value)">
              <span>{{ option.label }}</span>{{ option.text }}
            </button><BaseButton size="sm" :disabled="blocked || !allAnswered" @click="settleTest">
              生成牧场人格
            </BaseButton>
          </div>
        </template>
        <UiStatePanel v-else kind="empty" title="暂无人格问卷" description="当前账号没有可用的问卷数据" compact />
      </section>
    </template>
  </div>
</template>

<style scoped>
.muge-panel {
  min-width: 0;
  color: var(--c-text);
}
.muge-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.muge-title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.muge-title img {
  width: 34px;
  height: 34px;
  object-fit: contain;
}
.muge-title h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}
.muge-title p {
  margin: 4px 0 0;
  color: var(--c-text-dim);
  font-size: 12px;
}
.muge-actions {
  display: flex;
  gap: 6px;
}
.icon-button {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid var(--c-border);
  border-radius: 7px;
  background: var(--c-surface);
  color: var(--c-accent);
  cursor: pointer;
}
.icon-button:disabled {
  opacity: 0.5;
  cursor: default;
}
.spinning {
  animation: spin 1s linear infinite;
}
.muge-tabs {
  display: flex;
  gap: 4px;
  overflow-x: auto;
  margin: 16px 0 14px;
  border-bottom: 1px solid var(--c-border);
}
.muge-tabs button {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 0 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--c-text-dim);
  white-space: nowrap;
  cursor: pointer;
}
.muge-tabs button.active {
  border-bottom-color: var(--c-accent);
  color: var(--c-accent);
  font-weight: 600;
}
.tab-count {
  min-width: 17px;
  padding: 1px 5px;
  border-radius: 9px;
  background: var(--c-accent);
  color: #fff;
  font-size: 11px;
  text-align: center;
}
.muge-message,
.muge-notice {
  margin: 8px 0;
  padding: 9px 11px;
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-bg);
  color: var(--c-text-dim);
  font-size: 12px;
}
.muge-message {
  border-color: color-mix(in srgb, var(--c-accent) 35%, var(--c-border));
  color: var(--c-accent);
}
.muge-rules {
  max-height: 300px;
  overflow: auto;
  margin-bottom: 12px;
  padding: 12px;
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-bg);
  font-size: 12px;
  line-height: 1.7;
}
.muge-rules p {
  margin: 0 0 6px;
}
.progress-summary {
  display: grid;
  grid-template-columns: minmax(130px, 1fr) minmax(180px, 2fr) auto;
  align-items: center;
  gap: 16px;
  padding: 14px 0;
  border-bottom: 1px solid var(--c-border);
}
.progress-summary small {
  display: block;
  color: var(--c-text-dim);
  font-size: 12px;
}
.progress-summary strong {
  display: block;
  margin-top: 3px;
  color: var(--c-accent);
  font-size: 20px;
}
.progress-summary strong span {
  margin-left: 4px;
  font-size: 12px;
  font-weight: 500;
}
.progress-copy {
  display: grid;
  gap: 6px;
}
.progress-track {
  height: 7px;
  overflow: hidden;
  border-radius: 8px;
  background: var(--c-bg);
}
.progress-track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--c-accent);
}
.reward-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
}
.reward-row,
.task-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 10px 11px;
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-surface);
}
.reward-row.ready {
  border-color: color-mix(in srgb, var(--c-accent) 45%, var(--c-border));
  background: color-mix(in srgb, var(--c-accent) 6%, var(--c-surface));
}
.reward-threshold {
  flex: 0 0 70px;
  color: var(--c-accent);
  font-weight: 600;
  font-size: 13px;
}
.reward-items {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  flex: 1;
  font-size: 12px;
  color: var(--c-text-dim);
}
.reward-items > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.reward-items img {
  width: 24px;
  height: 24px;
  object-fit: contain;
}
.reward-status {
  flex: 0 0 auto;
  color: var(--c-text-dim);
  font-size: 11px;
}
.reward-row.ready .reward-status {
  color: var(--c-accent);
}
.handbook-summary {
  grid-template-columns: minmax(120px, 0.7fr) minmax(170px, 1.3fr) auto;
}
.handbook-actions {
  display: flex;
  gap: 6px;
}
.handbook-section {
  margin-top: 16px;
}
.handbook-section > header,
.handbook-section > summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid var(--c-border);
  cursor: pointer;
}
.handbook-section > header strong,
.handbook-section > summary strong {
  font-size: 14px;
}
.handbook-section > header small,
.handbook-section > summary small {
  color: var(--c-text-dim);
  font-size: 12px;
}
.task-list {
  display: grid;
  gap: 8px;
  margin-top: 9px;
}
.task-copy {
  display: grid;
  gap: 5px;
  min-width: 0;
  flex: 1;
}
.task-copy strong {
  font-size: 13px;
}
.task-copy small {
  color: var(--c-text-dim);
  font-size: 12px;
}
.personality-section {
  padding-top: 8px;
}
.personality-result {
  display: flex;
  gap: 16px;
  align-items: center;
  padding: 12px 0;
}
.personality-result > img {
  width: 120px;
  max-height: 180px;
  object-fit: contain;
  border: 1px solid var(--c-border);
  border-radius: 6px;
}
.personality-result strong {
  font-size: 16px;
}
.personality-result p {
  color: var(--c-text-dim);
  font-size: 12px;
}
.question-card {
  max-width: 680px;
  display: grid;
  gap: 10px;
}
.question-card > small {
  color: var(--c-text-dim);
}
.question-card h3 {
  margin: 0 0 4px;
  font-size: 16px;
}
.answer-option {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-text);
  text-align: left;
  cursor: pointer;
}
.answer-option:hover:not(:disabled) {
  border-color: var(--c-accent);
  background: color-mix(in srgb, var(--c-accent) 5%, var(--c-surface));
}
.answer-option:disabled {
  opacity: 0.6;
  cursor: default;
}
.answer-option span {
  color: var(--c-accent);
  font-weight: 700;
}
.personality-section > .base-button {
  margin-top: 10px;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 700px) {
  .muge-heading {
    flex-wrap: wrap;
  }
  .muge-actions {
    flex-wrap: wrap;
    margin-left: auto;
  }
  .reward-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .progress-summary,
  .handbook-summary {
    grid-template-columns: 1fr;
    align-items: start;
    gap: 10px;
  }
  .progress-summary :deep(button) {
    justify-self: start;
  }
  .reward-threshold {
    flex-basis: 60px;
  }
  .personality-result > img {
    width: 90px;
  }
  .muge-title h2 {
    font-size: 16px;
  }
}
</style>
