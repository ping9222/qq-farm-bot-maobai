<script setup lang="ts">
import type { ActivityListItem, ActivityListStatus, ActivityReward, ActivityShopGoods } from '@/stores/season-activity'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useIntervalFn } from '@vueuse/core'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageHero from '@/components/PageHero.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useSeasonActivityStore } from '@/stores/season-activity'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { CURRENCY_ICONS, getCurrencyIcon } from '@/utils/currency-icons'
import MysteryShop from '@/views/MysteryShop.vue'
import QingniangActivityPanel from '@/components/QingniangActivityPanel.vue'
import MugeActivityPanel from '@/components/activity/MugeActivityPanel.vue'
import YishuHuanfuPanel from '@/components/activity/YishuHuanfuPanel.vue'

type ActivityTab = 'list' | 'yishu' | 'solar' | 'journey' | 'stargazing' | 'shop' | 'qingniang' | 'mystery' | 'muge'
type PendingAction
  = | { type: 'season', accountId: string }
    | { type: 'stargazing', accountId: string }
    | { type: 'solar', accountId: string, action: 'claim' | 'answer' | 'season', id: number, optionIndex?: number, expectedQuestion?: string, label?: string }
    | { type: 'buy', accountId: string, goods: ActivityShopGoods, count: number }
    | null

const accountStore = useAccountStore()
const store = useSeasonActivityStore()
const statusStore = useStatusStore()
const toast = useToastStore()

const currentAccountId = computed(() => accountStore.currentAccountId || '')
const currentAccountRunning = computed(() => accountStore.currentAccount?.running === true)
const data = computed(() => store.overview)
const activeTab = ref<ActivityTab>('list')
const pendingAction = ref<PendingAction>(null)
const overviewRefreshing = ref(false)
const activityListRefreshing = ref(false)
const solarAnswers = ref<Record<number, number>>({})
const solarSeasonId = ref(0)
const solarClockTick = ref(Date.now())
const solarReceivedAt = ref(Date.now())
const expandedActivityIds = ref(new Set<string>())
const expandedActivityInfoIds = ref(new Set<string>())
const activityFilter = ref<'all' | ActivityListStatus>('all')

const solarNow = computed(() => store.solarCalendar
  ? store.solarCalendar.serverTime + (solarClockTick.value - solarReceivedAt.value) / 1000
  : 0)
const activeSolarSeason = computed(() => store.solarCalendar?.seasons.find(season => season.id === solarSeasonId.value) || null)
const activeSolarEvents = computed(() => {
  const events = store.solarCalendar?.events || []
  const eventIds = new Set(activeSolarSeason.value?.eventIds || [])
  return events.filter(event => eventIds.has(event.id))
})
const otherSolarEvents = computed(() => {
  const events = store.solarCalendar?.events || []
  const eventIds = new Set((store.solarCalendar?.seasons || []).flatMap(season => season.eventIds))
  return events.filter(event => !eventIds.has(event.id))
})
const solarEventGroups = computed(() => [
  { key: 'season', title: '', events: activeSolarEvents.value },
  { key: 'other', title: '其他节令', events: otherSolarEvents.value },
].filter(group => group.events.length))

watch(() => store.solarCalendar, calendar => {
  if (!calendar)
    return
  solarReceivedAt.value = Date.now()
  solarClockTick.value = solarReceivedAt.value
  if (calendar.seasons.some(season => season.id === solarSeasonId.value))
    return
  const preferredEventId = calendar.defaultEventId || calendar.events.find(event => !event.directClaimed)?.id
  solarSeasonId.value = calendar.seasons.find(season => season.eventIds.includes(preferredEventId || 0))?.id
    || calendar.seasons[calendar.seasons.length - 1]?.id
    || 0
}, { immediate: true })

const solarTicker = useIntervalFn(() => {
  const before = solarNow.value
  solarClockTick.value = Date.now()
  const after = solarNow.value
  const crossedEventBoundary = (store.solarCalendar?.events || []).some(event => (
    (event.startTime > 0 && before < event.startTime && after >= event.startTime)
    || (event.endTime > 0 && before <= event.endTime && after > event.endTime)
  ))
  const crossedGameDay = Math.floor((before + 8 * 3600) / 86400) !== Math.floor((after + 8 * 3600) / 86400)
  const needsDailyRefresh = crossedGameDay && !!store.solarCalendar?.events.some(event => event.quizWrongToday)
  if (activeTab.value === 'solar' && currentAccountRunning.value && (crossedEventBoundary || needsDailyRefresh))
    void refreshSolarCalendar()
}, 30_000, { immediate: false })

const allTabs: Array<{ key: ActivityTab, title: string, desc: string, icon: string }> = [
  { key: 'list', title: '活动列表', desc: '查看服务器全部活动', icon: 'i-carbon-calendar' },
  { key: 'yishu', title: '以薯换福', desc: '好友铺子、蜜薯与兑换', icon: 'i-carbon-sprout' },
  { key: 'muge', title: '牧歌初启', desc: '牧场任务、奖励与人格问卷', icon: 'i-carbon-music' },
  { key: 'mystery', title: '神秘商店', desc: '随机 NPC 出售稀有物品', icon: 'i-carbon-store' },
  { key: 'solar', title: '节令日记', desc: '节气与季度奖励', icon: 'i-carbon-sun' },
]
const featureFlags = ref({ qingniangEnabled: false })
const tabs = computed(() => allTabs)

async function fetchFeatureFlags() {
  try {
    const response = await api.get('/api/feature-flags')
    if (response.data?.ok && response.data.data) {
      featureFlags.value = { ...featureFlags.value, ...response.data.data }
      if (!featureFlags.value.qingniangEnabled && activeTab.value === 'qingniang')
        activeTab.value = 'list'
    }
  }
  catch {}
}

const accountStatus = computed(() => statusStore.status?.status || {})
const assets = computed(() => [
  { label: '金币', value: Number(accountStatus.value.gold || 0), icon: CURRENCY_ICONS.gold, tone: 'orange' },
  { label: '点券', value: Number(accountStatus.value.coupon || 0), icon: CURRENCY_ICONS.coupon, tone: 'green' },
  { label: '金豆豆', value: Number(accountStatus.value.goldBean || 0), icon: CURRENCY_ICONS.goldBean, tone: 'amber' },
])

const journeyProgress = computed(() => {
  const current = Number(data.value?.battlepass.currentLevelExp || 0)
  const need = Number(data.value?.battlepass.nextLevelNeedExp || 0)
  return need > 0 ? Math.min(100, Math.max(0, current / need * 100)) : 100
})

const stargazingProgress = computed(() => {
  const claimed = Number(data.value?.stargazing.claimedCount || 0)
  const total = Number(data.value?.stargazing.totalDays || 0)
  return total > 0 ? Math.min(100, claimed / total * 100) : 0
})

const shopGroups = computed(() => {
  const groups = new Map<string, ActivityShopGoods[]>()
  for (const goods of data.value?.shop.goods || []) {
    const group = goods.groupName || '其他'
    if (!groups.has(group))
      groups.set(group, [])
    groups.get(group)!.push(goods)
  }
  return Array.from(groups.entries()).map(([name, goods]) => ({ name, goods }))
})

const activityStatusOrder: Record<ActivityListStatus, number> = {
  active: 0,
  upcoming: 1,
  permanent: 2,
  ended: 3,
}

function compareActivities(a: ActivityListItem, b: ActivityListItem) {
  return activityStatusOrder[a.status] - activityStatusOrder[b.status]
    || (a.status === 'ended' ? b.endTs - a.endTs : a.startTs - b.startTs)
    || a.id.localeCompare(b.id)
}

const activityTree = computed(() => {
  const ids = new Set(store.activities.map(activity => activity.id))
  const children = new Map<string, ActivityListItem[]>()
  const roots: ActivityListItem[] = []
  for (const activity of store.activities) {
    if (activity.parentId && ids.has(activity.parentId)) {
      const group = children.get(activity.parentId) || []
      group.push(activity)
      children.set(activity.parentId, group)
    }
    else {
      roots.push(activity)
    }
  }
  roots.sort(compareActivities)
  children.forEach(items => items.sort(compareActivities))
  return { roots, children }
})

const activityStats = computed(() => {
  const counts = {
    all: store.activities.length,
    active: store.activities.filter(activity => activity.status === 'active').length,
    upcoming: store.activities.filter(activity => activity.status === 'upcoming').length,
    permanent: store.activities.filter(activity => activity.status === 'permanent').length,
    ended: store.activities.filter(activity => activity.status === 'ended').length,
  }
  return [
    { key: 'all', label: '全部', count: counts.all, icon: 'i-carbon-list' },
    { key: 'active', label: '进行中', count: counts.active, icon: 'i-carbon-play-filled-alt' },
    { key: 'upcoming', label: '未开始', count: counts.upcoming, icon: 'i-carbon-time' },
    { key: 'permanent', label: '长期', count: counts.permanent, icon: 'i-carbon-infinity-symbol' },
    { key: 'ended', label: '已结束', count: counts.ended, icon: 'i-carbon-checkmark-outline' },
  ]
})

const activityGroups = computed(() => {
  const labels: Array<{ key: ActivityListStatus, label: string }> = [
    { key: 'active', label: '进行中' },
    { key: 'upcoming', label: '即将开始' },
    { key: 'permanent', label: '长期' },
    { key: 'ended', label: '已结束' },
  ]
  return labels
    .map(group => ({
      ...group,
      activities: activityTree.value.roots.filter(activity => activity.status === group.key),
    }))
    .filter(group => activityFilter.value === 'all' || activityFilter.value === group.key)
    .filter(group => group.activities.length)
})

const confirmTitle = computed(() => {
  if (pendingAction.value?.type === 'solar')
    return pendingAction.value.action === 'answer' ? '提交节令答案' : pendingAction.value.action === 'season' ? '领取季度奖励' : '领取节令奖励'
  if (pendingAction.value?.type === 'season')
    return '领取游记奖励'
  if (pendingAction.value?.type === 'stargazing')
    return '点亮观星礼录'
  return '确认星砂兑换'
})

const confirmMessage = computed(() => {
  const action = pendingAction.value
  if (!action)
    return ''
  if (action.type === 'solar') {
    if (action.action === 'answer')
      return `题目：${action.expectedQuestion || ''}\n选择：${action.label || ''}\n提交后由游戏服务器判定，答错后当天无法再次作答。`
    return action.action === 'season' ? '将向游戏服务器提交该季度奖励领取请求。' : '将向游戏服务器提交该节令直达奖励领取请求。'
  }
  if (action.type === 'season')
    return `将领取等级 1—${data.value?.battlepass.level || 0} 中已解锁但尚未领取的免费奖励。`
  if (action.type === 'stargazing')
    return '将领取当前已经开放但尚未领取的观星礼录奖励。'
  const rewards = action.goods.item.map(item => `${item.name} × ${item.count * action.count}`).join('、')
  const costs = action.goods.cost.map(item => `${item.name} × ${item.count * action.count}`).join('、')
  return `兑换：${rewards}\n消耗：${costs}\n提交前会重新校验价格、限购和背包余额。`
})

function formatNumber(value: number) {
  return (Number(value) || 0).toLocaleString('zh-CN')
}

function formatTime(seconds: number) {
  if (!seconds)
    return '-'
  return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false })
}

function formatSolarTime(seconds: number) {
  if (!seconds)
    return '-'
  return new Date(seconds * 1000).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function solarDateParts(seconds: number) {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    timeZone: 'Asia/Shanghai',
  }).formatToParts(new Date(seconds * 1000))
  return {
    month: parts.find(part => part.type === 'month')?.value || '',
    day: parts.find(part => part.type === 'day')?.value || '',
  }
}

function solarDateRange(event: NonNullable<typeof store.solarCalendar>['events'][number]) {
  const start = solarDateParts(event.startTime)
  const end = solarDateParts(event.endTime)
  return start.month === end.month ? `至 ${end.day}日` : `至 ${end.month}月${end.day}日`
}

function solarLunar(event: NonNullable<typeof store.solarCalendar>['events'][number]) {
  const firstLine = String(event.description || '').split('\n')[0] || ''
  return firstLine.startsWith('农历') ? firstLine : ''
}

function solarPoem(event: NonNullable<typeof store.solarCalendar>['events'][number]) {
  const lines = String(event.description || '').split('\n').filter(Boolean)
  return solarLunar(event) ? lines.slice(1).join('\n') : lines.join('\n')
}

function solarEventStatus(event: NonNullable<typeof store.solarCalendar>['events'][number]) {
  if (event.directClaimed && (!event.question || event.quizClaimed))
    return '已完成'
  if (event.canClaim || event.canAnswer)
    return '进行中'
  if (event.status === 3 || solarNow.value > event.endTime)
    return '已结束'
  if (solarNow.value < event.startTime)
    return `${solarDistance(event.startTime - solarNow.value)}后开始`
  if (event.quizWrongToday)
    return '今日已答错'
  return '暂不可操作'
}

function solarDistance(seconds: number) {
  return seconds >= 86400
    ? `${Math.ceil(seconds / 86400)}天`
    : seconds >= 3600
      ? `${Math.ceil(seconds / 3600)}小时`
      : `${Math.max(1, Math.ceil(seconds / 60))}分钟`
}

function formatActivityTime(seconds: number, status: ActivityListStatus) {
  if (seconds <= 0)
    return status === 'permanent' ? '长期' : '未设置'
  return new Date(seconds * 1000).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function formatFetchedAt(value: number) {
  if (!value)
    return ''
  return new Date(value).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function activityStatusMeta(status: ActivityListStatus) {
  return ({
    active: { label: '进行中', icon: 'i-carbon-play-filled-alt' },
    upcoming: { label: '未开始', icon: 'i-carbon-time' },
    permanent: { label: '长期', icon: 'i-carbon-infinity-symbol' },
    ended: { label: '已结束', icon: 'i-carbon-checkmark-outline' },
  } as const)[status]
}

function toggleActivityChildren(activityId: string) {
  const next = new Set(expandedActivityIds.value)
  if (next.has(activityId))
    next.delete(activityId)
  else
    next.add(activityId)
  expandedActivityIds.value = next
}

function toggleActivityInfo(activityId: string) {
  const next = new Set(expandedActivityInfoIds.value)
  if (next.has(activityId))
    next.delete(activityId)
  else
    next.add(activityId)
  expandedActivityInfoIds.value = next
}

function setActivityFilter(value: string) {
  if (value === 'all' || value === 'active' || value === 'upcoming' || value === 'permanent' || value === 'ended')
    activityFilter.value = value
}

function activityChildrenOf(activityId: string) {
  return activityTree.value.children.get(activityId) || []
}

function formatActivityRange(activity: ActivityListItem) {
  if (activity.status === 'permanent')
    return '长期活动'
  const start = formatActivityTime(activity.startTs, activity.status)
  const end = formatActivityTime(activity.endTs, activity.status)
  if (start === '未设置' && end === '未设置')
    return '时间未设置'
  return `${start} - ${end}`
}

function activityDescription(activity: ActivityListItem) {
  const category = activity.category === 'main' ? '主活动' : '子玩法'
  const gameplay = activity.gameplayKey ? `玩法标识：${activity.gameplayKey}` : '玩法详情由游戏服务器返回'
  return `${category}，${gameplay}。活动编号 ${activity.id}。`
}

function rewardLabel(reward: ActivityReward) {
  return `${reward.name || `物品 ${reward.itemId}`} × ${formatNumber(reward.count)}`
}

function activityItemImage(item: { itemId?: number, name?: string, image?: string }) {
  return getCurrencyIcon(item.itemId, item.name) || item.image || ''
}

function switchTab(tab: ActivityTab) {
  activeTab.value = tab
  if (tab === 'solar') solarTicker.resume()
  else solarTicker.pause()
  if (tab === 'list' && currentAccountId.value && !store.activities.length && !store.activityListLoading)
    refreshActivityList()
  if (tab === 'solar' && currentAccountId.value && !store.solarCalendar && !store.solarCalendarLoading)
    refreshSolarCalendar()
}

async function refreshSolarCalendar() {
  if (!currentAccountId.value || store.solarCalendarLoading)
    return
  try { await store.fetchSolarCalendar(currentAccountId.value) }
  catch {}
}

async function toggleSolarAutomation(key: 'solar_calendar_claim_events' | 'solar_calendar_claim_seasons' | 'solar_calendar_answer_quiz', enabled: boolean) {
  const accountId = currentAccountId.value
  if (!accountId || store.savingAutoClaim)
    return
  const stateKey = key === 'solar_calendar_claim_events' ? 'claimEvents'
    : key === 'solar_calendar_claim_seasons' ? 'claimSeasons' : 'answerQuiz'
  const previous = store.solarCalendarAuto[stateKey]
  store.solarCalendarAuto[stateKey] = enabled
  try {
    await store.setAutoClaimEnabled(accountId, key, enabled)
    if (currentAccountId.value === accountId)
      toast.success(`${key === 'solar_calendar_answer_quiz' ? '节令自动答题' : '节令日历自动领取'}已${enabled ? '开启' : '关闭'}`)
  }
  catch (error: any) {
    if (currentAccountId.value === accountId) {
      store.solarCalendarAuto[stateKey] = previous
      toast.error(error?.response?.data?.error || error?.message || '保存自动化设置失败')
    }
  }
}

function queueSolarAnswer(event: NonNullable<typeof store.solarCalendar>['events'][number]) {
  const optionIndex = solarAnswers.value[event.id]
  if (!event.canAnswer || typeof optionIndex !== 'number' || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= event.options.length)
    return
  pendingAction.value = {
    type: 'solar',
    accountId: currentAccountId.value,
    action: 'answer',
    id: event.id,
    optionIndex,
    expectedQuestion: event.question,
    label: event.options[optionIndex] || '',
  }
}

function maxCountFor(goods: ActivityShopGoods) {
  if (!goods.unlimited)
    return Math.max(0, goods.remaining)
  const starCost = goods.cost.find(item => item.itemId === data.value?.starSand.itemId)?.count || 0
  return starCost > 0 ? Math.floor((data.value?.starSand.count || 0) / starCost) : 999
}

function canBuy(goods: ActivityShopGoods) {
  const maxCount = maxCountFor(goods)
  return goods.canBuy && maxCount > 0 && !store.loading
}

function openBuy(goods: ActivityShopGoods) {
  if (canBuy(goods))
    pendingAction.value = { type: 'buy', accountId: currentAccountId.value, goods, count: 1 }
}

async function confirmAction() {
  const action = pendingAction.value
  const accountId = currentAccountId.value
  if (!action || !accountId)
    return
  if (action.accountId !== accountId) {
    pendingAction.value = null
    return
  }
  try {
    if (action.type === 'season') {
      await store.claimSeasonRewards(accountId)
      if (currentAccountId.value !== accountId) return
      toast.success('千星游记奖励领取完成')
    }
    else if (action.type === 'stargazing') {
      await store.claimStargazingRewards(accountId)
      if (currentAccountId.value !== accountId) return
      toast.success('观星礼录点亮完成')
    }
    else if (action.type === 'solar') {
      const result = await store.operateSolarCalendar(accountId, action.action, {
        id: action.id,
        ...(action.optionIndex !== undefined ? { optionIndex: action.optionIndex } : {}),
        ...(action.expectedQuestion ? { expectedQuestion: action.expectedQuestion } : {}),
      })
      if (currentAccountId.value !== accountId) return
      if (action.action === 'answer')
        result?.correct
          ? toast.success('回答正确，奖励状态已更新')
          : toast.error('游戏服务器判定回答错误')
      else
        toast.success('节令奖励领取状态已更新')
    }
    else {
      const unitCost = action.goods.cost
        .filter(item => item.itemId === data.value?.starSand.itemId)
        .reduce((sum, item) => sum + item.count, 0)
      await store.buyGoods(accountId, action.goods.goodsId, action.count, unitCost)
      if (currentAccountId.value !== accountId) return
      toast.success(`已兑换 ${action.goods.name} × ${action.count}`)
    }
    if (currentAccountId.value !== accountId) {
      pendingAction.value = null
      return
    }
    if (currentAccountId.value === accountId)
      pendingAction.value = null
  }
  catch (error: any) {
    toast.error(error?.response?.data?.error || error?.message || '活动操作失败')
  }
}

async function toggleAutoClaim(kind: 'season' | 'stargazing', enabled?: boolean) {
  const accountId = currentAccountId.value
  if (!accountId || store.savingAutoClaim)
    return
  const nextEnabled = !!enabled
  const isSeason = kind === 'season'
  const previous = isSeason ? store.autoClaimEnabled : store.autoStargazingEnabled
  if (isSeason)
    store.autoClaimEnabled = nextEnabled
  else
    store.autoStargazingEnabled = nextEnabled
  try {
    await store.setAutoClaimEnabled(
      accountId,
      isSeason ? 'season_activity_auto_claim' : 'season_activity_stargazing_auto_claim',
      nextEnabled,
    )
    toast.success(`${isSeason ? '千星游记' : '观星礼录'}自动领取已${nextEnabled ? '开启' : '关闭'}`)
  }
  catch (error: any) {
    if (isSeason)
      store.autoClaimEnabled = previous
    else
      store.autoStargazingEnabled = previous
    toast.error(error?.response?.data?.error || error?.message || '保存自动领取设置失败')
  }
}

async function refreshOverview() {
  if (!currentAccountId.value || overviewRefreshing.value)
    return
  overviewRefreshing.value = true
  try {
    await Promise.all([
      store.fetchOverview(currentAccountId.value),
      statusStore.fetchStatus(currentAccountId.value),
      new Promise(resolve => setTimeout(resolve, 800)),
    ])
  }
  catch {}
  finally {
    overviewRefreshing.value = false
  }
}

async function refreshActivityList() {
  if (!currentAccountId.value || activityListRefreshing.value)
    return
  activityListRefreshing.value = true
  try {
    await Promise.all([
      store.fetchActivityList(currentAccountId.value),
      new Promise(resolve => setTimeout(resolve, 800)),
    ])
  }
  catch {}
  finally {
    activityListRefreshing.value = false
  }
}

onMounted(() => {
  fetchFeatureFlags()
  refreshOverview()
  store.fetchAutoClaimSetting(currentAccountId.value).catch(() => {})
})

useIntervalFn(fetchFeatureFlags, 5000)

watch(currentAccountId, () => {
  solarTicker.pause()
  store.clear()
  pendingAction.value = null
  solarAnswers.value = {}
  activeTab.value = 'list'
  expandedActivityIds.value = new Set()
  expandedActivityInfoIds.value = new Set()
  activityFilter.value = 'all'
  refreshOverview()
  store.fetchAutoClaimSetting(currentAccountId.value).catch(() => {})
})

onBeforeUnmount(() => {
  pendingAction.value = null
  solarTicker.pause()
})
</script>

<template>
  <div class="activity-page ui-page">
    <PageHero
      :title="data?.season.name || '赛季活动'"
      description="赛季活动、限时奖励、兑换商店与神秘商人"
      icon="i-carbon-event-schedule"
      eyebrow="当前赛季活动"
    />

    <div v-if="currentAccountId && currentAccountRunning" class="asset-strip">
      <div v-for="asset in assets" :key="asset.label" class="asset-card">
        <img :src="asset.icon" class="asset-icon" :alt="asset.label">
        <div>
          <small>{{ asset.label }}</small>
          <strong :class="asset.tone">{{ formatNumber(asset.value) }}</strong>
        </div>
      </div>
    </div>

    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="!currentAccountRunning" kind="account" title="账号未运行" description="账号运行后可查看活动数据" />
    <template v-else>
    <div class="activity-shell">
      <aside class="activity-nav" :style="{ '--activity-tab-count': tabs.length }">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          :class="{ active: activeTab === tab.key }"
          @click="switchTab(tab.key)"
        >
          <span class="nav-icon"><i :class="tab.icon" /></span>
          <span>
            <strong>{{ tab.title }}</strong>
            <small>{{ tab.desc }}</small>
          </span>
        </button>
      </aside>

      <main class="activity-content">
        <section v-if="activeTab === 'list'">
          <div class="section-title actions">
            <div>
              <h2>活动列表</h2>
              <p v-if="store.activityListFetchedAt">
                最近更新 {{ formatFetchedAt(store.activityListFetchedAt) }}
              </p>
            </div>
            <BaseButton
              size="sm"
              class="activity-refresh-button"
              title="刷新活动列表"
              aria-label="刷新活动列表"
              :disabled="activityListRefreshing"
              @click="refreshActivityList"
            >
              <span class="refresh-icon" :class="{ 'refresh-spinning': activityListRefreshing }"><i class="i-carbon-renew" /></span>
            </BaseButton>
          </div>

          <div v-if="store.activityListLoading && !store.activities.length" class="activity-list-state" aria-live="polite">
            <span class="activity-list-spinner" />
          </div>
          <div v-else-if="store.activityListError" class="activity-list-state activity-list-error" role="alert">
            <i class="i-carbon-warning-alt" />
            <span>{{ store.activityListError }}</span>
            <button type="button" @click="refreshActivityList">
              <i class="i-carbon-renew" />
              重试
            </button>
          </div>
          <div v-else-if="store.activities.length" class="activity-list-results">
            <div class="activity-list-stats" role="tablist" aria-label="活动状态筛选">
              <button
                v-for="stat in activityStats"
                :key="stat.key"
                type="button"
                role="tab"
                :aria-selected="activityFilter === stat.key"
                :class="{ active: activityFilter === stat.key }"
                @click="setActivityFilter(stat.key)"
              >
                <i :class="stat.icon" />
                <span>{{ stat.label }}</span>
                <strong>{{ stat.count }}</strong>
              </button>
            </div>

            <div class="activity-groups">
              <section v-for="group in activityGroups" :key="group.key" class="activity-group">
                <h3 class="activity-group-title" :class="group.key">
                  <span class="activity-group-dot" />
                  <span>{{ group.label }}</span>
                  <small>{{ group.activities.length }}</small>
                </h3>
                <div class="activity-card-grid">
                  <article
                    v-for="activity in group.activities"
                    :key="activity.id"
                    class="activity-card"
                    :class="{ ended: activity.status === 'ended' }"
                  >
                    <header class="activity-card-header">
                      <div class="activity-card-heading">
                        <h4 :title="activity.name">{{ activity.name }}</h4>
                        <div class="activity-card-meta">
                          <span>{{ activity.category === 'main' ? '主活动' : '子玩法' }}</span>
                          <span v-if="activityChildrenOf(activity.id).length">{{ activityChildrenOf(activity.id).length }} 个子玩法</span>
                          <span>编号 {{ activity.id }}</span>
                        </div>
                      </div>
                      <span class="activity-status" :class="activity.status">
                        <i :class="activityStatusMeta(activity.status).icon" />
                        {{ activityStatusMeta(activity.status).label }}
                      </span>
                    </header>

                    <div class="activity-card-time">
                      <i class="i-carbon-calendar" />
                      <span>{{ formatActivityRange(activity) }}</span>
                    </div>

                    <div class="activity-card-actions">
                      <button
                        type="button"
                        class="activity-card-action"
                        :disabled="!activityChildrenOf(activity.id).length"
                        :aria-expanded="expandedActivityIds.has(activity.id)"
                        @click="toggleActivityChildren(activity.id)"
                      >
                        <i class="i-carbon-chevron-down" :class="{ expanded: expandedActivityIds.has(activity.id) }" />
                        {{ expandedActivityIds.has(activity.id) ? '收起子玩法' : '查看子玩法' }}
                      </button>
                      <button
                        type="button"
                        class="activity-card-action"
                        :aria-expanded="expandedActivityInfoIds.has(activity.id)"
                        @click="toggleActivityInfo(activity.id)"
                      >
                        <i class="i-carbon-information" />
                        活动说明
                      </button>
                    </div>

                    <div v-if="expandedActivityIds.has(activity.id) && activityChildrenOf(activity.id).length" class="activity-child-list">
                      <div v-for="child in activityChildrenOf(activity.id)" :key="child.id" class="activity-child-item">
                        <div>
                          <strong>{{ child.name }}</strong>
                          <small>编号 {{ child.id }}</small>
                        </div>
                        <span class="activity-status" :class="child.status">{{ activityStatusMeta(child.status).label }}</span>
                      </div>
                    </div>
                    <div v-if="expandedActivityInfoIds.has(activity.id)" class="activity-info-panel">
                      {{ activityDescription(activity) }}
                    </div>
                  </article>
                </div>
              </section>
            </div>
          </div>
          <div v-else class="activity-list-state">
            <i class="i-carbon-calendar" />
            <strong>当前服务器暂无活动</strong>
          </div>
        </section>

        <section v-else-if="activeTab === 'yishu'"><YishuHuanfuPanel /></section>
        <section v-else-if="activeTab === 'muge'"><MugeActivityPanel /></section>

        <section v-else-if="activeTab === 'solar'">
          <div class="section-title actions solar-title">
            <div>
              <h2>节令日记</h2>
              <p>{{ store.solarCalendar ? `游戏时间 ${formatSolarTime(store.solarCalendar.serverTime)}` : '读取服务器节令状态' }}</p>
            </div>
            <div class="solar-actions">
              <BaseSwitch
                :model-value="store.solarCalendarAuto.claimEvents"
                label="自动领节令奖励"
                :disabled="store.savingAutoClaim"
                @update:model-value="value => toggleSolarAutomation('solar_calendar_claim_events', !!value)"
              />
              <BaseSwitch
                :model-value="store.solarCalendarAuto.claimSeasons"
                label="自动领季度奖励"
                :disabled="store.savingAutoClaim"
                @update:model-value="value => toggleSolarAutomation('solar_calendar_claim_seasons', !!value)"
              />
              <BaseSwitch
                :model-value="store.solarCalendarAuto.answerQuiz"
                label="自动答节令题"
                :disabled="store.savingAutoClaim"
                @update:model-value="value => toggleSolarAutomation('solar_calendar_answer_quiz', !!value)"
              />
              <BaseButton size="sm" class="activity-refresh-button" title="刷新节令日历" aria-label="刷新节令日历" :disabled="store.solarCalendarLoading" @click="refreshSolarCalendar">
                <span class="refresh-icon" :class="{ 'refresh-spinning': store.solarCalendarLoading }"><i class="i-carbon-renew" /></span>
              </BaseButton>
            </div>
          </div>
          <div v-if="store.solarCalendarError" class="solar-error" role="alert">
            <i class="i-carbon-warning-alt" />
            <span>{{ store.solarCalendarError }}</span>
            <BaseButton size="sm" @click="refreshSolarCalendar">重试</BaseButton>
          </div>
          <div v-else-if="store.solarCalendarLoading && !store.solarCalendar" class="solar-empty">正在读取节令状态…</div>
          <template v-else-if="store.solarCalendar">
            <nav v-if="store.solarCalendar.seasons.length" class="solar-season-tabs" aria-label="节令季度">
              <button
                v-for="season in store.solarCalendar.seasons"
                :key="season.id"
                type="button"
                :class="{ active: solarSeasonId === season.id }"
                @click="solarSeasonId = season.id"
              >
                {{ season.name }} <small>{{ season.litCount }}/{{ season.totalCount }}</small>
              </button>
            </nav>
            <div v-if="activeSolarSeason" class="solar-progress-bar">
              <div class="solar-progress-copy">
                <strong>{{ activeSolarSeason.name }}节气</strong>
                <span>{{ activeSolarSeason.litCount }} / {{ activeSolarSeason.totalCount }} 个游戏数据</span>
              </div>
              <span class="solar-progress-dots" aria-label="节令点亮进度">
                <i v-for="index in activeSolarSeason.totalCount" :key="index" :class="{ lit: index <= activeSolarSeason.litCount }" />
              </span>
              <div v-if="activeSolarSeason.rewards.length" class="solar-season-reward">
                <span class="solar-kicker">季度奖励</span>
                <span v-for="reward in activeSolarSeason.rewards" :key="`${activeSolarSeason.id}-${reward.id}`" class="solar-season-reward-item">
                  <img v-if="reward.image" :src="reward.image" :alt="reward.name">
                  {{ reward.name }} × {{ formatNumber(reward.count) }}
                </span>
                <BaseButton size="sm" :disabled="!activeSolarSeason.canClaim || activeSolarSeason.claimed || store.solarCalendarActionLoading" @click="pendingAction = { type: 'solar', accountId: currentAccountId, action: 'season', id: activeSolarSeason.id }">
                  {{ activeSolarSeason.claimed ? '已领取' : activeSolarSeason.canClaim ? '领取季度奖励' : '未达成' }}
                </BaseButton>
              </div>
            </div>
            <template v-for="group in solarEventGroups" :key="group.key">
              <h3 v-if="group.title" class="solar-group-title">{{ group.title }}</h3>
              <div class="solar-event-grid">
              <article v-for="event in group.events" :key="event.id" class="solar-card">
                <header class="solar-card-header">
                  <div class="solar-event-heading">
                    <h3>{{ event.name }}</h3>
                    <span v-if="solarLunar(event)" class="solar-lunar">{{ solarLunar(event) }}</span>
                  </div>
                  <span class="solar-status" :class="{ available: event.canClaim || event.canAnswer, done: event.directClaimed && (!event.question || event.quizClaimed) }">
                    {{ solarEventStatus(event) }}
                  </span>
                </header>
                <div class="solar-card-content">
                  <div class="solar-date-leaf" aria-label="节令日期">
                    <b>{{ solarDateParts(event.startTime).month }}月</b>
                    <strong>{{ solarDateParts(event.startTime).day }}</strong>
                    <span>{{ solarDateRange(event) }}</span>
                  </div>
                  <div class="solar-event-details">
                    <p v-if="solarPoem(event)" class="solar-description">{{ solarPoem(event) }}</p>
                    <div class="solar-window">{{ formatSolarTime(event.startTime) }} 至 {{ formatSolarTime(event.endTime) }}</div>
                  </div>
                </div>
                <div v-if="event.rewards.length" class="solar-rewards">
                  <strong>节令奖励</strong>
                  <span v-for="reward in event.rewards" :key="`${event.id}-${reward.id}`">
                    <img v-if="reward.image" :src="reward.image" :alt="reward.name">
                    {{ reward.name }} × {{ formatNumber(reward.count) }}
                  </span>
                </div>
                <div class="solar-card-actions">
                  <BaseButton size="sm" :disabled="!event.canClaim || store.solarCalendarActionLoading" @click="pendingAction = { type: 'solar', accountId: currentAccountId, action: 'claim', id: event.id }">
                    {{ event.directClaimed ? '已领取' : event.canClaim ? '领取节令奖励' : '暂不可领' }}
                  </BaseButton>
                </div>
                <div v-if="event.question" class="solar-quiz">
                  <strong>{{ event.question }}</strong>
                  <label class="solar-answer-select">
                    <span class="sr-only">选择 {{ event.name }} 的答案</span>
                    <select v-model.number="solarAnswers[event.id]" :disabled="!event.canAnswer || store.solarCalendarActionLoading">
                      <option :value="undefined">选择答案</option>
                      <option v-for="(option, index) in event.options" :key="index" :value="index" :disabled="event.wrongOptions.includes(index)">
                        {{ String.fromCharCode(65 + index) }}. {{ option }}{{ event.wrongOptions.includes(index) ? '（今日已排除）' : event.answerIndex === index ? '（正确答案）' : '' }}
                      </option>
                    </select>
                  </label>
                  <div class="solar-card-actions">
                    <small v-if="event.quizClaimed">今日答题奖励已领取</small>
                    <small v-else-if="event.quizWrongToday">今日已有错误答案，明日可再答</small>
                    <small v-else>{{ event.questionRewards.map(reward => `${reward.name} ×${reward.count}`).join('、') || '答题奖励以服务器回包为准' }}</small>
                    <BaseButton size="sm" :disabled="!event.canAnswer || solarAnswers[event.id] === undefined || store.solarCalendarActionLoading" @click="queueSolarAnswer(event)">
                      {{ event.quizClaimed ? '已答题' : event.quizWrongToday ? '今日不可再答' : '确认作答' }}
                    </BaseButton>
                  </div>
                  <small v-if="event.errorTips" class="solar-hint">{{ event.errorTips }}</small>
                  <small v-else-if="event.rules.length" class="solar-hint">{{ event.rules.join(' ') }}</small>
                </div>
              </article>
              </div>
            </template>
            <div v-if="!solarEventGroups.length" class="solar-empty">服务器当前没有返回节令活动。</div>
          </template>
        </section>

        <section v-else-if="activeTab === 'journey'">
          <div class="section-title actions">
            <div>
              <h2>千星游记</h2>
              <p>结束时间 {{ formatTime(data?.season.endTime || 0) }}</p>
            </div>
            <div>
              <BaseSwitch
                :model-value="store.autoClaimEnabled"
                label="自动领取"
                @update:model-value="value => toggleAutoClaim('season', value)"
              />
              <BaseButton :disabled="!data" @click="pendingAction = { type: 'season', accountId: currentAccountId }">
                一键领取
              </BaseButton>
              <BaseButton
                size="sm"
                class="activity-refresh-button"
                title="刷新千星游记"
                aria-label="刷新千星游记"
                :disabled="overviewRefreshing"
                @click="refreshOverview"
              >
                <span class="refresh-icon" :class="{ 'refresh-spinning': overviewRefreshing }"><i class="i-carbon-renew" /></span>
              </BaseButton>
            </div>
          </div>
          <div class="progress-panel">
            <div>
              <b>等级 {{ data?.battlepass.level || 0 }} / {{ data?.battlepass.maxLevel || 0 }}</b>
              <span>{{ formatNumber(data?.battlepass.currentLevelExp || 0) }} / {{ formatNumber(data?.battlepass.nextLevelNeedExp || 0) }} 积分</span>
            </div>
            <div class="progress-track">
              <i :style="{ width: `${journeyProgress}%` }" />
            </div>
            <small>累计积分 {{ formatNumber(data?.battlepass.totalExp || 0) }}</small>
          </div>
          <div class="reward-table">
            <div class="reward-row reward-head">
              <span>等级</span>
              <span>本级免费奖励</span>
              <span>状态</span>
            </div>
            <div
              v-for="level in data?.battlepass.levels || []"
              :key="level.level"
              class="reward-row"
              :class="{ claimed: level.level <= (data?.battlepass.freeClaimedLevel || 0) }"
            >
              <b>{{ level.level }}</b>
              <div class="reward-items">
                <span v-for="reward in level.freeRewards" :key="`${level.level}-${reward.itemId}`">
                  <img v-if="activityItemImage(reward)" :src="activityItemImage(reward)" :alt="reward.name">
                  {{ rewardLabel(reward) }}
                </span>
              </div>
              <em>{{ level.level <= (data?.battlepass.freeClaimedLevel || 0) ? '已领取' : level.level <= (data?.battlepass.level || 0) ? '可领取' : '未解锁' }}</em>
            </div>
          </div>
        </section>

        <section v-else-if="activeTab === 'stargazing'">
          <div class="section-title actions">
            <div>
              <h2>观星礼录</h2>
              <p>依次点亮星位，收录星夜赠礼</p>
            </div>
            <div>
              <BaseButton :disabled="!data?.stargazing.available" @click="pendingAction = { type: 'stargazing', accountId: currentAccountId }">
                一键点亮
              </BaseButton>
              <BaseButton
                size="sm"
                class="activity-refresh-button"
                title="刷新观星礼录"
                aria-label="刷新观星礼录"
                :disabled="overviewRefreshing"
                @click="refreshOverview"
              >
                <span class="refresh-icon" :class="{ 'refresh-spinning': overviewRefreshing }"><i class="i-carbon-renew" /></span>
              </BaseButton>
            </div>
          </div>
          <div class="progress-panel">
            <div>
              <b>已点亮 {{ data?.stargazing.claimedCount || 0 }} / {{ data?.stargazing.totalDays || 0 }}</b>
              <span>当前第 {{ data?.stargazing.currentDay || 0 }} 天</span>
            </div>
            <div class="progress-track">
              <i :style="{ width: `${stargazingProgress}%` }" />
            </div>
          </div>
          <div v-if="data?.stargazing.days.length" class="stargazing-grid">
            <article
              v-for="day in data.stargazing.days"
              :key="day.day"
              :class="{ claimed: day.claimed, available: day.available && !day.claimed }"
            >
              <div class="star-mark">
                ☆
              </div>
              <div class="star-copy">
                <div>
                  <h3>{{ day.name }}</h3>
                  <span>{{ day.claimed ? '已点亮' : day.available ? '可点亮' : '待开放' }}</span>
                </div>
                <p>{{ day.explanation || day.category || `第 ${day.day} 日星宿` }}</p>
                <small>点亮奖励</small>
                <div class="reward-items">
                  <span v-for="reward in day.rewards" :key="`${day.day}-${reward.itemId}`">
                    <img v-if="activityItemImage(reward)" :src="activityItemImage(reward)" :alt="reward.name">
                    {{ rewardLabel(reward) }}
                  </span>
                </div>
              </div>
            </article>
          </div>
          <div v-else class="empty-panel">
            当前活动回包里没有星宿奖励明细，请刷新后重试。
          </div>
        </section>

        <section v-else-if="activeTab === 'shop'">
          <div class="section-title actions">
            <div>
              <h2>兑换商店</h2>
              <p>{{ data?.season.name }} · 商品图片会从物品与装扮资源中自动识别</p>
            </div>
            <BaseButton
              size="sm"
              class="activity-refresh-button"
              title="刷新兑换商店"
              aria-label="刷新兑换商店"
              :disabled="overviewRefreshing"
              @click="refreshOverview"
            >
              <span class="refresh-icon" :class="{ 'refresh-spinning': overviewRefreshing }"><i class="i-carbon-renew" /></span>
            </BaseButton>
          </div>
          <div v-if="shopGroups.length" class="shop-groups">
            <div v-for="group in shopGroups" :key="group.name" class="shop-group">
              <h3>{{ group.name }}</h3>
              <div class="goods-grid">
                <article v-for="goods in group.goods" :key="goods.goodsId">
                  <span class="goods-id">#{{ goods.goodsId }}</span>
                  <span class="goods-limit">{{ goods.unlimited ? '不限购' : goods.remaining > 0 ? `剩余 ${goods.remaining}` : '已兑完' }}</span>
                  <div class="goods-image">
                    <img v-if="goods.item[0]?.image" :src="goods.item[0].image" :alt="goods.name">
                    <span v-else>🎁</span>
                  </div>
                  <h4>{{ goods.name }}</h4>
                  <div class="goods-cost">
                    <span v-for="cost in goods.cost" :key="cost.itemId">
                      <img v-if="activityItemImage(cost)" :src="activityItemImage(cost)" :alt="cost.name">
                      {{ formatNumber(cost.count) }} {{ cost.name }}
                    </span>
                  </div>
                  <div class="goods-buy">
                    <BaseButton size="sm" :disabled="!canBuy(goods)" @click="openBuy(goods)">
                      {{ goods.remaining === 0 && !goods.unlimited ? '已兑完' : goods.canBuy ? '兑换' : '星砂不足' }}
                    </BaseButton>
                  </div>
                </article>
              </div>
            </div>
          </div>
          <div v-else class="empty-panel">
            当前没有可展示的星砂商店商品。
          </div>
        </section>

        <section v-else-if="activeTab === 'mystery'">
          <MysteryShop embedded />
        </section>
        <QingniangActivityPanel v-else-if="activeTab === 'qingniang'" />
      </main>
    </div>
    </template>

    <ConfirmModal
      :show="!!pendingAction"
      :title="confirmTitle"
      :message="confirmMessage"
      confirm-text="确认"
      cancel-text="取消"
      :loading="store.loading || store.solarCalendarActionLoading"
      @confirm="confirmAction"
      @cancel="pendingAction = null"
    />
  </div>
</template>

<style scoped>
.activity-page {
  color: var(--theme-text);
}
.activity-page :deep(.page-hero) { margin-bottom: 14px; }
.page-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.page-heading p {
  margin: 0 0 4px;
  color: #2868d6;
  font-size: 13px;
  font-weight: 700;
}
.page-heading h1 {
  margin: 0;
  font-size: 21px;
  font-weight: 800;
}
.asset-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(120px, 1fr));
  gap: 8px;
  margin-bottom: 14px;
}
.asset-card {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 12px;
  min-height: 66px;
  padding: 10px 16px;
  border: 1px solid var(--c-border);
  border-radius: 9px;
  background: var(--c-surface);
}
.asset-icon {
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  object-fit: contain;
}
.asset-card small {
  display: block;
  color: #7e889d;
}
.asset-card strong {
  display: block;
  margin-top: 2px;
  font-size: 18px;
}
.orange {
  color: #ef8500;
}
.green {
  color: #169758;
}
.amber {
  color: #d38a00;
}
.violet {
  color: #7357f2;
}
.blue {
  color: #1683dc;
}
.global-state,
.empty-panel {
  display: flex;
  min-height: 180px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 9px;
  padding: 24px;
  color: #8791a5;
  border: 1px solid var(--c-border);
  border-radius: 13px;
  background: var(--c-surface);
  text-align: center;
}
.error {
  color: #dc2626;
}
.activity-shell {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  align-items: start;
  gap: 16px;
}
.activity-nav,
.activity-content {
  border: 1px solid var(--c-border);
  border-radius: 14px;
  background: var(--c-surface);
  box-shadow: 0 2px 9px rgba(15, 23, 42, 0.06);
}
.activity-nav {
  width: 100%;
  padding: 10px;
}
.activity-nav button {
  width: 100%;
  display: grid;
  min-width: 0;
  min-height: 64px;
  grid-template-columns: 40px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  color: #667085;
  border: 0;
  border-radius: 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background .16s ease, color .16s ease, box-shadow .16s ease;
}
.activity-nav button + button { margin-top: 6px; }
.activity-nav button:hover {
  color: #334155;
  background: #f4f5f7;
}
.activity-nav button.active {
  color: #fff;
  background: #3f7ff2;
  box-shadow: 0 6px 13px rgba(63, 127, 242, 0.25);
}
.nav-icon {
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  border-radius: 9px;
  background: #f2f4f7;
  font-size: 20px;
}
.nav-icon i { width: 20px; height: 20px; }
.active .nav-icon {
  background: rgba(255,255,255,.18);
}
.activity-nav strong,
.activity-nav small {
  display: block;
}
.activity-nav strong {
  font-size: 14px;
  font-weight: 600;
}
.activity-nav small {
  margin-top: 2px;
  color: #9aa3b2;
  font-size: 11px;
  line-height: 1.25;
}
.activity-nav button.active small { color: rgba(255,255,255,.72); }
.activity-content {
  min-height: 570px;
  padding: 16px;
}
.section-title,
.section-title.actions,
.section-title.actions > div:last-child {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.section-title {
  margin-bottom: 14px;
}
.section-title h2 {
  margin: 0;
  font-size: 22px;
}
.section-title p {
  margin: 4px 0 0;
  color: #8690a4;
  font-size: 12px;
}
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
.activity-refresh-button:hover:not(:disabled) {
  color: #2563eb;
  border-color: #b8c5d8;
  background: #f8fafc;
}
.activity-refresh-button:disabled {
  opacity: 1;
  cursor: wait;
}
.refresh-icon {
  display: grid;
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
  place-items: center;
}
.refresh-icon i {
  width: 14px;
  height: 14px;
}
.refresh-spinning {
  animation: activity-refresh-spin .65s linear infinite;
}
@keyframes activity-refresh-spin {
  to { transform: rotate(360deg); }
}
.activity-list-state {
  display: flex;
  min-height: 260px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 12px;
  color: #8a94a6;
  text-align: center;
}
.activity-list-state > i {
  width: 40px;
  height: 40px;
  color: #cbd2dc;
}
.activity-list-state button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  color: #fff;
  border: 0;
  border-radius: 8px;
  background: var(--c-accent);
  cursor: pointer;
}
.activity-list-error { color: #b45309; }
.activity-list-spinner {
  width: 38px;
  height: 38px;
  border: 3px solid #dbe7fb;
  border-right-color: var(--c-accent);
  border-radius: 50%;
  animation: activity-refresh-spin .65s linear infinite;
}
.activity-list-stats {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  margin: 0 0 16px;
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: 10px;
  background: var(--c-surface);
}
.activity-list-stats button {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 8px 12px;
  color: var(--c-text-dim);
  border: 0;
  border-radius: 9px;
  background: transparent;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: color .16s ease, background .16s ease;
}
.activity-list-stats button + button { border-left: 1px solid var(--c-border); border-radius: 0; }
.activity-list-stats button:hover { color: var(--c-text); background: color-mix(in srgb, var(--c-bg) 62%, var(--c-surface)); }
.activity-list-stats button.active {
  color: #fff;
  background: #111827;
  border-color: #111827;
}
.activity-list-stats i {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
  color: #98a2b3;
}
.activity-list-stats button.active i { color: #fff; }
.activity-list-stats span {
  min-width: 0;
  white-space: nowrap;
}
.activity-list-stats strong {
  margin: 0 0 0 auto;
  color: var(--c-text);
  font-size: 13px;
  font-weight: 800;
}
.activity-list-stats button.active strong { color: #fff; }
.activity-groups { display: grid; gap: 18px; }
.activity-group-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  color: var(--c-text);
  font-size: 13px;
  font-weight: 800;
}
.activity-group-title small { color: #98a2b3; font-size: 11px; font-weight: 500; }
.activity-group-dot { width: 7px; height: 7px; border-radius: 50%; background: #94a3b8; }
.activity-group-title.active .activity-group-dot { background: #10b981; }
.activity-group-title.upcoming .activity-group-dot { background: #3b82f6; }
.activity-group-title.permanent .activity-group-dot { background: #8b5cf6; }
.activity-card-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.activity-card {
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--c-border);
  border-radius: 11px;
  background: var(--c-surface);
  transition: border-color .16s ease, box-shadow .16s ease;
}
.activity-card:hover { border-color: #cbd5e1; box-shadow: 0 3px 10px rgba(15, 23, 42, .05); }
.activity-card.ended { background: color-mix(in srgb, var(--c-bg) 34%, var(--c-surface)); }
.activity-card-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.activity-card-heading { min-width: 0; }
.activity-card-heading h4 {
  margin: 0;
  overflow: hidden;
  color: var(--c-text);
  font-size: 15px;
  font-weight: 800;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.activity-card-meta { display: flex; flex-wrap: wrap; gap: 5px 10px; margin-top: 5px; color: #9aa3b2; font-size: 10px; }
.activity-card-time { display: flex; align-items: center; gap: 7px; margin-top: 12px; color: var(--c-text-dim); font-size: 11px; }
.activity-card-time i { width: 13px; height: 13px; color: #8b96a7; }
.activity-card-actions { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 12px; }
.activity-card-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 9px;
  color: var(--c-text-dim);
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-surface);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.activity-card-action:hover:not(:disabled) { color: var(--c-text); border-color: #b8c5d8; background: #f8fafc; }
.activity-card-action:disabled { color: #b8c0cb; background: #f8fafc; cursor: default; }
.activity-card-action i { width: 12px; height: 12px; transition: transform .16s ease; }
.activity-card-action i.expanded { transform: rotate(180deg); }
.activity-child-list,
.activity-info-panel { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--c-border); }
.activity-child-list { display: grid; gap: 6px; }
.activity-child-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 8px; border-radius: 6px; background: color-mix(in srgb, var(--c-bg) 55%, var(--c-surface)); }
.activity-child-item > div { min-width: 0; }
.activity-child-item strong { display: block; overflow: hidden; color: var(--c-text); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.activity-child-item small { display: block; margin-top: 2px; color: #9aa3b2; font-size: 10px; }
.activity-child-item .activity-status { padding: 2px 5px; font-size: 10px; }
.activity-info-panel { color: var(--c-text-dim); font-size: 11px; line-height: 1.55; }
.activity-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 700;
}
.activity-status.active { color: #047857; background: #ecfdf5; }
.activity-status.upcoming { color: #0369a1; background: #f0f9ff; }
.activity-status.permanent { color: #6d28d9; background: #f5f3ff; }
.activity-status.ended { color: #4b5563; background: #f3f4f6; }
.activity-time-cell { color: var(--c-text-dim); }
.progress-panel {
  padding: 14px 16px;
  margin-bottom: 14px;
  border: 1px solid var(--c-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--c-bg) 82%, var(--c-surface));
}
.progress-panel > div:first-child {
  display: flex;
  justify-content: space-between;
}
.progress-panel span,
.progress-panel small {
  color: var(--c-text-dim);
}
.progress-track {
  height: 7px;
  margin: 12px 0 6px;
  overflow: hidden;
  border-radius: 5px;
  background: #e5e8ed;
}
.progress-track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: #3e7ff3;
  transition: width 0.25s;
}
.reward-table {
  max-height: 520px;
  overflow: auto;
  border: 1px solid var(--c-border);
  border-radius: 10px;
}
.reward-row {
  display: grid;
  grid-template-columns: 70px minmax(0, 1fr) 80px;
  align-items: center;
  min-height: 58px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--c-border);
}
.reward-row.claimed {
  background: color-mix(in srgb, #10b981 10%, var(--c-surface));
}
.reward-head {
  position: sticky;
  top: 0;
  z-index: 1;
  min-height: 34px;
  background: color-mix(in srgb, var(--c-bg) 88%, var(--c-surface));
  font-size: 12px;
  font-weight: 700;
}
.reward-row em {
  color: #8490a2;
  font-size: 12px;
  font-style: normal;
}
.reward-items {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
}
.reward-items > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.reward-items img {
  width: 30px;
  height: 30px;
  object-fit: contain;
}
.stargazing-grid,
.solar-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.stargazing-grid article {
  display: grid;
  grid-template-columns: 46px 1fr;
  gap: 12px;
  min-height: 146px;
  padding: 14px;
  border: 1px solid var(--c-border);
  border-radius: 10px;
}
.stargazing-grid article.claimed,
.stargazing-grid article.available {
  border-color: #91b5fa;
  background: #fbfdff;
}
.star-mark {
  display: grid;
  width: 46px;
  height: 46px;
  place-items: center;
  color: #8a94a6;
  border-radius: 9px;
  background: #f2f4f7;
  font-size: 26px;
}
.claimed .star-mark,
.available .star-mark {
  color: #327bf1;
  background: #eaf2ff;
}
.star-copy > div:first-child {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.star-copy h3 {
  margin: 2px 0 0;
  font-size: 16px;
}
.star-copy > div > span {
  color: #168259;
  font-size: 11px;
}
.star-copy p {
  min-height: 34px;
  margin: 7px 0;
  color: #778399;
  font-size: 11px;
}
.star-copy small {
  display: block;
  margin-bottom: 6px;
  color: #8792a4;
}
.solar-grid article {
  min-height: 130px;
  padding: 15px;
  border: 1px solid var(--c-border);
  border-radius: 10px;
}
.solar-grid article.available {
  border-color: #76b69d;
  background: #f2fbf7;
}
.solar-grid article.claimed {
  border-color: #83aef6;
  background: #f3f7ff;
}
.solar-grid article > div:first-child {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.solar-grid h3 {
  margin: 0;
}
.solar-grid article > div > span {
  color: #778399;
  font-size: 12px;
}
.solar-grid p {
  color: #8a94a6;
  font-size: 11px;
}
.solar-title { align-items: flex-start; }
.solar-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 12px; }
.solar-season-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; padding-bottom: 10px; border-bottom: 1px solid var(--c-border); }
.solar-season-tabs button { min-height: 36px; padding: 0 12px; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 6px; background: var(--c-surface); font: inherit; font-size: 12px; cursor: pointer; }
.solar-season-tabs button.active { color: #fff; border-color: #3b82f6; background: #3b82f6; }
.solar-season-tabs small { margin-left: 4px; font-size: 11px; }
.solar-progress-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; min-height: 40px; margin-bottom: 12px; padding: 8px 2px; border-bottom: 1px solid var(--c-border); }
.solar-progress-copy { display: flex; align-items: baseline; gap: 10px; }
.solar-progress-copy strong { color: var(--c-text); font-size: 13px; }
.solar-progress-copy > span { color: var(--c-text-dim); font-size: 11px; }
.solar-progress-dots { display: flex; gap: 4px; margin-left: auto; }
.solar-progress-dots i { width: 18px; height: 6px; border-radius: 2px; background: var(--c-border); }
.solar-progress-dots i.lit { background: #3b82f6; }
.solar-season-reward { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; width: 100%; padding-top: 8px; border-top: 1px solid var(--c-border); }
.solar-season-reward-item { display: inline-flex; align-items: center; gap: 4px; color: var(--c-text-dim); font-size: 11px; }
.solar-season-reward-item img { width: 22px; height: 22px; object-fit: contain; }
.solar-group-title { margin: 16px 0 8px; color: var(--c-text); font-size: 13px; }
.solar-event-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.solar-card { display: grid; min-width: 0; align-content: start; gap: 9px; padding: 10px; border: 1px solid var(--c-border); border-radius: 7px; background: var(--c-surface); }
.solar-card-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.solar-event-heading { display: grid; min-width: 0; gap: 2px; }
.solar-kicker { color: var(--c-text-dim); font-size: 11px; }
.solar-card-header h3 { margin: 0; font-size: 14px; }
.solar-lunar { color: var(--c-text-dim); font-size: 10px; }
.solar-status { flex: 0 0 auto; padding: 3px 6px; color: var(--c-text-dim); border-radius: 4px; background: var(--c-bg); font-size: 10px; }
.solar-status.available { color: #2369c9; background: #eaf2ff; }
.solar-status.done { color: #2369c9; background: #eaf2ff; }
.solar-card-content { display: grid; grid-template-columns: 48px minmax(0, 1fr); align-items: start; gap: 9px; min-height: 58px; }
.solar-date-leaf { display: grid; justify-items: center; overflow: hidden; border: 1px solid var(--c-border); border-radius: 4px; color: var(--c-text-dim); font-size: 9px; }
.solar-date-leaf b { width: 100%; padding: 3px 2px; color: #fff; background: #3b82f6; text-align: center; font-size: 10px; }
.solar-date-leaf strong { padding-top: 2px; color: var(--c-text); font-size: 20px; line-height: 1.1; }
.solar-date-leaf span { padding: 2px 1px 3px; white-space: nowrap; }
.solar-event-details { display: grid; min-width: 0; align-content: space-between; gap: 6px; height: 100%; }
.solar-description { margin: 0; color: var(--c-text-dim); font-size: 11px; line-height: 1.45; white-space: pre-line; }
.solar-window { color: var(--c-text-dim); font-size: 11px; }
.solar-rewards { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 10px; }
.solar-rewards > strong { flex-basis: 100%; color: var(--c-text); font-size: 12px; }
.solar-rewards > span { display: inline-flex; align-items: center; gap: 5px; color: var(--c-text-dim); font-size: 11px; }
.solar-rewards img { width: 25px; height: 25px; object-fit: contain; }
.solar-card-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: 12px; }
.solar-card-actions small, .solar-hint { min-width: 0; color: var(--c-text-dim); font-size: 11px; line-height: 1.45; }
.solar-quiz { display: grid; gap: 8px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--c-border); }
.solar-quiz > strong { font-size: 13px; line-height: 1.5; }
.solar-answer-select { display: block; min-width: 0; }
.solar-answer-select select { width: 100%; min-width: 0; min-height: 38px; padding: 0 10px; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 6px; background: var(--c-surface); font: inherit; }
.solar-seasons { margin-top: 18px; }
.solar-seasons > h3 { margin: 0 0 8px; font-size: 15px; }
.solar-season-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); }
.solar-season-row + .solar-season-row { margin-top: 8px; }
.solar-season-copy { display: grid; min-width: 0; gap: 4px; }
.solar-season-copy > span { color: var(--c-text-dim); font-size: 12px; }
.solar-error, .solar-empty { display: flex; min-height: 130px; align-items: center; justify-content: center; gap: 10px; padding: 18px; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 8px; text-align: center; }
.solar-error { color: #c63c3c; }
.sand-balance {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #5d43d8;
  font-size: 17px;
  font-weight: 800;
}
.sand-balance img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}
.shop-group + .shop-group {
  margin-top: 18px;
}
.shop-group > h3 {
  margin: 0 0 10px;
  font-size: 15px;
}
.goods-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(150px, 1fr));
  gap: 10px;
}
.goods-grid article {
  position: relative;
  min-height: 245px;
  padding: 10px;
  overflow: hidden;
  border: 1px solid #dfe4eb;
  border-radius: 9px;
  text-align: center;
}
.goods-id,
.goods-limit {
  position: absolute;
  top: 7px;
  padding: 3px 6px;
  border-radius: 5px;
  font-size: 10px;
}
.goods-id {
  left: 7px;
  color: #2f77ed;
  background: #e9f1ff;
}
.goods-limit {
  right: 7px;
  color: #a86600;
  background: #fff5d8;
}
.goods-image {
  display: grid;
  height: 105px;
  place-items: center;
}
.goods-image img {
  max-width: 86px;
  max-height: 86px;
  object-fit: contain;
}
.goods-image > span {
  font-size: 50px;
}
.goods-grid h4 {
  margin: 4px 0 10px;
}
.goods-cost {
  min-height: 30px;
  color: #3280ee;
  font-size: 12px;
}
.goods-cost span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.goods-cost img {
  width: 22px;
  height: 22px;
  object-fit: contain;
}
.goods-buy {
  display: block;
  margin-top: 10px;
}
.goods-buy :deep(.btn) {
  width: 100%;
}
@media (max-width: 1100px) {
  .goods-grid {
    grid-template-columns: repeat(3, 1fr);
  }
  .stargazing-grid,
  .solar-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .solar-event-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 1023px) {
  .asset-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .activity-shell {
    display: block;
  }
  .activity-nav {
    display: grid;
    grid-template-columns: repeat(var(--activity-tab-count, 6), minmax(0, 1fr));
    gap: 3px;
    overflow: hidden;
    padding: 8px 5px;
  }
  .activity-nav button {
    min-width: 0;
    min-height: 78px;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 24px 30px;
    place-items: center;
    align-content: center;
    gap: 5px;
    padding: 7px 2px;
    text-align: center;
  }
  .activity-nav button + button { margin-top: 0; }
  .activity-nav button > span:last-child { display: grid; width: 100%; min-width: 0; height: 30px; place-items: center; }
  .activity-nav .nav-icon { width: 24px; height: 24px; border-radius: 0; background: transparent; font-size: 19px; }
  .activity-nav strong { width: 100%; overflow-wrap: anywhere; font-size: 12px; line-height: 1.25; }
  .activity-nav small {
    display: none;
  }
  .stargazing-grid,
  .solar-grid {
    grid-template-columns: 1fr;
  }
  .solar-event-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .goods-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .activity-card-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .section-title.actions {
    align-items: flex-start;
    flex-direction: column;
  }
}
@media (max-width: 560px) {
  .activity-list-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .activity-list-stats button + button { border-left: 0; border-radius: 0; }
  .activity-list-stats button:nth-child(n+3) { border-top: 1px solid var(--c-border); }
  .activity-list-stats button:last-child { grid-column: span 2; }
  .activity-card-grid { grid-template-columns: 1fr; }
  .goods-grid { grid-template-columns: 1fr; }
  .solar-event-grid { grid-template-columns: 1fr; }
  .solar-progress-dots { margin-left: auto; }
  .solar-progress-bar { align-items: flex-start; }
  .solar-season-tabs { gap: 5px; }
  .solar-season-tabs button { padding: 0 8px; font-size: 11px; }
}
</style>
