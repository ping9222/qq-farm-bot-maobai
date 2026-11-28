<script setup lang="ts">
import type { PetDiaryAutomationKey, PetItem, PetTreasure } from '@/stores/pet-diary'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { usePetDiaryStore } from '@/stores/pet-diary'
import { useToastStore } from '@/stores/toast'
import PetTreasurePanel from './PetTreasurePanel.vue'

type PetDiarySection = 'home' | 'stories' | 'shop' | 'solar'
type FriendFilter = 'all' | 'online' | 'guard'

const props = withDefaults(defineProps<{ section?: PetDiarySection }>(), { section: 'home' })
const accountStore = useAccountStore()
const friends = useFriendStore()
const diary = usePetDiaryStore()
const toast = useToastStore()
const { activity: pet, pending, error, notice, stale, records, plunderRecords, friend, automation, automationLoading, automationSaving, automationError } = storeToRefs(diary)

const scrollViewport = ref<HTMLElement | null>(null)
const walletMenu = ref<HTMLDetailsElement | null>(null)
const exchangeDialog = ref<HTMLDialogElement | null>(null)
const recordDialog = ref<HTMLDialogElement | null>(null)
const friendDialog = ref<HTMLDialogElement | null>(null)
const automationDialog = ref<HTMLDialogElement | null>(null)
const treasurePanel = ref<InstanceType<typeof PetTreasurePanel> | null>(null)
const selectedGoodsId = ref('')
const selectedTermId = ref('')
const friendId = ref('')
const friendFilter = ref<FriendFilter>('all')
const quantities = ref<Record<string, number>>({})
const logKind = ref<'interact' | 'plunder'>('interact')
const clientNow = ref(Date.now())
const offset = ref(0)
const timer = window.setInterval(() => clientNow.value = Date.now(), 1000)

const automationGroups: Array<{
  title: string
  description: string
  items: Array<{ key: PetDiaryAutomationKey, label: string, description: string, icon: string }>
}> = [
  {
    title: '奖励领取',
    description: '检测到奖励可领取时自动领取，未开放和已领取状态会静默跳过。',
    items: [
      { key: 'pet_diary_seed_auto_claim', label: '自动领取种子礼包', description: '每天检测并领取免费稀有种子礼包', icon: 'i-carbon-gift' },
      { key: 'pet_diary_dog_auto_claim', label: '自动领取永久比熊', description: '比熊成年且奖励可领时自动领取', icon: 'i-fas-dog' },
      { key: 'pet_diary_escort_auto_claim', label: '自动领取护送奖励', description: '宝藏护送完成后自动收取奖励', icon: 'i-carbon-delivery' },
      { key: 'pet_diary_compensation_auto_claim', label: '自动领取被夺补偿', description: '存在被夺补偿时自动领取', icon: 'i-carbon-ibm-cloud-security-compliance-center' },
    ],
  },
  {
    title: '成长互动',
    description: '只在对应成长阶段执行，并检查元气糕余额和当日次数。',
    items: [
      { key: 'pet_diary_feed_auto', label: '幼年期自动投喂', description: '幼年期自动投喂至当日上限或元气糕不足', icon: 'i-carbon-cafe' },
      { key: 'pet_diary_treasure_auto', label: '成年后自动寻宝', description: '成年后自动寻宝至当日上限或元气糕不足', icon: 'i-carbon-search-locate' },
    ],
  },
]

const sectionMeta: Record<PetDiarySection, { title: string, subtitle: string }> = {
  home: { title: '比熊之家', subtitle: '照顾比熊成长，成年后开启寻宝与护送' },
  stories: { title: '爪印手记', subtitle: '解锁成长照片，查看互动故事并领取礼包' },
  shop: { title: '拾物小铺', subtitle: '使用幸运星兑换萌宠日记限定奖励' },
  solar: { title: '节令小礼', subtitle: '查看节令开放状态并领取对应奖励' },
}
const art = (file: string) => `/activity-assets/pet-diary/${file}.png`
const meta = computed(() => sectionMeta[props.section])
const now = computed(() => clientNow.value + offset.value)
const busy = computed(() => !!pending.value || stale.value || !pet.value?.active)
const growthPercent = computed(() => Math.min(100, (pet.value?.nurture.growth || 0) / (pet.value?.nurture.adultGrowth || 1) * 100))
const luckyStars = computed(() => pet.value?.balances.find(item => item.id === '1029'))
const energyCake = computed(() => {
  const id = pet.value?.nurture.feedCosts[0]?.id || pet.value?.hunt.costs[0]?.id
  return id ? pet.value?.balances.find(item => item.id === id) : undefined
})
const seedRewards = computed(() => pet.value?.seeds.days.find(day => day.claimable && !day.claimed)?.rewards || pet.value?.seeds.days[0]?.rewards || [])
const claimableTreasures = computed(() => pet.value?.treasures.some(readyTreasure) || false)
const escortingCount = computed(() => pet.value?.treasures.filter(t => t.status === 2 && !readyTreasure(t)).length || 0)
const waitingCount = computed(() => pet.value?.treasures.filter(t => t.status === 1).length || 0)
const equippedCharm = computed(() => pet.value?.charms.equipped[0])
const recordEntries = computed(() => logKind.value === 'plunder' ? plunderRecords.value : records.value)
const currentTerm = computed(() => {
  const terms = pet.value?.solarTerms?.terms || []
  return terms.find(term => term.id === selectedTermId.value)
    || terms.find(term => Number(term.startTime) * 1000 <= now.value && Number(term.endTime) * 1000 >= now.value)
    || terms[0]
})
const exchangeItem = computed(() => pet.value?.shop.find(goods => goods.id === selectedGoodsId.value))
const exchangeQuantity = computed({
  get: () => quantities.value[selectedGoodsId.value] ?? 1,
  set: value => quantities.value[selectedGoodsId.value] = value,
})
const exchangeLimit = computed(() => Math.min(9999, Number(exchangeItem.value?.remaining ?? 9999)))
const validQuantity = computed(() => Number.isSafeInteger(exchangeQuantity.value) && exchangeQuantity.value > 0 && exchangeQuantity.value <= exchangeLimit.value)
const exchangeCosts = computed(() => validQuantity.value ? exchangeItem.value?.costs.map(item => ({ ...item, count: String(BigInt(item.count) * BigInt(exchangeQuantity.value)) })) || [] : [])
const affordableQuantity = computed(() => {
  let limit = BigInt(exchangeLimit.value)
  for (const item of exchangeItem.value?.costs || []) {
    const balance = pet.value?.balances.find(entry => entry.id === item.id)
    if (!balance?.known)
      return 0
    const cost = BigInt(item.count)
    if (cost > 0n && BigInt(balance.count) / cost < limit)
      limit = BigInt(balance.count) / cost
  }
  return Number(limit)
})
const canExchange = computed(() => !busy.value && exchangeItem.value?.exchangeable && validQuantity.value && exchangeQuantity.value <= affordableQuantity.value)
const friendRows = computed<any[]>(() => friends.friends)
const filteredFriends = computed(() => friendRows.value.filter((entry: any) => {
  if (friendFilter.value === 'online')
    return isFriendOnline(entry)
  if (friendFilter.value === 'guard')
    return isGuardDog(entry)
  return true
}))
const onlineFriendCount = computed(() => friendRows.value.filter(isFriendOnline).length)
const guardFriendCount = computed(() => friendRows.value.filter(isGuardDog).length)
const selectedFriendProfile = computed(() => friendRows.value.find((entry: any) => String(entry?.gid || '') === friendId.value))
const activityRemaining = computed(() => {
  if (!pet.value?.active)
    return '活动已结束'
  const hours = Math.max(0, Math.ceil((pet.value.endTime - now.value) / 3600000))
  return `剩余 ${Math.floor(hours / 24)} 天 ${hours % 24} 小时`
})
const feedHint = computed(() => {
  if (!pet.value?.active || !pet.value.nurture.initialized)
    return ''
  const count = pet.value.nurture.adult ? pet.value.hunt.count : pet.value.nurture.feedCount
  const limit = pet.value.nurture.adult ? pet.value.hunt.limit : pet.value.nurture.feedLimit
  if (count >= limit)
    return pet.value.nurture.adult ? '今日寻宝次数已用完' : '今日投喂次数已用完'
  return ''
})

function accountId() {
  return String(accountStore.currentAccountId || '')
}
function load() {
  return diary.load(accountId())
}
function readyTreasure(treasure: PetTreasure) {
  return treasure.status === 3 || (treasure.status === 2 && treasure.endTime > 0 && treasure.endTime <= now.value)
}
function date(value: number) {
  return new Date(value).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}
function time(value: number) {
  return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
function itemText(items: PetItem[] = []) {
  return items.map(item => `${item.name} ×${item.count}`).join('、')
}
function isFriendOnline(entry: any) {
  return entry?.onlineStatus === 'online' || entry?.isOnline === true
}
function isGuardDog(entry: any) {
  return Number(entry?.dogId) === 90021
}
function friendDog(entry: any) {
  if (entry?.dogName)
    return String(entry.dogName)
  if (isGuardDog(entry))
    return '护主犬'
  return Number(entry?.dogId) > 0 ? '已携带宠物' : '无护主犬'
}
function challengeBalance(id: string) {
  return pet.value?.balances.find(item => item.id === id)
}
function challengeCountLabel(id: string) {
  const item = challengeBalance(id)
  return item?.known ? Number(item.count).toLocaleString() : '待刷新'
}
function hasChallengeTicket(id: string) {
  const item = challengeBalance(id)
  return !item?.known || Number(item.count) > 0
}
function lossLabel(count: string) {
  return `-${Math.abs(Number(count)).toLocaleString()}`
}
async function openFriends() {
  friendFilter.value = 'all'
  friendId.value = ''
  friend.value = null
  friendDialog.value?.showModal()
  await friends.fetchFriends(accountId())
}
async function selectFriend(entry: any) {
  friendId.value = String(entry?.gid || '')
  if (friendId.value)
    await diary.readExtra('friend', friendId.value)
}
async function showRecords() {
  diary.clearNotice()
  recordDialog.value?.showModal()
  await readLogs('interact')
}
async function readLogs(kind: 'interact' | 'plunder') {
  logKind.value = kind
  await diary.readExtra(kind)
}
async function openExchange(id: string) {
  selectedGoodsId.value = id
  quantities.value[id] = 1
  await nextTick()
  exchangeDialog.value?.showModal()
}
async function submitExchange() {
  if (!canExchange.value)
    return
  const id = selectedGoodsId.value
  await diary.operate('exchange', { goodsId: id, count: exchangeQuantity.value })
  if (!error.value)
    exchangeDialog.value?.close()
}
async function updateAutomation(key: PetDiaryAutomationKey, enabled: boolean) {
  try {
    await diary.setAutomation(key, enabled)
    toast.success(`${automationGroups.flatMap(group => group.items).find(item => item.key === key)?.label || '自动设置'}已${enabled ? '开启' : '关闭'}`)
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '保存自动设置失败')
  }
}
function feed() {
  if (!pet.value?.nurture.initialized)
    return diary.operate('initialize')
  if (!pet.value.nurture.adult)
    return diary.operate('feed')
  if (!pet.value.nurture.dogGranted)
    return diary.operate('claimDog')
  return diary.operate('draw')
}
function feedLabel() {
  if (!pet.value?.nurture.initialized)
    return '领养比熊'
  if (!pet.value.nurture.adult)
    return pending.value === 'feed' ? '投喂中…' : '投喂元气糕'
  if (!pet.value.nurture.dogGranted)
    return pending.value === 'claimDog' ? '领取中…' : '领取永久比熊'
  return pending.value === 'draw' ? '寻宝中…' : '互动寻宝'
}

watch(() => accountStore.currentAccountId, () => {
  exchangeDialog.value?.close()
  recordDialog.value?.close()
  friendDialog.value?.close()
  automationDialog.value?.close()
  selectedGoodsId.value = ''
  selectedTermId.value = ''
  quantities.value = {}
  void load()
}, { immediate: true })
watch(() => props.section, () => {
  diary.clearNotice()
  walletMenu.value?.removeAttribute('open')
  if (scrollViewport.value)
    scrollViewport.value.scrollTop = 0
})
watch(pet, (value) => {
  if (value)
    offset.value = value.serverTime - Date.now()
})
onUnmounted(() => {
  exchangeDialog.value?.close()
  recordDialog.value?.close()
  friendDialog.value?.close()
  automationDialog.value?.close()
  window.clearInterval(timer)
  diary.clearNotice()
})
</script>

<template>
  <section class="pd-page" :aria-label="meta.title">
    <div v-if="error || notice || pet?.warnings.length" class="pd-feedbacks">
      <div v-if="error" class="pd-feedback pd-feedback--error" role="alert">
        <span>{{ error }}</span><button :disabled="!!pending" @click="load">重新刷新</button>
      </div>
      <div v-if="notice" class="pd-feedback" role="status">{{ notice }}</div>
      <div v-for="warning in pet?.warnings || []" :key="warning" class="pd-feedback pd-feedback--warning">{{ warning }}</div>
    </div>

    <header v-if="pet" class="pd-head">
      <div><h2>{{ meta.title }}</h2><p>{{ meta.subtitle }}</p></div>
      <div class="pd-head-tools">
        <span class="pd-time"><i class="i-carbon-time" />{{ activityRemaining }}</span>
        <button v-if="props.section === 'home'" class="pd-auto-button" :disabled="automationLoading" @click="automationDialog?.showModal()"><i class="i-carbon-settings-adjust" />自动设置</button>
        <details ref="walletMenu" class="pd-wallet">
          <summary><img :src="luckyStars?.image || '/game-config/seed_images_named/seed_images/1029.png'" alt="">幸运星 <b>{{ luckyStars?.known ? Number(luckyStars.count).toLocaleString() : '—' }}</b></summary>
          <div><span v-for="item in pet.balances" :key="item.id"><img :src="item.image" alt=""><i>{{ item.name }}</i><b>{{ item.known ? Number(item.count).toLocaleString() : '待刷新' }}</b></span></div>
        </details>
        <button class="pd-icon-button" :disabled="!!pending" title="刷新活动" @click="load"><i class="i-carbon-renew" :class="{ spinning: pending === 'load' }" /></button>
      </div>
    </header>

    <div v-if="!accountId()" class="pd-empty">请先选择账号</div>
    <div v-else-if="pending === 'load' && !pet" class="pd-empty"><span class="pd-spinner" />正在加载活动…</div>
    <div v-else-if="!pet" class="pd-empty">活动数据暂未加载，请刷新重试。</div>

    <div v-else ref="scrollViewport" class="pd-view">
      <template v-if="props.section === 'home'">
        <div class="pd-stats">
          <article><span>成长值</span><strong>{{ pet.nurture.growth.toLocaleString() }} / {{ pet.nurture.adultGrowth.toLocaleString() }}</strong></article>
          <article><span>今日投喂</span><strong>{{ pet.nurture.feedCount }} / {{ pet.nurture.feedLimit }}</strong></article>
          <article><span>今日寻宝</span><strong>{{ pet.hunt.count }} / {{ pet.hunt.limit }}</strong></article>
          <article><span>{{ energyCake?.name || '元气糕' }}</span><strong>{{ energyCake?.known ? Number(energyCake.count).toLocaleString() : '待刷新' }}</strong></article>
        </div>

        <div class="pd-home-layout">
          <article class="pd-growth-scene">
            <span class="pd-stage">{{ pet.nurture.adult ? '成年期' : '幼年期' }} · 比熊之家</span>
            <div class="pd-dog"><img :src="art('img_s3BattlePass_pet')" alt="比熊犬"></div>
            <h3>{{ pet.nurture.adult ? '比熊已经长大啦' : '小比熊正在成长' }}</h3>
            <div class="pd-progress"><span>成长进度 <b>{{ growthPercent.toFixed(0) }}%</b></span><progress :value="growthPercent" max="100" /></div>
            <div class="pd-feed-cost"><span v-for="item in pet.nurture.adult ? pet.hunt.costs : pet.nurture.feedCosts" :key="item.id"><img :src="item.image" :alt="item.name">{{ item.name }} ×{{ item.count }}</span></div>
            <button class="pd-primary" :disabled="busy || (!pet.nurture.adult && pet.nurture.initialized && !pet.nurture.canFeed) || (pet.nurture.adult && pet.nurture.dogGranted && !pet.hunt.canDraw)" @click="feed">{{ feedLabel() }}</button>
            <p v-if="feedHint" class="pd-hint">{{ feedHint }}</p>
          </article>

          <div class="pd-home-side">
            <article class="pd-card pd-gift-card">
              <div class="pd-card-title"><div><h3>每日种子礼包</h3><p>每日可领取一份免费稀有种子。</p></div><img :src="art('img_s3BattlePass_rewardBox')" alt=""></div>
              <div class="pd-reward-row"><span v-for="item in seedRewards" :key="item.id"><img :src="item.image" alt="">{{ item.name }} ×{{ item.count }}</span></div>
              <button class="pd-small-primary" :disabled="busy || !pet.seeds.canClaim" @click="diary.operate('seeds')">{{ pending === 'seeds' ? '领取中…' : pet.seeds.canClaim ? '领取' : '已领取' }}</button>
            </article>
            <article class="pd-card">
              <h3>宝藏护送</h3><p>查看自己的宝藏、护送状态和可领取奖励。</p>
              <div class="pd-card-row"><span class="pd-card-icon"><img :src="art('img_s3Treasure_wait')" alt=""></span><span><strong>护送中 {{ escortingCount }} 个 · 待领取 {{ claimableTreasures ? 1 : 0 }} 个</strong><small>待护送 {{ waitingCount }} 个</small></span><button :disabled="!pet.nurture.adult" @click="treasurePanel?.open()">查看</button></div>
            </article>
            <article class="pd-card">
              <h3>好友夺宝</h3><p>选择好友查看可夺取的宝藏并发起挑战。</p>
              <div class="pd-card-row"><span class="pd-card-icon">⚔️</span><span><strong>今日挑战 {{ pet.battleCount }} / {{ pet.battleLimit }}</strong><small>{{ pet.hunt.canPlunder ? '挑战功能已开放' : '成年后开放好友夺宝' }}</small></span><button :disabled="!pet.hunt.canPlunder" @click="openFriends">进入</button></div>
            </article>
            <article class="pd-card">
              <h3>当前锦囊</h3><p>配置好友夺宝和宝藏护送使用的锦囊。</p>
              <div class="pd-card-row pd-charm-row"><span class="pd-card-icon"><img v-if="equippedCharm" :src="equippedCharm.image" alt=""><i v-else class="i-carbon-flash" /></span><span><strong>{{ equippedCharm?.name || '今日尚未选择锦囊' }}</strong><small>{{ equippedCharm?.shortDescription || pet.charms.refreshNote }}</small></span><button :disabled="!pet.nurture.adult" @click="treasurePanel?.open('charms')">进入锦囊</button></div>
            </article>
          </div>
        </div>
        <div class="pd-footer-actions"><button @click="showRecords"><i class="i-carbon-document" />互动记录</button></div>
      </template>

      <template v-else-if="props.section === 'stories'">
        <div class="pd-story-grid">
          <article v-for="(story, index) in pet.stories.slice(0, 9)" :key="story.order" :class="{ locked: !story.unlocked }">
            <div class="pd-photo"><img v-if="story.unlocked && story.photo" :src="story.photo" :alt="`第 ${story.order} 张成长照片`"><img v-else :src="art('img_s3PhotoWall_emptyBg')" alt="尚未解锁"></div>
            <div class="pd-story-copy"><strong>成长手记 {{ index + 1 }}</strong><span>{{ story.unlocked ? story.caption || '成长照片已解锁' : '继续互动后解锁' }}</span></div>
            <button :disabled="busy || !story.unlocked || story.claimed" @click="diary.operate('story', { order: story.order })">{{ story.claimed ? '已领取' : story.unlocked ? '领取礼包' : '未解锁' }}</button>
          </article>
        </div>
      </template>

      <template v-else-if="props.section === 'shop'">
        <div v-if="!pet.shop.length" class="pd-empty pd-empty--small">当前没有可展示的兑换商品。</div>
        <div v-else class="pd-goods-grid">
          <article v-for="goods in pet.shop" :key="goods.id" :class="{ sold: goods.remaining === '0' }">
            <span class="pd-limit">{{ goods.remaining === null ? '不限购' : goods.remaining === '0' ? '已兑完' : `剩余 ${goods.remaining}` }}</span>
            <div class="pd-goods-image"><img :src="goods.image" :alt="goods.name"></div>
            <h3>{{ goods.name }}</h3>
            <div class="pd-price"><span v-for="cost in goods.costs" :key="cost.id"><img :src="cost.image" :alt="cost.name">{{ Number(cost.count).toLocaleString() }} {{ cost.name }}</span></div>
            <button :disabled="busy || !goods.exchangeable || goods.remaining === '0'" @click="openExchange(goods.id)">{{ goods.remaining === '0' ? '已兑完' : goods.exchangeable ? '兑换' : '不可兑换' }}</button>
          </article>
        </div>
      </template>

      <template v-else>
        <div v-if="!pet.solarTerms?.terms.length" class="pd-empty pd-empty--small">当前服务器没有返回可展示的节令小礼。</div>
        <div v-else class="pd-term-grid">
          <article v-for="term in pet.solarTerms.terms" :key="term.id" :class="{ active: currentTerm?.id === term.id }" @click="selectedTermId = term.id">
            <div class="pd-term-icon"><i class="i-carbon-sun" /></div>
            <div class="pd-term-copy"><h3>{{ term.name }}</h3><p>{{ date(Number(term.startTime) * 1000) }} — {{ date(Number(term.endTime) * 1000) }}</p><div><span v-for="item in term.rewards" :key="item.id"><img :src="item.image" alt="">{{ item.name }} ×{{ item.count }}</span></div></div>
            <span class="pd-term-state">{{ Number(term.statusCode) === 3 ? '已领取' : term.canClaim ? '可领取' : Number(term.startTime) * 1000 > now ? '未开放' : Number(term.endTime) * 1000 < now ? '已结束' : '进行中' }}</span>
            <button class="pd-small-primary" :disabled="busy || !term.canClaim" @click.stop="diary.operate('solar', { termId: term.id })">{{ pending === 'solar' && currentTerm?.id === term.id ? '领取中…' : term.canClaim ? '领取' : Number(term.statusCode) === 3 ? '已领取' : '暂不可领' }}</button>
          </article>
        </div>
      </template>
    </div>

    <dialog ref="automationDialog" class="pd-dialog pd-automation-dialog" @click.self="automationDialog?.close()">
      <header><div><h2>比熊之家自动设置</h2><p>设置仅对当前账号生效，保存后立即执行首次检测</p></div><button class="pd-dialog-close" @click="automationDialog?.close()">×</button></header>
      <div v-if="automationLoading" class="pd-empty pd-empty--small">正在读取自动设置…</div>
      <div v-else class="pd-automation-body">
        <div v-if="automationError" class="pd-feedback pd-feedback--error"><span>{{ automationError }}</span><button @click="diary.loadAutomation(accountId())">重新读取</button></div>
        <section v-for="group in automationGroups" :key="group.title" class="pd-automation-group">
          <div class="pd-automation-heading"><h3>{{ group.title }}</h3><p>{{ group.description }}</p></div>
          <div class="pd-automation-list">
            <article v-for="item in group.items" :key="item.key">
              <span class="pd-automation-icon"><i :class="item.icon" /></span>
              <div><strong>{{ item.label }}</strong><small>{{ item.description }}</small></div>
              <BaseSwitch :model-value="automation[item.key]" :disabled="!!automationSaving" :label="automation[item.key] ? '已开启' : '已关闭'" @update:model-value="value => updateAutomation(item.key, !!value)" />
            </article>
          </div>
        </section>
        <p class="pd-automation-note"><i class="i-carbon-information" />爪印手记礼包默认自动领取，无需单独设置开关。</p>
      </div>
    </dialog>

    <dialog ref="friendDialog" class="pd-dialog pd-friend-dialog" @click.self="friendDialog?.close()">
      <header class="pd-friend-dialog-head"><div class="pd-dialog-title-wrap"><span class="pd-dialog-title-icon">⚔️</span><div><h2>好友夺宝</h2><p>选择一个好友查看宝藏并发起挑战</p></div></div><button class="pd-dialog-close" aria-label="关闭好友夺宝" @click="friendDialog?.close()">×</button></header>
      <div class="pd-friend-dialog-body">
        <nav class="pd-friend-filters"><button :class="{ active: friendFilter === 'all' }" @click="friendFilter = 'all'">全部好友 {{ friendRows.length }}</button><button :class="{ active: friendFilter === 'online' }" @click="friendFilter = 'online'">在线 {{ onlineFriendCount }}</button><button :class="{ active: friendFilter === 'guard' }" @click="friendFilter = 'guard'">护主犬 {{ guardFriendCount }}</button></nav>
        <div class="pd-friend-heading"><h3>选择好友</h3><button :disabled="friends.loading" @click="friends.fetchFriends(accountId(), true)">{{ friends.loading ? '刷新中…' : '刷新好友' }}</button></div>
        <div v-if="friends.loading && !friends.friends.length" class="pd-empty pd-empty--small">正在读取好友…</div>
        <div v-else-if="!filteredFriends.length" class="pd-empty pd-empty--small">当前筛选条件下没有好友。</div>
        <div v-else class="pd-friend-list">
          <article v-for="entry in filteredFriends" :key="String(entry.gid)" :class="{ selected: friendId === String(entry.gid) }"><img v-if="entry.avatarUrl || entry.avatar" :src="entry.avatarUrl || entry.avatar" alt=""><span v-else class="pd-friend-avatar"><i class="i-carbon-user" /></span><div><strong>{{ entry.name || entry.nick || entry.gid }}</strong><small>GID {{ entry.gid }}</small><p><i :class="isFriendOnline(entry) ? 'online' : ''">{{ isFriendOnline(entry) ? '在线' : '离线' }}</i><i :class="isGuardDog(entry) ? 'guard' : ''">{{ friendDog(entry) }}</i></p></div><button class="pd-friend-select" :aria-label="`选择好友 ${entry.name || entry.nick || entry.gid}`" :disabled="!!pending" @click="selectFriend(entry)"><span v-if="friendId === String(entry.gid) && pending === 'friend'" class="pd-mini-spinner" /><span v-else>›</span></button></article>
        </div>
        <section v-if="friendId && pending === 'friend'" class="pd-friend-treasures pd-friend-treasures--loading"><span class="pd-spinner" />正在读取好友宝藏…</section>
        <section v-else-if="friend" class="pd-friend-treasures">
          <div class="pd-selected-friend"><span>已选择：<strong>{{ selectedFriendProfile?.name || selectedFriendProfile?.nick || friend.gid }}</strong></span><small>{{ friend.treasures.length ? '可挑战宝藏' : '当前没有可挑战宝藏' }}</small></div>
          <div v-if="!friend.treasures.length" class="pd-empty pd-empty--small">这位好友当前没有可挑战宝藏。</div>
          <article v-for="treasure in friend.treasures" :key="treasure.id" class="pd-battle-card">
            <div class="pd-battle-head"><span class="pd-battle-icon"><img :src="treasure.item.image" :alt="treasure.item.name"></span><div><strong>{{ treasure.item.name }} ×{{ treasure.item.count }}</strong><small>{{ treasure.status === 2 ? '宝藏护送中，可以发起挑战' : '当前不可夺宝' }}</small></div></div>
            <div v-for="preview in treasure.previews" :key="preview.challengeId" class="pd-battle-option">
              <div class="pd-battle-metrics"><span>最高收益<strong class="gain">+{{ Number(preview.maxProfit.count).toLocaleString() }}</strong></span><span>最大损失<strong class="loss">{{ lossLabel(preview.maxLoss.count) }}</strong></span></div>
              <div class="pd-battle-submit"><span><img v-if="challengeBalance(preview.challengeId)?.image" :src="challengeBalance(preview.challengeId)?.image" alt="">{{ challengeBalance(preview.challengeId)?.name || '挑战书' }} <b>{{ challengeCountLabel(preview.challengeId) }} 张</b></span><button :disabled="busy || !preview.canStart || treasure.status !== 2 || !hasChallengeTicket(preview.challengeId)" @click="diary.operate('battle', { gid: friend.gid, treasureId: treasure.id, challengeId: preview.challengeId })">{{ pending === 'battle' ? '夺宝中…' : '发起夺宝' }}</button></div>
            </div>
          </article>
        </section>
      </div>
    </dialog>

    <dialog ref="exchangeDialog" class="pd-dialog pd-exchange-dialog" @close="selectedGoodsId = ''" @click.self="exchangeDialog?.close()">
      <header><div><h2>确认兑换</h2><p>请确认商品、数量和消耗</p></div><button class="pd-dialog-close" @click="exchangeDialog?.close()">×</button></header>
      <div v-if="exchangeItem" class="pd-exchange-body"><div class="pd-exchange-product"><img :src="exchangeItem.image" :alt="exchangeItem.name"><div><h3>{{ exchangeItem.name }}</h3><p>{{ itemText(exchangeItem.rewards) }}</p></div></div><label>兑换数量</label><div class="pd-quantity"><button @click="exchangeQuantity = Math.max(1, exchangeQuantity - 1)">−</button><input v-model.number="exchangeQuantity" type="number" min="1" :max="exchangeLimit"><button @click="exchangeQuantity = Math.min(exchangeLimit, exchangeQuantity + 1)">＋</button><button @click="exchangeQuantity = affordableQuantity">最大</button></div><div class="pd-cost"><span v-for="cost in exchangeCosts" :key="cost.id"><img :src="cost.image" alt="">{{ cost.name }} ×{{ Number(cost.count).toLocaleString() }}</span></div><button class="pd-primary pd-submit" :disabled="!canExchange" @click="submitExchange">{{ pending === 'exchange' ? '兑换中…' : '确认兑换' }}</button></div>
    </dialog>

    <dialog ref="recordDialog" class="pd-dialog pd-record-dialog" @click.self="recordDialog?.close()">
      <header><div><h2>互动记录</h2><p>查看比熊互动与被夺宝记录</p></div><button class="pd-dialog-close" @click="recordDialog?.close()">×</button></header>
      <nav class="pd-record-tabs"><button :class="{ active: logKind === 'interact' }" @click="readLogs('interact')">互动记录</button><button :class="{ active: logKind === 'plunder' }" @click="readLogs('plunder')">被夺宝记录</button></nav>
      <div v-if="pending === 'interact' || pending === 'plunder'" class="pd-empty pd-empty--small">正在读取记录…</div><div v-else-if="!recordEntries?.length" class="pd-empty pd-empty--small">暂无记录。</div><div v-else class="pd-record-list"><article v-for="(entry, index) in recordEntries" :key="index"><time>{{ time(entry.time) }}</time><template v-if="logKind === 'interact'"><span>消耗：{{ itemText(entry.costs) || '无' }}</span><strong>获得：{{ itemText(entry.rewards) || '无道具奖励' }}</strong></template><template v-else><span>{{ entry.name }} · {{ entry.won ? '夺宝成功' : '夺宝失败' }}</span><strong>损失 {{ itemText(entry.lost) || '无' }} · 注入 {{ itemText(entry.injected) || '无' }}</strong></template></article></div>
    </dialog>

    <PetTreasurePanel v-if="pet" ref="treasurePanel" :now="now" />
  </section>
</template>

<style>
.pd-page{--pd-green:#3d996d;--pd-green-soft:#e8f5ed;--pd-ink:var(--theme-text,#26352f);--pd-muted:#718078;--pd-border:var(--c-border,#dce8df);width:100%;color:var(--pd-ink);font-size:13px}.pd-page *{box-sizing:border-box}.pd-page button,.pd-page input{font:inherit}.pd-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}.pd-head h2,.pd-head p,.pd-card h3,.pd-card p,.pd-section-summary h3,.pd-section-summary p{margin:0}.pd-head h2{font-size:20px}.pd-head p,.pd-card p,.pd-section-summary p{margin-top:3px;color:var(--pd-muted);font-size:11px}.pd-head-tools{display:flex;align-items:center;justify-content:flex-end;gap:8px}.pd-time,.pd-wallet>summary,.pd-icon-button{height:32px;border:1px solid var(--pd-border);border-radius:9px;background:var(--c-surface,#fff)}.pd-time{display:inline-flex;align-items:center;gap:5px;padding:0 9px;color:var(--pd-muted);font-size:11px;white-space:nowrap}.pd-wallet{position:relative}.pd-wallet>summary{display:flex;align-items:center;gap:5px;padding:0 8px;list-style:none;cursor:pointer;white-space:nowrap}.pd-wallet>summary::-webkit-details-marker{display:none}.pd-wallet>summary img{width:24px;height:24px;object-fit:contain}.pd-wallet>summary b{font-size:14px}.pd-wallet>div{position:absolute;z-index:10;right:0;top:39px;display:grid;width:280px;grid-template-columns:1fr 1fr;gap:10px;padding:13px;border:1px solid var(--pd-border);border-radius:11px;background:var(--c-surface,#fff);box-shadow:0 12px 28px #0f172a1f}.pd-wallet>div span{display:grid;grid-template-columns:30px 1fr;align-items:center;gap:7px}.pd-wallet>div img{grid-row:1/3;width:30px;height:30px;object-fit:contain}.pd-wallet>div i{color:var(--pd-muted);font-size:10px;font-style:normal}.pd-icon-button{display:grid;width:32px;place-items:center;color:var(--pd-muted);cursor:pointer}.spinning{animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}.pd-feedbacks{display:grid;gap:6px;margin-bottom:10px}.pd-feedback{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 11px;border:1px solid #cfe3d5;border-radius:9px;color:#397253;background:#edf7f1}.pd-feedback button{border:0;color:inherit;background:transparent;text-decoration:underline}.pd-feedback--error{border-color:#f0cccc;color:#a34c4c;background:#fff1f1}.pd-feedback--warning{border-color:#f0dfb5;color:#986c27;background:#fff8e8}.pd-empty{display:grid;min-height:360px;place-items:center;border:1px dashed var(--pd-border);border-radius:12px;color:var(--pd-muted);background:var(--c-surface-2,#f7faf8)}.pd-empty--small{min-height:130px}.pd-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:12px}.pd-stats article{padding:10px 12px;border:1px solid var(--pd-border);border-radius:10px;background:var(--c-surface,#fff)}.pd-stats span{display:block;color:var(--pd-muted);font-size:11px}.pd-stats strong{display:block;overflow:hidden;margin-top:3px;font-size:17px;text-overflow:ellipsis;white-space:nowrap}.pd-home-layout{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(300px,.85fr);gap:12px}.pd-growth-scene{position:relative;display:flex;min-height:460px;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;padding:20px;border:1px solid #cbe2d1;border-radius:13px;background:linear-gradient(145deg,#e8f5df,#cbe8d0 58%,#acd3b4)}.pd-growth-scene::before,.pd-growth-scene::after{position:absolute;border-radius:50%;background:#ffffff52;content:""}.pd-growth-scene::before{width:190px;height:190px;right:-50px;top:-60px}.pd-growth-scene::after{width:105px;height:105px;left:-30px;bottom:25px;background:#3d996d1c}.pd-stage{position:absolute;z-index:1;left:18px;top:17px;color:#4c7659;font-size:11px;font-weight:700}.pd-dog{z-index:1;display:grid;width:142px;height:142px;place-items:center;border:8px solid #ffffffa6;border-radius:50%;background:#ffffff70;box-shadow:0 10px 24px #3b674529}.pd-dog img{width:118px;height:118px;object-fit:contain}.pd-growth-scene h3{z-index:1;margin:12px 0 0;color:#315a3e;font-size:18px}.pd-progress{z-index:1;width:min(320px,85%);margin-top:11px}.pd-progress span{display:flex;justify-content:space-between;color:#4c7659;font-size:11px}.pd-progress progress{width:100%;height:8px;overflow:hidden;border:0;border-radius:99px;background:#ffffffa0}.pd-progress progress::-webkit-progress-bar{border-radius:99px;background:#ffffffa0}.pd-progress progress::-webkit-progress-value{border-radius:99px;background:var(--pd-green)}.pd-feed-cost{z-index:1;display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;justify-content:center}.pd-feed-cost span{display:flex;align-items:center;gap:3px;padding:3px 7px;border-radius:99px;color:#466d52;background:#ffffff85;font-size:10px}.pd-feed-cost img{width:18px;height:18px;object-fit:contain}.pd-primary,.pd-small-primary{border:1px solid var(--pd-green);border-radius:9px;color:#fff;background:var(--pd-green);cursor:pointer}.pd-primary{z-index:1;margin-top:13px;padding:8px 16px}.pd-small-primary{padding:6px 10px}.pd-page button:disabled{opacity:.5;cursor:not-allowed}.pd-hint{z-index:1;margin:7px 0 0;color:#8e6630;font-size:10px}.pd-home-side{display:grid;gap:10px}.pd-card{padding:13px;border:1px solid var(--pd-border);border-radius:12px;background:var(--c-surface,#fff)}.pd-card-title{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.pd-card-title>img{width:45px;height:45px;object-fit:contain}.pd-reward-row{display:flex;gap:5px;margin:9px 0;flex-wrap:wrap}.pd-reward-row span{display:flex;align-items:center;gap:3px;padding:3px 6px;border-radius:7px;background:var(--c-surface-2,#f7faf8);font-size:9px}.pd-reward-row img{width:20px;height:20px;object-fit:contain}.pd-card-row{display:grid;grid-template-columns:38px minmax(0,1fr) auto;align-items:center;gap:9px;margin-top:10px}.pd-card-icon{display:grid;width:38px;height:38px;place-items:center;border-radius:10px;background:#fff4df;font-size:19px}.pd-card-icon img{width:28px;height:28px;object-fit:contain}.pd-card-row>span:nth-child(2){min-width:0}.pd-card-row strong,.pd-card-row small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pd-card-row strong{font-size:11px}.pd-card-row small{margin-top:2px;color:var(--pd-muted);font-size:9px}.pd-card-row>button,.pd-footer-actions button,.pd-shop-footer button,.pd-story-grid button,.pd-goods-grid button,.pd-term-grid button,.pd-friend-list button,.pd-friend-heading button,.pd-friend-treasures button{padding:6px 9px;border:1px solid var(--pd-border);border-radius:8px;color:var(--pd-green);background:var(--c-surface-2,#f7faf8);cursor:pointer}.pd-charm-row{padding:8px;border:1px dashed var(--pd-border);border-radius:10px;background:var(--c-surface-2,#f7faf8)}.pd-footer-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}.pd-footer-actions button{display:flex;align-items:center;gap:5px}.pd-section-summary{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:13px;padding:12px 13px;border:1px solid var(--pd-border);border-radius:11px;background:var(--c-surface-2,#f7faf8)}.pd-section-summary>span{padding:5px 9px;border-radius:99px;color:var(--pd-green);background:var(--pd-green-soft);font-size:11px;white-space:nowrap}.pd-story-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.pd-story-grid article{position:relative;display:grid;min-width:0;padding:10px;border:1px solid var(--pd-border);border-radius:11px;background:var(--c-surface,#fff)}.pd-story-grid article.locked{background:var(--c-surface-2,#f7faf8)}.pd-photo{aspect-ratio:1;overflow:hidden;border-radius:9px;background:#edf2ef}.pd-photo img{width:100%;height:100%;object-fit:cover}.pd-story-copy{min-width:0;padding:8px 1px}.pd-story-copy strong,.pd-story-copy span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pd-story-copy strong{font-size:12px}.pd-story-copy span{margin-top:2px;color:var(--pd-muted);font-size:9px}.pd-story-grid button{width:100%}.pd-goods-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.pd-goods-grid article{position:relative;display:flex;min-width:0;flex-direction:column;align-items:center;padding:13px;border:1px solid var(--pd-border);border-radius:11px;background:var(--c-surface,#fff)}.pd-goods-grid article.sold{opacity:.6}.pd-limit{position:absolute;right:7px;top:7px;padding:2px 6px;border-radius:99px;color:#8a713d;background:#fff4df;font-size:9px}.pd-goods-image{display:grid;width:76px;height:76px;margin-top:10px;place-items:center;border-radius:12px;background:var(--c-surface-2,#f7faf8)}.pd-goods-image img{width:65px;height:65px;object-fit:contain}.pd-goods-grid h3{overflow:hidden;width:100%;margin:9px 0 0;font-size:12px;text-align:center;text-overflow:ellipsis;white-space:nowrap}.pd-price{display:grid;min-height:42px;place-items:center;margin:5px 0;color:var(--pd-muted);font-size:9px}.pd-price span{display:flex;align-items:center;gap:3px}.pd-price img{width:17px;height:17px;object-fit:contain}.pd-goods-grid button{width:100%;margin-top:auto}.pd-shop-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px;padding:10px 12px;border-radius:10px;color:var(--pd-muted);background:var(--c-surface-2,#f7faf8);font-size:10px}.pd-term-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.pd-term-grid>article{position:relative;display:grid;grid-template-columns:48px minmax(0,1fr);gap:10px;padding:13px;border:1px solid var(--pd-border);border-radius:11px;background:var(--c-surface,#fff);cursor:pointer}.pd-term-grid>article.active{border-color:#a9d4b7;background:#f5fbf7}.pd-term-icon{display:grid;width:48px;height:48px;place-items:center;border-radius:12px;color:#d89235;background:#fff3df;font-size:25px}.pd-term-copy{min-width:0}.pd-term-copy h3,.pd-term-copy p{margin:0}.pd-term-copy h3{font-size:14px}.pd-term-copy p{margin-top:2px;color:var(--pd-muted);font-size:10px}.pd-term-copy>div{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap}.pd-term-copy span{display:flex;align-items:center;gap:3px;font-size:9px}.pd-term-copy img{width:20px;height:20px;object-fit:contain}.pd-term-state{position:absolute;right:10px;top:10px;padding:2px 6px;border-radius:99px;color:var(--pd-green);background:var(--pd-green-soft);font-size:9px}.pd-term-grid>article>button{grid-column:2;justify-self:end;margin-top:5px}.pd-dialog{width:min(760px,calc(100vw - 24px));max-height:min(84vh,850px);padding:14px;border:1px solid var(--pd-border);border-radius:14px;color:var(--pd-ink);background:var(--c-surface,#fff);box-shadow:0 22px 60px #0f172a38}.pd-dialog::backdrop{background:#1f293752}.pd-dialog>header{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:2px 2px 12px;border-bottom:1px solid var(--pd-border)}.pd-dialog h2,.pd-dialog header p{margin:0}.pd-dialog h2{font-size:20px}.pd-dialog header p{margin-top:2px;color:var(--pd-muted);font-size:11px}.pd-dialog-close{display:grid;width:32px;height:32px;place-items:center;border:1px solid var(--pd-border);border-radius:9px;color:var(--pd-muted);background:var(--c-surface,#fff);font-size:18px}.pd-friend-filters,.pd-record-tabs{display:flex;gap:5px;margin:10px 0;padding:6px;border:1px solid var(--pd-border);border-radius:10px;background:var(--c-surface-2,#f7faf8)}.pd-friend-filters button,.pd-record-tabs button{padding:6px 9px;border:0;border-radius:8px;color:var(--pd-muted);background:transparent}.pd-friend-filters button.active,.pd-record-tabs button.active{color:var(--pd-green);background:var(--pd-green-soft)}.pd-friend-heading{display:flex;align-items:center;justify-content:space-between;margin:10px 0}.pd-friend-heading h3{margin:0;font-size:14px}.pd-friend-list{display:grid;max-height:400px;gap:8px;overflow:auto;padding-right:2px}.pd-friend-list article{display:grid;grid-template-columns:38px minmax(0,1fr) auto;align-items:center;gap:9px;padding:10px;border:1px solid var(--pd-border);border-radius:10px}.pd-friend-list article.selected{border-color:#a9d4b7;background:#f5fbf7}.pd-friend-list article>img,.pd-friend-avatar{display:grid;width:38px;height:38px;place-items:center;border-radius:10px;background:#eaf3ed;object-fit:cover}.pd-friend-list strong,.pd-friend-list small{display:block}.pd-friend-list small{margin-top:2px;color:var(--pd-muted);font-size:9px}.pd-friend-list p{display:flex;gap:4px;margin:4px 0 0}.pd-friend-list p i{padding:2px 5px;border-radius:99px;color:var(--pd-muted);background:var(--c-surface-2,#f7faf8);font-size:8px;font-style:normal}.pd-friend-list p i.online{color:#238354;background:#e8f5ed}.pd-friend-list p i.guard{color:#956726;background:#fff3df}.pd-friend-treasures{margin-top:10px;padding:11px;border:1px solid var(--pd-border);border-radius:10px;background:var(--c-surface-2,#f7faf8)}.pd-friend-treasures h3{margin:0 0 8px;font-size:13px}.pd-friend-treasures>article{padding:8px;border-radius:8px;background:var(--c-surface,#fff)}.pd-friend-treasures>article>span{display:flex;align-items:center;gap:5px}.pd-friend-treasures img{width:26px;height:26px;object-fit:contain}.pd-friend-treasures>article>div{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px}.pd-exchange-body{padding-top:13px}.pd-exchange-product{display:flex;align-items:center;gap:10px;padding:10px;border-radius:10px;background:var(--c-surface-2,#f7faf8)}.pd-exchange-product img{width:64px;height:64px;object-fit:contain}.pd-exchange-product h3,.pd-exchange-product p{margin:0}.pd-exchange-product p{margin-top:3px;color:var(--pd-muted);font-size:10px}.pd-exchange-body>label{display:block;margin:12px 0 5px}.pd-quantity{display:flex;gap:5px}.pd-quantity button,.pd-quantity input{height:34px;border:1px solid var(--pd-border);border-radius:8px;background:var(--c-surface,#fff)}.pd-quantity button{min-width:34px}.pd-quantity input{width:90px;padding:0 8px}.pd-cost{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}.pd-cost span{display:flex;align-items:center;gap:4px;padding:5px 8px;border-radius:8px;background:var(--c-surface-2,#f7faf8)}.pd-cost img{width:22px;height:22px;object-fit:contain}.pd-submit{width:100%;margin-top:14px}.pd-record-list{display:grid;max-height:480px;gap:7px;overflow:auto}.pd-record-list article{display:grid;gap:3px;padding:9px;border:1px solid var(--pd-border);border-radius:9px}.pd-record-list time{color:var(--pd-muted);font-size:9px}.pd-record-list span,.pd-record-list strong{font-size:10px}.pd-spinner{width:22px;height:22px;border:2px solid #cfe3d5;border-top-color:var(--pd-green);border-radius:50%;animation:spin .8s linear infinite}
.pd-auto-button{display:inline-flex;height:32px;align-items:center;gap:5px;padding:0 10px;border:1px solid #bfd3fb;border-radius:9px;color:#2f66c5;background:#edf4ff;cursor:pointer;white-space:nowrap}.pd-auto-button i{width:15px;height:15px}.pd-automation-dialog{width:min(680px,calc(100vw - 24px))}.pd-automation-body{display:grid;gap:13px;padding-top:13px}.pd-automation-group{overflow:hidden;border:1px solid var(--pd-border);border-radius:11px;background:var(--c-surface,#fff)}.pd-automation-heading{padding:10px 12px;border-bottom:1px solid var(--pd-border);background:var(--c-surface-2,#f7faf8)}.pd-automation-heading h3,.pd-automation-heading p{margin:0}.pd-automation-heading h3{font-size:13px}.pd-automation-heading p{margin-top:3px;color:var(--pd-muted);font-size:10px}.pd-automation-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.pd-automation-list article{display:grid;grid-template-columns:34px minmax(0,1fr) auto;align-items:center;gap:9px;min-height:68px;padding:10px 12px;border-bottom:1px solid var(--pd-border)}.pd-automation-list article:nth-child(odd){border-right:1px solid var(--pd-border)}.pd-automation-list article:nth-last-child(-n+2){border-bottom:0}.pd-automation-icon{display:grid;width:34px;height:34px;place-items:center;border-radius:9px;color:#3f7ff2;background:#edf4ff}.pd-automation-list strong,.pd-automation-list small{display:block}.pd-automation-list strong{font-size:11px}.pd-automation-list small{margin-top:3px;color:var(--pd-muted);font-size:9px;line-height:1.4}.pd-automation-list :deep(.switch){gap:6px}.pd-automation-list :deep(.switch-label){font-size:10px;white-space:nowrap}.pd-automation-note{display:flex;align-items:center;gap:6px;margin:0;padding:9px 11px;border-radius:9px;color:#2f66c5;background:#edf4ff;font-size:10px}.pd-automation-note i{width:14px;height:14px;flex:0 0 14px}
@media(max-width:1100px){.pd-goods-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:760px){.pd-head{align-items:flex-start;flex-direction:column}.pd-head-tools{width:100%;justify-content:flex-start;flex-wrap:wrap}.pd-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.pd-home-layout{grid-template-columns:1fr}.pd-growth-scene{min-height:410px}.pd-story-grid,.pd-goods-grid,.pd-term-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:600px){.pd-automation-list{grid-template-columns:1fr}.pd-automation-list article:nth-child(odd){border-right:0}.pd-automation-list article:nth-last-child(-n+2){border-bottom:1px solid var(--pd-border)}.pd-automation-list article:last-child{border-bottom:0}}
@media(max-width:460px){.pd-time{display:none}.pd-head-tools{flex-wrap:nowrap}.pd-auto-button{padding:0 8px}.pd-wallet{flex:1}.pd-wallet>summary{justify-content:center}.pd-story-grid,.pd-goods-grid,.pd-term-grid{grid-template-columns:1fr}.pd-growth-scene{min-height:380px}.pd-section-summary,.pd-shop-footer{align-items:flex-start;flex-direction:column}.pd-friend-filters{overflow:auto}.pd-friend-filters button{flex:none}.pd-dialog{padding:10px}.pd-card-row{grid-template-columns:34px minmax(0,1fr) auto}.pd-card-icon{width:34px;height:34px}.pd-stats strong{font-size:15px}.pd-automation-list article{grid-template-columns:32px minmax(0,1fr) auto;padding:9px 8px}.pd-automation-list :deep(.switch-label){display:none}}
@media(prefers-reduced-motion:reduce){.spinning,.pd-spinner{animation:none}}
.pd-page {
  --pd-green: #3f7ff2;
  --pd-green-soft: #eaf2ff;
  --pd-ink: var(--c-text, #263751);
  --pd-muted: var(--c-text-dim, #718078);
  --pd-border: var(--c-border, #dce5f2);
  --pd-surface: var(--c-surface, #fff);
  --pd-surface-raised: var(--c-surface-raised, #fff);
  --pd-surface-soft: var(--c-surface-soft, #f7f9fc);
  --c-surface-2: var(--pd-surface-soft);
}
.pd-feedback {
  border-color: #cfe0ff;
  color: #2f66c5;
  background: #edf4ff;
}
.pd-feedback--error {
  border-color: #f0cccc;
  color: #a34c4c;
  background: #fff1f1;
}
.pd-feedback--warning {
  border-color: #f0dfb5;
  color: #986c27;
  background: #fff8e8;
}
.pd-growth-scene {
  border-color: #c8dbff;
  background: linear-gradient(145deg, #eef5ff, #dceaff 58%, #c6dcff);
}
.pd-growth-scene::after {
  background: #3f7ff21c;
}
.pd-stage,
.pd-progress span {
  color: #315fba;
}
.pd-growth-scene h3 {
  color: #244d99;
}
.pd-dog {
  box-shadow: 0 10px 24px #315fba29;
}
.pd-card-icon {
  color: #3f7ff2;
  background: #edf4ff;
}
.pd-term-grid > article.active,
.pd-friend-list article.selected {
  border-color: #a8c4fb;
  background: #f4f7ff;
}
.dark .pd-growth-scene {
  background: linear-gradient(145deg, #243750, #2d4669 58%, #385986);
}
.dark .pd-growth-scene h3,
.dark .pd-stage,
.dark .pd-progress span {
  color: #dce8ff;
}
.pd-story-grid {
  gap: 8px;
}
.pd-story-grid article {
  padding: 8px;
}
.pd-photo {
  height: 108px;
  aspect-ratio: auto;
}
.pd-story-copy {
  padding: 6px 1px;
}
.pd-story-grid button {
  min-height: 28px;
  padding: 4px 7px;
  font-size: 10px;
}
@media (max-width: 760px) {
  .pd-photo {
    height: 96px;
  }
}
.pd-dialog[open] {
  position: fixed;
  inset: 50% auto auto 50%;
  max-width: calc(100vw - 24px);
  margin: 0;
  overflow: auto;
  transform: translate(-50%, -50%);
}
.pd-friend-dialog {
  width: min(720px, calc(100vw - 24px));
  max-height: min(88dvh, 880px);
  padding: 0;
  overflow: hidden;
  border-radius: 18px;
  box-shadow: 0 24px 64px #233b6538;
}
.pd-friend-dialog[open] {
  overflow: hidden;
}
.pd-friend-dialog > .pd-friend-dialog-head {
  align-items: center;
  padding: 13px 14px 13px 18px;
  background: var(--c-surface, #fff);
}
.pd-dialog-title-wrap {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 11px;
}
.pd-dialog-title-icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  place-items: center;
  border-radius: 12px;
  background: #edf4ff;
  font-size: 21px;
}
.pd-friend-dialog-body {
  max-height: calc(min(88dvh, 880px) - 67px);
  padding: 0 16px 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.pd-friend-dialog .pd-friend-filters {
  position: sticky;
  z-index: 2;
  top: 0;
  margin: 0 -1px 10px;
  padding: 12px 1px 7px;
  border: 0;
  border-bottom: 1px solid var(--pd-border);
  border-radius: 0;
  background: var(--c-surface, #fff);
}
.pd-friend-dialog .pd-friend-filters button {
  min-height: 32px;
  padding: 5px 12px;
  border-radius: 9px;
  font-weight: 700;
}
.pd-friend-heading {
  margin: 8px 0;
}
.pd-friend-heading button {
  border-color: #d5e3fb;
  color: #4d72a9;
  background: #f7faff;
}
.pd-friend-list {
  max-height: 286px;
  gap: 8px;
  padding-right: 3px;
}
.pd-friend-list article {
  grid-template-columns: 43px minmax(0, 1fr) 34px;
  min-height: 68px;
  padding: 10px 11px;
  border-radius: 12px;
}
.pd-friend-list article.selected {
  border-color: #78a5f7;
  background: #f2f6ff;
  box-shadow: inset 0 0 0 1px #a9c5fa;
}
.pd-friend-list article > img,
.pd-friend-avatar {
  width: 43px;
  height: 43px;
  border-radius: 50%;
  background: #eaf2ff;
}
.pd-friend-list strong {
  font-size: 12px;
}
.pd-friend-list p i {
  padding: 2px 7px;
  border-radius: 7px;
}
.pd-friend-select {
  display: grid;
  width: 32px;
  height: 32px;
  padding: 0 !important;
  place-items: center;
  border: 0 !important;
  color: var(--pd-muted) !important;
  background: transparent !important;
  font-size: 22px;
}
.pd-mini-spinner {
  width: 15px;
  height: 15px;
  border: 2px solid #cfe0ff;
  border-top-color: #3f7ff2;
  border-radius: 50%;
  animation: spin .8s linear infinite;
}
.pd-friend-treasures {
  margin-top: 12px;
  padding: 13px;
  border-color: #d4e3fb;
  border-radius: 13px;
  background: linear-gradient(145deg, #eef5ff, #fafcff);
}
.pd-friend-treasures--loading {
  display: flex;
  min-height: 104px;
  align-items: center;
  justify-content: center;
  gap: 9px;
  color: var(--pd-muted);
}
.pd-selected-friend {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}
.pd-selected-friend > span {
  font-size: 12px;
}
.pd-selected-friend > small {
  color: var(--pd-muted);
}
.pd-battle-card {
  display: grid;
  gap: 10px;
  padding: 11px !important;
  border: 1px solid #dce7f8;
  border-radius: 12px !important;
  background: var(--c-surface, #fff) !important;
}
.pd-battle-card + .pd-battle-card {
  margin-top: 9px;
}
.pd-battle-head {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr);
  align-items: center;
  justify-content: stretch;
  gap: 10px;
  margin-top: 0 !important;
}
.pd-battle-head > div {
  min-width: 0;
  text-align: left;
}
.pd-battle-icon {
  display: grid;
  width: 52px;
  height: 52px;
  place-items: center;
  border-radius: 13px;
  background: #f7f9fc;
}
.pd-friend-treasures .pd-battle-icon img {
  width: 43px;
  height: 43px;
}
.pd-battle-head strong,
.pd-battle-head small {
  display: block;
}
.pd-battle-head strong {
  font-size: 13px;
}
.pd-battle-head small {
  margin-top: 2px;
  color: var(--pd-muted);
  font-size: 10px;
}
.pd-battle-option {
  display: grid !important;
  justify-content: stretch !important;
  gap: 9px !important;
  margin-top: 0 !important;
}
.pd-battle-option + .pd-battle-option {
  padding-top: 10px;
  border-top: 1px solid var(--pd-border);
}
.pd-battle-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.pd-battle-metrics > span {
  padding: 9px 10px;
  border: 1px solid #e1e9f5;
  border-radius: 10px;
  color: var(--pd-muted);
  background: #fbfcfe;
  font-size: 10px;
}
.pd-battle-metrics strong {
  display: block;
  margin-top: 2px;
  font-size: 16px;
}
.pd-battle-metrics .gain {
  color: #35a773;
}
.pd-battle-metrics .loss {
  color: #dc6565;
}
.pd-battle-submit {
  display: grid !important;
  grid-template-columns: minmax(0, 1fr) 140px;
  align-items: center;
  gap: 10px !important;
  margin-top: 0 !important;
}
.pd-battle-submit > span {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 5px;
  color: var(--pd-muted);
  font-size: 10px;
}
.pd-friend-treasures .pd-battle-submit img {
  width: 22px;
  height: 22px;
}
.pd-battle-submit b {
  margin-left: auto;
  color: var(--pd-ink);
  white-space: nowrap;
}
.pd-friend-treasures .pd-battle-submit button {
  min-height: 36px;
  border-color: #3f7ff2;
  color: #fff;
  background: linear-gradient(135deg, #3f7ff2, #6b9df8);
  box-shadow: 0 5px 12px #3f7ff22b;
  font-weight: 700;
}
.pd-friend-treasures .pd-battle-submit button:disabled {
  border-color: var(--pd-border);
  color: #9da8b8;
  background: #eef1f5;
  box-shadow: none;
  opacity: 1;
}
.dark .pd-dialog-title-icon {
  background: #243a5d;
}
.dark .pd-friend-list article.selected {
  border-color: #557dbe;
  background: #263952;
}
.dark .pd-friend-treasures {
  border-color: #385371;
  background: linear-gradient(145deg, #223247, #1e2938);
}
.dark .pd-battle-metrics > span {
  border-color: #394b62;
  background: #263448;
}
.dark .pd-page {
  --pd-green: #82adff;
  --pd-green-soft: #243a5d;
  --pd-ink: var(--c-text, #f8fafc);
  --pd-muted: var(--c-text-dim, #9ca3af);
  --pd-border: var(--c-border, #3b4758);
  color: var(--pd-ink);
}
.dark .pd-time,
.dark .pd-wallet > summary,
.dark .pd-icon-button,
.dark .pd-wallet > div,
.dark .pd-stats article,
.dark .pd-card,
.dark .pd-story-grid article,
.dark .pd-goods-grid article,
.dark .pd-term-grid > article,
.dark .pd-dialog,
.dark .pd-dialog-close,
.dark .pd-automation-group,
.dark .pd-record-list article,
.dark .pd-quantity button,
.dark .pd-quantity input {
  color: var(--pd-ink);
  border-color: var(--pd-border);
  background: var(--pd-surface);
}
.dark .pd-wallet > div {
  box-shadow: 0 16px 38px rgba(0, 0, 0, .38);
}
.dark .pd-empty,
.dark .pd-reward-row span,
.dark .pd-charm-row,
.dark .pd-section-summary,
.dark .pd-story-grid article.locked,
.dark .pd-goods-image,
.dark .pd-shop-footer,
.dark .pd-friend-filters,
.dark .pd-record-tabs,
.dark .pd-friend-list p i,
.dark .pd-exchange-product,
.dark .pd-cost span,
.dark .pd-automation-heading {
  color: var(--pd-ink);
  border-color: var(--pd-border);
  background: var(--pd-surface-soft);
}
.dark .pd-photo,
.dark .pd-card-icon,
.dark .pd-friend-list article > img,
.dark .pd-friend-avatar,
.dark .pd-battle-icon {
  background: var(--pd-surface-raised);
}
.dark .pd-card-icon {
  color: #9ec2ff;
}
.dark .pd-term-icon,
.dark .pd-limit {
  color: #f3c56e;
  background: rgba(245, 158, 11, .16);
}
.dark .pd-term-grid > article.active,
.dark .pd-friend-list article.selected {
  border-color: #557dbe;
  background: #263952;
  box-shadow: inset 0 0 0 1px rgba(130, 173, 255, .16);
}
.dark .pd-section-summary > span,
.dark .pd-term-state,
.dark .pd-friend-filters button.active,
.dark .pd-record-tabs button.active {
  color: #9ec2ff;
  background: #243a5d;
}
.dark .pd-card-row > button,
.dark .pd-footer-actions button,
.dark .pd-shop-footer button,
.dark .pd-story-grid button,
.dark .pd-goods-grid button,
.dark .pd-term-grid button,
.dark .pd-friend-list button,
.dark .pd-friend-heading button,
.dark .pd-friend-treasures button {
  color: #9ec2ff;
  border-color: var(--pd-border);
  background: var(--pd-surface-soft);
}
.dark .pd-card-row > button:not(:disabled):hover,
.dark .pd-footer-actions button:not(:disabled):hover,
.dark .pd-shop-footer button:not(:disabled):hover,
.dark .pd-story-grid button:not(:disabled):hover,
.dark .pd-goods-grid button:not(:disabled):hover,
.dark .pd-term-grid button:not(:disabled):hover,
.dark .pd-friend-list button:not(:disabled):hover,
.dark .pd-friend-heading button:not(:disabled):hover,
.dark .pd-friend-treasures button:not(:disabled):hover,
.dark .pd-icon-button:not(:disabled):hover,
.dark .pd-dialog-close:not(:disabled):hover {
  border-color: var(--c-border-strong, #526075);
  background: var(--pd-surface-raised);
}
.dark .pd-page button:disabled {
  color: #7f8b9d;
  border-color: var(--pd-border);
  background: var(--pd-surface-soft);
  opacity: .62;
}
.dark .pd-primary,
.dark .pd-small-primary,
.dark .pd-submit {
  color: #fff;
  border-color: #5f91ed;
  background: #3f7ff2;
}
.dark .pd-feedback {
  color: #a9c9ff;
  border-color: #385b91;
  background: #1d3150;
}
.dark .pd-feedback--error {
  color: #fca5a5;
  border-color: #75404a;
  background: #3a222a;
}
.dark .pd-feedback--warning {
  color: #f3c978;
  border-color: #6f5934;
  background: #382f22;
}
.dark .pd-growth-scene {
  border-color: #405b83;
  background: linear-gradient(145deg, #20304a, #293f60 58%, #34517a);
}
.dark .pd-growth-scene::before {
  background: rgba(255, 255, 255, .08);
}
.dark .pd-growth-scene::after {
  background: rgba(130, 173, 255, .12);
}
.dark .pd-dog {
  border-color: rgba(255, 255, 255, .18);
  background: rgba(255, 255, 255, .08);
  box-shadow: 0 12px 28px rgba(0, 0, 0, .24);
}
.dark .pd-progress progress,
.dark .pd-progress progress::-webkit-progress-bar {
  background: rgba(255, 255, 255, .16);
}
.dark .pd-feed-cost span {
  color: #dce8ff;
  background: rgba(15, 23, 42, .42);
}
.dark .pd-hint {
  color: #f0c979;
}
.dark .pd-auto-button,
.dark .pd-automation-note {
  color: #a9c9ff;
  border-color: #385b91;
  background: #243a5d;
}
.dark .pd-automation-icon,
.dark .pd-dialog-title-icon {
  color: #a9c9ff;
  background: #243a5d;
}
.dark .pd-friend-dialog > .pd-friend-dialog-head,
.dark .pd-friend-dialog .pd-friend-filters {
  color: var(--pd-ink);
  border-color: var(--pd-border);
  background: var(--pd-surface);
}
.dark .pd-friend-list article {
  color: var(--pd-ink);
  border-color: var(--pd-border);
  background: var(--pd-surface);
}
.dark .pd-friend-list p i.online {
  color: #6ee7b7;
  background: rgba(34, 197, 94, .16);
}
.dark .pd-friend-list p i.guard {
  color: #f7c66a;
  background: rgba(245, 158, 11, .16);
}
.dark .pd-friend-treasures {
  border-color: #385371;
  background: linear-gradient(145deg, #223247, #1e2938);
}
.dark .pd-friend-treasures > article,
.dark .pd-battle-card {
  color: var(--pd-ink);
  border-color: var(--pd-border);
  background: var(--pd-surface) !important;
}
.dark .pd-battle-metrics > span {
  color: var(--pd-muted);
  border-color: #394b62;
  background: #263448;
}
.dark .pd-friend-select {
  color: #a9c9ff !important;
}
.dark .pd-friend-treasures .pd-battle-submit button:not(:disabled) {
  color: #fff;
  border-color: #5f91ed;
  background: linear-gradient(135deg, #3f7ff2, #6b9df8);
  box-shadow: 0 5px 12px rgba(63, 127, 242, .24);
}
.dark .pd-friend-treasures .pd-battle-submit button:disabled {
  color: #7f8b9d;
  border-color: var(--pd-border);
  background: var(--pd-surface-soft);
}
@media (max-width: 560px) {
  .pd-friend-dialog {
    width: calc(100vw - 12px);
    max-height: calc(100dvh - 12px);
    border-radius: 16px;
  }
  .pd-friend-dialog > .pd-friend-dialog-head {
    padding: 10px;
  }
  .pd-dialog-title-icon {
    width: 36px;
    height: 36px;
    flex-basis: 36px;
  }
  .pd-friend-dialog-body {
    max-height: calc(100dvh - 78px);
    padding: 0 10px 11px;
  }
  .pd-friend-dialog .pd-friend-filters {
    overflow-x: auto;
  }
  .pd-friend-dialog .pd-friend-filters button {
    flex: none;
  }
  .pd-friend-list {
    max-height: 252px;
  }
  .pd-battle-submit {
    grid-template-columns: 1fr;
  }
  .pd-battle-submit b {
    margin-left: 5px;
  }
  .pd-selected-friend {
    align-items: flex-start;
    flex-direction: column;
    gap: 2px;
  }
}
</style>
