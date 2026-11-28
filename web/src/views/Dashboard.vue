<script setup lang="ts">
import { useIntervalFn, useStorage } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import Guestbook from '@/views/Guestbook.vue'
import { useAccountStore } from '@/stores/account'
import { useBagStore } from '@/stores/bag'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { CURRENCY_ICONS } from '@/utils/currency-icons'

const statusStore = useStatusStore()
const accountStore = useAccountStore()
const bagStore = useBagStore()
const toastStore = useToastStore()
const router = useRouter()
const { status, logs: statusLogs, realtimeConnected } = storeToRefs(statusStore)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { dashboardItems, allItems } = storeToRefs(bagStore)
const logContainer = ref<HTMLElement | null>(null)
const autoScroll = ref(true)
const lastBagFetchAt = ref(0)
const clearingLogs = ref(false)
const monthCardLoading = ref(false)
const monthCardRequestId = ref(0)
const monthCardInfo = ref({ hasCard: false, remainingDays: 0, totalDays: 0 })
let pageActive = true
let dashboardReady = false
onBeforeUnmount(() => {
  pageActive = false
})
type MonthCardCacheEntry = {
  dateKey: string
  loginSessionId: string
  info: { hasCard: boolean, remainingDays: number, totalDays: number }
}
const monthCardCache = useStorage<Record<string, MonthCardCacheEntry>>('month_card_overview_cache', {})
const showGuestbookModal = ref(false)
const isStatusConnected = computed(() => status.value?.connection?.connected === true)
const loginCodeExpired = computed(() => Number(status.value?.wsError?.code) === 400)
const loginCodeExpiredPlatform = computed(() => String(currentAccount.value?.platform || 'qq').toLowerCase() === 'wx' ? '微信' : 'QQ')
const HIDDEN_RUNTIME_LOG_EVENTS = new Set(['动态更新护主犬缓存', 'connection_traffic_sample'])
const HIDDEN_RUNTIME_LOG_MESSAGES = new Set([
  'protobuf 定义加载完成',
  '正在连接服务器...',
  '用户设置已同步',
  '收到推送 vipinfoupdatedntf，重置检查',
  'svip每日免费礼包：当前账号无会员资格，跳过',
  '当前非qq会员，无可领取礼包',
  '化肥自动购买检测定时器已停止',
])
const HIDDEN_RUNTIME_LOG_PREFIXES = [
  '正在加载 protobuf 定义...',
  'node.js 环境不提供小游戏函数完整性列表',
  '新版 tsdk 初始化成功:',
  'tsdk 初始化凭据已就绪:',
  '已同步账号昵称:',
  '当前为 qq 环境，跳过邀请码处理',
  '触发下线提醒: 账号=',
]
const HIDDEN_RUNTIME_LOG_SUFFIXES = [' 被踢下线，已自动停止账号']

function isHiddenRuntimeLog(log: any) {
  const event = String(log?.meta?.event || log?.event || '')
  const message = String(log?.msg || '').toLowerCase()
  return HIDDEN_RUNTIME_LOG_EVENTS.has(event)
    || HIDDEN_RUNTIME_LOG_MESSAGES.has(message)
    || HIDDEN_RUNTIME_LOG_PREFIXES.some(prefix => message.startsWith(prefix))
    || HIDDEN_RUNTIME_LOG_SUFFIXES.some(suffix => message.endsWith(suffix))
}

function openGuestbook() {
  showGuestbookModal.value = true
}

function logTimestamp(log: any) {
  const ts = Number(log?.ts)
  if (Number.isFinite(ts) && ts > 0)
    return ts
  const parsed = Date.parse(String(log?.time || ''))
  return Number.isFinite(parsed) ? parsed : 0
}

const allLogs = computed(() => {
  const sLogs = (statusLogs.value || []).filter((log: any) => log?.meta?.module !== 'ranch' && log?.module !== 'ranch' && log?.tag !== '牧场' && !isHiddenRuntimeLog(log))
  return sLogs
    .sort((a: any, b: any) => logTimestamp(a) - logTimestamp(b))
    .slice(-100)
})

const filter = reactive({ module: '', event: '', keyword: '', isWarn: '' })
const hasActiveLogFilter = computed(() => !!(filter.module || filter.event || filter.keyword || filter.isWarn))

const modules = [{ label: '请选择', value: '' }, { label: '农场', value: 'farm' }, { label: '好友', value: 'friend' }, { label: '仓库', value: 'warehouse' }, { label: '任务', value: 'task' }, { label: '系统', value: 'system' }]
const events = [{ label: '请选择', value: '' }, { label: '农场巡查', value: 'farm_cycle' }, { label: '收获作物', value: 'harvest_crop' }, { label: '清理枯株', value: 'remove_plant' }, { label: '种植种子', value: 'plant_seed' }, { label: '施加化肥', value: 'fertilize' }, { label: '好友巡查', value: 'friend_cycle' }, { label: '出售成功', value: 'sell_success' }, { label: '获取任务', value: 'task_scan' }, { label: '完成任务', value: 'task_claim' }, { label: '免费礼包', value: 'mall_free_gifts' }, { label: '分享奖励', value: 'daily_share' }, { label: '邮箱领取', value: 'email_rewards' }]
const logs = [{ label: '请选择', value: '' }, { label: '普通', value: 'info' }, { label: '警告', value: 'warn' }]

const eventLabelMap: Record<string, string> = Object.fromEntries(events.filter(e => e.value).map(e => [e.value, e.label]))
Object.assign(eventLabelMap, {
  activity_shop_buy: '商城购买',
  autumn_happy_auto: '快乐不独享自动管理',
  check_fertilizer: '化肥检查',
  check_fertilizer_normal: '普通化肥检查',
  check_fertilizer_organic: '有机化肥检查',
  connection_summary: '连接状态摘要',
  connection_terminal: '连接已断开',
  connection_traffic_sample: '连接流量采样',
  fertilizer_auto_buy: '自动购买化肥',
  gateway_backoff: '网关请求退避',
  gateway_recovered: '网关连接恢复',
  interact_records: '好友互动记录',
  kickout: '账号下线',
  login_failed: '登录失败',
  login_success: '登录成功',
  milk_tea_auto: '奶茶自动管理',
  pet_diary_auto: '宠物日记自动操作',
  season_activity_write: '赛季活动操作',
  season_reward_auto_claim: '赛季奖励自动领取',
  season_reward_claim: '赛季奖励领取',
  solar_calendar_auto: '节令日历自动管理',
  solar_calendar_auto_claim: '节令奖励自动领取',
  solar_calendar_v2: '节令日历',
  solar_term_auto_claim: '节气奖励自动领取',
  solar_term_claim: '节气奖励领取',
  stargazing_reward_auto_claim: '观星礼录自动领取',
  stargazing_reward_claim: '观星礼录奖励领取',
  tsdk_host_limitation: 'TSDK兼容性提示',
  zongxiang_cheer: '粽香大比拼助威',
  zongxiang_claim: '粽香大比拼领取奖励',
  zongxiang_select_camp: '粽香大比拼选择阵营',
  zongxiang_write: '粽香大比拼提交',
})
function getEventLabel(event: string) {
  const value = String(event || '')
  if (eventLabelMap[value]) return eventLabelMap[value]
  if (value.startsWith('pet_diary_auto_')) return '宠物日记自动操作'
  return /[A-Za-z]/.test(value) ? '系统事件' : value
}

const displayName = computed(() => {
  const acc = accountStore.currentAccount
  const gameName = status.value?.status?.name
  if (gameName && gameName !== '未登录') return gameName
  if (!status.value?.connection?.connected) return acc ? (acc.nick || acc.name || '未登录') : '未登录'
  if (acc) return acc.nick || acc.name || '未命名'
  return '未命名'
})

const accountDisplayLabel = computed(() => {
  const name = String(displayName.value || '未选择账号')
  return `${name}（${name}）`
})

const monthCardLabel = computed(() => {
  if (!isStatusConnected.value)
    return '未登录'
  if (monthCardLoading.value)
    return '月卡检测中'
  if (monthCardInfo.value.hasCard)
    return `月卡还有 ${monthCardInfo.value.remainingDays} 天到期`
  return '未开通游戏月卡'
})

function getMonthCardDateKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function getMonthCardSessionId() {
  return String(status.value?.loginSessionId || '')
}

function applyMonthCardCache(accountId: string) {
  const cached = monthCardCache.value[accountId]
  if (!cached?.info)
    return false
  monthCardInfo.value = { ...cached.info }
  monthCardLoading.value = false
  return true
}

async function fetchMonthCard() {
  const accountId = String(currentAccountId.value || '')
  const requestId = ++monthCardRequestId.value
  if (!accountId) {
    monthCardInfo.value = { hasCard: false, remainingDays: 0, totalDays: 0 }
    monthCardLoading.value = false
    return
  }

  const dateKey = getMonthCardDateKey()
  const loginSessionId = getMonthCardSessionId()
  const cached = monthCardCache.value[accountId]
  if (cached?.dateKey === dateKey && cached.loginSessionId === loginSessionId) {
    applyMonthCardCache(accountId)
    return
  }

  if (!status.value?.connection?.connected || !loginSessionId) {
    // 账号未启动时保持检测中，等登录成功后再按缓存策略请求一次。
    monthCardInfo.value = { hasCard: false, remainingDays: 0, totalDays: 0 }
    monthCardLoading.value = true
    return
  }

  monthCardLoading.value = true
  let resolved = false
  try {
    const { data } = await api.get('/api/month-card', { headers: { 'x-account-id': accountId } })
    if (requestId !== monthCardRequestId.value || accountId !== String(currentAccountId.value || ''))
      return
    if (data?.ok && data.data) {
      resolved = true
      monthCardInfo.value = {
        hasCard: data.data.hasCard === true,
        remainingDays: Math.max(0, Number(data.data.remainingDays) || 0),
        totalDays: Math.max(0, Number(data.data.totalDays) || 0),
      }
      monthCardCache.value = {
        ...monthCardCache.value,
        [accountId]: {
          dateKey,
          loginSessionId,
          info: { ...monthCardInfo.value },
        },
      }
    }
  }
  catch {
    // 账号未启动或请求失败时保持“检测中”，连接后会自动补查一次。
  }
  finally {
    if (requestId === monthCardRequestId.value)
      monthCardLoading.value = !resolved
  }
}

const expRate = computed(() => {
  const gain = status.value?.sessionExpGained || 0
  const uptime = status.value?.uptime || 0
  if (!uptime) return '0/时'
  return `${Math.floor(gain / (uptime / 3600))}/时`
})

const timeToLevel = computed(() => {
  const gain = status.value?.sessionExpGained || 0
  const uptime = status.value?.uptime || 0
  const c = status.value?.levelProgress?.current || 0
  const n = status.value?.levelProgress?.needed || 0
  if (!n || !uptime || gain <= 0) return ''
  const rate = gain / (uptime / 3600)
  if (rate <= 0) return ''
  const mins = (n - c) / (rate / 60)
  return mins < 60 ? `约 ${Math.ceil(mins)} 分钟后升级` : `约 ${(mins / 60).toFixed(1)} 小时后升级`
})

const fertilizerNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1011))
const fertilizerOrganic = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1012))
const collectionNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3001))
const collectionRare = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3002))
const milkTeaTicketBalance = computed(() => allItems.value.find((i: any) => Number(i.id) === 1041)?.count || 0)
function formatBucketTime(item: any) { if (!item) return '0h'; return (Number(item.count || 0) / 3600).toFixed(1) + 'h' }

function getExpPercent(p: any) { if (!p?.needed) return 0; return Math.min(100, Math.max(0, (p.current / p.needed) * 100)) }

const nextFarmCheck = ref('--:--:--')
const nextHelpCheck = ref('--:--:--')
const nextStealCheck = ref('--:--:--')
const runtimeClockTick = ref(Date.now())
const uptimeSyncedAt = ref(Date.now())
let farmDeadlineMs = 0
let helpDeadlineMs = 0
let stealDeadlineMs = 0

const onlineDurationText = computed(() => {
  if (!isStatusConnected.value)
    return '00:00:00'
  const syncedUptime = Math.max(0, Number(status.value?.uptime) || 0)
  const elapsed = isStatusConnected.value
    ? Math.max(0, Math.floor((runtimeClockTick.value - uptimeSyncedAt.value) / 1000))
    : 0
  return formatDuration(syncedUptime + elapsed)
})

function updateCountdowns() {
  if (!status.value?.connection?.connected) { nextFarmCheck.value = '未登录'; nextHelpCheck.value = '未登录'; nextStealCheck.value = '未登录'; return }
  const remain = (deadlineMs: number) => Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000))
  const farmRemain = remain(farmDeadlineMs)
  const helpRemain = remain(helpDeadlineMs)
  const stealRemain = remain(stealDeadlineMs)
  nextFarmCheck.value = farmRemain > 0 ? formatDuration(farmRemain) : '巡查中...'
  nextHelpCheck.value = helpRemain > 0 ? formatDuration(helpRemain) : '巡查中...'
  nextStealCheck.value = stealRemain > 0 ? formatDuration(stealRemain) : '巡查中...'
}

function syncCountdownDeadline(currentDeadlineMs: number, serverRemainSec: unknown) {
  const nextRemain = Math.max(0, Number(serverRemainSec) || 0)
  if (!currentDeadlineMs)
    return Date.now() + nextRemain * 1000
  const localRemain = Math.max(0, Math.ceil((currentDeadlineMs - Date.now()) / 1000))
  // Normal status refreshes are expected to be a few seconds apart. Only
  // resync for a real schedule change, not for ordinary polling jitter.
  return Math.abs(localRemain - nextRemain) > 3
    ? Date.now() + nextRemain * 1000
    : currentDeadlineMs
}

watch(() => [
  status.value?.connection?.connected,
  status.value?.nextChecks?.farmRemainSec,
  status.value?.nextChecks?.helpRemainSec,
  status.value?.nextChecks?.stealRemainSec,
], ([connected, farmRemain, helpRemain, stealRemain]) => {
  if (!connected) {
    farmDeadlineMs = 0
    helpDeadlineMs = 0
    stealDeadlineMs = 0
    updateCountdowns()
    return
  }
  farmDeadlineMs = syncCountdownDeadline(farmDeadlineMs, farmRemain)
  helpDeadlineMs = syncCountdownDeadline(helpDeadlineMs, helpRemain)
  stealDeadlineMs = syncCountdownDeadline(stealDeadlineMs, stealRemain)
  updateCountdowns()
}, { immediate: true })

watch(() => [status.value?.uptime, status.value?.connection?.connected], () => {
  uptimeSyncedAt.value = Date.now()
  runtimeClockTick.value = uptimeSyncedAt.value
}, { immediate: true })

function formatDuration(s: number) {
  if (s <= 0) return '00:00:00'
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  const p = (n: number) => String(n).padStart(2, '0')
  return d > 0 ? `${d}d ${p(h)}:${p(m)}:${p(sec)}` : `${p(h)}:${p(m)}:${p(sec)}`
}

function formatLogTime(log: any) {
  const ts = Number(log?.ts)
  if (Number.isFinite(ts) && ts > 0) {
    const date = new Date(ts + 8 * 60 * 60 * 1000)
    return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}:${String(date.getUTCSeconds()).padStart(2, '0')}`
  }
  const time = String(log?.time || '')
  const parts = time.split(' ')
  return parts.length > 1 ? parts[1] : time
}
function logTagClass(tag: string) { return tag === '错误' ? 'err' : tag === '警告' ? 'warn' : tag === '系统' ? 'sys' : 'ok' }

const DASHBOARD_ICON_BASE = '/dashboard-icons'
const OP_META: Record<string, { label: string, icon: string }> = {
  harvest: { label: '收获', icon: `${DASHBOARD_ICON_BASE}/harvest.png` },
  fertilize: { label: '施肥', icon: `${DASHBOARD_ICON_BASE}/fertilize.png` },
  plant: { label: '种植', icon: `${DASHBOARD_ICON_BASE}/plant.png` },
  steal: { label: '偷菜', icon: `${DASHBOARD_ICON_BASE}/steal.png` },
  helpWater: { label: '务农', icon: `${DASHBOARD_ICON_BASE}/farm-work.png` },
  sell: { label: '出售', icon: `${DASHBOARD_ICON_BASE}/sell.png` },
}

const filteredOperations = computed(() => {
  const ops = status.value?.operations || {}
  const r: Record<string, number> = {}
  for (const k of Object.keys(ops)) { if (k !== 'upgrade' && k !== 'levelUp') r[k] = ops[k] }
  // 合并务农（帮除草+除虫+浇水）
  r.helpWater = (r.helpWater || 0) + (r.helpWeed || 0) + (r.helpBug || 0)
  delete r.helpWeed
  delete r.helpBug
  // 隐藏自己的除草/除虫/浇水
  delete r.water
  delete r.weed
  delete r.bug
  // 按固定顺序排列
  const order = ['harvest', 'plant', 'fertilize', 'steal', 'helpWater', 'sell']
  const sorted: Record<string, number> = {}
  for (const k of order) { if (r[k] !== undefined) sorted[k] = r[k] }
  return sorted
})

const tongQiGiftCount = computed(() => status.value?.tongQiGiftCount || 0)
const sellGoldGained = computed(() => Math.max(0, Number(status.value?.sellGoldGained) || 0))

function formatCompactGold(value: number) {
  const amount = Math.max(0, Number(value) || 0)
  if (amount < 1_000_000)
    return amount.toLocaleString('en-US')
  const digits = amount >= 100_000_000 ? 0 : amount >= 10_000_000 ? 1 : 2
  return `${(amount / 1_000_000).toFixed(digits).replace(/\.0+$|(?<=\.\d)0+$/, '')}M`
}

async function refreshBag(force = false) {
  if (!currentAccountId.value || !status.value?.connection?.connected) return
  if (!force && Date.now() - lastBagFetchAt.value < 1000) return
  lastBagFetchAt.value = Date.now()
  await bagStore.fetchBag(currentAccountId.value)
}

async function refresh(forceLogs = false) {
  if (!pageActive || !dashboardReady)
    return
  // 切换/进入时如果账号列表还没拉, 先拉一次, 否则 currentAccount 可能为空导致 refresh 空转
  if (currentAccountId.value && !currentAccount.value) {
    try {
      await accountStore.fetchAccounts()
    }
    catch {}
  }
  if (!currentAccountId.value || !currentAccount.value)
    return
  const accountId = String(currentAccountId.value)
  const requests: Promise<unknown>[] = [
    statusStore.fetchStatus(accountId),
  ]
  if (forceLogs || hasActiveLogFilter.value || !realtimeConnected.value) {
    requests.push(statusStore.fetchLogs(accountId, {
      // Keep one account's farm, ranch, and other log buckets available before
      // the dashboard hides ranch and internal events.
      limit: 300,
      module: filter.module || undefined,
      event: filter.event || undefined,
      keyword: filter.keyword || undefined,
      isWarn: filter.isWarn === 'warn' ? true : filter.isWarn === 'info' ? false : undefined,
    }))
  }
  await Promise.all(requests)
  if (pageActive && String(currentAccountId.value) === accountId)
    await refreshBag()
}

watch([currentAccountId, () => currentAccount.value?.running], async ([newId], [oldId]) => {
  if (!dashboardReady)
    return
  const accountChanged = String(newId || '') !== String(oldId || '')
  if (oldId && oldId !== newId) {
    statusStore.disconnectRealtime()
    statusStore.clearAllData()
    bagStore.clearBag()
  }
  if (newId)
    statusStore.connectRealtime(String(newId))
  await refresh(accountChanged)
  scrollToBottom()
})
watch(() => status.value?.connection?.connected, (connected) => {
  if (connected) {
    refresh()
    fetchMonthCard()
  }
  else if (currentAccountId.value) {
    monthCardInfo.value = { hasCard: false, remainingDays: 0, totalDays: 0 }
    monthCardLoading.value = true
  }
})
watch(() => JSON.stringify(status.value?.operations || {}), (n, o) => { if (!realtimeConnected.value || n === o) return; refreshBag() })
watch(hasActiveLogFilter, (e) => { statusStore.setRealtimeLogsEnabled(!e); refresh() })
watch(currentAccountId, (accountId) => {
  if (accountId)
    fetchMonthCard()
})

function onLogScroll(e: Event) { const el = e.target as HTMLElement; if (!el) return; autoScroll.value = el.scrollHeight - el.scrollTop - el.clientHeight < 50 }

async function clearLogs() {
  if (!currentAccountId.value) return; clearingLogs.value = true
  try { const { data } = await api.delete('/api/logs'); if (data?.ok) { statusStore.replaceLogs([]); toastStore.success('日志已清空'); await refresh() } else toastStore.error(`清空失败: ${data?.error || '未知错误'}`) }
  catch (e: any) { toastStore.error(`清空失败: ${e?.response?.data?.error || e?.message || '请求失败'}`) }
  finally { clearingLogs.value = false }
}

watch(allLogs, () => { nextTick(() => { if (logContainer.value && autoScroll.value) logContainer.value.scrollTop = logContainer.value.scrollHeight }) }, { deep: true })
function scrollToBottom() { nextTick(() => { if (logContainer.value) logContainer.value.scrollTop = logContainer.value.scrollHeight }) }

onMounted(async () => {
  statusStore.setRealtimeLogsEnabled(!hasActiveLogFilter.value)
  // 每次进入概览页都重新拉一次账号列表, 确保新增/删除账号能反映
  try { await accountStore.fetchAccounts() } catch (_) {}
  if (!pageActive)
    return
  dashboardReady = true
  if (currentAccountId.value)
    statusStore.connectRealtime(String(currentAccountId.value))
  await Promise.allSettled([refresh(true), fetchMonthCard()])
  scrollToBottom()
})
useIntervalFn(refresh, 10000)
useIntervalFn(updateCountdowns, 1000)
useIntervalFn(() => { runtimeClockTick.value = Date.now() }, 1000)
</script>

<template>
  <div class="dash ui-page">
    <div v-if="loginCodeExpired" class="connection-alert" role="alert">
      <div class="connection-alert-copy">
        <i class="i-carbon-warning-alt" />
        <span><strong>{{ loginCodeExpiredPlatform }} Code 已失效</strong>，账号无法继续自动重连。请更新 Code 后重新启动账号。</span>
      </div>
      <button type="button" class="connection-alert-action" @click="router.push('/settings')">
        <i class="i-carbon-settings" />
        去账号管理
      </button>
    </div>

    <!-- ===== 状态卡片行 ===== -->
    <div class="cards">
      <!-- 账号 -->
      <div class="card account-card">
        <div class="account-head">
          <div class="card-label account-label">
            <span class="account-icon"><i class="i-carbon-user-avatar" /></span>
            <span>账号</span>
          </div>
          <span
            class="month-card-badge"
            :class="{ active: monthCardInfo.hasCard, loading: monthCardLoading }"
            :title="monthCardLabel"
          >
            <i class="i-carbon-calendar" />{{ monthCardLabel }}
          </span>
          <span class="card-level">Lv.{{ isStatusConnected ? (status?.status?.level || 0) : 0 }}</span>
        </div>
        <div class="account-identity-row">
          <div class="account-name truncate" :title="accountDisplayLabel">{{ accountDisplayLabel }}</div>
          <button
            type="button"
            class="guestbook-entry"
            aria-label="留言板"
            @click="openGuestbook"
          >
            <span>留言板</span>
          </button>
        </div>
        <div class="exp-bar-wrap">
          <div class="exp-meta">
            <span class="exp-label"><i class="i-carbon-flash-filled" />EXP</span>
            <span>{{ isStatusConnected ? `${status?.levelProgress?.current || 0} / ${status?.levelProgress?.needed || '?'}` : '0 / 0' }}</span>
          </div>
          <div class="exp-bar"><div class="exp-fill" :style="{ width: isStatusConnected ? getExpPercent(status?.levelProgress) + '%' : '0%' }" /></div>
          <div class="account-stats">
            <span>效率: {{ isStatusConnected ? expRate : '0/时' }}</span>
            <span>{{ isStatusConnected ? (timeToLevel || '暂无升级预计') : '0' }}</span>
          </div>
        </div>
      </div>

      <!-- 资产 -->
      <div class="card asset-card">
        <div class="asset-row">
          <div class="asset-item">
            <span class="asset-label"><img :src="CURRENCY_ICONS.gold" alt="金币" class="asset-icon">金币</span>
            <span class="asset-val gold">{{ isStatusConnected ? (status?.status?.gold || 0).toLocaleString() : '0' }}</span>
            <span class="asset-delta green" v-if="isStatusConnected && status?.sessionGoldGained">+{{ status.sessionGoldGained }}</span>
          </div>
          <div class="asset-item">
            <span class="asset-label"><img :src="CURRENCY_ICONS.coupon" alt="点券" class="asset-icon">点券</span>
            <span class="asset-val emerald">{{ isStatusConnected ? (status?.status?.coupon || 0).toLocaleString() : '0' }}</span>
            <span class="asset-delta green" v-if="isStatusConnected && status?.sessionCouponGained">+{{ status.sessionCouponGained }}</span>
          </div>
          <div class="asset-item">
            <span class="asset-label"><img :src="CURRENCY_ICONS.goldBean" alt="金豆豆" class="asset-icon">金豆豆</span>
            <span class="asset-val amber">{{ isStatusConnected ? (status?.status?.goldBean || 0).toLocaleString() : '0' }}</span>
          </div>
          <div class="asset-item">
            <span class="asset-label"><img :src="CURRENCY_ICONS.milkTeaTicket" alt="奶茶券" class="asset-icon">奶茶券</span>
            <span class="asset-val amber">{{ isStatusConnected ? Number(milkTeaTicketBalance).toLocaleString() : '0' }}</span>
          </div>
        </div>
        <div class="asset-footer">
          <span class="connection-state" :class="{ offline: !status?.connection?.connected }">
            <span class="status-dot" />{{ status?.connection?.connected ? '在线' : '离线' }}
          </span>
          <span class="server-time"><i class="i-carbon-time" />{{ onlineDurationText }}</span>
        </div>
      </div>

      <!-- 化肥容器 -->
      <div class="card resource-card">
        <section class="resource-section">
          <div class="resource-heading">
            <span class="resource-heading-icon"><i class="i-fas-flask" /></span>
            <span>化肥容器</span>
          </div>
          <div class="resource-grid">
            <div class="resource-item">
              <span class="resource-label"><i class="i-fas-flask" />普通</span>
              <strong>{{ isStatusConnected ? formatBucketTime(fertilizerNormal) : '0' }}</strong>
            </div>
            <div class="resource-item">
              <span class="resource-label"><i class="i-fas-vial" />有机</span>
              <strong>{{ isStatusConnected ? formatBucketTime(fertilizerOrganic) : '0' }}</strong>
            </div>
          </div>
        </section>

        <section class="resource-section collection-section">
          <div class="resource-heading collection-heading">
            <i class="i-fas-star" />
            <span>收藏点</span>
          </div>
          <div class="resource-grid">
            <div class="resource-item">
              <span class="resource-label"><i class="i-fas-bookmark" />普通</span>
              <strong>{{ isStatusConnected ? Number(collectionNormal?.count || 0).toLocaleString() : '0' }}</strong>
            </div>
            <div class="resource-item">
              <span class="resource-label"><i class="i-fas-gem" />典藏</span>
              <strong>{{ isStatusConnected ? Number(collectionRare?.count || 0).toLocaleString() : '0' }}</strong>
            </div>
          </div>
        </section>
      </div>

    </div>

    <div class="dashboard-lower">
      <!-- ===== 日志 ===== -->
      <div class="card log-card">
      <div class="log-toolbar">
        <span class="card-label log-title"><i class="i-carbon-document" />运行日志</span>
        <div class="log-filters">
          <BaseSelect v-model="filter.module" :options="modules" class="filt" @change="refresh(true)" />
          <BaseSelect v-model="filter.event" :options="events" class="filt" @change="refresh(true)" />
          <BaseSelect v-model="filter.isWarn" :options="logs" class="filt" @change="refresh(true)" />
          <BaseInput v-model="filter.keyword" placeholder="关键词..." class="filt-kw" @keyup.enter="refresh(true)" />
          <BaseButton class="log-icon-btn search-btn" size="sm" aria-label="搜索日志" title="搜索日志" @click="refresh(true)"><i class="i-carbon-search" /></BaseButton>
          <BaseButton class="log-icon-btn clear-btn" variant="ghost" size="sm" :loading="clearingLogs" aria-label="清空日志" title="清空日志" @click="clearLogs"><i class="i-carbon-trash-can" /></BaseButton>
        </div>
      </div>
      <div ref="logContainer" class="log-body" @scroll="onLogScroll">
        <div v-if="!allLogs.length" class="empty">暂无日志</div>
        <div v-for="log in allLogs" :key="log.ts + log.msg" class="log-line">
          <span class="log-line-prefix">
              <span class="log-time">{{ formatLogTime(log) }}</span>
            <span class="log-tag" :class="logTagClass(log.tag)">{{ log.tag }}</span>
            <span v-if="log.meta?.event" class="log-event">{{ getEventLabel(log.meta.event) }}</span>
          </span>
          <span class="log-msg">{{ log.msg }}</span>
        </div>
      </div>
      </div>

      <aside class="dashboard-side">
        <div class="card countdown-card">
          <div class="card-label section-label"><img :src="`${DASHBOARD_ICON_BASE}/countdown.png`" alt="" class="heading-image">下次巡查倒计时</div>
          <div class="timer-row"><span class="timer-label icon-label"><img :src="`${DASHBOARD_ICON_BASE}/farm.png`" alt="" class="mini-icon">农场</span><span class="timer-val">{{ nextFarmCheck }}</span></div>
          <div class="timer-row"><span class="timer-label icon-label"><img :src="`${DASHBOARD_ICON_BASE}/help.png`" alt="" class="mini-icon">帮助</span><span class="timer-val">{{ nextHelpCheck }}</span></div>
          <div class="timer-row"><span class="timer-label icon-label"><img :src="`${DASHBOARD_ICON_BASE}/steal.png`" alt="" class="mini-icon">偷菜</span><span class="timer-val">{{ nextStealCheck }}</span></div>
        </div>

        <div class="card today-card">
          <div class="card-label section-label"><i class="i-carbon-chart-column" />今日统计</div>
          <div v-if="!status?.connection?.connected" class="today-empty">账号未登录</div>
          <div v-else class="ops-grid">
            <div v-for="(val, key) in filteredOperations" :key="key" class="op-item">
              <img class="op-icon" :src="OP_META[key]?.icon || `${DASHBOARD_ICON_BASE}/farm-work.png`" alt="">
              <span class="op-label">{{ OP_META[key]?.label || key }}</span>
              <span class="op-val">{{ val }}</span>
            </div>
            <div class="op-item" :title="`今日出售收益 ${sellGoldGained.toLocaleString('en-US')} 金币`">
              <img class="op-icon" :src="`${DASHBOARD_ICON_BASE}/income.png`" alt="">
              <span class="op-label">收益</span>
              <span class="op-val">{{ formatCompactGold(sellGoldGained) }}</span>
            </div>
            <div class="op-item" title="同气连枝礼包">
              <img class="op-icon" :src="`${DASHBOARD_ICON_BASE}/gift.png`" alt="">
              <span class="op-label">礼包</span>
              <span class="op-val">{{ tongQiGiftCount }}</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
    <Guestbook v-if="showGuestbookModal" embedded @close="showGuestbookModal = false" />
  </div>
</template>

<style scoped>
.dash { display: flex; flex-direction: column; gap: 12px; }

.connection-alert { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 14px; color: #9a3412; border: 1px solid #fed7aa; border-radius: 10px; background: #fff7ed; font-size: 13px; }
.connection-alert-copy { display: inline-flex; min-width: 0; align-items: center; gap: 9px; }
.connection-alert-copy > i { width: 18px; height: 18px; flex: 0 0 18px; }
.connection-alert-copy strong { font-weight: 700; }
.connection-alert-action { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 6px; padding: 7px 10px; color: #9a3412; border: 1px solid #fdba74; border-radius: 7px; background: #fff; font-size: 12px; font-weight: 600; }
.connection-alert-action:hover { background: #ffedd5; }
.connection-alert-action i { width: 15px; height: 15px; }

:global(.dark) .connection-alert { color: #fed7aa; border-color: rgba(251, 146, 60, .35); background: rgba(124, 45, 18, .24); }
:global(.dark) .connection-alert-action { color: #fed7aa; border-color: rgba(251, 146, 60, .5); background: rgba(67, 20, 7, .4); }
:global(.dark) .connection-alert-action:hover { background: rgba(124, 45, 18, .45); }

/* ===== 卡片 ===== */
.card {
  background: #fff;
  border: 1px solid #e8eaef;
  border-radius: 12px;
  padding: 18px 20px;
}
.card-label { font-size: 14px; font-weight: 700; color: #1e293b; text-align: center; margin-bottom: 10px; }
.card-value { font-size: 26px; font-weight: 700; color: #1a1d2e; }
.card-value-lg { font-size: 20px; font-weight: 700; color: #1a1d2e; }
.card-level { font-size: 14px; font-weight: 700; color: #4f46e5; margin-left: 6px; }
.asset-row { display: flex; flex-direction: column; gap: 12px; }
.asset-item { display: flex; flex-direction: column; }
.asset-label { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: #94a3b8; margin-bottom: 2px; }
.asset-icon { width: 16px; height: 16px; object-fit: contain; flex: 0 0 16px; }
.asset-val { font-size: 22px; font-weight: 700; }
.asset-val.gold { color: #d97706; }
.asset-val.emerald { color: #059669; }
.asset-val.amber { color: #d97706; }
.asset-val.violet { color: #8b5cf6; }
.asset-delta { font-size: 11px; }
.asset-delta.green { color: #16a34a; }
.card-value.gold { color: #d97706; }
.card-value.emerald { color: #059669; }
.card-value.amber { color: #d97706; }
.card-sub { font-size: 12px; color: #94a3b8; margin-top: 4px; }
.card-sub.green { color: #16a34a; }
.card-sub.mt-2 { margin-top: 8px; }

/* ===== 化肥与收藏点 ===== */
.resource-card { display: flex; flex-direction: column; padding: 10px; overflow: hidden; }
.resource-section { padding: 0 2px; }
.resource-heading { display: flex; align-items: center; gap: 4px; margin-bottom: 7px; color: #64748b; font-size: 11px; font-weight: 500; }
.resource-heading-icon { display: grid; width: 16px; height: 16px; flex: 0 0 16px; place-items: center; color: #10b981; }
.resource-heading-icon i { width: 12px; height: 12px; }
.resource-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 8px; }
.resource-item { display: grid; min-width: 0; gap: 1px; }
.resource-label { display: flex; min-width: 0; align-items: center; gap: 3px; color: #64748b; font-size: 11px; line-height: 14px; }
.resource-label i { width: 13px; height: 13px; flex: 0 0 13px; color: #10b981; }
.resource-item strong { overflow: hidden; color: var(--c-text); font-size: 14px; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; }
.collection-section { margin-top: 8px; padding: 8px 2px 0; border-top: 1px solid color-mix(in srgb, var(--c-border) 72%, transparent); }
.collection-heading { margin-bottom: 7px; }
.collection-heading > i { width: 12px; height: 12px; flex: 0 0 12px; color: #10b981; }

/* ===== 经验条 ===== */
.exp-bar-wrap { margin-top: 12px; }
.exp-bar { height: 6px; background: #f1f5f9; border-radius: 3px; overflow: hidden; }
.exp-fill { height: 100%; background: #4f46e5; border-radius: 3px; transition: width 0.5s; }
.exp-text { font-size: 11px; color: #94a3b8; margin-top: 4px; }

/* ===== 卡片网格 ===== */
.cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
@media (max-width: 1050px) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 960px) { .cards { grid-template-columns: minmax(0, 1fr); } }

/* ===== 倒计时 ===== */
.timer-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; }
.timer-label { font-size: 15px; color: #1a1d2e; }
.timer-val { font-size: 16px; font-weight: 700; font-family: monospace; color: #1a1d2e; }
.icon-label { display: flex; align-items: center; gap: 10px; }
.heading-image { width: 28px; height: 28px; flex: 0 0 28px; object-fit: contain; }
.mini-icon { width: 24px; height: 24px; flex: 0 0 24px; object-fit: contain; }

/* ===== 统计 ===== */
.today-card { display: flex; align-items: center; gap: 14px; padding: 10px 14px; }
.today-card .card-label { flex: 0 0 auto; margin: 0; text-align: left; }
.today-card .ops-grid { flex: 1; }
.today-empty { color: #94a3b8; font-size: 13px; }
.ops-grid { display: grid; grid-template-columns: repeat(7, minmax(84px, 1fr)); gap: 6px; }
@media (max-width: 1200px) { .ops-grid { grid-template-columns: repeat(4, 1fr); } }
@media (max-width: 639px) {
  .today-card { align-items: stretch; flex-direction: column; gap: 8px; }
  .ops-grid { grid-template-columns: repeat(2, 1fr); }
}
.op-item { display: flex; align-items: center; gap: 6px; padding: 8px 10px; background: #f8f9fb; border-radius: 8px; }
.op-icon { width: 18px; height: 18px; flex: 0 0 18px; object-fit: contain; }
.op-label { font-size: 12px; color: #64748b; flex: 1; }
.op-val { font-size: 14px; font-weight: 700; color: #1a1d2e; }

/* ===== 日志 ===== */
.log-card { flex: 1; min-height: 400px; display: flex; flex-direction: column; }
.log-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.log-toolbar .card-label { margin-bottom: 0; }
.log-filters { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.filt { width: 110px; }
.filt-kw { width: 120px; }
.log-body { flex: 1; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; max-height: 50vh; background: #f8f9fb; border-radius: 8px; padding: 12px; font-family: monospace; font-size: 14px; line-height: 1.9; }
.log-line { display: block; }
.log-line-prefix { display: inline-flex; align-items: baseline; gap: 8px; margin-right: 8px; white-space: nowrap; }
.log-time { color: #94a3b8; white-space: nowrap; }
.log-tag { padding: 1px 6px; border-radius: 4px; font-size: 12px; font-weight: 700; text-transform: uppercase; }
.log-tag.ok { background: #dcfce7; color: #16a34a; }
.log-tag.sys { background: #dbeafe; color: #2563eb; }
.log-tag.warn { background: #fef3c7; color: #d97706; }
.log-tag.err { background: #fee2e2; color: #dc2626; }
.log-event { color: #93c5fd; font-size: 13px; }
.log-msg { color: #1a1d2e; font-size: 14px; overflow-wrap: anywhere; }

.empty { display: flex; align-items: center; justify-content: center; height: 100%; min-height: 100px; color: #94a3b8; font-size: 14px; }

.flex { display: flex; }
.gap-4 { gap: 16px; }
</style>

<style scoped>
.dash { min-height: 100%; padding-top: 2px; gap: 12px; }
.card { color: var(--c-text); border: 1px solid color-mix(in srgb, var(--c-border) 72%, transparent); border-radius: 8px; background: var(--c-surface); box-shadow: var(--shadow); }
.cards { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.cards > .card { min-height: 164px; padding: 10px; }
.card-label { margin-bottom: 8px; color: var(--c-text-dim); text-align: left; font-size: 13px; }
.card-value { font-size: 22px; }
.card-value-lg, .timer-label, .timer-val, .op-val, .log-msg { color: var(--c-text); }
.account-card { display: flex; min-width: 0; flex-direction: column; }
.account-head { display: flex; min-width: 0; align-items: center; gap: 8px; }
.account-label { display: inline-flex; align-items: center; gap: 7px; margin: 0; font-size: 14px; font-weight: 500; }
.account-icon { display: grid; width: 28px; height: 28px; flex: 0 0 28px; place-items: center; border-radius: 7px; color: #3b82f6; background: #dbeafe; }
.account-icon i { width: 16px; height: 16px; }
.account-identity-row { display: flex; min-width: 0; align-items: center; gap: 8px; margin-top: 8px; }
.account-name { min-width: 0; flex: 1; color: var(--c-text); font-size: 16px; font-weight: 700; }
.guestbook-entry { display: inline-flex; min-height: 28px; flex: 0 0 auto; align-items: center; gap: 5px; padding: 2px 10px; color: var(--c-accent); border: 0; border-radius: 999px; background: color-mix(in srgb, var(--c-accent) 10%, var(--c-surface)); font: inherit; font-size: 13px; font-weight: 650; line-height: 1; white-space: nowrap; cursor: pointer; }
.guestbook-entry:hover { background: color-mix(in srgb, var(--c-accent) 13%, var(--c-surface)); }
.month-card-badge { display: inline-flex; min-width: 0; margin-left: auto; align-items: center; justify-content: center; gap: 5px; padding: 5px 9px; overflow: hidden; color: #64748b; border-radius: 6px; background: #f1f5f9; font-size: 12px; line-height: 1; text-overflow: ellipsis; white-space: nowrap; }
.month-card-badge i { width: 14px; height: 14px; flex: 0 0 14px; }
.month-card-badge.active { color: #b45309; background: #fef3c7; }
.month-card-badge.loading { color: #64748b; background: #f1f5f9; }
.card-level { flex: 0 0 auto; margin-left: 0; padding: 4px 9px; border-radius: 5px; color: #347ff0; background: #dbeafe; line-height: 1; }
.account-card .exp-bar-wrap { margin-top: auto; padding-top: 18px; }
.exp-meta, .account-stats { display: flex; min-width: 0; align-items: center; justify-content: space-between; gap: 12px; color: var(--c-text-dim); font-size: 11px; }
.exp-meta { margin-bottom: 7px; }
.exp-label { display: inline-flex; align-items: center; gap: 3px; }
.exp-label i { color: #60a5fa; }
.account-stats { margin-top: 7px; }
.account-stats span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.account-stats span:last-child { text-align: right; }
.asset-card { display: flex; min-width: 0; flex-direction: column; }
.asset-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; }
.asset-item { min-width: 0; }
.asset-val { overflow: hidden; font-size: 20px; text-overflow: ellipsis; white-space: nowrap; }
.asset-footer { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: auto; padding-top: 12px; border-top: 1px solid color-mix(in srgb, var(--c-border) 58%, transparent); color: var(--c-text-dim); font-size: 12px; }
.connection-state, .server-time { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
.connection-state { color: #16a34a; font-weight: 600; }
.connection-state.offline { color: #ef4444; }
.status-dot { width: 9px; height: 9px; flex: 0 0 9px; border-radius: 50%; background: currentColor; }
.server-time i { width: 15px; height: 15px; color: #c084fc; }
.exp-fill { background: #3b82f6; }
.dashboard-lower { display: grid; min-height: 0; grid-template-columns: minmax(0, 3fr) minmax(300px, 1.02fr); align-items: start; gap: 10px; }
.log-card { min-width: 0; height: min(520px, calc(100vh - 380px)); min-height: 0; padding: 12px; overflow: hidden; }
.log-toolbar { min-height: 36px; flex-wrap: wrap; overflow: visible; }
.log-toolbar .card-label { width: auto; flex: 0 0 auto; color: var(--c-text); font-size: 16px; }
.log-title { display: inline-flex; align-items: center; gap: 9px; white-space: nowrap; }
.log-title i { width: 18px; height: 18px; }
.log-filters {
  min-width: 0;
  flex: 0 1 auto;
  margin-left: auto;
  justify-content: flex-end;
  flex-wrap: wrap;
}
.filt { width: 128px; }
.filt-kw { width: 128px; }
.filt :deep(.select-trigger), .filt-kw :deep(.field-input) { height: 32px; min-height: 32px; padding: 1px 11px; border-radius: 8px; line-height: 30px; }
.log-icon-btn { width: 40px; height: 34px; flex: 0 0 40px; padding: 0; }
.log-icon-btn i { width: 16px; height: 16px; }
.clear-btn { color: #64748b; background: #f8fafc; }
.log-body { max-height: none; min-height: 0; background: color-mix(in srgb, var(--c-bg) 88%, var(--c-surface)); font-size: 13px; }
.dashboard-side { display: grid; min-width: 0; align-content: start; grid-template-rows: auto auto; gap: 12px; }
.countdown-card { min-height: 154px; padding: 14px 16px; }
.countdown-card .timer-label { font-size: 14px; }
.countdown-card .timer-val { font-size: 15px; }
.today-card { display: block; min-height: 128px; padding: 14px; }
.today-card .card-label { margin-bottom: 10px; }
.section-label { display: flex; align-items: center; gap: 7px; color: var(--c-text); font-size: 16px; }
.section-label i { font-size: 18px; }
.today-card .ops-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.today-card .op-item { min-width: 0; gap: 7px; padding: 8px 10px; background: color-mix(in srgb, var(--c-bg) 90%, var(--c-surface)); }
.today-card .op-icon { width: 21px; height: 21px; flex-basis: 21px; }
.today-card .op-label { overflow: hidden; color: var(--c-text-dim); font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
.today-card .op-val { font-size: 15px; }
@media (min-width: 961px) {
  .dash { height: 100%; min-height: 0; }
  .dashboard-lower { flex: 1 1 auto; min-height: 0; }
  .log-card { height: 100%; }
}
@media (max-width: 1280px) {
  .dashboard-lower { grid-template-columns: minmax(0, 2fr) minmax(300px, 1fr); }
  .log-card { padding: 14px; }
  .log-toolbar { gap: 6px; }
  .log-toolbar .card-label { font-size: 16px; }
  .log-title { gap: 6px; }
  .log-title i { width: 16px; height: 16px; }
  .log-filters { gap: 5px; }
  .filt { width: 72px; }
  .filt-kw { width: 78px; }
  .filt :deep(.select-trigger) { padding-right: 7px; padding-left: 7px; font-size: 12px; }
  .filt-kw :deep(.field-input) { padding-right: 8px; padding-left: 8px; font-size: 12px; }
  .log-icon-btn { width: 32px; flex-basis: 32px; }
}
@media (max-width: 1050px) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 960px) {
  .dash { padding-top: 4px; gap: 12px; }
  .cards { grid-template-columns: minmax(0, 1fr); }
  .dashboard-lower { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .dashboard-side { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto; gap: 12px; order: 2; }
  .log-card { height: 520px; order: 1; }
}
@media (max-width: 560px) {
  .connection-alert { align-items: stretch; flex-direction: column; gap: 10px; }
  .connection-alert-action { justify-content: center; }
  .cards > .card { min-height: 152px; }
  .countdown-card { min-height: 0; padding: 12px; }
  .countdown-card .timer-row { padding: 7px 0; }
  .countdown-card .mini-icon { width: 24px; height: 24px; flex-basis: 24px; }
  .account-head { gap: 6px; }
  .account-identity-row { gap: 6px; }
  .account-name { font-size: 15px; }
  .account-label { gap: 5px; font-size: 12px; }
  .account-icon { width: 24px; height: 24px; flex-basis: 24px; }
  .month-card-badge { gap: 3px; padding: 4px 6px; font-size: 10px; }
  .month-card-badge i { width: 12px; height: 12px; flex-basis: 12px; }
  .card-level { padding: 4px 6px; font-size: 11px; }
  .guestbook-entry { min-height: 26px; padding: 2px 8px; font-size: 12px; }
  .log-card { height: 480px; padding: 12px; overflow: hidden; }
  .log-toolbar {
    min-height: 0;
    align-items: stretch;
    display: grid;
    grid-template-columns: 58px minmax(0, 1fr);
    gap: 9px;
    overflow: visible;
  }
  .log-toolbar .card-label { align-self: start; font-size: 15px; }
  .log-title { white-space: normal; line-height: 1.25; }
  .log-title i { width: 16px; height: 16px; }
  .log-filters {
    grid-column: 2;
    display: grid;
    width: 100%;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 7px;
  }
  .filt,
  .filt-kw { width: auto; min-width: 0; }
  .filt { grid-column: span 2; position: relative; }
  .filt-kw { grid-column: span 4; }
  .filt:focus-within { z-index: 10; }
  .log-icon-btn { width: 100%; min-width: 0; height: 34px; flex-basis: auto; }
  .search-btn,
  .clear-btn { grid-column: span 1; }
  .log-body { min-height: 0; }
  .today-card .ops-grid { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; }
  .today-card .op-item { gap: 6px; padding: 9px 10px; }
  .today-card .op-icon { width: 21px; height: 21px; flex-basis: 21px; }
  .today-card .op-label { font-size: 13px; }
  .today-card .op-val { font-size: 15px; }
}
</style>
