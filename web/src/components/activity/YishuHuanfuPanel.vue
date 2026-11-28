<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'

type Section = 'overview' | 'friends' | 'shop' | 'records'
interface Shop {
  gid: string
  own: boolean
  name: string
  avatar: string
  level: string
  price: string
  bonus: string
  totalPrice: string
  quota: string
  quotaCap: string
  quotaUsed: string
  canSell: boolean | null
  unlimited?: boolean
}
interface Goods { index: number, itemId: string, name: string, nameKnown: boolean, price: string, limit: string, image: string }
interface RecordItem { timestamp: number, gid: string, count: string, total: string, name: string, avatar: string, level: string, commission: string }
type Action = { type: 'sell', shop: Shop } | { type: 'exchange', goods: Goods } | null

const accountStore = useAccountStore()
const toast = useToastStore()
const accountId = computed(() => accountStore.currentAccountId || '')
const section = ref<Section>('overview')
const activity = ref<any>(null)
const activityLoading = ref(false)
const activityError = ref('')
const friends = ref<Shop[]>([])
const friendsLoading = ref(false)
const friendsError = ref('')
const scannedAt = ref(0)
const catalog = ref<Goods[]>([])
const catalogLoading = ref(false)
const records = ref<RecordItem[]>([])
const recordsLoading = ref(false)
const saving = ref(false)
const actionBusy = ref(false)
const pendingAction = ref<Action>(null)
const saleCount = ref(1)
const exchangeCount = ref(1)
const automation = ref({
  yishu_claim_seed: false,
  yishu_share: false,
  yishu_auto_sell: false,
  yishu_claim_commission: false,
  yishu_scan_friend_limit: 20,
  yishu_scan_interval_minutes: 30,
  yishu_sell_min_count: 1,
  yishu_sell_fallback_own: true,
})
const savedAutomation = ref({ ...automation.value })

const sections: Array<{ key: Section, label: string, icon: string }> = [
  { key: 'overview', label: '总览', icon: 'i-carbon-dashboard' },
  { key: 'friends', label: '好友比价', icon: 'i-carbon-compare' },
  { key: 'shop', label: '兑换商店', icon: 'i-carbon-store' },
  { key: 'records', label: '收购记录', icon: 'i-carbon-list' },
]
const confirmTitle = computed(() => pendingAction.value?.type === 'sell' ? '确认出售蜜薯' : '确认兑换商品')
const confirmMessage = computed(() => {
  if (pendingAction.value?.type === 'sell') {
    const shop = pendingAction.value.shop
    return `出售 ${saleCount.value} 个蜜薯至${shop.own ? '自己的铺子' : `${shop.name} 的铺子`}。成交价格和获得福气币以游戏服务器回包为准。`
  }
  if (pendingAction.value?.type === 'exchange') {
    const goods = pendingAction.value.goods
    return `兑换 ${goods.name} × ${exchangeCount.value}，预计消耗 ${formatNumber(Number(goods.price) * exchangeCount.value)} 福气币。`
  }
  return ''
})
const claimActions = computed(() => [
  { key: 'seed', label: '每日红薯种子', done: activity.value?.daily?.seedClaimed, enabled: activity.value?.actions?.claimSeed?.available },
  { key: 'share', label: '分享铺子', done: activity.value?.daily?.shared, enabled: activity.value?.actions?.share?.available },
  { key: 'commission', label: '收购提成', done: !activity.value?.commission?.claimable, enabled: activity.value?.commission?.claimable },
])

function money(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === '')
    return '--'
  return formatNumber(Number(value))
}
function formatNumber(value: number) {
  return (Number(value) || 0).toLocaleString('zh-CN')
}
function formatTime(seconds: number) {
  if (!seconds)
    return '--'
  return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false })
}
function headers(id = accountId.value) {
  return { headers: { 'x-account-id': id } }
}
function ensureCurrent(id: string, requestId: number, latest: number) {
  return accountId.value === id && requestId === latest
}

let requestSequence = 0
let friendsRequestSequence = 0
let catalogRequestSequence = 0
let recordsRequestSequence = 0
let saveSequence = 0
let actionSequence = 0
async function refreshActivity() {
  if (!accountId.value)
    return
  const id = accountId.value
  const requestId = ++requestSequence
  const settingsVersion = saveSequence
  activityLoading.value = true
  activityError.value = ''
  try {
    const [activityResponse, settingsResponse] = await Promise.all([
      api.get('/api/activity-center/yishuhuanfu', headers(id)),
      api.get('/api/settings', headers(id)),
    ])
    if (!ensureCurrent(id, requestId, requestSequence))
      return
    if (!activityResponse.data?.ok)
      throw new Error(activityResponse.data?.error || '读取活动失败')
    activity.value = activityResponse.data.data
    const saved = settingsResponse.data?.data?.automation || {}
    const nextAutomation = {
      ...automation.value,
      yishu_claim_seed: saved.yishu_claim_seed === true,
      yishu_share: saved.yishu_share === true,
      yishu_auto_sell: saved.yishu_auto_sell === true,
      yishu_claim_commission: saved.yishu_claim_commission === true,
      yishu_scan_friend_limit: Number(saved.yishu_scan_friend_limit) || 20,
      yishu_scan_interval_minutes: Number(saved.yishu_scan_interval_minutes) || 30,
      yishu_sell_min_count: Number(saved.yishu_sell_min_count) || 1,
      yishu_sell_fallback_own: saved.yishu_sell_fallback_own !== false,
    }
    if (settingsVersion === saveSequence) {
      automation.value = nextAutomation
      savedAutomation.value = { ...nextAutomation }
    }
  }
  catch (error: any) {
    if (ensureCurrent(id, requestId, requestSequence))
      activityError.value = error?.response?.data?.error || error?.message || '读取以薯换福失败'
  }
  finally {
    if (ensureCurrent(id, requestId, requestSequence))
      activityLoading.value = false
  }
}

async function scanFriends(force = false) {
  if (!accountId.value || friendsLoading.value)
    return
  const id = accountId.value
  const requestId = ++friendsRequestSequence
  friendsLoading.value = true
  friendsError.value = ''
  try {
    const { data } = await api.get('/api/activity-center/yishuhuanfu/friends', {
      ...headers(id),
      params: { limit: 100, force: force ? 1 : 0 },
    })
    if (accountId.value !== id || requestId !== friendsRequestSequence)
      return
    if (!data?.ok)
      throw new Error(data?.error || '好友铺子读取失败')
    friends.value = data.data?.shops || []
    scannedAt.value = Number(data.data?.scannedAt) || Date.now()
    if (data.data?.friendListError)
      friendsError.value = data.data.friendListError
    else if (data.data?.errorMessage)
      friendsError.value = data.data.errorMessage
  }
  catch (error: any) {
    if (accountId.value === id && requestId === friendsRequestSequence)
      friendsError.value = error?.response?.data?.error || error?.message || '好友铺子读取失败'
  }
  finally {
    if (accountId.value === id && requestId === friendsRequestSequence)
      friendsLoading.value = false
  }
}

async function loadCatalog() {
  if (!accountId.value || catalogLoading.value)
    return
  const id = accountId.value
  const requestId = ++catalogRequestSequence
  catalogLoading.value = true
  try {
    const { data } = await api.get('/api/activity-center/yishuhuanfu/catalog', headers(id))
    if (accountId.value === id && requestId === catalogRequestSequence && data?.ok)
      catalog.value = data.data || []
  }
  catch (error: any) {
    if (accountId.value === id && requestId === catalogRequestSequence)
      toast.error(error?.response?.data?.error || error?.message || '兑换目录读取失败')
  }
  finally {
    if (accountId.value === id && requestId === catalogRequestSequence)
      catalogLoading.value = false
  }
}

async function loadRecords() {
  if (!accountId.value || recordsLoading.value)
    return
  const id = accountId.value
  const requestId = ++recordsRequestSequence
  recordsLoading.value = true
  try {
    const { data } = await api.get('/api/activity-center/yishuhuanfu/records', headers(id))
    if (accountId.value === id && requestId === recordsRequestSequence && data?.ok)
      records.value = data.data || []
  }
  catch (error: any) {
    if (accountId.value === id && requestId === recordsRequestSequence)
      toast.error(error?.response?.data?.error || error?.message || '收购记录读取失败')
  }
  finally {
    if (accountId.value === id && requestId === recordsRequestSequence)
      recordsLoading.value = false
  }
}

watch(section, (next) => {
  if (next === 'friends')
    void scanFriends()
  if (next === 'shop')
    void loadCatalog()
  if (next === 'records')
    void loadRecords()
})

watch(accountId, (id) => {
  requestSequence += 1
  friendsRequestSequence += 1
  catalogRequestSequence += 1
  recordsRequestSequence += 1
  saveSequence += 1
  actionSequence += 1
  activity.value = null
  activityLoading.value = false
  activityError.value = ''
  friends.value = []
  friendsLoading.value = false
  friendsError.value = ''
  catalog.value = []
  catalogLoading.value = false
  records.value = []
  recordsLoading.value = false
  scannedAt.value = 0
  automation.value = {
    yishu_claim_seed: false,
    yishu_share: false,
    yishu_auto_sell: false,
    yishu_claim_commission: false,
    yishu_scan_friend_limit: 20,
    yishu_scan_interval_minutes: 30,
    yishu_sell_min_count: 1,
    yishu_sell_fallback_own: true,
  }
  savedAutomation.value = { ...automation.value }
  saving.value = false
  actionBusy.value = false
  section.value = 'overview'
  pendingAction.value = null
  if (id)
    void refreshActivity()
}, { immediate: true })

async function saveSetting(key: keyof typeof automation.value, value: boolean | number) {
  const id = accountId.value
  if (!id || saving.value)
    return
  const requestId = ++saveSequence
  const old = savedAutomation.value[key]
  ;(automation.value as any)[key] = value
  saving.value = true
  try {
    const { data } = await api.post('/api/automation', { [key]: value }, headers(id))
    if (!data?.ok)
      throw new Error(data?.error || '保存自动设置失败')
    if (accountId.value === id && requestId === saveSequence) {
      ;(savedAutomation.value as any)[key] = value
    }
  }
  catch (error: any) {
    if (accountId.value === id && requestId === saveSequence) {
      ;(automation.value as any)[key] = old
      toast.error(error?.response?.data?.error || error?.message || '保存自动设置失败')
    }
  }
  finally {
    if (accountId.value === id && requestId === saveSequence)
      saving.value = false
  }
}

function saveNumericSetting(key: 'yishu_scan_friend_limit' | 'yishu_scan_interval_minutes' | 'yishu_sell_min_count', event: Event) {
  const input = event.target as HTMLInputElement
  const bounds = key === 'yishu_scan_friend_limit'
    ? { min: 1, max: 100 }
    : key === 'yishu_scan_interval_minutes'
      ? { min: 5, max: 720 }
      : { min: 1, max: 10000 }
  const parsed = Number(input.value)
  const value = Math.max(bounds.min, Math.min(bounds.max, Number.isFinite(parsed) ? Math.trunc(parsed) : bounds.min))
  input.value = String(value)
  void saveSetting(key, value)
}

function beginSell(shop: Shop) {
  if (!activity.value?.sweetPotato?.balanceKnown) {
    toast.error('蜜薯数量暂时未知，请刷新后再试')
    return
  }
  saleCount.value = Math.max(1, Number(activity.value.sweetPotato.balance) || 1)
  pendingAction.value = { type: 'sell', shop }
}

function beginExchange(goods: Goods) {
  exchangeCount.value = 1
  pendingAction.value = { type: 'exchange', goods }
}

async function confirmAction() {
  if (!pendingAction.value || !accountId.value || actionBusy.value)
    return
  const id = accountId.value
  const action = pendingAction.value
  const requestId = ++actionSequence
  actionBusy.value = true
  try {
    if (action.type === 'sell') {
      const { data } = await api.post('/api/activity-center/yishuhuanfu/sell', {
        friendGid: action.shop.own ? null : action.shop.gid,
        count: saleCount.value,
      }, headers(id))
      if (!data?.ok)
        throw new Error(data?.error || '出售失败')
      if (accountId.value !== id || requestId !== actionSequence)
        return
      toast.success(`已出售 ${data.data.count} 个蜜薯，获得 ${money(data.data.income)} 福气币`)
      await refreshActivity()
      if (section.value === 'friends')
        await scanFriends(true)
      if (section.value === 'records')
        await loadRecords()
    }
    else {
      const { data } = await api.post('/api/activity-center/yishuhuanfu/exchange', {
        index: action.goods.index,
        count: exchangeCount.value,
      }, headers(id))
      if (!data?.ok)
        throw new Error(data?.error || '兑换失败')
      if (accountId.value !== id || requestId !== actionSequence)
        return
      toast.success(`兑换成功：${data.data.reward?.name || action.goods.name} × ${data.data.count}`)
      await refreshActivity()
      await loadCatalog()
    }
    if (accountId.value === id && requestId === actionSequence)
      pendingAction.value = null
  }
  catch (error: any) {
    if (accountId.value === id && requestId === actionSequence)
      toast.error(error?.response?.data?.error || error?.message || '活动操作失败；请先刷新核对状态')
  }
  finally {
    if (accountId.value === id && requestId === actionSequence)
      actionBusy.value = false
  }
}

async function runClaimAction(key: 'seed' | 'share' | 'commission') {
  if (!accountId.value || actionBusy.value)
    return
  const id = accountId.value
  const requestId = ++actionSequence
  const path = key === 'seed' ? '/seed/claim' : key === 'share' ? '/share' : '/commission/claim'
  actionBusy.value = true
  try {
    const { data } = await api.post(`/api/activity-center/yishuhuanfu${path}`, {}, headers(id))
    if (!data?.ok)
      throw new Error(data?.error || '操作失败')
    if (accountId.value !== id || requestId !== actionSequence)
      return
    const result = data.data || {}
    toast.success(key === 'seed' ? `领取红薯种子 ${result.count} 个` : key === 'share' ? '铺子分享完成' : `领取收购提成 ${money(result.amount)} 福气币`)
    await refreshActivity()
    if (key === 'commission' && section.value === 'records')
      await loadRecords()
  }
  catch (error: any) {
    if (accountId.value === id && requestId === actionSequence)
      toast.error(error?.response?.data?.error || error?.message || '操作失败；请刷新核对状态')
  }
  finally {
    if (accountId.value === id && requestId === actionSequence)
      actionBusy.value = false
  }
}
</script>

<template>
  <section class="yishu-panel">
    <header class="yishu-heading">
      <div class="yishu-title">
        <span class="yishu-mark"><i class="i-carbon-sprout" /></span>
        <div>
          <h2>以薯换福</h2>
          <p v-if="activity">
            {{ formatTime(activity.startTime) }} 至 {{ formatTime(activity.endTime) }}
          </p>
          <p v-else>
            活动状态、铺子行情与兑换
          </p>
        </div>
        <span v-if="activity" class="yishu-status" :class="activity.active ? 'active' : 'closed'">{{ activity.active ? '活动进行中' : '活动未开放' }}</span>
      </div>
      <BaseButton size="sm" variant="secondary" aria-label="刷新以薯换福" title="刷新以薯换福" :disabled="activityLoading" @click="refreshActivity">
        <i class="i-carbon-renew" :class="{ spinning: activityLoading }" />
      </BaseButton>
    </header>

    <nav class="yishu-sections" aria-label="以薯换福页面">
      <button v-for="item in sections" :key="item.key" type="button" :class="{ active: section === item.key }" @click="section = item.key">
        <i :class="item.icon" />
        {{ item.label }}
      </button>
    </nav>

    <div v-if="activityError" class="yishu-error" role="alert">
      <i class="i-carbon-warning-alt" />
      <span>{{ activityError }}</span>
      <BaseButton size="sm" variant="secondary" @click="refreshActivity">
        重试
      </BaseButton>
    </div>
    <UiStatePanel v-else-if="activityLoading && !activity" kind="loading" title="正在读取" description="正在读取活动状态和背包数量" compact />
    <UiStatePanel v-else-if="!activity" kind="empty" title="暂时无法读取活动" description="账号在线后重试" action-label="刷新" compact @retry="refreshActivity" />
    <template v-else>
      <div v-if="section === 'overview'" class="yishu-section-content">
        <div class="yishu-metrics">
          <article class="yishu-metric seed">
            <img v-if="activity.seed.image" :src="activity.seed.image" alt="">
            <i v-else class="i-carbon-sprout" />
            <div><small>红薯种子</small><strong>{{ activity.seed.balanceKnown ? money(activity.seed.balance) : '--' }}</strong></div>
          </article>
          <article class="yishu-metric potato">
            <img v-if="activity.sweetPotato.image" :src="activity.sweetPotato.image" alt="">
            <i v-else class="i-carbon-wheat" />
            <div><small>蜜薯</small><strong>{{ activity.sweetPotato.balanceKnown ? money(activity.sweetPotato.balance) : '--' }}</strong></div>
          </article>
          <article class="yishu-metric coin">
            <img v-if="activity.luckCoin.image" :src="activity.luckCoin.image" alt="">
            <i v-else class="i-carbon-currency" />
            <div><small>福气币</small><strong>{{ activity.luckCoin.balanceKnown ? money(activity.luckCoin.balance) : '--' }}</strong></div>
          </article>
          <article class="yishu-metric price">
            <i class="i-carbon-chart-line" />
            <div><small>今日收购价</small><strong>{{ activity.shop.priceKnown ? money(activity.shop.estimatedPrice) : '未生成' }}</strong></div>
          </article>
          <article class="yishu-metric commission">
            <i class="i-carbon-wallet" />
            <div><small>待领提成</small><strong>{{ money(activity.commission.pending) }}</strong></div>
          </article>
        </div>
        <p v-if="activity.balanceError" class="yishu-inline-note">
          背包数量暂不可用：{{ activity.balanceError }}
        </p>
        <p v-else-if="activity.balanceStale" class="yishu-inline-note">
          当前数量来自上次读取，刷新后会重新核对。
        </p>

        <div class="yishu-actions-block">
          <div class="yishu-section-heading">
            <div><h3>每日操作</h3><p>完成后会以服务器状态为准</p></div>
          </div>
          <div class="yishu-action-row">
            <article v-for="item in claimActions" :key="item.key">
              <span><i :class="item.key === 'seed' ? 'i-carbon-sprout' : item.key === 'share' ? 'i-carbon-share' : 'i-carbon-wallet'" />{{ item.label }}</span>
              <BaseButton
                size="sm"
                :variant="item.done ? 'secondary' : 'primary'"
                :disabled="item.done || !item.enabled || !activity.active || actionBusy"
                @click="runClaimAction(item.key as 'seed' | 'share' | 'commission')"
              >
                {{ item.done ? '已完成' : item.key === 'commission' ? '领取' : item.key === 'seed' ? '领取' : '分享' }}
              </BaseButton>
            </article>
            <article v-if="Number(activity.sweetPotato.balance) > 0">
              <span><i class="i-carbon-store" />出售给自家铺子</span>
              <BaseButton size="sm" variant="secondary" :disabled="!activity.active || !activity.sweetPotato.balanceKnown" @click="beginSell({ gid: activity.shop.gid, own: true, name: '我的铺子', avatar: '', level: '0', price: activity.shop.price, bonus: activity.shop.bonus, totalPrice: activity.shop.estimatedPrice || '0', quota: '0', quotaCap: '0', quotaUsed: '0', canSell: null })">
                出售
              </BaseButton>
            </article>
          </div>
        </div>

        <div class="yishu-actions-block">
          <div class="yishu-section-heading">
            <div><h3>自动任务</h3><p>按账号保存；兑换商品始终手动确认</p></div>
          </div>
          <div class="yishu-switch-grid">
            <div class="yishu-switch-row">
              <BaseSwitch :model-value="automation.yishu_claim_seed" label="自动领取红薯种子" :disabled="saving || !activity.active" @update:model-value="value => saveSetting('yishu_claim_seed', !!value)" />
            </div>
            <div class="yishu-switch-row">
              <BaseSwitch :model-value="automation.yishu_share" label="自动分享铺子" :disabled="saving || !activity.active" @update:model-value="value => saveSetting('yishu_share', !!value)" />
            </div>
            <div class="yishu-switch-row">
              <BaseSwitch :model-value="automation.yishu_auto_sell" label="自动出售已有蜜薯" :disabled="saving || !activity.active" @update:model-value="value => saveSetting('yishu_auto_sell', !!value)" />
            </div>
            <div class="yishu-switch-row">
              <BaseSwitch :model-value="automation.yishu_claim_commission" label="自动领取收购提成" :disabled="saving || !activity.active" @update:model-value="value => saveSetting('yishu_claim_commission', !!value)" />
            </div>
          </div>
          <div v-if="automation.yishu_auto_sell" class="yishu-sell-settings">
            <label>比价好友数<input :value="automation.yishu_scan_friend_limit" type="number" min="1" max="100" :disabled="saving" @change="saveNumericSetting('yishu_scan_friend_limit', $event)"></label>
            <label>比价间隔（分钟）<input :value="automation.yishu_scan_interval_minutes" type="number" min="5" max="720" :disabled="saving" @change="saveNumericSetting('yishu_scan_interval_minutes', $event)"></label>
            <label>起卖数量<input :value="automation.yishu_sell_min_count" type="number" min="1" max="10000" :disabled="saving" @change="saveNumericSetting('yishu_sell_min_count', $event)"></label>
            <div class="yishu-switch-row own-fallback">
              <BaseSwitch :model-value="automation.yishu_sell_fallback_own" label="好友额度不足时卖给自家铺子" :disabled="saving" @update:model-value="value => saveSetting('yishu_sell_fallback_own', !!value)" />
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="section === 'friends'" class="yishu-section-content">
        <div class="yishu-section-heading friends-heading">
          <div><h3>好友铺子行情</h3><p>{{ scannedAt ? `最近比价 ${formatTime(Math.floor(scannedAt / 1000))}` : '按收购单价排序' }}</p></div>
          <BaseButton size="sm" variant="secondary" :disabled="friendsLoading" @click="scanFriends(true)">
            <i class="i-carbon-renew" :class="{ spinning: friendsLoading }" />重新比价
          </BaseButton>
        </div>
        <p v-if="friendsError" class="yishu-inline-note" role="status">
          {{ friendsError }}
        </p>
        <div v-if="friendsLoading && !friends.length" class="yishu-empty">
          正在查询好友铺子行情…
        </div>
        <div v-else-if="friends.length" class="yishu-shop-list">
          <article v-for="(shop, index) in friends" :key="shop.gid" class="yishu-shop-row">
            <span class="yishu-rank">{{ index + 1 }}</span>
            <img v-if="shop.avatar" :src="shop.avatar" alt="" class="yishu-avatar">
            <span v-else class="yishu-avatar placeholder"><i class="i-carbon-user-avatar" /></span>
            <div class="yishu-shop-name">
              <strong>{{ shop.name }}<small v-if="shop.own">我的铺子</small></strong><small>等级 {{ shop.level }}</small>
            </div>
            <div class="yishu-shop-price">
              <strong>{{ money(shop.totalPrice) }}</strong><small>基础 {{ money(shop.price) }} + 加成 {{ money(shop.bonus) }}</small>
            </div>
            <div class="yishu-shop-quota">
              <strong>{{ shop.unlimited ? '不限' : money(shop.quota) }}</strong><small>剩余额度</small>
            </div>
            <span class="yishu-can-sell" :class="shop.canSell === false ? 'closed' : shop.canSell === true ? 'open' : 'unknown'">{{ shop.canSell === false ? '暂停收购' : shop.canSell === true ? '可收购' : '状态未知' }}</span>
            <BaseButton v-if="Number(activity.sweetPotato.balance) > 0" size="sm" :disabled="!activity.active || !activity.sweetPotato.balanceKnown || shop.canSell === false" @click="beginSell(shop)">
              出售
            </BaseButton>
          </article>
        </div>
        <div v-else class="yishu-empty">
          {{ friendsError ? '暂时无法比价' : '暂无可查询的好友铺子' }}
        </div>
      </div>

      <div v-else-if="section === 'shop'" class="yishu-section-content">
        <div class="yishu-section-heading">
          <div><h3>兑换商店</h3><p>兑换前会重新核对福气币、价格和限购数量</p></div>
          <BaseButton size="sm" variant="secondary" :disabled="catalogLoading" @click="loadCatalog">
            <i class="i-carbon-renew" :class="{ spinning: catalogLoading }" />刷新目录
          </BaseButton>
        </div>
        <div v-if="catalogLoading && !catalog.length" class="yishu-empty">
          正在读取兑换目录…
        </div>
        <div v-else-if="catalog.length" class="yishu-goods-list">
          <article v-for="goods in catalog" :key="goods.index" class="yishu-goods-row">
            <img v-if="goods.image" :src="goods.image" alt="" class="yishu-goods-image">
            <span v-else class="yishu-goods-image placeholder"><i class="i-carbon-gift" /></span>
            <div class="yishu-goods-copy">
              <strong>{{ goods.name }}</strong><small>第 {{ goods.index }} 档 · 限购 {{ money(goods.limit) }}</small>
            </div>
            <span class="yishu-goods-price"><i class="i-carbon-currency" />{{ money(goods.price) }}</span>
            <BaseButton size="sm" :disabled="!activity.active" @click="beginExchange(goods)">
              兑换
            </BaseButton>
          </article>
        </div>
        <div v-else class="yishu-empty">
          当前没有兑换商品
        </div>
      </div>

      <div v-else class="yishu-section-content">
        <div class="yishu-section-heading">
          <div><h3>收购记录</h3><p>显示最近 30 条好友卖入自家铺子的记录</p></div>
          <BaseButton size="sm" variant="secondary" :disabled="recordsLoading" @click="loadRecords">
            <i class="i-carbon-renew" :class="{ spinning: recordsLoading }" />刷新记录
          </BaseButton>
        </div>
        <div v-if="recordsLoading && !records.length" class="yishu-empty">
          正在读取收购记录…
        </div>
        <div v-else-if="records.length" class="yishu-records-wrap">
          <table class="yishu-records">
            <thead><tr><th>时间</th><th>卖家</th><th>数量</th><th>收购金额</th><th>提成</th></tr></thead>
            <tbody>
              <tr v-for="record in records" :key="`${record.timestamp}-${record.gid}-${record.count}`">
                <td>{{ formatTime(record.timestamp) }}</td>
                <td><span class="record-name"><img v-if="record.avatar" :src="record.avatar" alt=""><i v-else class="i-carbon-user-avatar" />{{ record.name }}</span></td>
                <td>{{ money(record.count) }} 个</td><td>{{ money(record.total) }}</td><td>{{ money(record.commission) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else class="yishu-empty">
          暂无收购记录
        </div>
      </div>
    </template>

    <ConfirmModal
      :show="!!pendingAction"
      :title="confirmTitle"
      :message="confirmMessage"
      :confirm-text="pendingAction?.type === 'sell' ? '确认出售' : '确认兑换'"
      :loading="actionBusy"
      @cancel="pendingAction = null"
      @confirm="confirmAction"
    >
      <template #default>
        <div v-if="pendingAction?.type === 'sell'" class="yishu-count-field">
          <label>出售数量<input v-model.number="saleCount" type="number" min="1" :max="Number(activity?.sweetPotato?.balance) || 1"></label>
        </div>
        <div v-if="pendingAction?.type === 'exchange'" class="yishu-count-field">
          <label>兑换数量<input v-model.number="exchangeCount" type="number" min="1" :max="Number(pendingAction.goods.limit) || 999"></label>
        </div>
      </template>
    </ConfirmModal>
  </section>
</template>

<style scoped>
.yishu-panel {
  display: grid;
  min-width: 0;
  gap: 14px;
  color: var(--c-text);
}
.yishu-heading,
.yishu-title,
.yishu-section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.yishu-title {
  justify-content: flex-start;
  min-width: 0;
}
.yishu-title h2,
.yishu-section-heading h3 {
  margin: 0;
  font-size: 15px;
  line-height: 1.35;
}
.yishu-title p,
.yishu-section-heading p {
  margin: 3px 0 0;
  color: var(--c-text-dim);
  font-size: 11px;
  line-height: 1.4;
}
.yishu-mark {
  display: grid;
  flex: 0 0 34px;
  width: 34px;
  height: 34px;
  place-items: center;
  color: #2e9b69;
  border: 1px solid #c9e7d8;
  border-radius: 6px;
  background: #edf8f1;
  font-size: 19px;
}
.yishu-status {
  margin-left: 4px;
  padding: 3px 7px;
  border: 1px solid var(--c-border);
  border-radius: 4px;
  color: var(--c-text-dim);
  font-size: 10px;
  white-space: nowrap;
}
.yishu-status.active {
  color: #197a50;
  border-color: #b8dfc9;
  background: #eff9f3;
}
.yishu-status.closed {
  color: #925b32;
  border-color: #ecd6bd;
  background: #fff8ef;
}
.yishu-sections {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--c-border);
}
.yishu-sections button {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border: 1px solid transparent;
  border-radius: 5px;
  color: var(--c-text-dim);
  background: transparent;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.yishu-sections button.active {
  color: var(--c-accent);
  border-color: color-mix(in srgb, var(--c-accent) 20%, var(--c-border));
  background: color-mix(in srgb, var(--c-accent) 8%, var(--c-surface));
}
.yishu-sections i {
  font-size: 14px;
}
.yishu-section-content {
  display: grid;
  min-width: 0;
  gap: 14px;
}
.yishu-metrics {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}
.yishu-metric {
  display: flex;
  min-width: 0;
  min-height: 62px;
  align-items: center;
  gap: 9px;
  padding: 9px;
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-surface);
}
.yishu-metric > img,
.yishu-metric > i {
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  color: #389c6e;
  object-fit: contain;
  font-size: 21px;
}
.yishu-metric.potato > i {
  color: #d29442;
}
.yishu-metric.coin > i {
  color: #d2a23e;
}
.yishu-metric.price > i {
  color: #3988d7;
}
.yishu-metric.commission > i {
  color: #a16bc1;
}
.yishu-metric div {
  display: grid;
  min-width: 0;
  gap: 3px;
}
.yishu-metric small {
  color: var(--c-text-dim);
  font-size: 10px;
}
.yishu-metric strong {
  overflow: hidden;
  font-size: 14px;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.yishu-inline-note {
  margin: 0;
  padding: 8px 10px;
  border-left: 3px solid #d6a142;
  color: var(--c-text-dim);
  background: #fff9ed;
  font-size: 11px;
  line-height: 1.45;
}
.yishu-actions-block {
  display: grid;
  gap: 9px;
  padding-top: 11px;
  border-top: 1px solid var(--c-border);
}
.yishu-action-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}
.yishu-action-row article {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 9px;
  border: 1px solid var(--c-border);
  border-radius: 5px;
  background: var(--c-surface);
}
.yishu-action-row article > span {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 7px;
  font-size: 11px;
}
.yishu-action-row article > span i {
  flex: 0 0 auto;
  color: var(--c-accent);
  font-size: 15px;
}
.yishu-switch-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}
.yishu-switch-row {
  display: flex;
  min-height: 38px;
  align-items: center;
  padding: 6px 9px;
  border: 1px solid var(--c-border);
  border-radius: 5px;
  background: var(--c-surface);
}
.yishu-sell-settings {
  display: grid;
  grid-template-columns: repeat(3, minmax(100px, 1fr));
  align-items: end;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--c-border);
  border-radius: 5px;
  background: color-mix(in srgb, var(--c-accent) 3%, var(--c-surface));
}
.yishu-sell-settings > label,
.yishu-count-field label {
  display: grid;
  gap: 5px;
  color: var(--c-text-dim);
  font-size: 11px;
}
.yishu-sell-settings input,
.yishu-count-field input {
  width: 100%;
  min-width: 0;
  height: 29px;
  padding: 4px 7px;
  border: 1px solid var(--c-border);
  border-radius: 4px;
  color: var(--c-text);
  background: var(--c-surface);
  font: inherit;
  font-size: 12px;
}
.own-fallback {
  grid-column: 1 / -1;
}
.yishu-error {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px;
  border: 1px solid #edc9c5;
  border-radius: 5px;
  color: #b53e39;
  background: #fff7f6;
  font-size: 12px;
}
.yishu-error span {
  flex: 1;
  min-width: 0;
}
.friends-heading {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--c-border);
}
.yishu-shop-list,
.yishu-goods-list {
  display: grid;
  gap: 6px;
}
.yishu-shop-row {
  display: grid;
  grid-template-columns: 24px 32px minmax(100px, 1.5fr) minmax(100px, 1fr) minmax(72px, 0.7fr) 64px auto;
  min-height: 51px;
  align-items: center;
  gap: 9px;
  padding: 6px 8px;
  border: 1px solid var(--c-border);
  border-radius: 5px;
  background: var(--c-surface);
}
.yishu-rank {
  color: var(--c-text-dim);
  font-size: 11px;
  text-align: center;
}
.yishu-avatar {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  object-fit: cover;
}
.placeholder {
  display: grid;
  place-items: center;
  color: var(--c-text-dim);
  background: var(--c-border);
}
.yishu-shop-name,
.yishu-shop-price,
.yishu-shop-quota {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.yishu-shop-name strong {
  display: flex;
  overflow: hidden;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.yishu-shop-name small,
.yishu-shop-price small,
.yishu-shop-quota small {
  color: var(--c-text-dim);
  font-size: 10px;
}
.yishu-shop-name strong small {
  color: var(--c-accent);
}
.yishu-shop-price strong {
  font-size: 12px;
  color: #197a50;
}
.yishu-shop-quota strong {
  font-size: 11px;
}
.yishu-can-sell {
  justify-self: start;
  padding: 3px 5px;
  border-radius: 4px;
  font-size: 10px;
  white-space: nowrap;
}
.yishu-can-sell.open {
  color: #197a50;
  background: #eff9f3;
}
.yishu-can-sell.closed {
  color: #b53e39;
  background: #fff0ee;
}
.yishu-can-sell.unknown {
  color: #8b6b2e;
  background: #fff8e9;
}
.yishu-goods-row {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) minmax(90px, auto) auto;
  min-height: 54px;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border: 1px solid var(--c-border);
  border-radius: 5px;
}
.yishu-goods-image {
  width: 38px;
  height: 38px;
  object-fit: contain;
}
.yishu-goods-copy {
  display: grid;
  min-width: 0;
  gap: 3px;
}
.yishu-goods-copy strong {
  font-size: 12px;
}
.yishu-goods-copy small {
  color: var(--c-text-dim);
  font-size: 10px;
}
.yishu-goods-price {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #b28628;
  font-size: 12px;
  white-space: nowrap;
}
.yishu-records-wrap {
  overflow-x: auto;
  border: 1px solid var(--c-border);
  border-radius: 5px;
}
.yishu-records {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
}
.yishu-records th,
.yishu-records td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--c-border);
  text-align: left;
  white-space: nowrap;
}
.yishu-records th {
  color: var(--c-text-dim);
  background: color-mix(in srgb, var(--c-accent) 4%, var(--c-surface));
  font-weight: 600;
}
.yishu-records tbody tr:last-child td {
  border-bottom: 0;
}
.record-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.record-name img {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  object-fit: cover;
}
.yishu-empty {
  display: grid;
  min-height: 96px;
  place-items: center;
  color: var(--c-text-dim);
  border: 1px dashed var(--c-border);
  border-radius: 5px;
  font-size: 12px;
}
.yishu-count-field {
  margin: -20px 0 18px;
}
.yishu-count-field label {
  display: grid;
  gap: 5px;
  color: var(--c-text-dim);
  font-size: 11px;
}
.yishu-count-field input {
  width: 100%;
  height: 30px;
  padding: 4px 7px;
  border: 1px solid var(--c-border);
  border-radius: 4px;
  color: var(--c-text);
  background: var(--c-surface);
  font: inherit;
  font-size: 12px;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.spinning {
  animation: spin 0.7s linear infinite;
}
@media (max-width: 920px) {
  .yishu-metrics {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .yishu-shop-row {
    grid-template-columns: 22px 30px minmax(90px, 1fr) minmax(85px, 0.9fr) auto;
  }
  .yishu-shop-quota {
    display: none;
  }
}
@media (max-width: 600px) {
  .yishu-heading {
    align-items: flex-start;
  }
  .yishu-status {
    margin-left: auto;
  }
  .yishu-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .yishu-action-row,
  .yishu-switch-grid {
    grid-template-columns: 1fr;
  }
  .yishu-sell-settings {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .yishu-shop-row {
    grid-template-columns: 20px 28px minmax(70px, 1fr) minmax(70px, auto);
    gap: 6px;
  }
  .yishu-shop-price {
    text-align: right;
  }
  .yishu-shop-price small {
    display: none;
  }
  .yishu-can-sell {
    display: none;
  }
  .yishu-goods-row {
    grid-template-columns: 38px minmax(0, 1fr) auto;
    gap: 7px;
  }
  .yishu-goods-price {
    grid-column: 2;
  }
  .yishu-goods-row > .btn {
    grid-column: 3;
    grid-row: 1 / span 2;
  }
}
</style>
