<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'

interface RewardItem {
  itemId: number
  name: string
  count: number
  image: string
}

interface QingniangOverview {
  name: string
  serverTime: number
  fetchedAt: number
  activity: { endTime: number } | null
  dailyActivity: { endTime: number } | null
  brewActivity: { endTime: number } | null
  dailySignin: { claimedToday: boolean, rewards: Array<{ id: number, items: RewardItem[] }> } | null
  qingmei: {
    brewedGold: number
    brewedCount: number
    brewLimit: number
    hasCritical: boolean
    minPrice: number
    maxPrice: number
  }
  inventory: {
    seeds: RewardItem
    fruits: RewardItem
    goldenFruits: RewardItem
  }
  automaticDailySeed: boolean
}

const accountStore = useAccountStore()
const toast = useToastStore()
const data = ref<QingniangOverview | null>(null)
const loading = ref(false)
const refreshing = ref(false)
const actionLoading = ref('')
const error = ref('')

const accountId = computed(() => accountStore.currentAccountId || '')
const brewedCount = computed(() => Math.max(0, data.value?.qingmei.brewedCount || 0))
const brewLimit = computed(() => Math.max(1, data.value?.qingmei.brewLimit || 3))
const brewRemaining = computed(() => Math.max(0, brewLimit.value - brewedCount.value))
const canSell = computed(() => brewedCount.value > 0 && brewRemaining.value === 0)
const hasBrewRecord = computed(() => brewedCount.value > 0 || (data.value?.qingmei.brewedGold || 0) > 0)
const canBrew = computed(() => brewRemaining.value > 0 && (hasBrewRecord.value || (data.value?.inventory.fruits.count || 0) > 0))
const progress = computed(() => Math.min(100, brewedCount.value / brewLimit.value * 100))

function formatNumber(value: number) {
  return Math.max(0, Number(value) || 0).toLocaleString('zh-CN')
}

function formatTime(seconds: number) {
  if (!seconds)
    return '-'
  return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false })
}

function formatFetchedAt(milliseconds: number) {
  if (!milliseconds)
    return ''
  return new Date(milliseconds).toLocaleTimeString('zh-CN', { hour12: false })
}

async function fetchOverview(spin = false) {
  if (!accountId.value || loading.value || refreshing.value)
    return
  if (spin)
    refreshing.value = true
  else
    loading.value = true
  error.value = ''
  const startedAt = Date.now()
  try {
    const response = await api.get('/api/qingniang/overview')
    if (!response.data?.ok)
      throw new Error(response.data?.error || '获取青酿活动失败')
    data.value = response.data.data
  }
  catch (caught: any) {
    error.value = caught?.response?.data?.error || caught?.message || '获取青酿活动失败'
  }
  finally {
    if (spin) {
      const remaining = 650 - (Date.now() - startedAt)
      if (remaining > 0)
        await new Promise(resolve => setTimeout(resolve, remaining))
    }
    loading.value = false
    refreshing.value = false
  }
}

async function runAction(key: string, path: string, payload: Record<string, unknown>, successText: (value: any) => string) {
  if (!accountId.value || actionLoading.value)
    return
  actionLoading.value = key
  try {
    const response = await api.post(path, payload)
    if (!response.data?.ok)
      throw new Error(response.data?.error || '操作失败')
    toast.success(successText(response.data.data || {}))
    await fetchOverview()
  }
  catch (caught: any) {
    toast.error(caught?.response?.data?.error || caught?.message || '操作失败')
  }
  finally {
    actionLoading.value = ''
  }
}

function claimDailySeed() {
  return runAction('seed', '/api/qingniang/daily-seed/claim', {}, (result) => {
    if (result.alreadyClaimed)
      return '今日青梅种子已经领取'
    const rewards = (result.awards || []).map((item: RewardItem) => `${item.name} x ${formatNumber(item.count)}`).join('、')
    return rewards ? `领取成功：${rewards}` : '青梅种子领取成功'
  })
}

function brew(mode: 'normal' | 'fine') {
  return runAction(mode, '/api/qingniang/brew', { mode }, (result) => {
    const sessions = Array.isArray(result.sessions) ? result.sessions : []
    const criticalCount = sessions.filter((item: any) => item.critical).length
    const invested = Number(result.fruitsConsumed || 0)
    return `${mode === 'fine' ? '精酿' : '酿造'}完成${invested > 0 ? `，已投入全部 ${formatNumber(invested)} 个普通青梅` : ''}，当前待卖出 ${formatNumber(result.brewedGold || 0)} 金币${criticalCount ? `，触发 ${criticalCount} 次暴击` : ''}`
  })
}

function sell(share: boolean) {
  return runAction(share ? 'share-sell' : 'sell', '/api/qingniang/sell', { share }, (result) =>
    `${share ? '分享卖出' : '卖出'}成功，获得 ${formatNumber(result.gold || 0)} 金币`)
}

onMounted(() => fetchOverview())
watch(accountId, () => {
  data.value = null
  fetchOverview()
})
</script>

<template>
  <section class="qingniang-panel">
    <div class="section-title actions">
      <div>
        <h2>青酿换万金</h2>
        <p v-if="data">结束时间 {{ formatTime(data.activity?.endTime || data.brewActivity?.endTime || 0) }} · 最近更新 {{ formatFetchedAt(data.fetchedAt) }}</p>
        <p v-else>种植青梅并手动酿造、卖出</p>
      </div>
      <BaseButton
        size="sm"
        class="activity-refresh-button"
        title="刷新青酿换万金"
        aria-label="刷新青酿换万金"
        :disabled="refreshing"
        @click="fetchOverview(true)"
      >
        <span class="refresh-icon" :class="{ 'refresh-spinning': refreshing }"><i class="i-carbon-renew" /></span>
      </BaseButton>
    </div>

    <div v-if="loading && !data" class="qingniang-state">
      <span class="qingniang-spinner" />
    </div>
    <div v-else-if="error && !data" class="qingniang-state error">
      <i class="i-carbon-warning-alt" />
      <strong>{{ error }}</strong>
      <BaseButton size="sm" variant="secondary" @click="fetchOverview()">重试</BaseButton>
    </div>
    <template v-else-if="data">
      <div class="qingniang-summary">
        <article>
          <span class="summary-icon seed"><i class="i-carbon-growth" /></span>
          <div><small>青梅种子</small><strong>{{ formatNumber(data.inventory.seeds.count) }}</strong></div>
        </article>
        <article>
          <span class="summary-icon fruit"><i class="i-carbon-crop-growth" /></span>
          <div><small>青梅果实</small><strong>{{ formatNumber(data.inventory.fruits.count) }}</strong></div>
        </article>
        <article>
          <span class="summary-icon brew"><i class="i-carbon-cafe" /></span>
          <div><small>酿造进度</small><strong>{{ brewedCount }} / {{ brewLimit }}</strong></div>
        </article>
        <article>
          <span class="summary-icon gold"><i class="i-carbon-money" /></span>
          <div><small>待卖金币</small><strong>{{ formatNumber(data.qingmei.brewedGold) }}</strong></div>
        </article>
      </div>

      <div class="qingniang-grid">
        <article class="qingniang-card daily-card">
          <header>
            <span><i class="i-carbon-calendar" /></span>
            <div>
              <h3>每日青梅种子</h3>
              <p>账号启动后自动检查，按服务器日期每天只处理一次</p>
            </div>
            <em class="status-chip" :class="data.dailySignin?.claimedToday ? 'done' : 'ready'">
              {{ data.dailySignin?.claimedToday ? '今日已领' : '今日可领' }}
            </em>
          </header>
          <div class="reward-line">
            <span class="reward-icon"><i class="i-carbon-growth" /></span>
            <div>
              <strong>青梅种子 x 24</strong>
              <small>自动领取已启用</small>
            </div>
            <BaseButton
              size="sm"
              variant="secondary"
              :loading="actionLoading === 'seed'"
              :disabled="data.dailySignin?.claimedToday === true"
              @click="claimDailySeed"
            >
              {{ data.dailySignin?.claimedToday ? '已领取' : '立即领取' }}
            </BaseButton>
          </div>
        </article>

        <article class="qingniang-card brew-card">
          <header>
            <span><i class="i-carbon-cafe" /></span>
            <div>
              <h3>青梅酿造</h3>
              <p>酿造、精酿和卖出均保持手动操作</p>
            </div>
          </header>
          <div class="brew-progress-copy">
            <strong>本轮进度 {{ brewedCount }} / {{ brewLimit }}</strong>
            <span v-if="brewRemaining">还需酿造 {{ brewRemaining }} 次</span>
            <span v-else>本轮已完成，可以卖出</span>
          </div>
          <div class="brew-progress"><i :style="{ width: `${progress}%` }" /></div>
          <div class="brew-meta">
            <span>单次价格 {{ formatNumber(data.qingmei.minPrice) }} - {{ formatNumber(data.qingmei.maxPrice) }}</span>
            <span v-if="hasBrewRecord">本轮已投入青梅，继续完成剩余定价</span>
            <span v-else>首次开酿投入全部普通青梅（当前 {{ formatNumber(data.inventory.fruits.count) }} 个）</span>
          </div>
          <div class="brew-actions">
            <BaseButton size="sm" :loading="actionLoading === 'normal'" :disabled="!canBrew" @click="brew('normal')">
              <i class="i-carbon-play" /> 一次酿造
            </BaseButton>
            <BaseButton size="sm" variant="secondary" :loading="actionLoading === 'fine'" :disabled="!canBrew" @click="brew('fine')">
              <i class="i-carbon-flash" /> 精酿至完成
            </BaseButton>
            <BaseButton size="sm" variant="secondary" :loading="actionLoading === 'sell'" :disabled="!canSell" @click="sell(false)">
              <i class="i-carbon-money" /> 卖出
            </BaseButton>
            <BaseButton size="sm" variant="secondary" :loading="actionLoading === 'share-sell'" :disabled="!canSell" @click="sell(true)">
              <i class="i-carbon-share" /> 分享卖出
            </BaseButton>
          </div>
        </article>
      </div>
    </template>
  </section>
</template>

<style scoped>
.section-title,
.section-title.actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 14px;
}
.section-title h2 { margin: 0; font-size: 22px; }
.section-title p { margin: 4px 0 0; color: #8690a4; font-size: 12px; }
.activity-refresh-button {
  width: 30px;
  height: 30px;
  padding: 0;
  flex: 0 0 30px;
  color: #475569;
  border: 1px solid #d9dee7;
  border-radius: 7px;
  background: #fff;
  box-shadow: none;
}
.activity-refresh-button:hover:not(:disabled) { color: #2563eb; border-color: #b8c5d8; background: #f8fafc; }
.activity-refresh-button:disabled { opacity: 1; cursor: wait; }
.refresh-icon { display: grid; width: 14px; height: 14px; flex: 0 0 14px; place-items: center; }
.refresh-icon i { width: 14px; height: 14px; }
.refresh-spinning { animation: qingniang-refresh-spin .65s linear infinite; }
@keyframes qingniang-refresh-spin { to { transform: rotate(360deg); } }
.qingniang-state { display: flex; min-height: 360px; align-items: center; justify-content: center; flex-direction: column; gap: 12px; color: var(--c-text-dim); }
.qingniang-state > i { width: 36px; height: 36px; }
.qingniang-spinner { width: 38px; height: 38px; border: 3px solid #dbe7fb; border-right-color: var(--c-accent); border-radius: 50%; animation: qingniang-refresh-spin .65s linear infinite; }
.qingniang-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
.qingniang-summary article { display: flex; min-width: 0; min-height: 72px; align-items: center; gap: 10px; padding: 12px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); }
.summary-icon { display: grid; width: 36px; height: 36px; flex: 0 0 36px; place-items: center; border-radius: 7px; }
.summary-icon i { width: 18px; height: 18px; }
.summary-icon.seed { color: #27774b; background: #eaf7ef; }
.summary-icon.fruit { color: #bb6b13; background: #fff3df; }
.summary-icon.brew { color: #2868d6; background: #eaf2ff; }
.summary-icon.gold { color: #a46606; background: #fff6d7; }
.qingniang-summary small, .qingniang-summary strong { display: block; }
.qingniang-summary small { color: var(--c-text-dim); font-size: 11px; }
.qingniang-summary strong { margin-top: 2px; color: var(--c-text); font-size: 18px; }
.qingniang-grid { display: grid; grid-template-columns: minmax(280px, .8fr) minmax(440px, 1.2fr); gap: 12px; }
.qingniang-card { padding: 15px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); }
.qingniang-card header { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; align-items: center; gap: 10px; }
.qingniang-card header > span { display: grid; width: 34px; height: 34px; place-items: center; color: #347ff0; border-radius: 7px; background: #edf4ff; }
.qingniang-card header > span i { width: 17px; height: 17px; }
.qingniang-card h3, .qingniang-card p { margin: 0; }
.qingniang-card h3 { color: var(--c-text); font-size: 15px; }
.qingniang-card p { margin-top: 3px; color: var(--c-text-dim); font-size: 11px; line-height: 1.45; }
.status-chip { padding: 4px 7px; border-radius: 5px; font-size: 10px; font-style: normal; font-weight: 700; }
.status-chip.done { color: #237a4a; background: #eaf7ef; }
.status-chip.ready { color: #2868d6; background: #edf4ff; }
.reward-line { display: grid; grid-template-columns: 42px minmax(0, 1fr) auto; align-items: center; gap: 10px; margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--c-border); }
.reward-icon { display: grid; width: 42px; height: 42px; place-items: center; color: #27774b; border-radius: 8px; background: #eef8f2; }
.reward-icon i { width: 21px; height: 21px; }
.reward-line strong, .reward-line small { display: block; }
.reward-line strong { font-size: 13px; }
.reward-line small { margin-top: 3px; color: var(--c-text-dim); font-size: 10px; }
.brew-progress-copy { display: flex; align-items: center; justify-content: space-between; margin-top: 20px; gap: 12px; font-size: 12px; }
.brew-progress-copy span { color: var(--c-text-dim); }
.brew-progress { height: 7px; margin-top: 9px; overflow: hidden; border-radius: 4px; background: color-mix(in srgb, var(--c-border) 55%, transparent); }
.brew-progress i { display: block; height: 100%; border-radius: inherit; background: #3b82f6; transition: width .25s ease; }
.brew-meta { display: flex; margin-top: 10px; align-items: center; justify-content: space-between; gap: 12px; color: var(--c-text-dim); font-size: 10px; }
.brew-actions { display: flex; flex-wrap: wrap; margin-top: 18px; gap: 7px; }
.brew-actions :deep(.btn) { min-height: 32px; padding-inline: 11px; }
@media (max-width: 900px) {
  .qingniang-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .qingniang-grid { grid-template-columns: 1fr; }
}
@media (max-width: 560px) {
  .section-title.actions { align-items: center; flex-direction: row; }
  .qingniang-summary article { min-height: 62px; padding: 9px; }
  .summary-icon { width: 30px; height: 30px; flex-basis: 30px; }
  .qingniang-summary strong { font-size: 15px; }
  .qingniang-card { padding: 12px; }
  .qingniang-card header { grid-template-columns: 32px minmax(0, 1fr); }
  .qingniang-card header .status-chip { grid-column: 1 / -1; justify-self: start; }
  .reward-line { grid-template-columns: 38px minmax(0, 1fr); }
  .reward-line :deep(.btn) { grid-column: 1 / -1; width: 100%; }
  .brew-progress-copy, .brew-meta { align-items: flex-start; flex-direction: column; gap: 4px; }
  .brew-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .brew-actions :deep(.btn) { width: 100%; padding-inline: 6px; }
}
</style>
