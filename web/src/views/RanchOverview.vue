<script setup lang="ts">
import { useIntervalFn, useStorage } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import { BUCKETS, formatCount, formatDuration, formatHours, RANCH_IMAGE, useRanchClock, useRanchLoader } from '@/components/ranch/ranch-shared'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import Guestbook from '@/views/Guestbook.vue'
import '@/components/ranch/ranch.css'

const account = useAccountStore(), statusStore = useStatusStore(), toast = useToastStore()
const { currentAccountId, currentAccount } = storeToRefs(account)
const ranch = useRanchStore()
const { state: liveState } = storeToRefs(ranch)
const { status, logs, realtimeConnected } = storeToRefs(statusStore)
const { refresh } = useRanchLoader('animals')
const cached = computed(() => currentAccount.value && ranch.lastOverview(String(currentAccountId.value)))
const preview = computed(() => !liveState.value && !!cached.value)
const state = computed(() => liveState.value ?? cached.value?.snapshot)
const { serverNow, remainingSeconds, now } = useRanchClock(() => preview.value ? cached.value : null)
const lastRead = computed(() => {
  const seconds = Math.max(0, Math.floor((now.value.getTime() - (cached.value?.readAt ?? 0)) / 1000))
  if (seconds < 60) return '刚刚'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`
  return `${Math.floor(seconds / 86400)} 天前`
})
function displayCount(value: unknown) { return value == null ? '—' : formatCount(value) }
function bucketHours(id: number) {
  const seconds = state.value?.buckets?.find((bucket: any) => bucket.id === id)?.seconds
  return seconds == null ? '—' : formatHours(seconds)
}
const showGuestbookModal = ref(false)
const accountStatus = computed(() => statusStore.statusAccountId === String(currentAccountId.value) ? status.value : null)
const online = computed(() => accountStatus.value?.connection?.connected === true)
const facilityOrder: Record<string, number> = { 牧草机: 0, 棚: 1, 窝: 2 }
const facilities = computed<any[]>(() => [...(state.value?.facilities || [])].sort((a, b) => (facilityOrder[a.name] ?? 99) - (facilityOrder[b.name] ?? 99)))
const name = computed(() => accountStatus.value?.status?.name || currentAccount.value?.nick || currentAccount.value?.name || '我的牧场')
const expPercent = computed(() => state.value?.neededExp ? Math.min(100, Number(state.value.currentExp) / Number(state.value.neededExp) * 100) : 100)
const monthCardLoading = ref(false)
const monthCardRequestId = ref(0)
const monthCardInfo = ref({ hasCard: false, remainingDays: 0, totalDays: 0 })
const monthCardCache = useStorage<Record<string, { dateKey: string, loginSessionId: string, info: typeof monthCardInfo.value }>>('month_card_overview_cache', {})
const monthCardLabel = computed(() => {
  if (!online.value) return '未登录'
  if (monthCardLoading.value) return '月卡检测中'
  if (monthCardInfo.value.hasCard) return `月卡还有 ${monthCardInfo.value.remainingDays} 天到期`
  return '未开通游戏月卡'
})
const currency = (id: number) => state.value?.currencies?.find((c: any) => Number(c.id) === id)
const assets = computed(() => [
  { id: 1007, name: currency(1007)?.name || '金券', image: RANCH_IMAGE(1007), tone: 'gold' },
  { id: 1002, name: currency(1002)?.name || '点券', image: RANCH_IMAGE(1002), tone: 'green' },
  { id: 1008, name: currency(1008)?.name || '松果', image: RANCH_IMAGE(1008), tone: 'pine' },
])
const clockText = computed(() => new Date(serverNow.value).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }))
const statistics = computed(() => {
  const id = String(currentAccountId.value || '')
  const live = statusStore.statusAccountId === id ? status.value?.ranch?.statistics : null
  const snapshot = state.value?.statistics
  const today = new Date(serverNow.value + 8 * 3600000).toISOString().slice(0, 10)
  const candidates = [live, snapshot].filter(value => value && String(value.account) === id && value.date === today)
  return candidates.sort((a, b) => String(b.date).localeCompare(String(a.date)) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0))[0] || {}
})
const ranchAnimals = computed<any[]>(() => facilities.value.flatMap(facility => facility.ranch?.animals || []))
const snapshotReady = computed(() => Array.isArray(state.value?.facilities))
const pendingTiles = computed(() => [
  { label: '可收获', icon: 'i-carbon-wheat', tone: 'amber', value: snapshotReady.value ? ranchAnimals.value.filter(animal => animal.canHarvest).length + facilities.value.reduce((total, facility) => total + (facility.ranch?.shelves || []).filter((shelf: any) => shelf.canCollect).length, 0) : null },
  { label: '可生产', icon: 'i-carbon-flash', tone: 'green', value: snapshotReady.value ? ranchAnimals.value.filter(animal => animal.canProduce).length : null },
  { label: '可喂养', icon: 'i-carbon-lightning', tone: 'blue', value: snapshotReady.value ? ranchAnimals.value.filter(animal => animal.canFeed).length : null },
  { label: '待清理', icon: 'i-carbon-clean', tone: 'purple', value: snapshotReady.value ? facilities.value.reduce((total, facility) => total + (facility.ranch?.hazards || []).length, 0) : null },
])
const operationTiles = computed(() => [
  { label: '收获次数', icon: 'i-carbon-wheat', tone: 'amber', value: statistics.value.harvest },
  { label: '生产次数', icon: 'i-carbon-flash', tone: 'green', value: statistics.value.produce },
  { label: '喂养次数', icon: 'i-carbon-lightning', tone: 'blue', value: statistics.value.feed },
  { label: '清理次数', icon: 'i-carbon-clean', tone: 'purple', value: statistics.value.clean },
  { label: '帮忙次数', icon: 'i-carbon-clean', tone: 'purple', value: statistics.value.help },
  { label: '偷取次数', icon: 'i-carbon-shopping-bag', tone: 'orange', value: statistics.value.steal },
  { label: '出售次数', icon: 'i-carbon-shopping-cart', tone: 'cyan', value: statistics.value.sell },
  { label: '收益', icon: 'i-carbon-currency', tone: 'green', value: statistics.value.income },
  { label: '催生次数', icon: 'i-carbon-growth', tone: 'green', value: statistics.value.promote },
  { label: '捣乱次数', icon: 'i-carbon-fork', tone: 'red', value: statistics.value.disturb, title: '抚摸与放蚊子' },
])
const animalOutputStatus = computed(() => {
  void serverNow.value
  if (!snapshotReady.value) return '读取中'
  if (ranchAnimals.value.some(animal => animal.canProduce || animal.canHarvest)) return '有动物待处理'
  const next = ranchAnimals.value.map(animal => Number(animal.nextAtMs)).filter(time => time > serverNow.value).sort((a, b) => a - b)[0]
  return next ? formatDuration(remainingSeconds(next)) : '暂无安排'
})
const facilityUpgradeStatus = computed(() => {
  void serverNow.value
  if (!snapshotReady.value) return '读取中'
  const upgrades = facilities.value.filter(facility => facility.active && facility.upgradeState)
  if (!upgrades.length) return '暂无安排'
  const end = Math.min(...upgrades.map(facility => Number(facility.upgradeEndTime)))
  const seconds = remainingSeconds(end)
  return seconds ? `升级中 · ${formatDuration(seconds)}` : '可完成'
})
const filter = reactive({ module: '', event: '', level: '', keyword: '' })
const logBody = ref<HTMLElement | null>(null), follow = ref(true), clearing = ref(false)
const modules = [{ label: '全部模块', value: '' }, { label: '牧场', value: 'ranch' }, { label: '好友', value: 'friend' }]
const levels = [{ label: '全部级别', value: '' }, { label: '普通', value: 'info' }, { label: '警告 / 错误', value: 'warn' }]
const eventNames: Record<string, string> = {
  ranch_harvest: '收获', ranch_produce: '生产', ranch_feed: '喂养', ranch_clean: '清理', ranch_sell: '出售',
  ranch_steal: '好友产物偷取', ranch_stroke: '抚摸巨大动物', ranch_cleanFriend: '清理好友牧场',
  ranch_friendProduce: '催生好友动物', ranch_putMosquito: '向好友放蚊子',
  ranch_friend: '好友巡查', ranch_friend_leave: '离开好友', ranch_automation: '巡查', ranch_addGrass: '补草',
  ranch_buy: '购买', ranch_place: '放养', ranch_useCan: '补充罐头', ranch_upgrade: '设施升级',
  ranch_completeUpgrade: '完成升级', ranch_daily_share: '分享奖励', ranch_task_claim: '任务奖励',
  ranch_scene_restore: '恢复场景', ranch_statistics: '统计', 手动操作: '手动操作',
}
const eventOf = (log: any) => String(log.meta?.event || log.event || '')
const eventLabel = (log: any) => eventNames[eventOf(log)] || (/[a-z]/i.test(eventOf(log)) ? '牧场事件' : eventOf(log))
const isRanch = (log: any) => log.meta?.module === 'ranch' || log.module === 'ranch' || log.tag === '牧场'
const isFriend = (log: any) => ['ranch_steal', 'ranch_stroke', 'ranch_cleanFriend', 'ranch_friendProduce', 'ranch_putMosquito', 'ranch_friend', 'ranch_friend_leave'].includes(eventOf(log))
const isWarning = (log: any) => log.isWarn || log.meta?.result === 'error' || ['错误', '警告'].includes(log.tag)
function getFriendLogParts(log: any) {
  const message = String(log.msg || '')
  if (!isFriend(log))
    return { name: '', message }

  const metadataName = String(log.meta?.friendName || log.friendName || '').trim()
  if (metadataName)
    return { name: metadataName, message }

  const visitFailure = message.match(/^暂不能拜访\s+(.+?)\s*[：:]\s*(.*)$/)
  if (visitFailure)
    return { name: visitFailure[1], message: visitFailure[2] }

  if (['ranch_steal', 'ranch_stroke', 'ranch_cleanFriend', 'ranch_friendProduce', 'ranch_putMosquito'].includes(eventOf(log))) {
    const outcome = message.match(/^(.+?)\s*[：:]\s*(.+)$/)
    if (outcome)
      return { name: outcome[1], message: outcome[2] }
  }

  return { name: '', message }
}
const hiddenRanchNotices: Record<string, string> = {
  'gamepb.animalpb.RanchService.CleanAllRanch': '1045233',
  'gamepb.animalpb.AnimalService.StealProduce': '1044217',
  'gamepb.animalpb.AnimalService.TriggerProduce': '1045219',
}
function isHiddenRanchNotice(log: any) {
  const message = String(log.msg || '')
  const code = message.match(/\bcode=(\d+)\b/)?.[1]
  return Object.entries(hiddenRanchNotices).some(([method, expectedCode]) => code === expectedCode && message.includes(`${method} 错误:`))
}
const allRanchLogs = computed(() => logs.value.filter(log => isRanch(log) && !isHiddenRanchNotice(log) && (!log.accountId || String(log.accountId) === String(currentAccountId.value))))
const events = computed(() => [{ label: '全部事件', value: '' }, ...Array.from(new Set(allRanchLogs.value.map(eventOf))).filter(Boolean).map(value => ({ value, label: eventLabel({ event: value }) }))])
const ranchLogs = computed(() => allRanchLogs.value.filter(log => {
  if (filter.module && (isFriend(log) ? 'friend' : 'ranch') !== filter.module) return false
  if (filter.event && eventOf(log) !== filter.event) return false
  if (filter.level && Boolean(isWarning(log)) !== (filter.level === 'warn')) return false
  const text = `${log.msg || ''} ${eventLabel(log)}`.toLowerCase()
  return filter.keyword.trim().toLowerCase().split(/\s+/).every(word => text.includes(word))
}))
let active = true
async function fetchMonthCard() {
  const id = String(currentAccountId.value || '')
  const requestId = ++monthCardRequestId.value
  if (!id) {
    monthCardInfo.value = { hasCard: false, remainingDays: 0, totalDays: 0 }
    monthCardLoading.value = false
    return
  }

  const now = new Date()
  const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const loginSessionId = String(status.value?.loginSessionId || '')
  const cached = monthCardCache.value[id]
  if (cached?.dateKey === dateKey && cached.loginSessionId === loginSessionId && cached.info) {
    monthCardInfo.value = { ...cached.info }
    monthCardLoading.value = false
    return
  }
  if (!online.value || !loginSessionId) {
    monthCardInfo.value = { hasCard: false, remainingDays: 0, totalDays: 0 }
    monthCardLoading.value = true
    return
  }

  monthCardLoading.value = true
  let resolved = false
  try {
    const { data } = await api.get('/api/month-card', { headers: { 'x-account-id': id } })
    if (!active || requestId !== monthCardRequestId.value || id !== String(currentAccountId.value || '')) return
    if (data?.ok && data.data) {
      resolved = true
      monthCardInfo.value = {
        hasCard: data.data.hasCard === true,
        remainingDays: Math.max(0, Number(data.data.remainingDays) || 0),
        totalDays: Math.max(0, Number(data.data.totalDays) || 0),
      }
      monthCardCache.value = {
        ...monthCardCache.value,
        [id]: { dateKey, loginSessionId, info: { ...monthCardInfo.value } },
      }
    }
  }
  catch {
    // Keep the loading label until the current account can be checked again.
  }
  finally {
    if (requestId === monthCardRequestId.value) monthCardLoading.value = !resolved
  }
}
async function refreshLogs() {
  const id = String(currentAccountId.value || '')
  if (!active || !id || clearing.value) return
  await Promise.all([statusStore.fetchStatus(id), statusStore.fetchLogs(id, { module: 'ranch', mergeFiltered: true })])
}
async function clearLogs() {
  const id = String(currentAccountId.value || '')
  if (!id || clearing.value) return
  clearing.value = true
  try {
    const { data } = await api.delete('/api/logs', { headers: { 'x-account-id': id }, params: { module: 'ranch' } })
    if (!data.ok) throw new Error(data.error || '清空失败')
    if (active && id === String(currentAccountId.value)) {
      statusStore.replaceLogs(logs.value.filter(log => !isRanch(log)))
      toast.success('当前账号的牧场日志已清空')
    }
  }
  catch (error: any) { if (active && id === String(currentAccountId.value)) toast.error(error.response?.data?.error || error.message) }
  finally { clearing.value = false }
}
watch([currentAccountId, () => currentAccount.value?.running, online, () => status.value?.loginSessionId], () => {
  Object.assign(filter, { module: '', event: '', level: '', keyword: '' })
  follow.value = true
  if (currentAccountId.value) {
    const accountId = String(currentAccountId.value)
    statusStore.setRealtimeLogsEnabled(true)
    statusStore.connectRealtime(accountId)
    void refreshLogs().finally(() => {
      if (accountId === String(currentAccountId.value || '')) scrollToLatestLogs()
    })
  }
  void fetchMonthCard()
  scrollToLatestLogs()
}, { immediate: true })
useIntervalFn(() => { if (!realtimeConnected.value) void refreshLogs() }, 10000)
function scrollToLatestLogs() {
  void nextTick(() => requestAnimationFrame(() => {
    if (follow.value && logBody.value) logBody.value.scrollTop = logBody.value.scrollHeight
  }))
}
function bindLogBody(element: unknown) {
  const target = element instanceof HTMLElement ? element : null
  logBody.value = target
  if (target) scrollToLatestLogs()
}
watch([ranchLogs, state], scrollToLatestLogs)
onMounted(scrollToLatestLogs)
onActivated(() => {
  follow.value = true
  scrollToLatestLogs()
})
function onScroll() { const el = logBody.value; if (el) follow.value = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }
onBeforeUnmount(() => { active = false })
</script>

<template>
  <div class="ranch-page ranch-overview ui-page">
    <RanchGate :has-overview-preview="preview" @retry="refresh">
      <p v-if="preview" class="overview-cache-note" role="status">显示{{ lastRead }}读取的牧场数据{{ ranch.loading ? '，正在更新…' : '' }}</p>
      <div class="overview-top">
        <section class="card overview-card account-card">
          <div class="account-head">
            <span class="account-label"><span class="account-icon"><i class="i-carbon-user-avatar" /></span><span>账号</span></span>
            <span class="month-card-badge" :class="{ active: monthCardInfo.hasCard, loading: monthCardLoading }" :title="monthCardLabel"><i class="i-carbon-calendar" />{{ monthCardLabel }}</span>
            <span class="level-badge">牧场 Lv.{{ state.level }}</span>
          </div>
          <div class="account-identity-row">
            <strong class="account-name">{{ name }}</strong>
            <button class="guestbook-entry" type="button" aria-label="留言板" @click="showGuestbookModal = true">
              <span>留言板</span>
            </button>
          </div>
          <div class="exp-wrap">
            <div class="exp-caption"><span class="blue"><i class="i-carbon-flash-filled" /> EXP</span><span>{{ formatCount(state.currentExp) }} / {{ state.neededExp ? formatCount(state.neededExp) : '已满级' }}</span></div>
            <div class="progress-track"><i :style="{ width: `${expPercent}%` }" /></div>
            <div class="exp-caption exp-note"><span>牧场经验</span><span>{{ state.neededExp ? `距下一级还差 ${formatCount(Math.max(0, state.neededExp - state.currentExp))}` : '已达到最高等级' }}</span></div>
          </div>
        </section>
        <section class="card overview-card asset-card">
          <div class="assets-grid"><div v-for="item in assets" :key="item.id" class="asset" :class="item.tone"><span><img :src="item.image" :alt="item.name">{{ item.name }}</span><strong>{{ displayCount(currency(item.id)?.count) }}</strong></div></div>
          <div class="asset-footer"><span class="connection-state" :class="{ offline: !online }"><i />{{ online ? '在线' : '离线' }}</span><span class="server-time"><i class="i-carbon-time" />{{ clockText }}</span></div>
        </section>
        <section class="card overview-card stock-card">
          <div class="stock-overview-grid">
            <section class="stock-overview-group">
              <h4><span class="stock-heading-icon"><i class="i-carbon-chemistry" /></span><span>罐头容器</span></h4>
              <div class="stock-grid"><div v-for="(bucket, index) in BUCKETS" :key="bucket.id"><span><img class="stock-item-icon" :src="bucket.image" alt="">{{ index ? '有机' : '普通' }}</span><strong>{{ bucketHours(bucket.id) }}</strong></div></div>
            </section>
            <section class="stock-overview-group">
              <h4><span class="stock-heading-icon"><i class="i-carbon-box" /></span><span>牧场库存</span></h4>
              <div class="stock-grid"><div><span><img class="stock-item-icon" :src="RANCH_IMAGE(7001)" alt="">牧草</span><strong>{{ displayCount(state.grass) }}</strong></div><div><span><img class="stock-item-icon" :src="currency(7002)?.image || RANCH_IMAGE(7002)" alt="">便便</span><strong>{{ displayCount(currency(7002)?.count) }}</strong></div></div>
            </section>
          </div>
        </section>
      </div>
      <div class="overview-main">
        <section class="card overview-card log-card">
          <header class="log-toolbar">
            <h3><i class="i-carbon-document" />运行日志</h3>
            <div class="log-filters">
              <BaseSelect v-model="filter.module" class="filt" :options="modules" aria-label="日志模块" />
              <BaseSelect v-model="filter.event" class="filt" :options="events" aria-label="日志事件" />
              <BaseSelect v-model="filter.level" class="filt" :options="levels" aria-label="日志级别" />
              <BaseInput v-model="filter.keyword" class="filt-kw" placeholder="关键词..." aria-label="搜索牧场日志" @keydown.enter="refreshLogs" />
              <BaseButton class="log-icon-btn" size="sm" title="搜索日志" aria-label="搜索日志" @click="refreshLogs"><i class="i-carbon-search" /></BaseButton>
              <BaseButton class="log-icon-btn clear-btn" size="sm" variant="ghost" :loading="clearing" title="清空当前账号的牧场日志" aria-label="清空牧场日志" @click="clearLogs"><i class="i-carbon-trash-can" /></BaseButton>
            </div>
          </header>
          <div :ref="bindLogBody" class="ranch-log-body" @scroll="onScroll">
            <div v-if="!ranchLogs.length" class="log-empty">{{ allRanchLogs.length ? '没有符合条件的日志' : '暂无牧场日志' }}</div>
            <div v-for="(log, index) in ranchLogs" :key="log.id || `${log.ts}:${index}`" class="ranch-log-line">
              <span class="log-line-prefix">
                <time class="log-time">{{ String(log.time || '').split(' ').pop() }}</time>
                <span class="log-label" :class="{ warn: isWarning(log) }">{{ isWarning(log) ? '提醒' : isFriend(log) ? '好友' : '牧场' }}</span>
                <span v-if="eventOf(log)" class="log-event">{{ eventLabel(log) }}</span>
              </span>
              <span class="log-message"><span v-if="getFriendLogParts(log).name">{{ getFriendLogParts(log).name }}：</span>{{ getFriendLogParts(log).message }}</span>
            </div>
          </div>
        </section>
        <aside class="overview-right">
          <section class="card overview-card ranch-status-card">
            <h3><img src="/dashboard-icons/countdown.png" alt="" class="heading-image">牧场状态</h3>
            <div class="timer-row"><span><i class="i-carbon-wheat amber" />动物产出</span><strong>{{ animalOutputStatus }}</strong></div>
            <div class="timer-row"><span><i class="i-carbon-building blue" />设施升级</span><strong>{{ facilityUpgradeStatus }}</strong></div>
            <div class="timer-row"><span><i class="i-carbon-radio green" />牧场连接</span><strong>{{ online ? '在线' : '离线' }}</strong></div>
          </section>
          <section class="card overview-card today-card">
            <h3><i class="i-carbon-chart-column" />今日统计</h3>
            <h4 class="stats-subheading">当前待处理</h4>
            <div class="stats-grid stats-grid--pending">
              <div v-for="tile in pendingTiles" :key="tile.label" :title="tile.label"><i :class="[tile.icon, tile.tone]" /><span>{{ tile.label }}</span><strong>{{ tile.value === null ? '—' : formatCount(tile.value) }}</strong></div>
            </div>
            <div class="stats-divider" />
            <h4 class="stats-subheading">今日牧场操作</h4>
            <div class="stats-grid stats-grid--operations">
              <div v-for="tile in operationTiles" :key="tile.label" :title="tile.title || tile.label"><i :class="[tile.icon, tile.tone]" /><span>{{ tile.label }}</span><strong>{{ displayCount(tile.value) }}</strong></div>
            </div>
          </section>
        </aside>
      </div>
    </RanchGate>
    <Guestbook v-if="showGuestbookModal" embedded @close="showGuestbookModal = false" />
  </div>
</template>

<style scoped>
.overview-cache-note { margin:0; color:var(--c-text-muted); font-size:12px; }
.ranch-overview { display:flex; width:100%; min-width:0; box-sizing:border-box; flex-direction:column; gap:12px; height:100%; min-height:0; font-size:13px; }
.overview-top { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; flex-shrink:0; }
.overview-card { min-width:0; padding:10px; color:var(--c-text); border:1px solid color-mix(in srgb,var(--c-border) 72%,transparent); border-radius:8px; background:var(--c-surface); box-shadow:var(--shadow); }
.overview-top>.overview-card { min-height:164px; }
.overview-card h3 { display:flex; align-items:center; gap:7px; margin:0 0 8px; font-size:15px; font-weight:700; }
.overview-card h3>i { flex-shrink:0; font-size:18px; }
.gold,.amber { color:#e58a00; } .green { color:#00ad73; } .blue { color:var(--c-accent); } .cyan { color:#0bb4cb; } .purple { color:#b86af5; } .orange { color:#f97316; } .red { color:#ef4444; }
.account-card,.asset-card { display:flex; flex-direction:column; }
.account-head { display:flex; min-width:0; align-items:center; gap:8px; }
.account-label { display:inline-flex; align-items:center; gap:7px; color:var(--c-text-dim); font-size:14px; font-weight:500; white-space:nowrap; }
.account-icon { display:grid; width:28px; height:28px; flex:0 0 28px; place-items:center; color:#3b82f6; border-radius:7px; background:#dbeafe; }
.account-icon i { width:16px; height:16px; }
.month-card-badge { display:inline-flex; min-width:0; margin-left:auto; align-items:center; justify-content:center; gap:5px; padding:5px 9px; overflow:hidden; color:#64748b; border-radius:6px; background:#f1f5f9; font-size:12px; line-height:1; text-overflow:ellipsis; white-space:nowrap; }
.month-card-badge i { width:14px; height:14px; flex:0 0 14px; }
.month-card-badge.active { color:#b45309; background:#fef3c7; }
.month-card-badge.loading { color:#64748b; background:#f1f5f9; }
.level-badge { flex:0 0 auto; background:#dbeafe; color:#347ff0; padding:4px 9px; border-radius:5px; font-size:14px; font-weight:700; line-height:1; }
.account-identity-row { display:flex; min-width:0; align-items:center; gap:8px; margin-top:8px; }
.account-name { min-width:0; flex:1; margin:0; font-size:16px; font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.guestbook-entry { display:inline-flex; min-height:28px; flex:0 0 auto; align-items:center; gap:5px; padding:2px 10px; color:var(--c-accent); border:0; border-radius:999px; background:color-mix(in srgb,var(--c-accent) 10%,var(--c-surface)); font:inherit; font-size:13px; font-weight:650; line-height:1; white-space:nowrap; cursor:pointer; }
.guestbook-entry:hover { background:color-mix(in srgb,var(--c-accent) 16%,var(--c-surface)); }
.exp-wrap { margin-top:auto; padding-top:18px; }
.exp-caption { display:flex; justify-content:space-between; align-items:center; font-size:11px; color:var(--c-text-dim); gap:12px; margin-bottom:7px; }
.exp-caption>span:first-child { display:inline-flex; align-items:center; gap:3px; }
.exp-caption .blue i { color:#60a5fa; }
.progress-track { height:6px; overflow:hidden; background:var(--c-bg); border-radius:3px; }
.progress-track i { display:block; height:100%; background:#3b82f6; border-radius:3px; }
.exp-note { margin:7px 0 0; }
.exp-note span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.exp-note span:last-child { text-align:right; }
.assets-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px 16px; }
.asset { min-width:0; }
.asset>span { display:flex; align-items:center; gap:5px; margin-bottom:2px; color:#94a3b8; font-size:11px; }
.asset>span img { width:16px; height:16px; flex:0 0 16px; object-fit:contain; }
.asset strong { display:block; font-size:20px; font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.asset.gold strong { color:#d97706; } .asset.green strong { color:#059669; } .asset.pine strong { color:#d8b65a; }
.asset-footer { display:flex; align-items:center; justify-content:space-between; gap:16px; margin-top:auto; padding-top:12px; border-top:1px solid color-mix(in srgb,var(--c-border) 58%,transparent); font-size:12px; color:var(--c-text-dim); }
.asset-footer>span { display:inline-flex; align-items:center; gap:7px; white-space:nowrap; }
.connection-state { color:#16a34a; font-weight:600; } .connection-state.offline { color:#ef4444; } .connection-state>i { width:9px; height:9px; flex:0 0 9px; border-radius:50%; background:currentColor; }
.server-time i { width:15px; height:15px; color:#c084fc; }
.stock-overview-grid { display:grid; grid-template-columns:minmax(0,1fr); gap:8px; padding:4px 2px 0; }
.stock-overview-group { min-width:0; }
.stock-overview-group + .stock-overview-group { padding-top:8px; border-top:1px solid color-mix(in srgb,var(--c-border) 58%,transparent); }
.stock-card h4 { display:flex; align-items:center; gap:4px; color:var(--c-text-dim); font-weight:500; font-size:11px; margin:0 0 5px; }
.stock-heading-icon { display:grid; width:16px; height:16px; flex:0 0 16px; place-items:center; color:var(--c-text-dim); }
.stock-heading-icon i { width:12px; height:12px; }
.stock-card i { flex-shrink:0; color:var(--c-text-dim); font-size:12px; }
.stock-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px 8px; }
.stock-grid span { display:flex; align-items:center; gap:3px; color:var(--c-text-dim); font-size:11px; line-height:14px; }
.stock-item-icon { width:13px; height:13px; flex:0 0 13px; object-fit:contain; }
.stock-grid strong { display:block; font-size:14px; line-height:16px; margin-top:0; overflow-wrap:anywhere; }
.overview-main { display:grid; min-width:0; grid-template-columns:minmax(0,3fr) minmax(300px,1.02fr); align-items:start; gap:12px; flex:1; min-height:0; }
.log-card { display:flex; flex-direction:column; height:100%; min-height:0; overflow:hidden; }
.log-toolbar { display:flex; align-items:center; justify-content:space-between; min-height:32px; gap:8px; flex-wrap:wrap; margin-bottom:8px; }
.log-toolbar h3 { flex:0 0 auto; gap:9px; margin:0; white-space:nowrap; }
.log-toolbar h3>i { width:18px; height:18px; }
.log-filters { display:flex; align-items:center; justify-content:flex-end; gap:6px; flex:0 1 auto; flex-wrap:wrap; min-width:0; margin-left:auto; }
.filt,.filt-kw { width:128px; }
.filt :deep(.select-trigger),.filt-kw :deep(.field-input) { height:32px; min-height:32px; padding:1px 11px; line-height:30px; border-radius:8px; }
.log-icon-btn { width:40px; height:34px; flex:0 0 40px; padding:0; }
.log-icon-btn i { width:16px; height:16px; }
.clear-btn { color:#64748b; background:#f8fafc; }
.ranch-log-body { flex:1; min-width:0; min-height:0; overflow-y:auto; overscroll-behavior:contain; scrollbar-gutter:stable; padding:12px; border-radius:8px; background:color-mix(in srgb,var(--c-bg) 88%,var(--c-surface)); font-family:monospace; font-size:13px; line-height:1.9; }
.ranch-log-line { display:block; }
.log-line-prefix { display:inline-flex; align-items:baseline; gap:8px; margin-right:8px; white-space:nowrap; }
.log-time { color:#94a3b8; white-space:nowrap; }
.log-label { color:#16a34a; background:#dcfce7; padding:1px 6px; border-radius:4px; font-size:12px; font-weight:700; }
.log-label.warn { color:#d97706; background:#fef3c7; }
.log-event { color:#93c5fd; font-size:13px; }
.log-message { color:var(--c-text); font-size:14px; overflow-wrap:anywhere; }
.log-empty { display:grid; place-items:center; height:100%; min-height:100px; text-align:center; color:var(--c-text-dim); font-size:14px; }
.overview-right { display:grid; min-width:0; align-content:start; grid-template-rows:repeat(2,auto); gap:16px; }
.countdown-card { min-height:154px; padding:14px 16px; }
.countdown-card h3 { margin-bottom:10px; }
.heading-image { width:28px; height:28px; flex:0 0 28px; object-fit:contain; }
.today-card { min-height:128px; padding:14px; }
.timer-row { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 0; }
.timer-row>span { display:flex; align-items:center; gap:8px; color:var(--c-text); font-size:14px; }
.timer-row>span>i { width:20px; height:20px; flex:0 0 20px; }
.timer-row strong { color:var(--c-text); font-family:monospace; font-size:15px; font-weight:700; font-variant-numeric:tabular-nums; }
.stats-subheading { margin:10px 0 4px; color:var(--c-text-dim); font-size:12px; font-weight:600; }
.stats-divider { height:1px; margin:10px 0; background:color-mix(in srgb,var(--c-border) 72%,transparent); }
.stats-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
.stats-grid>div { display:flex; align-items:center; gap:7px; min-width:0; padding:8px 10px; background:color-mix(in srgb,var(--c-bg) 90%,var(--c-surface)); border-radius:8px; }
.stats-grid i { width:21px; height:21px; flex:0 0 21px; }
.stats-grid span { flex:1; overflow:hidden; color:var(--c-text-dim); font-size:13px; text-overflow:ellipsis; white-space:nowrap; }
.stats-grid strong { font-size:15px; overflow-wrap:anywhere; }
.dark .account-icon,.dark .level-badge { color:#9ec2ff; background:rgba(59,130,246,.18); }
.dark .stock-heading-icon { color:#6ee7b7; background:rgba(16,185,129,.16); }
.dark .stock-heading-icon i { color:inherit; }
.dark .log-label { color:#86efac; background:rgba(34,197,94,.17); }
.dark .log-label.warn { color:#f7c66a; background:rgba(245,158,11,.17); }
.dark .log-message { color:var(--c-text-soft); }
@media(max-width:1280px) {
  .overview-main { grid-template-columns:minmax(0,2fr) minmax(300px,1fr); }
  .log-card { padding:14px; }
  .log-toolbar { gap:6px; }
  .log-toolbar h3 { gap:6px; font-size:16px; }
  .log-toolbar h3>i { width:16px; height:16px; }
  .log-filters { gap:5px; }
  .filt { width:72px; }
  .filt-kw { width:78px; }
  .filt :deep(.select-trigger) { padding-right:7px; padding-left:7px; font-size:12px; }
  .filt-kw :deep(.field-input) { padding-right:8px; padding-left:8px; font-size:12px; }
  .log-icon-btn { width:32px; flex-basis:32px; }
}
@media(max-width:1050px) { .overview-top { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:960px) {
  .ranch-overview { height:auto; }
  .overview-top,.overview-main { grid-template-columns:minmax(0,1fr); }
  .log-card { height:480px; }
}
@media(max-width:560px) {
  .overview-top>.overview-card { min-height:152px; }
  .countdown-card { min-height:0; padding:12px; }
  .countdown-card .timer-row { padding:7px 0; }
  .account-head { gap:6px; }
  .account-identity-row { gap:6px; }
  .account-name { font-size:15px; }
  .guestbook-entry { min-height:26px; padding:2px 8px; font-size:12px; }
  .account-label { gap:5px; font-size:12px; }
  .account-icon { width:24px; height:24px; flex-basis:24px; }
  .month-card-badge { gap:3px; padding:4px 6px; font-size:10px; }
  .month-card-badge i { width:12px; height:12px; flex-basis:12px; }
  .level-badge { padding:4px 6px; font-size:11px; }
  .stock-overview-grid { gap:8px; }
  .stock-grid { gap:6px; }
  .log-card { height:480px; padding:12px; }
  .log-toolbar { min-height:0; display:grid; grid-template-columns:58px minmax(0,1fr); align-items:stretch; gap:9px; }
  .log-toolbar h3 { align-self:start; font-size:15px; line-height:1.25; white-space:normal; }
  .log-filters { display:grid; width:100%; grid-column:2; grid-template-columns:repeat(6,minmax(0,1fr)); gap:7px; }
  .filt,.filt-kw { width:auto; min-width:0; }
  .filt { grid-column:span 2; position:relative; }
  .filt:focus-within { z-index:10; }
  .filt-kw { grid-column:span 4; }
  .log-icon-btn { width:100%; min-width:0; height:34px; flex-basis:auto; }
  .stats-grid { gap:8px; }
  .stats-grid>div { gap:6px; padding:9px 10px; }
}
</style>
