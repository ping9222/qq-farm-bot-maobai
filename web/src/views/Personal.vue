<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'
import api from '@/api'
import { useVisiblePolling } from '@/composables/useVisiblePolling'
import BagPanel from '@/components/BagPanel.vue'
import FarmPanel from '@/components/FarmPanel.vue'
import PageHero from '@/components/PageHero.vue'
import TaskPanel from '@/components/TaskPanel.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'

const accountStore = useAccountStore()
const route = useRoute()
const standaloneSkins = computed(() => route.path === '/skins')
const accountRunning = computed(() => accountStore.currentAccount?.running === true)
const currentTab = ref<'farm' | 'bag' | 'career' | 'task' | 'skins' | 'avatar'>(route.path === '/skins' ? 'skins' : 'farm')
const personalTabs = [
  { key: 'farm', label: '我的农场', description: '查看与管理农场状态', icon: 'i-carbon-sprout' },
  { key: 'bag', label: '我的背包', description: '查看背包中的种子与道具', icon: 'i-carbon-inventory-management' },
  { key: 'task', label: '我的任务', description: '查看与领取每日任务', icon: 'i-carbon-task' },
  { key: 'avatar', label: '我的头像框', description: '查看与更换头像框', icon: 'i-carbon-user-avatar' },
  { key: 'career', label: '个人生涯', description: '查看收获与好友战绩', icon: 'i-carbon-trophy' },
] as const

// 生涯相关状态
const careerLoading = ref(false)
const careerRequestId = ref(0)
const careerEntries = ref<Array<{ typeId: number; count: number; name: string; image: string }>>([])
const careerError = ref('')
const careerData = ref<any>(null)
const careerSummary = ref<{ totalHarvest: number; totalSteal: number } | null>(null)
const imageErrors = ref<Set<number>>(new Set())
const sortedEntries = computed(() => {
  if (!careerEntries.value.length) return []
  return [...careerEntries.value].sort((a, b) => b.count - a.count)
})
const careerTopEntries = computed(() => sortedEntries.value.slice(0, 3))
const careerOtherEntries = computed(() => sortedEntries.value.slice(3))
const careerPodiumEntries = computed(() => {
  const entries = careerTopEntries.value
  return [
    entries[1] ? { entry: entries[1], rank: 2 } : null,
    entries[0] ? { entry: entries[0], rank: 1 } : null,
    entries[2] ? { entry: entries[2], rank: 3 } : null,
  ].filter(Boolean) as Array<{ entry: typeof entries[number]; rank: number }>
})
const careerAccountName = computed(() => careerData.value?.name || accountStore.currentAccount?.nick || accountStore.currentAccount?.name || '未知玩家')
const careerAvatar = computed(() => careerData.value?.avatar || accountStore.currentAccount?.avatar || '')

// 头像框相关状态
type AppearanceMode = 'frames' | 'nameplates'
type AppearanceFilter = 'all' | 'owned' | 'locked'

const avatarFrames = ref<any[]>([])
const nameplates = ref<any[]>([])
const avatarFramesLoading = ref(false)
const avatarRequestId = ref(0)
const avatarActionLoading = ref(false)
const appearanceMode = ref<AppearanceMode>('frames')
const appearanceFilter = ref<AppearanceFilter>('all')
const currentFrame = computed(() => avatarFrames.value.find(item => item.equipped) || null)
const currentNameplate = computed(() => nameplates.value.find(item => item.equipped) || null)
const activeAppearances = computed(() => appearanceMode.value === 'frames' ? avatarFrames.value : nameplates.value)
const visibleAppearances = computed(() => {
  const items = activeAppearances.value.filter((item) => {
    if (appearanceFilter.value === 'owned') return item.owned
    if (appearanceFilter.value === 'locked') return !item.owned
    return true
  })
  return [...items].sort((a, b) => {
    if (a.equipped !== b.equipped) return Number(b.equipped) - Number(a.equipped)
    if (a.owned !== b.owned) return Number(b.owned) - Number(a.owned)
    return Number(a.frameId) - Number(b.frameId)
  })
})
const appearanceTotal = computed(() => activeAppearances.value.length)
const appearanceOwned = computed(() => activeAppearances.value.filter(item => item.owned).length)
const appearanceLocked = computed(() => appearanceTotal.value - appearanceOwned.value)
const appearanceTypeLabel = computed(() => appearanceMode.value === 'frames' ? '头像框' : '铭牌')

// 装扮相关
const skins = ref<any[]>([])
const skinsLoading = ref(false)
const skinsRequestId = ref(0)
const skinActionLoading = ref(false)
const skinFilter = ref(0)
type SkinOwnershipFilter = 'all' | 'owned' | 'locked'
const skinOwnershipFilter = ref<SkinOwnershipFilter>('all')
const skinSlots = [
  { id: 1, name: '小屋' }, { id: 2, name: '木牌' },
  { id: 3, name: '栅栏' }, { id: 4, name: '盆栽' },
  { id: 5, name: '狗窝' }, { id: 6, name: '仓库' },
  { id: 7, name: '道路' }, { id: 8, name: '围栏' },
]
function getEquippedSkin(slotId: number) { return skins.value.find(s => s.slot === slotId && s.equipped) || skins.value.find(s => s.slot === slotId && String(s.id).endsWith('001') && s.owned) }
const slotEmojiMap: Record<number, string> = { 1: '🏠', 2: '🪧', 3: '🪵', 4: '🪴', 5: '🐕', 6: '📦', 7: '🛤️', 8: '🔲' }
const skinTotal = computed(() => skins.value.length)
const skinOwned = computed(() => skins.value.filter(skin => skin.owned).length)
const skinLocked = computed(() => Math.max(0, skinTotal.value - skinOwned.value))
const skinCompletion = computed(() => skinTotal.value ? Math.round((skinOwned.value / skinTotal.value) * 100) : 0)
const visibleSkins = computed(() => {
  const list = skins.value.filter((skin) => {
    if (skinFilter.value && Number(skin.slot) !== skinFilter.value) return false
    if (skinOwnershipFilter.value === 'owned' && !skin.owned) return false
    if (skinOwnershipFilter.value === 'locked' && skin.owned) return false
    return true
  })
  return [...list].sort((a, b) => {
    if (a.equipped !== b.equipped) return Number(b.equipped) - Number(a.equipped)
    if (a.owned !== b.owned) return Number(b.owned) - Number(a.owned)
    if (Number(a.slot) !== Number(b.slot)) return Number(a.slot) - Number(b.slot)
    return Number(a.id) - Number(b.id)
  })
})
function skinSlotCount(slotId: number) { return skins.value.filter(skin => Number(skin.slot) === slotId).length }
function skinSlotName(slotId: number) { return skinSlots.find(slot => slot.id === Number(slotId))?.name || `槽位 ${slotId}` }

function formatLargeNum(n: number) {
  if (n >= 100000000) return (n / 100000000).toFixed(1) + '亿'
  if (n >= 10000) return (n / 10000).toFixed(1) + '万'
  return n.toLocaleString()
}

async function fetchCareer() {
  const accountId = accountStore.currentAccountId
  if (!accountId || !accountRunning.value) {
    careerEntries.value = []
    careerError.value = ''
    careerData.value = null
    careerSummary.value = null
    return
  }

  const requestId = ++careerRequestId.value
  careerLoading.value = true
  careerError.value = ''
  try {
    const { data } = await api.get('/api/career')
    if (requestId !== careerRequestId.value || accountStore.currentAccountId !== accountId || !accountRunning.value) return
    if (data.ok) {
      careerData.value = data
      careerEntries.value = data.entries || []
    } else {
      careerError.value = data.error || '获取生涯数据失败'
      careerEntries.value = []
      careerData.value = null
    }
    // 生涯协议返回的权威累计字段；兼容旧后端时再回退到旧别名。
    careerSummary.value = {
      totalHarvest: Number(data.totalHarvest ?? data.total) || 0,
      totalSteal: Number(data.totalSteal ?? data.steal) || 0,
    }
  } catch (e: any) {
    if (requestId !== careerRequestId.value || accountStore.currentAccountId !== accountId) return
    careerError.value = e.response?.data?.error || e.message || '网络错误'
    careerEntries.value = []
    careerData.value = null
  } finally {
    if (requestId === careerRequestId.value) careerLoading.value = false
  }
}

async function fetchAvatarFrames() {
  if (!accountStore.currentAccountId || !accountRunning.value) return
  const accountId = accountStore.currentAccountId
  const requestId = ++avatarRequestId.value
  avatarFramesLoading.value = true
  try {
    const { data } = await api.get('/api/avatar-frames')
    if (requestId !== avatarRequestId.value || accountStore.currentAccountId !== accountId || !accountRunning.value) return
    if (data.ok && data.data?.frames) {
      avatarFrames.value = data.data.frames
      nameplates.value = data.data.nameplates || []
    }
  } catch {} finally {
    if (requestId === avatarRequestId.value) avatarFramesLoading.value = false
  }
}

async function equipFrame(frame: any) {
  if (avatarActionLoading.value || !accountStore.currentAccountId) return
  avatarActionLoading.value = true
  try {
    const { data } = await api.post('/api/avatar-frames/equip', { frameId: frame.frameId })
    if (data.ok && data.data?.frames) {
      avatarFrames.value = data.data.frames
      nameplates.value = data.data.nameplates || nameplates.value
      useToastStore().success(`已切换到 ${frame.name}`)
    } else {
      useToastStore().error(data.error || '穿戴失败')
    }
  } catch (e: any) {
    useToastStore().error(e.response?.data?.error || e.message || '穿戴请求失败')
  } finally {
    avatarActionLoading.value = false
  }
}

async function equipNameplate(nameplate: any) {
  if (avatarActionLoading.value || !accountStore.currentAccountId || !nameplate.owned || nameplate.equipped) return
  avatarActionLoading.value = true
  try {
    const { data } = await api.post('/api/nameplates/equip', { nameplateId: nameplate.frameId })
    if (data.ok && data.data?.nameplates) {
      avatarFrames.value = data.data.frames || avatarFrames.value
      nameplates.value = data.data.nameplates
      useToastStore().success(`已切换到 ${nameplate.name}`)
    } else {
      useToastStore().error(data.error || '佩戴失败')
    }
  } catch (e: any) {
    useToastStore().error(e.response?.data?.error || e.message || '佩戴请求失败')
  } finally {
    avatarActionLoading.value = false
  }
}

async function unequipNameplate(nameplate: any) {
  if (avatarActionLoading.value || !accountStore.currentAccountId || !nameplate?.equipped) return
  avatarActionLoading.value = true
  try {
    const { data } = await api.post('/api/nameplates/unequip', { nameplateId: nameplate.frameId })
    if (data.ok && data.data?.nameplates) {
      avatarFrames.value = data.data.frames || avatarFrames.value
      nameplates.value = data.data.nameplates
      useToastStore().success('已取消佩戴铭牌')
    } else {
      useToastStore().error(data.error || '取消佩戴失败')
    }
  } catch (e: any) {
    useToastStore().error(e.response?.data?.error || e.message || '取消佩戴请求失败')
  } finally {
    avatarActionLoading.value = false
  }
}

function onFrameImgError(e: Event) {
  (e.target as HTMLImageElement).style.display = 'none'
}

async function fetchSkins() {
  if (!accountStore.currentAccountId || !accountRunning.value) {
    skins.value = []
    return
  }
  const accountId = accountStore.currentAccountId
  const requestId = ++skinsRequestId.value
  skinsLoading.value = true
  try {
    const { data } = await api.get('/api/skins')
    if (requestId !== skinsRequestId.value || accountStore.currentAccountId !== accountId || !accountRunning.value) return
    if (data.ok) skins.value = data.data?.skins || []
  } catch {} finally {
    if (requestId === skinsRequestId.value) skinsLoading.value = false
  }
}

async function equipSkin(skin: any) {
  if (skinActionLoading.value || !accountStore.currentAccountId) return
  skinActionLoading.value = true
  try {
    const { data } = await api.post('/api/skins/equip', { skinId: skin.id, slot: skin.slot })
    if (data.ok) { useToastStore().success('穿戴成功'); await fetchSkins() }
    else useToastStore().error(data.error || '穿戴失败')
  } catch (e: any) {
    useToastStore().error(e.response?.data?.error || e.message || '请求失败')
  } finally { skinActionLoading.value = false }
}

async function refreshCurrentTab() {
  if (!accountStore.currentAccountId || !accountRunning.value) return
  if (currentTab.value === 'career') await fetchCareer()
  else if (currentTab.value === 'avatar') await Promise.all([fetchCareer(), fetchAvatarFrames()])
  else if (currentTab.value === 'skins') await fetchSkins()
}

useVisiblePolling(refreshCurrentTab, 60_000, { immediate: false })

watch([() => accountStore.currentAccountId, () => accountRunning.value], () => {
  careerRequestId.value += 1
  avatarRequestId.value += 1
  skinsRequestId.value += 1
  skins.value = []
  avatarFrames.value = []
  nameplates.value = []
  careerEntries.value = []
  careerData.value = null
  careerSummary.value = null
  careerError.value = ''
  skinsLoading.value = false
  avatarFramesLoading.value = false
})

watch([() => accountStore.currentAccountId, () => accountRunning.value, () => currentTab.value], ([id, running, tab]) => {
  if (!id || !running) return
  if (tab === 'career') {
    fetchCareer()
  } else if (tab === 'avatar') {
    fetchAvatarFrames()
    fetchCareer()
  } else if (tab === 'skins') {
    fetchSkins()
  }
}, { immediate: true })

watch(() => route.path, (path) => {
  currentTab.value = path === '/skins' ? 'skins' : 'farm'
})

function onImageError(typeId: number) {
  imageErrors.value.add(typeId)
}
</script>

<template>
  <div class="personal ui-page" :class="{ 'standalone-skins': standaloneSkins }">
    <PageHero v-if="!standaloneSkins" title="个人" description="农场、背包、任务、头像与个人生涯" icon="i-carbon-user" />
    <div class="personal-shell" :class="{ standalone: standaloneSkins }">
      <aside v-if="!standaloneSkins" class="personal-nav" aria-label="个人功能">
        <button
          v-for="tab in personalTabs"
          :key="tab.key"
          type="button"
          class="personal-tab"
          :class="{ sel: currentTab === tab.key }"
          @click="currentTab = tab.key"
        >
          <span class="personal-tab-icon"><i :class="tab.icon" /></span>
          <span class="personal-tab-copy">
            <strong>{{ tab.label }}</strong>
            <small>{{ tab.description }}</small>
          </span>
          <span class="personal-tab-mark" aria-hidden="true" />
        </button>
      </aside>
      <section class="personal-content">
      <!-- 农场 -->
      <div v-if="currentTab === 'farm'" class="personal-tool-panel">
        <FarmPanel />
      </div>
      <!-- 背包 -->
      <div v-else-if="currentTab === 'bag'" class="personal-tool-panel">
        <BagPanel />
      </div>
      <!-- 生涯 -->
      <div v-else-if="currentTab === 'career'" class="career-panel personal-detail-panel">
        <UiStatePanel v-if="!accountStore.currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
        <UiStatePanel v-else-if="!accountRunning" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
        <UiStatePanel v-else-if="careerLoading && careerEntries.length === 0" kind="loading" title="正在加载" description="正在读取个人生涯数据" />
        <UiStatePanel v-else-if="careerError" kind="error" title="生涯数据加载失败" :description="careerError" action-label="重试" @retry="fetchCareer" />
        <div v-else-if="careerData || careerSummary" class="career-card-shell">
          <header class="career-profile">
            <div class="career-profile-pattern" aria-hidden="true" />
            <div class="career-profile-content">
              <div class="career-avatar">
                <img v-if="careerAvatar" :src="careerAvatar" :alt="careerAccountName" @error="(e) => (e.target as HTMLImageElement).style.display = 'none'">
                <i v-else class="i-carbon-user-avatar" />
              </div>
              <div class="career-profile-copy">
                <div class="career-name-line">
                  <span class="career-account-name">{{ careerAccountName }}</span>
                </div>
              </div>
              <button type="button" class="career-refresh" :disabled="careerLoading" @click="fetchCareer">
                <i :class="careerLoading ? 'i-svg-spinners-90-ring-with-bg' : 'i-carbon-renew'" />
                <span>刷新</span>
              </button>
            </div>
          </header>

          <div class="career-summary">
            <div class="career-stat">
              <span class="career-stat-label">历史累计收获</span>
              <div class="career-stat-value">
                <i class="i-carbon-crop-health career-stat-icon career-stat-icon--harvest" />
                <strong>{{ formatLargeNum(careerSummary?.totalHarvest || 0) }}</strong>
              </div>
            </div>
            <div class="career-stat">
              <span class="career-stat-label">累计摘取好友作物</span>
              <div class="career-stat-value">
                <i class="i-carbon-friendship career-stat-icon career-stat-icon--steal" />
                <strong>{{ formatLargeNum(careerSummary?.totalSteal || 0) }}</strong>
              </div>
            </div>
          </div>

          <div class="career-ranking-title">
            <i class="i-carbon-chart-bar" />
            <h3>收获排行</h3>
          </div>

          <div v-if="careerPodiumEntries.length" class="career-podium">
            <article v-for="item in careerPodiumEntries" :key="item.entry.typeId" class="career-podium-item" :class="{ champion: item.rank === 1 }">
              <div class="career-podium-image" :class="`rank-${item.rank}`">
                <span class="career-rank-badge">{{ item.rank }}</span>
                <div class="career-podium-image-inner">
                  <img v-if="item.entry.image && !imageErrors.has(item.entry.typeId)" :src="item.entry.image" :alt="item.entry.name" @error="onImageError(item.entry.typeId)">
                  <span v-else>{{ item.entry.name.slice(0, 1) }}</span>
                </div>
              </div>
              <strong>{{ formatLargeNum(item.entry.count) }}</strong>
              <span :title="item.entry.name">{{ item.entry.name }}</span>
            </article>
          </div>

          <div v-if="careerOtherEntries.length" class="career-grid">
            <article v-for="entry in careerOtherEntries" :key="entry.typeId" class="career-card">
              <div class="career-card-img">
                <img v-if="entry.image && !imageErrors.has(entry.typeId)" :src="entry.image" :alt="entry.name" class="career-card-pic" loading="lazy" @error="onImageError(entry.typeId)">
                <span v-else class="career-card-fallback">{{ entry.name.slice(0, 1) }}</span>
              </div>
              <strong class="career-card-num">{{ formatLargeNum(entry.count) }}</strong>
              <span class="career-card-name" :title="entry.name">{{ entry.name }}</span>
            </article>
          </div>

          <div v-if="sortedEntries.length === 0" class="career-empty">暂无收获记录</div>
        </div>
        <UiStatePanel v-else-if="!careerLoading" kind="empty" title="暂无生涯数据" description="当前账号还没有可展示的生涯记录" action-label="刷新" @action="fetchCareer" />
      </div>
      <!-- 装扮 -->
      <div v-else-if="currentTab === 'skins'" class="skins-panel personal-detail-panel">
        <UiStatePanel v-if="!accountStore.currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
        <UiStatePanel v-else-if="!accountRunning" kind="account" title="账号未运行" description="启动账号后才能读取该账号的装扮与穿戴状态" />
        <template v-else>
        <header class="skins-page-head">
          <div class="skins-page-head-inner">
            <div class="skins-page-summary">
              <div class="skins-page-title">
                <span><i class="i-carbon-user-avatar-filled-alt" /></span>
                <div>
                  <h2>装扮</h2>
                  <p>查看解锁情况，并将装扮穿戴到指定槽位</p>
                </div>
              </div>
              <i class="skins-summary-divider" />
              <div class="skins-summary-stats">
                <span class="owned"><i class="i-carbon-checkmark-filled" />{{ skinOwned }}/{{ skinTotal }} 已解锁</span>
                <span class="locked"><i class="i-carbon-locked" />{{ skinLocked }} 未解锁</span>
                <span class="percent"><i class="i-carbon-percentage" />{{ skinCompletion }}%</span>
              </div>
            </div>
            <div class="skins-page-controls">
              <div class="skins-status-filter" aria-label="解锁状态">
                <button type="button" :class="{ active: skinOwnershipFilter === 'all' }" @click="skinOwnershipFilter = 'all'">全部</button>
                <button type="button" :class="{ active: skinOwnershipFilter === 'owned' }" @click="skinOwnershipFilter = 'owned'">已解锁</button>
                <button type="button" :class="{ active: skinOwnershipFilter === 'locked' }" @click="skinOwnershipFilter = 'locked'">未解锁</button>
              </div>
              <select v-model.number="skinFilter" class="skins-slot-select" aria-label="装扮槽位">
                <option :value="0">全部槽位</option>
                <option v-for="slot in skinSlots" :key="`select-${slot.id}`" :value="slot.id">{{ slot.name }}</option>
              </select>
              <button type="button" class="skins-refresh" :disabled="skinsLoading" @click="fetchSkins">
                <i class="i-carbon-renew" :class="{ spinning: skinsLoading }" />
                刷新
              </button>
            </div>
          </div>
        </header>

        <nav class="skins-slot-tabs" aria-label="装扮槽位筛选">
          <button type="button" :class="{ active: skinFilter === 0 }" @click="skinFilter = 0"><span>全部</span><small>· {{ skinTotal }}</small></button>
          <button v-for="slot in skinSlots" :key="`tab-${slot.id}`" type="button" :class="{ active: skinFilter === slot.id }" @click="skinFilter = slot.id">
            <span>{{ slot.name }}</span><small>· {{ skinSlotCount(slot.id) }}</small>
          </button>
        </nav>

        <div v-if="skinsLoading && skins.length === 0" class="skins-page-state"><div class="i-svg-spinners-90-ring-with-bg" /></div>
        <UiStatePanel v-else-if="skins.length === 0" kind="empty" title="暂无装扮数据" description="当前账号没有返回可展示的装扮信息" compact action-label="刷新" @action="fetchSkins" />
        <div v-else class="skins-page-body">
          <section class="skins-equipped-grid" aria-label="当前穿戴">
            <button v-for="slot in skinSlots" :key="`equipped-${slot.id}`" type="button" @click="skinFilter = slot.id">
              <span class="skins-equipped-image">
                <img v-if="getEquippedSkin(slot.id)?.image" :src="getEquippedSkin(slot.id)?.image" :alt="getEquippedSkin(slot.id)?.name || slot.name">
                <b v-else>{{ slotEmojiMap[slot.id] }}</b>
              </span>
              <span class="skins-equipped-copy">
                <small>{{ slot.name }}</small>
                <strong>{{ getEquippedSkin(slot.id)?.name || '暂无穿戴' }}</strong>
                <em>槽位 {{ slot.id }} · {{ skinSlotCount(slot.id) }} 件</em>
              </span>
            </button>
          </section>

          <div class="skins-list-heading">
            <span>{{ skinFilter ? skinSlotName(skinFilter) : '全部装扮' }} <small>· {{ visibleSkins.length }}</small></span>
          </div>

          <div v-if="visibleSkins.length === 0" class="skins-page-state compact">当前筛选下暂无装扮</div>
          <section v-else class="skins-catalog-grid">
            <article v-for="skin in visibleSkins" :key="skin.id" class="skins-catalog-card" :class="{ equipped: skin.equipped, locked: !skin.owned }">
              <span class="skins-card-id">#{{ skin.id }}</span>
              <span class="skins-card-slot">{{ skinSlotName(skin.slot) }}</span>
              <div class="skins-card-main">
                <span class="skins-card-image">
                  <img v-if="skin.image" :src="skin.image" :alt="skin.name" loading="lazy" @error="(e) => (e.target as HTMLImageElement).style.display='none'">
                  <b v-else>{{ slotEmojiMap[skin.slot] || '◻' }}</b>
                </span>
                <div class="skins-card-copy">
                  <strong>{{ skin.name }}</strong>
                  <p>{{ skin.desc || '默认装扮' }}</p>
                </div>
              </div>
              <footer>
                <div class="skins-card-tags">
                  <span :class="skin.owned ? 'owned' : 'locked'">{{ skin.owned ? '已解锁' : '未解锁' }}</span>
                  <span v-if="skin.equipped" class="current">穿戴中</span>
                </div>
                <button v-if="skin.equipped" type="button" disabled>当前穿戴</button>
                <button v-else-if="skin.owned" type="button" :disabled="skinActionLoading" @click="equipSkin(skin)">穿戴/更换</button>
                <button v-else type="button" class="locked" disabled>未解锁</button>
              </footer>
            </article>
          </section>
        </div>
        </template>
      </div>

      <!-- 头像 -->
      <div v-else-if="currentTab === 'avatar'" class="avatar-panel personal-detail-panel">
        <UiStatePanel v-if="!accountStore.currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
        <UiStatePanel v-else-if="!accountRunning" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
        <div v-else-if="avatarFramesLoading" class="career-state">
          <div class="i-svg-spinners-90-ring-with-bg text-4xl text-blue-500" />
        </div>
        <template v-else>
          <div class="appearance-head">
            <div class="appearance-profile">
            <div class="avatar-preview-ring">
                <img :src="careerData?.avatar || '/tx.jpg'" :alt="careerData?.name || '当前账号'" class="avatar-preview-img" @error="(e) => (e.target as HTMLImageElement).src = '/tx.jpg'">
                <img v-if="currentFrame?.image" :src="currentFrame.image" :alt="currentFrame.name" class="avatar-frame-overlay">
              </div>
              <div class="appearance-profile-copy">
                <p>我的头像框</p>
                <h3>{{ careerData?.name || '当前账号' }}</h3>
                <span>当前头像框：{{ currentFrame?.name || '未穿戴' }}</span>
                <span>当前铭牌：{{ currentNameplate?.name || '未佩戴' }}</span>
              </div>
            </div>
            <div class="appearance-controls">
              <div class="appearance-mode-switch" aria-label="外观类型">
                <button type="button" :class="{ active: appearanceMode === 'frames' }" @click="appearanceMode = 'frames'">
                  <i class="i-carbon-user-avatar" />
                  <span>头像框</span>
                  <b>{{ avatarFrames.length }}</b>
                </button>
                <button type="button" :class="{ active: appearanceMode === 'nameplates' }" @click="appearanceMode = 'nameplates'">
                  <i class="i-carbon-badge" />
                  <span>铭牌</span>
                  <b>{{ nameplates.length }}</b>
                </button>
              </div>
              <div class="appearance-filter-switch" aria-label="拥有状态">
                <button type="button" :class="{ active: appearanceFilter === 'all' }" @click="appearanceFilter = 'all'">全部</button>
                <button type="button" :class="{ active: appearanceFilter === 'owned' }" @click="appearanceFilter = 'owned'">已拥有</button>
                <button type="button" :class="{ active: appearanceFilter === 'locked' }" @click="appearanceFilter = 'locked'">未拥有</button>
              </div>
              <button type="button" class="appearance-refresh" :disabled="avatarFramesLoading" @click="fetchAvatarFrames">
                <i :class="avatarFramesLoading ? 'i-svg-spinners-90-ring-with-bg' : 'i-carbon-renew'" />
                <span>刷新</span>
              </button>
            </div>
          </div>

          <div class="appearance-stats">
            <div><strong>{{ appearanceTotal }}</strong><span>全部{{ appearanceTypeLabel }}</span></div>
            <div><strong class="owned-count">{{ appearanceOwned }}</strong><span>已拥有</span></div>
            <div><strong class="locked-count">{{ appearanceLocked }}</strong><span>未拥有</span></div>
          </div>

          <div v-if="visibleAppearances.length === 0" class="appearance-empty">
            暂无{{ appearanceFilter === 'all' ? '' : appearanceFilter === 'owned' ? '已拥有的' : '未拥有的' }}{{ appearanceTypeLabel }}
          </div>
          <div v-else class="appearance-grid">
            <article
              v-for="item in visibleAppearances"
              :key="`${appearanceMode}-${item.id}`"
              class="appearance-card"
              :class="{ owned: item.owned, equipped: item.equipped }"
            >
              <div class="appearance-card-main">
                <div class="appearance-image-wrap">
                  <img v-if="item.image" :src="item.image" :alt="item.name" class="appearance-image" @error="onFrameImgError">
                  <i v-else :class="appearanceMode === 'frames' ? 'i-carbon-user-avatar' : 'i-carbon-badge'" class="appearance-image-fallback" />
                  <div v-if="!item.owned" class="appearance-lock"><i class="i-carbon-locked" /></div>
                </div>
                <div class="appearance-card-copy">
                  <strong>{{ item.name }}</strong>
                  <span>{{ appearanceMode === 'frames' ? 'Frame' : 'Nameplate' }} {{ item.frameId }}</span>
                </div>
              </div>
              <div class="appearance-card-footer">
                <div class="appearance-tags">
                  <span :class="item.owned ? 'owned' : 'locked'">{{ item.owned ? '已拥有' : '未拥有' }}</span>
                  <span v-if="item.equipped" class="current">当前</span>
                </div>
                <button v-if="item.equipped && appearanceMode === 'nameplates'" type="button" class="appearance-action" :disabled="avatarActionLoading" @click="unequipNameplate(item)">
                  取消佩戴
                </button>
                <button v-else-if="item.equipped" type="button" class="appearance-action current" disabled>
                  {{ appearanceMode === 'frames' ? '当前穿戴' : '当前佩戴' }}
                </button>
                <button
                  v-else-if="item.owned"
                  type="button"
                  class="appearance-action"
                  :disabled="avatarActionLoading"
                  @click="appearanceMode === 'frames' ? equipFrame(item) : equipNameplate(item)"
                >
                  {{ appearanceMode === 'frames' ? '穿戴/更换' : '佩戴/更换' }}
                </button>
                <button v-else type="button" class="appearance-action locked" disabled>未拥有</button>
              </div>
            </article>
          </div>
        </template>
      </div>
      <!-- 任务 -->
      <div v-else class="personal-tool-panel">
        <TaskPanel />
      </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.personal { display: flex; min-height: 100%; flex-direction: column; padding: 4px; }
.personal-heading { margin: 0 0 16px; }
.personal-heading p { margin: 0 0 3px; color: #7d8ca2; font-size: 12px; font-weight: 700; letter-spacing: 0; }
.personal-heading h1 { margin: 0; color: #182230; font-size: 18px; font-weight: 750; letter-spacing: 0; }
.personal-shell { display: grid; min-height: 0; flex: 1; grid-template-columns: 224px minmax(0, 1fr); align-content: start; gap: 16px; }
.personal-shell.standalone { grid-template-columns: minmax(0, 1fr); }
.standalone-skins .personal-content { padding: 0; }
.personal-nav { width: 100%; align-self: start; padding: 10px; border: 1px solid #e2e7ef; border-radius: 16px; background: rgba(255,255,255,.94); box-shadow: 0 3px 12px rgba(15,23,42,.06); }
.personal-tab { position: relative; display: grid; width: 100%; min-width: 0; min-height: 52px; grid-template-columns: 32px minmax(0, 1fr) 3px; align-items: center; gap: 8px; padding: 7px 8px; color: #66758a; border: 0; border-radius: 8px; background: transparent; font-family: inherit; text-align: left; cursor: pointer; transition: background .16s ease, color .16s ease, box-shadow .16s ease; }
.personal-tab + .personal-tab { margin-top: 6px; }
.personal-tab:hover { color: #334155; background: #f4f5f7; }
.personal-tab.sel { color: #fff; background: #3f82f3; box-shadow: none; }
.personal-tab-icon { display: grid; width: 32px; height: 32px; place-items: center; color: #748196; border-radius: 7px; background: #f2f4f7; font-size: 17px; }
.personal-tab-icon i { width: 20px; height: 20px; }
.personal-tab.sel .personal-tab-icon { color: #fff; background: rgba(255,255,255,.18); }
.personal-tab-copy { display: block; min-width: 0; }
.personal-tab-copy strong, .personal-tab-copy small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.personal-tab-copy strong { font-size: 13px; font-weight: 600; line-height: 1.35; }
.personal-tab-copy small { margin-top: 2px; color: #9aa3b2; font-size: 11px; line-height: 1.25; }
.personal-tab.sel .personal-tab-copy small { color: rgba(255,255,255,.72); }
.personal-tab-mark { display: block; width: 3px; height: 20px; border-radius: 999px; background: transparent; }
.personal-tab.sel .personal-tab-mark { background: rgba(255,255,255,.72); }
.personal :deep(.page-hero) { margin-bottom: 8px; }
.personal-content {
  min-width: 0;
  overflow: auto;
  padding: 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  box-shadow: var(--shadow);
}
.personal-tool-panel { min-width: 0; }
.personal-detail-panel { min-height: 100%; }
.personal-panel-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-bottom: 14px;
  margin-bottom: 16px;
  border-bottom: 1px solid #edf1f6;
}
.personal-panel-heading p,
.personal-panel-heading h2 { margin: 0; }
.personal-panel-heading p { color: #6393e5; font-size: 12px; font-weight: 700; }
.personal-panel-heading h2 { margin-top: 3px; color: #182230; font-size: 20px; font-weight: 700; }
.personal-panel-heading > i { color: #3b82f6; font-size: 25px; }

@media (max-width: 900px) {
  .personal { padding: 0; }
  .personal-shell { grid-template-columns: 1fr; }
  .personal-nav { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 3px; overflow: hidden; padding: 8px; }
  .personal-tab { min-width: 0; min-height: 78px; grid-template-columns: minmax(0, 1fr); grid-template-rows: 24px 30px; place-items: center; align-content: center; gap: 5px; padding: 7px 3px; text-align: center; }
  .personal-tab + .personal-tab { margin-top: 0; }
  .personal-tab-icon { width: 24px; height: 24px; border-radius: 0; background: transparent; font-size: 19px; }
  .personal-tab.sel .personal-tab-icon { background: transparent; }
  .personal-tab-copy { display: grid; width: 100%; height: 30px; align-items: start; justify-items: center; }
  .personal-tab-copy strong { width: 100%; overflow: visible; text-overflow: clip; white-space: normal; overflow-wrap: anywhere; font-size: 12px; line-height: 1.25; }
  .personal-tab-copy small { display: none; }
  .personal-tab-mark { display: none !important; }
  .personal-content { padding: 12px; }
}

/* 个人页在平板/窄桌面宽度仍保留左侧纵向导航。通用页面规则会把导航改成横向滚动，
   但本页左栏仍固定为 224px，结果只能看到前两项。 */
@media (min-width: 721px) and (max-width: 1023px) {
  .personal-shell { grid-template-columns: 224px minmax(0, 1fr); gap: 16px; }
  .personal-nav {
    display: grid;
    width: 100%;
    grid-template-columns: 1fr;
    gap: 6px;
    overflow: visible;
    padding: 10px;
  }
  .personal-tab {
    display: grid;
    min-width: 0;
    min-height: 64px;
    flex: none;
    grid-template-columns: 40px minmax(0, 1fr) 4px;
    grid-template-rows: none;
    align-items: center;
    justify-content: initial;
    gap: 10px;
    padding: 9px 10px;
    text-align: left;
  }
  .personal-tab + .personal-tab { margin-top: 0; }
  .personal-tab-icon { width: 36px; height: 36px; border-radius: 9px; background: #f2f4f7; font-size: 20px; }
  .personal-tab.sel .personal-tab-icon { background: rgba(255,255,255,.18); }
  .personal-tab-copy { display: block; width: auto; height: auto; justify-items: initial; }
  .personal-tab-copy strong { width: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 1.35; }
  .personal-tab-copy small { display: block; margin-top: 2px; overflow: hidden; color: #9aa3b2; font-size: 11px; line-height: 1.25; text-overflow: ellipsis; white-space: nowrap; }
  .personal-tab.sel .personal-tab-copy small { color: rgba(255,255,255,.72); }
  .personal-tab-mark { display: block !important; }
  .personal-content { padding: 16px; }
}

@media (max-width: 720px) {
  .personal-shell { grid-template-columns: 1fr; gap: 12px; }
  .personal-nav {
    display: grid;
    width: 100%;
    grid-template-columns: 1fr;
    gap: 6px;
    overflow: visible;
    padding: 10px;
  }
  .personal-tab {
    display: grid;
    min-width: 0;
    min-height: 64px;
    flex: none;
    grid-template-columns: 40px minmax(0, 1fr) 4px;
    grid-template-rows: none;
    align-items: center;
    justify-content: initial;
    gap: 10px;
    padding: 9px 10px;
    text-align: left;
  }
  .personal-tab + .personal-tab { margin-top: 0; }
  .personal-tab-icon { width: 36px; height: 36px; border-radius: 9px; background: #f2f4f7; font-size: 20px; }
  .personal-tab.sel .personal-tab-icon { background: rgba(255,255,255,.18); }
  .personal-tab-copy { display: block; width: auto; height: auto; justify-items: initial; }
  .personal-tab-copy strong { width: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 1.35; }
  .personal-tab-copy small { display: block; margin-top: 2px; overflow: hidden; color: #9aa3b2; font-size: 11px; line-height: 1.25; text-overflow: ellipsis; white-space: nowrap; }
  .personal-tab.sel .personal-tab-copy small { color: rgba(255,255,255,.72); }
  .personal-tab-mark { display: block !important; }
  .personal-content { padding: 12px; }
}

/* 窄屏与活动页一致：导航横向滚动；宽屏保留左侧纵向导航。 */
@media (max-width: 1023px) {
  .personal-shell { grid-template-columns: 1fr; gap: 12px; }
  .personal-nav {
    display: grid;
    width: 100%;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 6px;
    overflow: hidden;
    padding: 10px;
  }
  .personal-tab {
    display: flex;
    min-width: 0;
    min-height: 56px;
    flex: none;
    flex-direction: column;
    grid-template-columns: none;
    grid-template-rows: none;
    justify-content: center;
    gap: 4px;
    padding: 6px;
    text-align: center;
  }
  .personal-tab + .personal-tab { margin-top: 0; }
  .personal-tab-icon { width: 24px; height: 24px; border-radius: 0; background: transparent; font-size: 19px; }
  .personal-tab.sel .personal-tab-icon { background: transparent; }
  .personal-tab-copy { display: grid; width: 100%; height: 24px; align-items: start; justify-items: center; }
  .personal-tab-copy strong { width: 100%; overflow: visible; text-overflow: clip; white-space: normal; overflow-wrap: anywhere; font-size: 12px; line-height: 1.25; }
  .personal-tab-copy small { display: none; }
  .personal-tab-mark { display: none !important; }
  .personal-content { padding: 12px; }
}

/* 生涯面板 */
.career-panel { height: 100%; }
.career-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 220px;
  color: #9ca3af;
}
.career-state--empty {
  gap: 5px;
  min-height: 280px;
  border-radius: 12px;
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--c-surface) 92%, #22c55e 8%),
    color-mix(in srgb, var(--c-surface) 96%, #10b981 4%)
  );
  color: #86efac;
  text-align: center;
}
.career-state--empty > div { width: 40px; height: 40px; font-size: 40px; }
.career-state--empty p { margin: 6px 0 0; color: var(--c-text); font-size: 14px; font-weight: 700; }
.career-state--empty span { color: color-mix(in srgb, var(--c-text-dim) 65%, #22c55e 35%); font-size: 12px; }
.career-empty-refresh,
.career-refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: #fff;
  border: 0;
  border-radius: 8px;
  background: #3b82f6;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  box-shadow: 0 2px 5px rgba(59, 130, 246, .2);
  transition: filter .16s ease, transform .16s ease;
}
.career-empty-refresh { margin-top: 10px; padding: 7px 12px; }
.career-empty-refresh:hover,
.career-refresh:hover:not(:disabled) { filter: brightness(.95); box-shadow: 0 4px 9px rgba(59, 130, 246, .22); }
.career-empty-refresh:active,
.career-refresh:active:not(:disabled) { transform: scale(.96); }
.career-card-shell {
  overflow: hidden;
  color: var(--c-text);
  border: 1px solid var(--c-border);
  border-radius: 16px;
  background: var(--c-surface);
  box-shadow: 0 7px 20px rgba(15, 23, 42, .08);
}
.career-profile {
  position: relative;
  overflow: hidden;
  padding: 24px 20px 20px;
  background: var(--c-surface);
}
.career-profile-pattern {
  position: absolute;
  inset: 0;
  display: none;
  background-image: radial-gradient(circle at 12px 12px, rgba(34, 197, 94, .16) 1.5px, transparent 1.5px);
  background-size: 24px 24px;
  pointer-events: none;
}
.career-profile-content { position: relative; display: flex; align-items: center; gap: 16px; }
.career-avatar {
  display: grid;
  width: 56px;
  height: 56px;
  flex: 0 0 56px;
  place-items: center;
  overflow: hidden;
  color: #22c55e;
  border: 2px solid var(--c-border);
  border-radius: 50%;
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--c-surface) 78%, #22c55e 22%),
    color-mix(in srgb, var(--c-surface) 84%, #10b981 16%)
  );
  box-shadow: 0 3px 9px rgba(15, 23, 42, .14);
}
.career-avatar img { width: 100%; height: 100%; object-fit: cover; }
.career-avatar i { width: 24px; height: 24px; font-size: 24px; }
.career-profile-copy { min-width: 0; flex: 1; }
.career-name-line { display: flex; min-width: 0; align-items: center; gap: 8px; }
.career-account-name {
  overflow: hidden;
  max-width: 100%;
  padding: 3px 9px;
  color: #2563eb;
  border-radius: 999px;
  background: rgba(59, 130, 246, .1);
  font-size: 14px;
  font-weight: 800;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.career-refresh { flex: 0 0 auto; min-height: 32px; padding: 7px 12px; }
.career-refresh:disabled { opacity: .62; cursor: not-allowed; }
.career-refresh i { width: 14px; height: 14px; font-size: 14px; }
.career-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-top: 1px solid var(--c-border);
  border-bottom: 1px solid var(--c-border);
}
.career-stat {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 4px;
  padding: 16px;
  border-right: 1px solid var(--c-border);
  background: var(--c-surface);
  text-align: center;
}
.career-stat:last-child { border-right: 0; }
.career-stat-label { color: var(--c-text-dim); font-size: 11px; font-weight: 600; }
.career-stat-value { display: flex; max-width: 100%; align-items: center; gap: 6px; }
.career-stat-value strong {
  overflow: hidden;
  color: var(--c-text);
  font-size: 20px;
  font-weight: 800;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.career-stat-icon { width: 17px; height: 17px; flex: 0 0 17px; font-size: 17px; }
.career-stat-icon--harvest { color: #22c55e; }
.career-stat-icon--steal { color: #f59e0b; }
.career-ranking-title {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--c-border);
}
.career-ranking-title i { width: 16px; height: 16px; color: #3b82f6; font-size: 16px; }
.career-ranking-title h3 { margin: 0; color: var(--c-text); font-size: 14px; font-weight: 800; }
.career-podium {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-bottom: 1px solid var(--c-border);
  background: var(--c-surface);
}
.career-podium-item {
  display: flex;
  min-width: 0;
  align-items: center;
  flex-direction: column;
  gap: 7px;
  padding: 16px 12px;
  border-right: 1px solid var(--c-border);
  text-align: center;
}
.career-podium-item:last-child { border-right: 0; }
.career-podium-item.champion { padding-top: 12px; }
.career-podium-image {
  position: relative;
  display: grid;
  width: 64px;
  height: 64px;
  place-items: center;
  border: 2px solid;
  border-radius: 12px;
  box-shadow: 0 6px 14px rgba(15, 23, 42, .12);
  transition: transform .16s ease;
}
.career-podium-item:hover .career-podium-image { transform: scale(1.04); }
.career-podium-image.rank-1 { width: 72px; height: 72px; color: #eab308; border-color: #fde68a; background: linear-gradient(135deg, #fde047, #f59e0b); }
.career-podium-image.rank-2 { color: #64748b; border-color: #e2e8f0; background: linear-gradient(135deg, #e5e7eb, #9ca3af); }
.career-podium-image.rank-3 { color: #ea580c; border-color: #fed7aa; background: linear-gradient(135deg, #fdba74, #f97316); }
.career-rank-badge {
  position: absolute;
  z-index: 1;
  top: -6px;
  right: -6px;
  display: grid;
  width: 21px;
  height: 21px;
  place-items: center;
  color: currentColor;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 2px 5px rgba(15, 23, 42, .16);
  font-size: 10px;
  font-weight: 900;
}
.career-podium-image-inner {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  overflow: hidden;
  border-radius: 9px;
  background: rgba(255, 255, 255, .92);
  box-shadow: inset 0 1px 3px rgba(15, 23, 42, .1);
}
.rank-1 .career-podium-image-inner { width: 52px; height: 52px; }
.career-podium-image-inner img { width: 100%; height: 100%; padding: 4px; object-fit: contain; }
.career-podium-image-inner span { color: currentColor; font-size: 18px; font-weight: 800; }
.career-podium-item > strong { color: var(--c-text); font-size: 14px; font-weight: 800; font-variant-numeric: tabular-nums; }
.career-podium-item > span {
  width: 100%;
  overflow: hidden;
  padding: 0 4px;
  color: var(--c-text-dim);
  font-size: 11px;
  font-weight: 700;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.career-grid {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 1px;
  background: var(--c-border);
}
.career-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 10px;
  border: 0;
  border-radius: 0;
  background: var(--c-surface);
  transition: background .16s ease, box-shadow .16s ease;
}
.career-card:hover { z-index: 1; background: color-mix(in srgb, var(--c-border) 20%, var(--c-surface)); box-shadow: 0 2px 8px rgba(15, 23, 42, .09); }
.career-card-img {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  overflow: hidden;
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-border) 28%, var(--c-surface));
  box-shadow: inset 0 1px 3px rgba(15, 23, 42, .06);
}
.career-card-pic { width: 100%; height: 100%; padding: 4px; object-fit: contain; }
.career-card-fallback { color: #cbd5e1; font-size: 16px; font-weight: 700; }
.career-card-num { color: var(--c-text); font-size: 11px; font-weight: 800; font-variant-numeric: tabular-nums; }
.career-card-name {
  width: 100%;
  overflow: hidden;
  padding: 0 2px;
  color: var(--c-text-dim);
  font-size: 10px;
  font-weight: 700;
  line-height: 1.25;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.career-empty { padding: 32px 20px; color: var(--c-text-dim); font-size: 13px; text-align: center; }

@media (max-width: 1180px) {
  .career-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}

@media (max-width: 700px) {
  .career-profile { padding: 18px 14px 16px; }
  .career-profile-content { gap: 11px; }
  .career-avatar { width: 50px; height: 50px; flex-basis: 50px; }
  .career-account-name { font-size: 13px; }
  .career-refresh { min-height: 30px; padding: 6px 9px; }
  .career-summary .career-stat { min-height: 69px; padding: 12px 6px; }
  .career-stat-value strong { font-size: 17px; }
  .career-ranking-title { padding: 11px 14px; }
  .career-podium-item { padding: 14px 6px; }
  .career-podium-item.champion { padding-top: 10px; }
  .career-podium-image { width: 58px; height: 58px; }
  .career-podium-image.rank-1 { width: 66px; height: 66px; }
  .career-podium-image-inner { width: 40px; height: 40px; }
  .rank-1 .career-podium-image-inner { width: 48px; height: 48px; }
  .career-podium-item > span { padding: 0; font-size: 10px; }
  .career-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .career-card { padding: 9px 5px; }
}

/* 头像框与铭牌 */
.avatar-panel { min-height: 100%; }
.appearance-head {
  display: flex;
  min-height: 112px;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 10px 12px 18px;
  border-bottom: 1px solid #edf1f6;
}
.appearance-profile { display: flex; min-width: 0; align-items: center; gap: 16px; }
.avatar-preview-ring {
  position: relative;
  width: 88px;
  height: 88px;
  flex: 0 0 88px;
}
.avatar-preview-img {
  width: 100%;
  height: 100%;
  border: 2px solid #e5e7eb;
  border-radius: 50%;
  object-fit: cover;
}
.avatar-frame-overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: contain;
  pointer-events: none;
  transform: scale(1.16);
}
.appearance-profile-copy { display: grid; min-width: 0; gap: 3px; }
.appearance-profile-copy p,
.appearance-profile-copy h3,
.appearance-profile-copy span { margin: 0; }
.appearance-profile-copy p { color: #2f76e9; font-size: 12px; font-weight: 800; }
.appearance-profile-copy h3 { color: #111827; font-size: 18px; font-weight: 700; line-height: 1.25; }
.appearance-profile-copy span { color: #64748b; font-size: 12px; line-height: 1.35; }
.appearance-controls { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.appearance-mode-switch,
.appearance-filter-switch {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 4px;
  border: 1px solid #dfe5ee;
  border-radius: 10px;
  background: #f8fafc;
  box-shadow: 0 1px 3px rgba(15,23,42,.05);
}
.appearance-mode-switch button,
.appearance-filter-switch button,
.appearance-refresh {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 6px 10px;
  color: #64748b;
  border: 0;
  border-radius: 7px;
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  font-weight: 800;
  white-space: nowrap;
  cursor: pointer;
}
.appearance-mode-switch button i,
.appearance-refresh i { width: 15px; height: 15px; font-size: 15px; }
.appearance-mode-switch button b { font-size: 11px; font-weight: 800; }
.appearance-mode-switch button.active,
.appearance-filter-switch button.active,
.appearance-refresh {
  color: #fff;
  background: #3f82f3;
  box-shadow: 0 3px 8px rgba(47,118,233,.2);
}
.appearance-refresh { min-height: 28px; height: 28px; padding: 4px 8px; border-radius: 6px; font-size: 12px; }
.appearance-refresh:disabled { opacity: .55; cursor: not-allowed; }
.appearance-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-bottom: 1px solid #edf1f6;
}
.appearance-stats > div {
  display: grid;
  min-height: 70px;
  place-items: center;
  align-content: center;
  gap: 4px;
  border-right: 1px solid #edf1f6;
}
.appearance-stats > div:last-child { border-right: 0; }
.appearance-stats strong { color: #111827; font-size: 20px; line-height: 1; }
.appearance-stats strong.owned-count { color: #059669; }
.appearance-stats strong.locked-count { color: #64748b; }
.appearance-stats span { color: #475569; font-size: 11px; font-weight: 700; }
.appearance-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 12px;
  padding: 16px;
}
.appearance-card {
  display: flex;
  min-width: 0;
  min-height: 236px;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #dfe5ee;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 2px 6px rgba(15,23,42,.06);
  transition: border-color .16s ease, box-shadow .16s ease, transform .16s ease;
}
.appearance-card:hover { border-color: #cbd5e1; box-shadow: 0 6px 14px rgba(15,23,42,.1); transform: translateY(-1px); }
.appearance-card.equipped { border-color: #34d399; background: #ecfdf5; box-shadow: 0 3px 10px rgba(16,185,129,.12); }
.appearance-card:not(.owned) .appearance-card-main { background: #f8fafc; }
.appearance-card-main {
  display: flex;
  min-height: 160px;
  align-items: center;
  justify-content: center;
  flex: 1;
  flex-direction: column;
  gap: 9px;
  padding: 14px 10px 12px;
}
.appearance-image-wrap { position: relative; display: grid; width: 88px; height: 88px; place-items: center; }
.appearance-image { width: 80px; height: 80px; object-fit: contain; }
.appearance-image-fallback { width: 54px; height: 54px; color: #cbd5e1; font-size: 54px; }
.appearance-lock {
  position: absolute;
  inset: 9px;
  display: grid;
  place-items: center;
  color: #fff;
  border-radius: 50%;
  background: rgba(15,23,42,.36);
}
.appearance-lock i { width: 22px; height: 22px; font-size: 22px; }
.appearance-card:not(.owned) .appearance-image { filter: grayscale(1); opacity: .38; }
.appearance-card-copy { display: grid; width: 100%; place-items: center; gap: 5px; text-align: center; }
.appearance-card-copy strong { width: 100%; overflow: hidden; color: #111827; font-size: 13px; font-weight: 800; text-overflow: ellipsis; white-space: nowrap; }
.appearance-card-copy span { color: #94a3b8; font-size: 10px; }
.appearance-card-footer { display: grid; gap: 8px; padding: 9px 10px 10px; border-top: 1px solid #edf1f6; background: rgba(255,255,255,.76); }
.appearance-tags { display: flex; min-height: 18px; align-items: center; justify-content: center; gap: 5px; }
.appearance-tags span { padding: 2px 8px; border-radius: 999px; font-size: 10px; font-weight: 800; line-height: 1.4; }
.appearance-tags .owned { color: #047857; background: #d1fae5; }
.appearance-tags .locked { color: #94a3b8; background: #f1f5f9; }
.appearance-tags .current { color: #fff; background: #3f82f3; }
.appearance-action {
  width: 100%;
  min-height: 30px;
  padding: 6px 9px;
  color: #fff;
  border: 0;
  border-radius: 7px;
  background: #3f82f3;
  font-family: inherit;
  font-size: 11px;
  font-weight: 800;
  cursor: pointer;
}
.appearance-action:hover:not(:disabled) { background: #2f76e9; }
.appearance-action:disabled { cursor: not-allowed; }
.appearance-action.current { color: #059669; background: #d1fae5; }
.appearance-action.locked { color: #94a3b8; background: #f1f5f9; }
.appearance-empty { padding: 80px 24px; color: #94a3b8; font-size: 13px; text-align: center; }

@media (max-width: 900px) {
  .appearance-head { align-items: stretch; flex-direction: column; padding: 14px 12px 16px; }
  .appearance-profile { padding: 0 8px; }
  .appearance-controls { display: grid; grid-template-columns: minmax(0, 1fr) auto; justify-content: stretch; gap: 7px; }
  .appearance-mode-switch { grid-column: 1 / -1; justify-self: center; }
  .appearance-filter-switch { justify-content: stretch; }
  .appearance-filter-switch button { flex: 1; }
  .appearance-refresh { min-height: 32px; height: 32px; }
  .appearance-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; padding: 12px 8px; }
  .appearance-card { min-height: 236px; }
}

@media (max-width: 480px) {
  .avatar-preview-ring { width: 84px; height: 84px; flex-basis: 84px; }
  .appearance-profile { gap: 12px; }
  .appearance-profile-copy h3 { font-size: 17px; }
  .appearance-profile-copy span { font-size: 11px; }
  .appearance-mode-switch button,
  .appearance-filter-switch button,
  .appearance-refresh { padding-right: 9px; padding-left: 9px; }
  .appearance-stats > div { min-height: 68px; }
  .appearance-card-main { min-height: 158px; padding-right: 6px; padding-left: 6px; }
  .appearance-card-copy strong { font-size: 12px; }
}

/* 装扮面板 */
.skins-panel {
  min-width: 0;
  overflow: hidden;
  background: var(--c-surface);
}
.skins-page-head {
  padding: 16px 24px;
  border-bottom: 1px solid var(--c-border);
  background: color-mix(in srgb, var(--c-surface) 92%, transparent);
}
.skins-page-head-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.skins-page-summary,
.skins-page-title,
.skins-summary-stats,
.skins-page-controls { display: flex; align-items: center; }
.skins-page-summary { min-width: 0; flex-wrap: wrap; gap: 12px 16px; }
.skins-page-title { min-width: 0; gap: 12px; }
.skins-page-title > span {
  display: flex;
  width: 44px;
  height: 44px;
  flex: 0 0 44px;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: var(--theme-primary);
  box-shadow: 0 4px 12px color-mix(in srgb, var(--theme-primary) 30%, transparent);
  color: #fff;
}
.skins-page-title > span i { width: 24px; height: 24px; }
.skins-page-title h2,
.skins-page-title p { margin: 0; }
.skins-page-title h2 { color: var(--c-text); font-size: 20px; font-weight: 900; }
.skins-page-title p { margin-top: 2px; color: var(--c-text-dim); font-size: 12px; }
.skins-summary-divider { width: 1px; height: 36px; background: var(--c-border); }
.skins-summary-stats { flex-wrap: wrap; gap: 8px; }
.skins-summary-stats > span {
  display: inline-flex;
  min-height: 34px;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: 10px;
  font-size: 12px;
  font-style: normal;
  font-weight: 700;
  white-space: nowrap;
}
.skins-summary-stats i { width: 14px; height: 14px; }
.skins-summary-stats .owned { color: #047857; background: #ecfdf5; }
.skins-summary-stats .locked { color: #475569; background: #f1f5f9; }
.skins-summary-stats .percent { color: var(--theme-primary); background: color-mix(in srgb, var(--theme-primary) 10%, transparent); }
.skins-page-controls { flex: 0 0 auto; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.skins-status-filter {
  display: flex;
  padding: 4px;
  border: 1px solid var(--c-border);
  border-radius: 12px;
  background: var(--c-surface);
  box-shadow: 0 1px 3px rgba(15, 23, 42, .05);
}
.skins-status-filter button {
  min-height: 26px;
  padding: 4px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-text-dim);
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}
.skins-status-filter button.active { color: #fff; background: var(--theme-primary); box-shadow: 0 1px 3px rgba(15, 23, 42, .14); }
.skins-slot-select {
  width: 128px;
  height: 30px;
  padding: 0 28px 0 9px;
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-text);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.skins-slot-select:focus { border-color: var(--theme-primary); }
.skins-refresh {
  display: inline-flex;
  min-height: 28px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 3px 8px;
  border: 0;
  border-radius: 6px;
  background: var(--theme-primary);
  box-shadow: none;
  color: #fff;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}
.skins-refresh i { width: 15px; height: 15px; }
.skins-refresh i.spinning { animation: skins-refresh-spin .65s linear infinite; }
.skins-refresh:disabled { cursor: wait; opacity: .65; }
@keyframes skins-refresh-spin { to { transform: rotate(360deg); } }
.skins-slot-tabs {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding: 8px 12px;
  border-bottom: 1px solid var(--c-border);
  scrollbar-width: thin;
}
.skins-slot-tabs button {
  display: inline-flex;
  min-height: 30px;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--c-text-dim);
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}
.skins-slot-tabs button:hover { border-color: var(--c-border); background: var(--ui-page-muted); color: var(--c-text); }
.skins-slot-tabs button.active { border-color: #93c5fd; background: #eff6ff; color: #1d4ed8; box-shadow: 0 1px 3px rgba(59, 130, 246, .08); }
.skins-slot-tabs small { font-size: 11px; font-weight: 600; opacity: .75; }
.skins-page-body { padding: 24px; }
.skins-page-state {
  display: flex;
  min-height: 320px;
  align-items: center;
  justify-content: center;
  color: var(--c-text-dim);
  font-size: 13px;
}
.skins-page-state > div { color: var(--theme-primary); font-size: 32px; }
.skins-page-state.compact { min-height: 160px; }
.skins-equipped-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 20px;
}
.skins-equipped-grid > button {
  position: relative;
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 12px;
  overflow: hidden;
  padding: 16px;
  border: 1px solid var(--c-border);
  border-radius: 16px;
  background: var(--c-surface);
  box-shadow: 0 1px 4px rgba(15, 23, 42, .06);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color .18s ease, box-shadow .18s ease, transform .18s ease;
}
.skins-equipped-grid > button:hover { border-color: #bfdbfe; box-shadow: 0 7px 18px rgba(15, 23, 42, .09); transform: translateY(-1px); }
.skins-equipped-image {
  display: flex;
  width: 56px;
  height: 56px;
  flex: 0 0 56px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 14px;
  background: var(--ui-page-muted);
}
.skins-equipped-image img { width: 44px; height: 44px; object-fit: contain; }
.skins-equipped-image b { font-size: 26px; }
.skins-equipped-copy { display: block; min-width: 0; flex: 1; }
.skins-equipped-copy small,
.skins-equipped-copy strong,
.skins-equipped-copy em { display: block; }
.skins-equipped-copy small { color: var(--theme-primary); font-size: 11px; font-weight: 800; }
.skins-equipped-copy strong { overflow: hidden; color: var(--c-text); font-size: 13px; font-weight: 900; text-overflow: ellipsis; white-space: nowrap; }
.skins-equipped-copy em { margin-top: 3px; color: #94a3b8; font-size: 11px; font-style: normal; }
.skins-list-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.skins-list-heading > span { color: var(--c-text-dim); font-size: 13px; font-weight: 800; }
.skins-list-heading small { font-size: 12px; font-weight: 600; opacity: .75; }
.skins-catalog-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 12px;
}
.skins-catalog-card {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 192px;
  flex-direction: column;
  overflow: hidden;
  border: 2px solid var(--c-border);
  border-radius: 16px;
  background: var(--c-surface);
  box-shadow: 0 1px 4px rgba(15, 23, 42, .06);
  transition: border-color .18s ease, box-shadow .18s ease, transform .18s ease;
}
.skins-catalog-card:hover { border-color: #cbd5e1; box-shadow: 0 10px 22px rgba(15, 23, 42, .11); transform: translateY(-2px); }
.skins-catalog-card.equipped { border-color: #6ee7b7; background: #ecfdf5; box-shadow: 0 4px 12px rgba(16, 185, 129, .1); }
.skins-catalog-card.locked .skins-card-main { filter: grayscale(1); opacity: .58; }
.skins-card-id,
.skins-card-slot {
  position: absolute;
  top: 0;
  z-index: 1;
  padding: 5px 10px;
  font-size: 10px;
  font-weight: 900;
}
.skins-card-id { left: 0; border-radius: 0 0 10px; background: color-mix(in srgb, var(--c-surface) 90%, transparent); color: var(--c-text-dim); }
.skins-card-slot { right: 0; border-radius: 0 0 0 10px; background: #f1f5f9; color: #475569; }
.skins-catalog-card.equipped .skins-card-slot { color: #fff; background: #10b981; }
.skins-card-main {
  display: flex;
  min-height: 132px;
  flex: 1;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  padding: 36px 12px 10px;
}
.skins-card-image {
  display: flex;
  width: 80px;
  height: 80px;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--c-border);
  border-radius: 18px;
  background: color-mix(in srgb, var(--c-surface) 78%, transparent);
}
.skins-card-image img { width: 62px; height: 62px; object-fit: contain; transition: transform .2s ease; }
.skins-catalog-card:hover .skins-card-image img { transform: scale(1.08); }
.skins-card-image b { font-size: 34px; }
.skins-card-copy { width: 100%; min-width: 0; min-height: 44px; margin-top: 8px; text-align: center; }
.skins-card-copy strong {
  display: -webkit-box;
  overflow: hidden;
  color: var(--c-text);
  font-size: 12px;
  font-weight: 900;
  line-height: 1.35;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.skins-card-copy p {
  overflow: hidden;
  margin: 3px 0 0;
  color: #94a3b8;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.skins-catalog-card footer {
  margin-top: auto;
  padding: 10px;
  border-top: 1px solid color-mix(in srgb, var(--c-border) 65%, transparent);
  background: color-mix(in srgb, var(--c-surface) 82%, transparent);
}
.skins-card-tags { display: flex; min-height: 20px; align-items: center; justify-content: center; gap: 4px; margin-bottom: 6px; }
.skins-card-tags span {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 800;
}
.skins-card-tags .owned { color: #047857; background: #d1fae5; }
.skins-card-tags .locked { color: #64748b; background: #e2e8f0; }
.skins-card-tags .current { color: #fff; background: var(--theme-primary); }
.skins-catalog-card footer > button {
  width: 100%;
  min-height: 26px;
  padding: 4px 8px;
  border: 0;
  border-radius: 8px;
  background: var(--theme-primary);
  color: #fff;
  font-size: 11px;
  font-weight: 900;
  cursor: pointer;
}
.skins-catalog-card.equipped footer > button { color: #047857; background: #d1fae5; }
.skins-catalog-card footer > button.locked { color: #64748b; background: #e2e8f0; }
.skins-catalog-card footer > button:disabled { cursor: not-allowed; opacity: .7; }
.dark .skins-summary-stats .owned { color: #6ee7b7; background: rgba(6, 78, 59, .35); }
.dark .skins-summary-stats .locked { color: #cbd5e1; background: #1e293b; }
.dark .skins-slot-tabs button.active { border-color: #1d4ed8; background: rgba(30, 64, 175, .32); color: #bfdbfe; }
.dark .skins-catalog-card.equipped { border-color: #047857; background: rgba(6, 78, 59, .24); }
.dark .skins-card-slot { color: #cbd5e1; background: #334155; }
.dark .skins-card-tags .owned,
.dark .skins-catalog-card.equipped footer > button { color: #6ee7b7; background: rgba(6, 78, 59, .42); }

@media (max-width: 1279px) {
  .skins-page-head-inner { align-items: stretch; flex-direction: column; }
  .skins-page-controls { justify-content: flex-start; }
  .skins-equipped-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .skins-catalog-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }
}
@media (max-width: 1023px) {
  .skins-equipped-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .skins-catalog-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (max-width: 767px) {
  .skins-page-head { padding: 14px 16px; }
  .skins-summary-divider { display: none; }
  .skins-page-controls { width: 100%; }
  .skins-status-filter { flex: 1 1 100%; }
  .skins-status-filter button { flex: 1; }
  .skins-slot-select { flex: 1 1 128px; }
  .skins-refresh { flex: 0 0 auto; }
  .skins-slot-tabs { padding: 10px 16px; }
  .skins-page-body { padding: 16px; }
  .skins-equipped-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .skins-equipped-grid > button { gap: 9px; padding: 12px; }
  .skins-equipped-image { width: 48px; height: 48px; flex-basis: 48px; border-radius: 11px; }
  .skins-equipped-image img { width: 38px; height: 38px; }
  .skins-catalog-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
}
@media (max-width: 639px) {
  .skins-page-title { align-items: flex-start; }
  .skins-page-title > span { width: 40px; height: 40px; flex-basis: 40px; }
  .skins-page-title h2 { font-size: 18px; }
  .skins-summary-stats { width: 100%; gap: 6px; }
  .skins-summary-stats > span { flex: 1 1 auto; justify-content: center; padding: 6px 8px; font-size: 11px; }
  .skins-equipped-grid { grid-template-columns: minmax(0, 1fr); }
  .skins-catalog-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .skins-card-main { min-height: 126px; padding-right: 8px; padding-left: 8px; }
}

/* Theme-aware surfaces used by personal, avatar and standalone skins views. */
.personal-nav,
.personal-content,
.career-stat,
.career-card,
.appearance-card,
.appearance-mode-switch,
.appearance-filter-switch,
.skin-card,
.skin-equip-bar,
.skin-cat {
  color: var(--c-text);
  border-color: var(--c-border);
  background: var(--c-surface);
}
.personal-heading h1,
.personal-panel-heading h2,
.career-card-name,
.appearance-profile-copy h3,
.appearance-card-copy strong,
.skin-slot-label,
.skin-name,
.skin-equip-label {
  color: var(--c-text);
}
.career-stat-label,
.career-card-count,
.appearance-profile-copy span,
.appearance-stats span,
.skin-desc,
.skin-equip-count,
.skin-cat {
  color: var(--c-text-dim);
}
.personal-panel-heading { border-bottom-color: var(--c-border); }
.personal-tab { color: var(--c-text-dim); }
.personal-tab-icon { color: var(--c-text-dim); background: transparent; }
.personal-tab:hover,
.skin-equip-item:hover,
.skin-cat:hover { background: color-mix(in srgb, var(--c-border) 28%, transparent); }
.personal-tab.sel,
.skin-cat.sel,
.skin-btn { color: #fff; border-color: #3b82f6; background: #3b82f6; }
.appearance-card-footer { border-top-color: var(--c-border); background: color-mix(in srgb, var(--c-surface) 86%, transparent); }
.appearance-card.equipped { border-color: #34d399; background: color-mix(in srgb, #34d399 10%, var(--c-surface)); }
.skin-card.equipped { border-color: #3b82f6; background: color-mix(in srgb, #3b82f6 12%, var(--c-surface)); }
.skin-card.unowned,
.appearance-card:not(.owned) .appearance-card-main,
.skin-img-fallback,
.skin-equip-img { background: color-mix(in srgb, var(--c-border) 28%, var(--c-surface)); }
.standalone-skins .personal-shell { flex: 0 0 auto; }
.standalone-skins .personal-content { min-height: 280px; overflow: visible; }
.standalone-skins .personal-detail-panel { min-height: 0; }
</style>
