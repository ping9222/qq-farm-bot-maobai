<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'
import { useZongxiangCompetitionStore } from '@/stores/zongxiang-competition'

const accountStore = useAccountStore()
const store = useZongxiangCompetitionStore()
const toast = useToastStore()
const currentAccountId = computed(() => accountStore.currentAccountId || '')
const currentAccountRunning = computed(() => accountStore.currentAccount?.running === true)
const data = computed(() => store.overview)
const pendingAction = ref<
  | { type: 'camp', campId: number }
  | { type: 'cheer', count: number }
  | { type: 'claim', tierIndex: number, score: number }
  | null
>(null)

const activityState = computed(() => {
  const activity = data.value?.activity || data.value?.confirmedActivity
  if (!activity) return '活动列表中暂未发现'
  const now = data.value?.source.serverTime || Math.floor(Date.now() / 1000)
  if (activity.beginTime && now < activity.beginTime) return '活动未开始'
  if (activity.endTime && now > activity.endTime) return '活动已结束'
  return '活动进行中'
})

function formatTime(seconds: number) {
  if (!seconds) return '-'
  return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false })
}

function campName(campId: number) {
  if (campId === 1) return '甜粽阵营'
  if (campId === 2) return '咸粽阵营'
  return `阵营 ${campId}`
}

function rewardName(item: { itemId: number, name: string }) {
  return item.name || `未命名物品（ID ${item.itemId}）`
}

const confirmTitle = computed(() => {
  if (pendingAction.value?.type === 'camp')
    return `确认选择${campName(pendingAction.value.campId)}`
  if (pendingAction.value?.type === 'cheer')
    return '确认提交全部助威粽叶'
  return '确认领取助威奖励'
})

const confirmMessage = computed(() => {
  const action = pendingAction.value
  if (!action) return ''
  if (action.type === 'camp')
    return `阵营选择后不可更改。\n确定选择${campName(action.campId)}吗？`
  if (action.type === 'cheer')
    return `将提交当前全部 ${action.count} 个助威粽叶。\n提交前服务端会重新校验数量，发生变化时会取消操作。`
  return `领取个人助威 ${action.score} 档奖励。提交前会重新校验助威值和领取状态。`
})

async function confirmAction() {
  const action = pendingAction.value
  const accountId = currentAccountId.value
  if (!action || !accountId) return
  try {
    if (action.type === 'camp') {
      await store.selectCamp(accountId, action.campId)
      toast.success(`已选择${campName(action.campId)}`)
    } else if (action.type === 'cheer') {
      await store.submitAllCheer(accountId, action.count)
      toast.success(`已提交 ${action.count} 个助威粽叶`)
    } else {
      await store.claimReward(accountId, action.tierIndex)
      toast.success(`已领取 ${action.score} 助威档奖励`)
    }
    pendingAction.value = null
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '操作失败')
  }
}

function refresh() {
  if (currentAccountId.value)
    store.fetchOverview(currentAccountId.value).catch(() => {})
}

onMounted(refresh)
watch(currentAccountId, refresh)
</script>

<template>
  <div class="zongxiang-page">
    <div class="page-heading">
      <div>
        <p class="eyebrow">端午限时种植助威</p>
        <h1>粽香大比拼</h1>
      </div>
      <BaseButton :loading="store.loading" @click="refresh">刷新数据</BaseButton>
    </div>

    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="!currentAccountRunning" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
    <UiStatePanel v-else-if="store.loading && !data" kind="loading" title="正在加载" description="正在读取活动与仓库数据" />
    <UiStatePanel v-else-if="store.error" kind="error" title="活动数据加载失败" :description="store.error" action-label="重试" @retry="refresh" />

    <template v-else-if="data">
      <section class="hero farm-card">
        <div class="seed-card">
          <img v-if="data.seed.image" :src="data.seed.image" :alt="data.seed.name">
          <div>
            <span>活动种子 · ID {{ data.seed.itemId }}</span>
            <strong>{{ data.seed.name }}</strong>
            <small>当前仓库数量：{{ data.seed.count }}</small>
          </div>
        </div>
        <div class="activity-summary">
          <span class="status">{{ activityState }}</span>
          <strong>{{ data.activity?.name || data.confirmedActivity.name }}</strong>
          <small>{{ formatTime(data.activity?.beginTime || data.confirmedActivity.beginTime) }} — {{ formatTime(data.activity?.endTime || data.confirmedActivity.endTime) }}</small>
          <small>{{ data.cheerItem.name }}（ID {{ data.cheerItem.itemId }}）：{{ data.cheerItem.count }}</small>
          <small>当前阵营：{{ data.state.campId ? campName(data.state.campId) : '尚未选择' }} · 个人助威 {{ data.state.personalCheer }}</small>
        </div>
      </section>

      <section class="farm-card action-card">
        <div>
          <h2>活动操作</h2>
          <p>{{ data.safety.reason }}</p>
        </div>
        <div v-if="data.safety.teamSelectionEnabled" class="action-buttons">
          <BaseButton :disabled="store.loading" @click="pendingAction = { type: 'camp', campId: 1 }">选择甜粽阵营</BaseButton>
          <BaseButton variant="secondary" :disabled="store.loading" @click="pendingAction = { type: 'camp', campId: 2 }">选择咸粽阵营</BaseButton>
        </div>
        <div v-else class="action-buttons">
          <BaseButton :disabled="!data.safety.cheerSubmissionEnabled || store.loading" @click="pendingAction = { type: 'cheer', count: data.cheerItem.count }">
            提交全部 {{ data.cheerItem.count }} 个粽叶
          </BaseButton>
          <span v-if="!data.cheerItem.count">暂无可提交的助威粽叶</span>
        </div>
      </section>

      <div class="content-grid">
        <section class="farm-card rule-card">
          <h2>获取与掉落</h2>
          <p>{{ data.rules.dailySeedSource }}</p>
          <p>{{ data.rules.harvestDrop }}</p>
          <div class="drop-grid">
            <div v-for="item in data.rules.mutationDrops" :key="item.type">
              <span>{{ item.label }}</span>
              <strong>+{{ item.count }}</strong>
            </div>
          </div>
        </section>

        <section class="farm-card rule-card">
          <h2>助威奖励</h2>
          <p>个人助威阶段：{{ data.rules.personalRewardThresholds.join(' / ') }}</p>
          <div class="reward-list">
            <div v-for="tier in data.rules.personalRewardTiers" :key="tier.score" class="reward-row">
              <div class="reward-heading">
                <strong>{{ tier.score }} 助威</strong>
                <BaseButton v-if="!tier.claimed && data.state.personalCheer >= tier.score" size="sm" :disabled="store.loading" @click="pendingAction = { type: 'claim', tierIndex: tier.tierIndex, score: tier.score }">领取</BaseButton>
                <span v-else-if="tier.claimed" class="claimed">已领取</span>
              </div>
              <span v-for="item in tier.rewards" :key="item.itemId">
                {{ rewardName(item) }} × {{ item.count }}
              </span>
              <span v-for="camp in tier.campRewards" :key="camp.campId">
                {{ campName(camp.campId) }}：
                <template v-for="item in camp.rewards" :key="item.itemId">
                  {{ rewardName(item) }} × {{ item.count }}
                </template>
              </span>
            </div>
          </div>
          <p>全服奖励要求个人助威值至少 {{ data.rules.teamRewardMinimum }}。</p>
          <p>{{ data.rules.teamRewardDelivery }}</p>
          <div class="reward-list">
            <div v-for="camp in data.rules.winnerRewards" :key="camp.campId" class="reward-row">
              <strong>{{ campName(camp.campId) }}胜方奖励</strong>
              <span v-for="item in camp.rewards" :key="item.itemId">
                {{ rewardName(item) }} × {{ item.count }}
              </span>
            </div>
          </div>
        </section>
      </div>
    </template>

    <ConfirmModal
      :show="!!pendingAction"
      :title="confirmTitle"
      :message="confirmMessage"
      confirm-text="确认执行"
      type="danger"
      :loading="store.loading"
      @confirm="confirmAction"
      @cancel="pendingAction = null"
    />
  </div>
</template>

<style scoped>
.zongxiang-page { display: grid; gap: 12px; color: var(--theme-text); }
.page-heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.page-heading h1 { margin: 2px 0 0; font-size: 22px; }
.eyebrow { margin: 0; color: #b96f2d; font-weight: 800; letter-spacing: 0; }
.state-card { padding: 28px; display: grid; gap: 8px; }
.state-card.error { color: #b42318; }
.farm-card { border: 1px solid color-mix(in srgb, var(--theme-border) 84%, #dbe3ee); border-radius: 8px; background: color-mix(in srgb, var(--theme-surface) 98%, white); box-shadow: 0 4px 14px rgba(23, 37, 84, .06); }
.hero { padding: 16px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(260px, .8fr); gap: 14px; background: linear-gradient(135deg, rgba(255,245,215,.96), rgba(225,244,201,.94)); }
.seed-card, .activity-summary { display: flex; align-items: center; gap: 18px; }
.seed-card img { width: 104px; height: 104px; object-fit: contain; filter: drop-shadow(0 8px 8px rgba(80,100,45,.18)); }
.seed-card div, .activity-summary { display: grid; gap: 5px; }
.seed-card span, .seed-card small, .activity-summary small { color: var(--theme-text-muted); }
.seed-card strong, .activity-summary strong { font-size: 22px; }
.status { width: fit-content; padding: 5px 10px; border-radius: 999px; background: #4f8f45; color: white; font-weight: 700; }
.content-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.action-card { padding: 14px; display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.action-card h2 { margin: 0 0 6px; }
.action-card p { margin: 0; color: var(--theme-text-muted); }
.action-buttons { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rule-card { padding: 14px; }
.rule-card h2 { margin: 0 0 14px; }
.rule-card p { color: var(--theme-text-muted); line-height: 1.7; }
.reward-list { display: grid; gap: 8px; margin: 14px 0; }
.reward-row { display: grid; gap: 3px; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.55); }
.reward-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.claimed { color: #4f8f45 !important; font-weight: 700; }
.reward-row span { color: var(--theme-text-muted); }
.drop-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 16px; }
.drop-grid div { padding: 12px; border-radius: 14px; background: rgba(255,255,255,.55); display: flex; justify-content: space-between; gap: 8px; }
.drop-grid strong { color: #4f8f45; }
@media (max-width: 760px) {
  .hero, .content-grid { grid-template-columns: 1fr; }
  .action-card { align-items: stretch; flex-direction: column; }
  .page-heading { align-items: flex-end; }
  .drop-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
