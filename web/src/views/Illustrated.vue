<script setup lang="ts">
// @ts-nocheck
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useAccountStore } from '@/stores/account'
import { useIllustratedStore } from '@/stores/illustrated'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import CollectionHall from '@/components/illustrated/CollectionHall.vue'
import MutationCatalogPanel from '@/components/illustrated/MutationCatalogPanel.vue'
import Analytics from '@/views/Analytics.vue'

const LEVEL_ICON = '/game-config/seed_images_named/illustratedLevel/img_icon_1.png'
const LEVEL_BG = '/game-config/seed_images_named/illustratedLevel/img_level_bg.png'
const GOLD_ICON = '/game-config/seed_images_named/illustratedLevel/icon_coin_gold.png'
const PAGE_SIZE = 36

const illustratedStore = useIllustratedStore()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const toastStore = useToastStore()
const route = useRoute()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { realtimeConnected, status } = storeToRefs(statusStore)
const {
  items,
  tabItems,
  tabSummary,
  bookPanels,
  levelLists,
  mutationCatalog,
  mutationCatalogLoading,
  mutationCatalogError,
  collectionsSnapshot,
  collectionsLoading,
  collectionsError,
  collectionOperating,
  collectionOperationError,
  collectionOperationUnconfirmed,
  loading,
  error,
  buying,
} = storeToRefs(illustratedStore)

const initialTab = String(route.query.tab || '')
const subTab = ref<'crop' | 'mutant' | 'collections' | 'mutation' | 'all' | 'blacklist'>(initialTab === 'blacklist' ? 'blacklist' : initialTab === 'all' ? 'all' : 'crop')
const filterStatus = ref<'all' | 'unlocked' | 'locked'>('all')
const currentPage = ref(1)
const detailItem = ref<any | null>(null)
const showRewards = ref(false)
const claiming = ref(false)
const collectionOperationFinished = ref(0)

const subTabItems = [
  { key: 'crop', label: '作物图鉴', description: '查看普通作物解锁情况', icon: 'i-carbon-sprout' },
  { key: 'mutant', label: '超变图鉴', description: '查看超变作物解锁情况', icon: 'i-carbon-flash' },
  { key: 'collections', label: '藏品', description: '查看蓝晶土地藏品收藏', icon: 'i-carbon-catalog' },
  { key: 'mutation', label: '变异宝典', description: '查看变异效果与公示规则', icon: 'i-carbon-book' },
  { key: 'all', label: '全部作物', description: '按效率查看全部作物', icon: 'i-carbon-analytics' },
  { key: 'blacklist', label: '黑名单作物', description: '管理偷菜黑名单', icon: 'i-carbon-subtract-alt' },
]

const currentItems = computed(() => {
  const fromTabs = tabItems.value?.[subTab.value]
  const list = Array.isArray(fromTabs) && fromTabs.length > 0
    ? fromTabs
    : items.value.filter((item: any) => subTab.value === 'crop'
    ? item.category === 'crop'
    : item.category === 'mutant' || item.category === 'golden_mutant')
  return [...list].sort((a: any, b: any) => {
    const bySort = (Number(a.sort) || Number.MAX_SAFE_INTEGER) - (Number(b.sort) || Number.MAX_SAFE_INTEGER)
    return bySort || itemDisplayId(a) - itemDisplayId(b)
  })
})

const currentPanel = computed(() => bookPanels.value?.[subTab.value] || {})
const collectionAutoStatus = computed(() => {
  const runtime = status.value?.v4
  const job = runtime?.jobs?.find((item: any) => item.key === 'collections-auto')
  return {
    enabled: currentAccount.value?.running === true && job?.enabled === true,
    active: runtime?.active?.key === 'collections-auto',
    queued: (runtime?.queue || []).some((item: any) => item.key === 'collections-auto'),
    paused: runtime?.mode === 'immersive',
  }
})
const currentSummary = computed(() => {
  const server = tabSummary.value?.[subTab.value]
  if (server && Number(server.total) > 0)
    return server
  const list = currentItems.value
  const unlocked = list.filter((item: any) => item.unlocked).length
  return {
    total: list.length,
    unlocked,
    locked: list.length - unlocked,
    canBuy: list.filter((item: any) => item.canBuy).length,
  }
})

const filteredItems = computed(() => currentItems.value.filter((item: any) => {
  if (filterStatus.value === 'unlocked') return !!item.unlocked
  if (filterStatus.value === 'locked') return !item.unlocked
  return true
}))

const totalPages = computed(() => Math.max(1, Math.ceil(filteredItems.value.length / PAGE_SIZE)))
const pagedItems = computed(() => {
  const start = (currentPage.value - 1) * PAGE_SIZE
  return filteredItems.value.slice(start, start + PAGE_SIZE)
})
const currentLevels = computed(() => levelLists.value?.[subTab.value]?.levels || currentPanel.value.levels || [])
const hasClaimableRewards = computed(() => currentLevels.value.some((level: any) => level.claimable))
const nextBonusText = computed(() => (currentPanel.value.nextLevelBonuses || [])
  .map((item: any) => item.displayText)
  .join('、'))

const filterLabels = { all: '全部', unlocked: '已点亮', locked: '未点亮' }

function formatNumber(value: any) {
  return Number(value || 0).toLocaleString('zh-CN')
}

function formatDuration(seconds: any) {
  const value = Math.max(0, Number(seconds) || 0)
  if (!value) return '-'
  if (value % 86400 === 0) return `${value / 86400}天`
  if (value % 3600 === 0) return `${value / 3600}小时`
  if (value >= 3600) return `${Number((value / 3600).toFixed(1))}小时`
  if (value % 60 === 0) return `${value / 60}分钟`
  return `${value}秒`
}

function formatIncome(value: any) {
  const amount = Number(value || 0)
  if (amount >= 10000) return `${Number((amount / 10000).toFixed(amount % 10000 ? 1 : 0))}万`
  return formatNumber(amount)
}

function itemDisplayId(item: any) {
  return Number(item.displayId || item.fruitId || item.id || item.seedId) || 0
}

function changeTab(tab: 'crop' | 'mutant' | 'collections' | 'mutation' | 'all' | 'blacklist') {
  subTab.value = tab
  filterStatus.value = 'all'
  currentPage.value = 1
  detailItem.value = null
  if (tab === 'collections' && currentAccountId.value && currentAccount.value?.running)
    illustratedStore.fetchCollectionsSnapshot(String(currentAccountId.value))
  else if ((tab === 'crop' || tab === 'mutant') && currentAccountId.value && currentAccount.value?.running)
    illustratedStore.fetchIllustratedList(String(currentAccountId.value))
  else if (tab === 'mutation')
    illustratedStore.fetchMutationCatalog()
}

function setFilter(filter: 'all' | 'unlocked' | 'locked') {
  filterStatus.value = filter
  currentPage.value = 1
}

async function refresh() {
  if (subTab.value === 'mutation') {
    await illustratedStore.fetchMutationCatalog()
  }
  else if (subTab.value === 'collections' && currentAccountId.value) {
    await illustratedStore.fetchCollectionsSnapshot(String(currentAccountId.value))
  }
  else if (currentAccountId.value) {
    await illustratedStore.fetchIllustratedList(String(currentAccountId.value), true)
  }
}

function fetchSelectedAccountTab(accountId: string, force = false) {
  if (!accountId || currentAccountId.value !== accountId || !currentAccount.value?.running)
    return
  if (subTab.value === 'collections')
    illustratedStore.fetchCollectionsSnapshot(accountId)
  else if (subTab.value === 'crop' || subTab.value === 'mutant')
    illustratedStore.fetchIllustratedList(accountId, force)
}

async function handleBuySeed(item: any) {
  if (!currentAccountId.value || !item.goodsId) return
  const ok = await illustratedStore.buySeed(String(currentAccountId.value), item.goodsId, item.price)
  if (ok) {
    toastStore.success(`购买 ${item.name} 成功`)
    detailItem.value = null
    await refresh()
  }
  else {
    toastStore.error(error.value || '购买失败')
  }
}

async function handleBuyAll() {
  if (!currentAccountId.value) return
  const result = await illustratedStore.buyAllSeeds(String(currentAccountId.value))
  if (result) {
    toastStore.success(`一键购买完成，成功 ${result.successCount || 0} 个`)
    await refresh()
  }
  else {
    toastStore.error(error.value || '一键购买失败')
  }
}

async function claimRewards() {
  if (!currentAccountId.value || claiming.value) return
  claiming.value = true
  try {
    const result = await illustratedStore.claimRewards(String(currentAccountId.value))
    if (result) {
      toastStore.success('图鉴奖励领取完成')
      await refresh()
    }
    else {
      toastStore.error(error.value || '领取失败')
    }
  }
  finally {
    claiming.value = false
  }
}

async function handleCollectionOperate(request: { action: 'upgrade' | 'claim' | 'display', input: Record<string, any> }) {
  const accountId = String(currentAccountId.value || '')
  if (!accountId)
    return

  let result: any = null
  try {
    result = await illustratedStore.operateCollections(accountId, request.action, request.input)
    if (result) {
      const messages: Record<string, string> = {
        upgrade: '藏品状态已更新',
        claim: result.skipped ? '当前没有待领取的评分奖励' : '藏品评分奖励已领取',
        display: '藏品展示状态已更新',
      }
      toastStore.success(messages[request.action] || '藏品操作完成')
    }
    else if (collectionOperationError.value) {
      toastStore.error(collectionOperationUnconfirmed.value
        ? '操作结果无法确认，已刷新状态，请核对后再操作'
        : collectionOperationError.value)
    }
  }
  finally {
    collectionOperationFinished.value++
    await illustratedStore.fetchCollectionsSnapshot(accountId)
  }
}

function previousPage() {
  currentPage.value = Math.max(1, currentPage.value - 1)
}

function nextPage() {
  currentPage.value = Math.min(totalPages.value, currentPage.value + 1)
}

watch(totalPages, (pages) => {
  if (currentPage.value > pages) currentPage.value = pages
})
watch(currentAccountId, (id, previousId) => {
  if (id !== previousId)
    illustratedStore.clearCollectionsSnapshot()
  if (id && currentAccount.value?.running)
    fetchSelectedAccountTab(String(id))
})
watch(currentAccount, (account) => {
  if (account?.id && account.running)
    setTimeout(() => fetchSelectedAccountTab(String(account.id), true), 600)
}, { immediate: true })
watch(() => route.query.tab, (value) => {
  const next = String(value || '')
  if (next === 'all' || next === 'blacklist' || next === 'crop' || next === 'mutant' || next === 'collections' || next === 'mutation')
    changeTab(next)
})

onMounted(() => {
  illustratedStore.fetchMutationCatalog()
  if (currentAccountId.value && currentAccount.value?.running)
    setTimeout(() => fetchSelectedAccountTab(String(currentAccountId.value), true), 300)
})
</script>

<template>
  <div class="ill-page ui-page">
    <header class="ill-heading">
      <h1>图鉴</h1>
    </header>

    <div class="illustrated-shell">
      <aside class="illustrated-nav" aria-label="图鉴分类">
        <button
          v-for="tab in subTabItems"
          :key="tab.key"
          type="button"
          :class="['illustrated-tab', { sel: subTab === tab.key }]"
          @click="changeTab(tab.key as 'crop' | 'mutant' | 'collections' | 'mutation' | 'all' | 'blacklist')"
        >
          <span class="illustrated-tab-icon">
            <img v-if="tab.image" :src="tab.image" alt="">
            <i v-else :class="tab.icon" />
          </span>
          <span class="illustrated-tab-copy">
            <strong>{{ tab.label }}</strong>
            <small>{{ tab.description }}</small>
          </span>
        </button>
      </aside>

      <section v-if="subTab === 'mutation'" class="illustrated-main">
        <MutationCatalogPanel
          :catalog="mutationCatalog"
          :loading="mutationCatalogLoading"
          :error="mutationCatalogError"
          @refresh="refresh"
        />
      </section>

      <section v-else-if="subTab === 'collections'" class="illustrated-main">
        <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="选择并启动账号后可读取该账号的藏品收藏" compact />
        <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="启动当前账号后可读取藏品状态" compact />
        <CollectionHall
          v-else
          :snapshot="collectionsSnapshot"
          :loading="collectionsLoading"
          :error="collectionsError"
          :automation-status="collectionAutoStatus"
          :operation-busy="collectionOperating"
          :operation-finished-key="collectionOperationFinished"
          @refresh="refresh"
          @operate="handleCollectionOperate"
        />
      </section>

      <UiStatePanel v-else-if="!currentAccountId" class="illustrated-main" kind="account" title="未选择账号" description="请先选择一个账号后再查看" compact />
      <UiStatePanel v-else-if="currentAccount?.running !== true" class="illustrated-main" kind="account" title="账号未运行" description="请先启动当前账号后再查看" compact />

      <section v-else-if="subTab === 'crop' || subTab === 'mutant'" class="illustrated-main">
        <div class="ill-overview">
          <div class="ill-level-card" :class="{ mutant: subTab === 'mutant' }">
            <div class="ill-level-badge">
              <img :src="LEVEL_BG" alt="">
              <strong>{{ currentPanel.level || 0 }}</strong>
              <span>LV</span>
            </div>
            <div class="ill-level-main">
              <div class="ill-level-copy">
                <img :src="LEVEL_ICON" alt="">
                <strong>{{ subTab === 'mutant' ? '超变等级' : '作物等级' }}</strong>
                <span>{{ formatNumber(currentPanel.currentScore) }}/{{ formatNumber(currentPanel.nextScore) }}</span>
              </div>
              <div class="ill-progress" aria-label="图鉴等级进度">
                <span :style="{ width: `${currentPanel.progress || 0}%` }" />
              </div>
              <p v-if="subTab === 'mutant' && nextBonusText" class="ill-next-bonus">
                下一等级 <b>{{ nextBonusText }}</b>
              </p>
              <div v-if="subTab === 'mutant' && currentPanel.currentBonuses?.length" class="ill-bonuses">
                <span class="ill-bonus-title">当前加成</span>
                <strong v-for="bonus in currentPanel.currentBonuses" :key="bonus.id">
                  {{ bonus.displayText }}
                </strong>
              </div>
            </div>
          </div>

          <button type="button" class="ill-reward-button" @click="showRewards = true">
            <img :src="GOLD_ICON" alt="">
            <span>等级奖励</span>
            <b v-if="hasClaimableRewards" aria-label="有可领取奖励" />
          </button>
        </div>

        <div class="ill-summary-row">
          <div class="ill-stats">
            <span>
              <small>已点亮</small>
              <strong>{{ currentSummary.unlocked || 0 }}/{{ currentSummary.total || 0 }}</strong>
            </span>
            <span>
              <small>未点亮</small>
              <strong>{{ currentSummary.locked || 0 }}</strong>
            </span>
            <span v-if="subTab === 'crop'">
              <small>可解锁</small>
              <strong>{{ currentSummary.canBuy || 0 }}</strong>
            </span>
          </div>

          <div class="ill-toolbar-row">
            <div class="ill-filter" role="group" aria-label="点亮状态筛选">
              <button
                v-for="(label, key) in filterLabels"
                :key="key"
                type="button"
                :class="['ill-fbtn', { sel: filterStatus === key }]"
                @click="setFilter(key as 'all' | 'unlocked' | 'locked')"
              >
                {{ label }}
              </button>
            </div>
            <div class="ill-actions">
              <button
                v-if="subTab === 'crop'"
                type="button"
                class="ill-action-button buy-all"
                :disabled="buying || !currentSummary.canBuy"
                @click="handleBuyAll"
              >
                <i class="i-carbon-shopping-cart" />
                <span>一键购买 ({{ currentSummary.canBuy || 0 }})</span>
              </button>
              <button type="button" class="ill-action-button ui-refresh-control" :disabled="loading" @click="refresh">
                <i :class="['i-carbon-renew', { spinning: loading }]" />
                <span>刷新</span>
              </button>
            </div>
          </div>
        </div>

        <div class="ill-content">
          <UiStatePanel v-if="loading && items.length === 0" kind="loading" title="正在加载" description="正在读取图鉴数据" compact />
          <UiStatePanel v-else-if="error && items.length === 0" kind="error" title="图鉴数据加载失败" :description="error" action-label="重试" compact @retry="refresh" />
          <UiStatePanel v-else-if="pagedItems.length === 0" kind="empty" title="暂无图鉴条目" description="当前筛选条件下没有可展示的内容" compact />
          <div v-else class="ill-grid">
            <article
              v-for="item in pagedItems"
              :key="`${subTab}-${itemDisplayId(item)}`"
              :class="['ill-card', { locked: !item.unlocked, buyable: item.canBuy }]"
              tabindex="0"
              role="button"
              :aria-label="`${item.name}，${item.unlocked ? '已点亮' : item.canBuy ? '可解锁' : '未点亮'}`"
              @click="detailItem = item"
              @keydown.enter="detailItem = item"
            >
              <span class="ill-tier">{{ item.illustratedGrade || item.illustratedTier || 1 }}品</span>
              <strong class="ill-id">#{{ itemDisplayId(item) }}</strong>
              <img v-if="item.image" :src="item.image" :alt="item.name" class="ill-img">
              <span v-else class="ill-img-fallback"><i class="i-carbon-sprout" /></span>
              <span class="ill-name" :title="item.name">{{ item.name }}</span>
              <button
                v-if="item.canBuy && !item.unlocked"
                type="button"
                class="ill-card-buy"
                :disabled="buying"
                @click.stop="handleBuySeed(item)"
              >
                购买
              </button>
              <span v-else :class="['ill-status', item.unlocked ? 'done' : 'pending']">
                {{ item.unlocked ? '已点亮' : '未点亮' }}
              </span>
            </article>
          </div>
        </div>

        <nav v-if="filteredItems.length > 0" class="ill-pagination" aria-label="图鉴分页">
          <button type="button" aria-label="上一页" :disabled="currentPage <= 1" @click="previousPage">
            <i class="i-carbon-chevron-left" />
          </button>
          <span><strong>{{ currentPage }}</strong><em>/</em>{{ totalPages }}</span>
          <small>({{ filteredItems.length }}个)</small>
          <button type="button" aria-label="下一页" :disabled="currentPage >= totalPages" @click="nextPage">
            <i class="i-carbon-chevron-right" />
          </button>
        </nav>
      </section>
      <Analytics v-else :embedded="true" :initial-tab="subTab === 'blacklist' ? 'blacklist' : 'crops'" />
    </div>

    <Teleport to="body">
      <Transition name="ill-modal">
        <div v-if="showRewards" class="ill-modal-overlay" @click.self="showRewards = false">
          <section class="ill-modal ill-rewards-modal" role="dialog" aria-modal="true" aria-labelledby="ill-rewards-title">
            <header class="ill-modal-header">
              <div>
                <span class="ill-modal-title-icon"><img :src="GOLD_ICON" alt=""></span>
                <span>
                  <strong id="ill-rewards-title">{{ subTab === 'mutant' ? '超变图鉴奖励' : '作物图鉴奖励' }}</strong>
                  <small>当前 LV{{ currentPanel.level || 0 }} · {{ formatNumber(currentPanel.currentScore) }} 收藏点</small>
                </span>
              </div>
              <button type="button" aria-label="关闭" @click="showRewards = false"><i class="i-carbon-close" /></button>
            </header>

            <div class="ill-reward-list">
              <div v-for="level in currentLevels" :key="level.level" class="ill-reward-row" :class="{ reached: level.reached }">
                <span class="ill-reward-level" :style="{ backgroundImage: `url(${LEVEL_BG})` }">
                  <img :src="LEVEL_ICON" alt="">
                  <strong>{{ level.level }}</strong>
                  <small>LV</small>
                </span>
                <span class="ill-reward-copy">
                  <strong>等级 {{ level.level }}</strong>
                  <small>需要 {{ formatNumber(level.score) }} 收藏点</small>
                </span>
                <span v-if="level.rewards?.length" class="ill-reward-items">
                  <span v-for="reward in level.rewards" :key="reward.id">
                    <img :src="reward.id === 1002 ? GOLD_ICON : LEVEL_ICON" alt="">
                    {{ reward.name }} ×{{ formatNumber(reward.count) }}
                  </span>
                </span>
                <span v-else-if="level.attributeText" class="ill-reward-attribute">{{ level.attributeText }}</span>
                <span v-else class="ill-reward-attribute">等级属性解锁</span>
                <span :class="['ill-reward-state', level.claimed ? 'claimed' : level.reached ? 'ready' : 'locked']">
                  {{ level.claimed ? '已领取' : level.reached ? (level.rewards?.length ? '可领取' : '已达成') : '未达成' }}
                </span>
              </div>
            </div>

            <footer v-if="hasClaimableRewards" class="ill-modal-footer">
              <button type="button" :disabled="claiming" @click="claimRewards">
                <i :class="claiming ? 'i-svg-spinners-90-ring-with-bg' : 'i-carbon-gift'" />
                {{ claiming ? '领取中...' : '一键领取' }}
              </button>
            </footer>
          </section>
        </div>
      </Transition>

      <Transition name="ill-modal">
        <div v-if="detailItem" class="ill-modal-overlay" @click.self="detailItem = null">
          <section class="ill-modal ill-detail-modal" role="dialog" aria-modal="true" aria-labelledby="ill-detail-title">
            <button type="button" class="ill-detail-close" aria-label="关闭" @click="detailItem = null">
              <i class="i-carbon-close" />
            </button>
            <div class="ill-detail-stage">
              <img v-if="detailItem.image" :src="detailItem.image" :alt="detailItem.name">
              <i v-else class="i-carbon-sprout" />
            </div>
            <span class="ill-detail-category">{{ detailItem.fruitType || (subTab === 'mutant' ? '活动果实' : '普通果实') }}</span>
            <h3 id="ill-detail-title">{{ detailItem.name }}</h3>
            <p>点亮后获得 {{ formatNumber(detailItem.rewardScore) }} 进度</p>
            <div class="ill-detail-metrics">
              <span><small>成熟</small><strong>{{ formatDuration(detailItem.growTimeSeconds) }}</strong></span>
              <span><small>果实</small><strong><img :src="GOLD_ICON" alt="">{{ formatNumber(detailItem.fruitPrice) }}/个</strong></span>
              <span><small>可收</small><strong>{{ detailItem.seasons || 1 }} 季</strong></span>
              <span><small>季产</small><strong>{{ formatNumber(detailItem.fruitCount) }} 个/季</strong></span>
              <span><small>收入</small><strong><img :src="GOLD_ICON" alt="">{{ formatIncome(detailItem.incomePerSeason) }}/季</strong></span>
            </div>
            <button
              v-if="detailItem.canBuy && !detailItem.unlocked"
              type="button"
              class="ill-detail-buy"
              :disabled="buying"
              @click="handleBuySeed(detailItem)"
            >
              {{ buying ? '购买中...' : `购买种子 · ${formatNumber(detailItem.price)} 金币` }}
            </button>
          </section>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.ill-page { min-height: 100%; padding: 0; color: var(--c-text); letter-spacing: 0; }
.ill-heading { display: flex; min-height: 40px; align-items: center; margin-bottom: 8px; }
.ill-heading h1 { margin: 0; font-size: 18px; font-weight: 750; line-height: 1.35; letter-spacing: 0; }
.ill-empty { display: grid; min-height: 320px; place-items: center; align-content: center; gap: 8px; color: var(--c-text-dim); }
.ill-empty i { font-size: 38px; }
.ill-empty p { margin: 0; font-size: 14px; }

.illustrated-shell { align-items: start; }
.illustrated-nav { margin: 0; }
.illustrated-tab { display: grid; width: 100%; min-height: 54px; grid-template-columns: 32px minmax(0, 1fr); align-items: center; gap: 8px; padding: 8px; color: var(--c-text-dim); border: 0; border-radius: 8px; background: transparent; font: inherit; text-align: left; cursor: pointer; }
.illustrated-tab:hover { background: color-mix(in srgb, var(--c-border) 32%, transparent); }
.illustrated-tab.sel { color: #fff; background: #3b82f6; box-shadow: 0 5px 12px rgba(59, 130, 246, .22); }
.illustrated-tab-icon { display: grid; width: 32px; height: 32px; place-items: center; border-radius: 7px; background: color-mix(in srgb, var(--c-border) 42%, transparent); font-size: 18px; }
.illustrated-tab-icon img { width: 26px; height: 26px; object-fit: contain; }
.illustrated-tab.sel .illustrated-tab-icon { background: rgba(255, 255, 255, .16); }
.illustrated-tab-copy { display: grid; min-width: 0; gap: 2px; }
.illustrated-tab-copy strong { font-size: 13px; font-weight: 750; }
.illustrated-tab-copy small { overflow: hidden; font-size: 10px; font-weight: 550; opacity: .75; text-overflow: ellipsis; white-space: nowrap; }

.illustrated-main { min-width: 0; }
.ill-overview { display: grid; min-height: 66px; grid-template-columns: minmax(0, 1fr) 88px; align-items: center; gap: 10px; padding: 8px; border: 1px solid #d7e4f7; border-radius: 8px; background: color-mix(in srgb, var(--c-surface) 92%, #eef6ff); }
.ill-level-card { position: relative; display: grid; min-width: 0; grid-template-columns: 48px minmax(0, 1fr); align-items: center; gap: 10px; }
.ill-level-card.mutant { align-items: start; }
.ill-level-main { display: block; min-width: 0; }
.ill-level-badge { position: relative; display: flex; width: 48px; height: 48px; align-items: center; justify-content: center; flex-direction: column; gap: 0; }
.ill-level-badge img { position: absolute; inset: 0; width: 48px; height: 48px; object-fit: contain; }
.ill-level-badge strong { position: relative; z-index: 1; color: #fff; font-size: 20px; font-weight: 850; line-height: 20px; text-shadow: 0 1px 2px rgba(83, 54, 8, .55); }
.ill-level-badge span { position: relative; z-index: 1; color: #fff; font-size: 8px; font-weight: 850; line-height: 9px; text-shadow: 0 1px 2px rgba(83, 54, 8, .45); }
.ill-level-copy { display: flex; min-width: 0; height: 18px; margin-bottom: 6px; align-items: center; gap: 6px; font-size: 12px; line-height: 18px; }
.ill-level-copy img { width: 16px; height: 16px; flex: 0 0 16px; object-fit: contain; }
.ill-level-copy strong { font-size: 12px; font-weight: 750; }
.ill-level-copy span { margin-left: auto; color: var(--c-text-dim); font-size: 12px; font-weight: 650; white-space: nowrap; }
.ill-progress { height: 6px; overflow: hidden; border-radius: 999px; background: color-mix(in srgb, var(--c-border) 75%, transparent); }
.ill-progress span { display: block; height: 100%; border-radius: inherit; background: #3b82f6; transition: width .25s ease; }
.ill-next-bonus { margin: 6px 0 0; color: var(--c-text-dim); font-size: 12px; font-weight: 500; line-height: 18px; }
.ill-next-bonus b { color: #3469c1; font-weight: 750; }
.ill-reward-button { position: relative; display: flex; width: 88px; height: 30px; min-height: 30px; align-items: center; justify-content: center; gap: 4px; padding: 5px 10px; color: #2f70d7; border: 1px solid #bdd3f2; border-radius: 8px; background: var(--c-surface); font: inherit; font-size: 12px; font-weight: 750; cursor: pointer; }
.ill-reward-button:hover { border-color: #8cb7f3; background: color-mix(in srgb, var(--c-surface) 92%, #eff6ff); }
.ill-reward-button img { width: 16px; height: 16px; object-fit: contain; }
.ill-reward-button span { white-space: nowrap; }
.ill-reward-button b { position: absolute; top: 3px; right: 3px; width: 6px; height: 6px; border-radius: 50%; background: #ef4444; }

.ill-bonuses { display: grid; margin-top: 6px; grid-template-columns: 76px repeat(2, minmax(0, 1fr)); gap: 4px 10px; padding-top: 6px; color: #3469c1; border-top: 1px solid color-mix(in srgb, var(--c-border) 70%, transparent); }
.ill-bonus-title { grid-row: span 2; color: var(--c-text-dim); font-size: 12px; font-weight: 500; line-height: 18px; }
.ill-bonuses strong { overflow: hidden; color: #3469c1; font-size: 12px; font-weight: 750; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; }

.ill-summary-row { display: flex; min-height: 49px; margin-top: 8px; align-items: flex-end; justify-content: space-between; gap: 8px; }
.ill-stats { display: flex; align-items: center; gap: 8px; }
.ill-stats > span { display: grid; min-width: 64px; height: 49px; align-content: center; padding: 4px 8px; gap: 1px; border: 1px solid color-mix(in srgb, var(--c-border) 80%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--c-bg) 58%, var(--c-surface)); }
.ill-stats small { color: var(--c-text-dim); font-size: 10px; }
.ill-stats strong { font-size: 12px; font-weight: 800; line-height: 18px; }
.ill-toolbar-row { display: flex; min-width: 0; height: 28px; align-items: center; justify-content: flex-end; gap: 6px; }
.ill-filter, .ill-actions { display: flex; align-items: center; gap: 8px; }
.ill-actions { gap: 6px; }
.ill-fbtn, .ill-action-button { display: inline-flex; height: 26px; align-items: center; justify-content: center; gap: 4px; padding: 3px 8px; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 6px; background: var(--c-surface); font: inherit; font-size: 12px; font-weight: 650; cursor: pointer; white-space: nowrap; }
.ill-fbtn:hover, .ill-action-button:hover:not(:disabled) { background: color-mix(in srgb, var(--c-border) 30%, transparent); }
.ill-fbtn.sel { color: #fff; background: #3b82f6; }
.ill-action-button, .ill-action-button.buy-all { color: #fff; border-color: #3b82f6; background: #3b82f6; }
.ill-action-button:disabled { cursor: not-allowed; opacity: .48; }
.ill-action-button i { font-size: 13px; }
.spinning { animation: ill-spin .7s linear infinite; }

.ill-content { min-height: 280px; margin-top: 9px; }
.ill-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; padding: 4px 16px 16px; }
.ill-card { position: relative; display: flex; min-width: 0; height: 153px; align-items: center; flex-direction: column; padding: 26px 8px 8px; overflow: hidden; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); cursor: pointer; transition: border-color .16s ease, box-shadow .16s ease, transform .16s ease; }
.ill-card:hover, .ill-card:focus-visible { z-index: 1; border-color: #9fc0ef; outline: 0; box-shadow: 0 6px 14px rgba(15, 23, 42, .08); transform: translateY(-1px); }
.ill-card.locked { background: color-mix(in srgb, var(--c-bg) 70%, var(--c-surface)); }
.ill-card.locked .ill-img { filter: grayscale(.82); opacity: .52; }
.ill-card.buyable { border-color: #bdd5fa; }
.ill-tier { position: absolute; top: 6px; left: 6px; color: #347ff0; font-size: 9px; font-weight: 800; }
.ill-id { position: absolute; top: 6px; right: 6px; overflow: hidden; max-width: 68%; color: var(--c-text-dim); font-size: 9px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.ill-img, .ill-img-fallback { width: 60px; height: 60px; flex: 0 0 60px; object-fit: contain; }
.ill-img-fallback { display: grid; place-items: center; color: #aeb9c8; font-size: 24px; }
.ill-name { display: -webkit-box; width: 100%; min-height: 28px; margin-top: 4px; overflow: hidden; font-size: 12px; font-weight: 700; line-height: 1.35; text-align: center; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.ill-status, .ill-card-buy { height: 19px; margin-top: auto; font-size: 9px; font-weight: 750; line-height: 19px; }
.ill-status.done { color: #347ff0; }
.ill-status.pending { color: #9ca3af; }
.ill-card-buy { min-width: 44px; padding: 0 10px; color: #fff; border: 0; border-radius: 5px; background: #3b82f6; font: inherit; font-size: 9px; cursor: pointer; }
.ill-card-buy:disabled { opacity: .55; }
.ill-state { display: grid; min-height: 280px; place-items: center; align-content: center; gap: 10px; color: var(--c-text-dim); font-size: 12px; }
.ill-state i { font-size: 28px; }
.ill-error { padding: 15px; color: #dc2626; border: 1px solid #fecaca; border-radius: 8px; background: #fef2f2; font-size: 12px; text-align: center; }

.ill-pagination { display: flex; min-height: 38px; margin-top: 10px; align-items: center; justify-content: center; gap: 8px; color: var(--c-text-dim); }
.ill-pagination button { display: grid; width: 28px; height: 28px; place-items: center; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 6px; background: var(--c-surface); cursor: pointer; }
.ill-pagination button:disabled { cursor: not-allowed; opacity: .35; }
.ill-pagination span { display: flex; align-items: center; gap: 5px; font-size: 11px; }
.ill-pagination span strong { color: #347ff0; font-size: 13px; }
.ill-pagination span em { font-style: normal; }
.ill-pagination small { font-size: 10px; }

.ill-modal-overlay { position: fixed; inset: 0; z-index: 170; display: grid; padding: 18px; place-items: center; background: rgba(15, 23, 42, .5); }
.ill-modal { width: min(620px, 100%); max-height: min(760px, calc(100vh - 36px)); overflow: hidden; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 14px; background: var(--c-surface); box-shadow: 0 20px 48px rgba(15, 23, 42, .2); }
.ill-modal-header { display: flex; min-height: 68px; align-items: center; justify-content: space-between; padding: 12px 14px; border-bottom: 1px solid var(--c-border); }
.ill-modal-header > div { display: flex; min-width: 0; align-items: center; gap: 10px; }
.ill-modal-header > div > span:last-child { display: grid; min-width: 0; gap: 2px; }
.ill-modal-header strong { font-size: 16px; font-weight: 800; }
.ill-modal-header small { color: var(--c-text-dim); font-size: 10px; }
.ill-modal-title-icon { display: grid; width: 38px; height: 38px; place-items: center; color: #347ff0; border-radius: 8px; background: #edf5ff; font-size: 19px; }
.ill-modal-title-icon img { width: 24px; height: 24px; object-fit: contain; }
.ill-modal-header > button, .ill-detail-close { display: grid; width: 32px; height: 32px; flex: 0 0 32px; place-items: center; color: var(--c-text-dim); border: 0; border-radius: 50%; background: color-mix(in srgb, var(--c-border) 35%, transparent); cursor: pointer; }
.ill-reward-list { display: grid; max-height: min(620px, calc(100vh - 180px)); overflow-y: auto; padding: 8px 12px; gap: 6px; }
.ill-reward-row { display: grid; min-height: 58px; grid-template-columns: 42px minmax(92px, .7fr) minmax(145px, 1fr) auto; align-items: center; gap: 10px; padding: 7px 9px; border: 1px solid var(--c-border); border-radius: 8px; background: color-mix(in srgb, var(--c-bg) 42%, var(--c-surface)); }
.ill-reward-row.reached { background: color-mix(in srgb, var(--c-surface) 92%, #eff6ff); }
.ill-reward-level { position: relative; display: grid; width: 42px; height: 42px; place-items: center; background-position: center; background-size: contain; }
.ill-reward-level img { position: absolute; inset: 4px; width: 34px; height: 34px; object-fit: contain; opacity: .2; }
.ill-reward-level strong { position: relative; z-index: 1; color: #fff; font-size: 16px; font-weight: 850; text-shadow: 0 1px 2px rgba(83, 54, 8, .55); }
.ill-reward-level small { position: absolute; z-index: 1; bottom: 2px; color: #fff; font-size: 7px; font-weight: 800; text-shadow: 0 1px 2px rgba(83, 54, 8, .55); }
.ill-reward-copy { display: grid; min-width: 0; gap: 2px; }
.ill-reward-copy strong { font-size: 12px; font-weight: 750; }
.ill-reward-copy small { color: var(--c-text-dim); font-size: 9px; }
.ill-reward-items { display: flex; min-width: 0; flex-wrap: wrap; gap: 4px; }
.ill-reward-items span { display: inline-flex; align-items: center; gap: 4px; color: #7a5b14; font-size: 10px; font-weight: 700; }
.ill-reward-items img { width: 18px; height: 18px; object-fit: contain; }
.ill-reward-attribute { color: #347ff0; font-size: 10px; font-weight: 700; }
.ill-reward-state { min-width: 48px; padding: 4px 7px; border-radius: 5px; font-size: 9px; font-weight: 750; text-align: center; }
.ill-reward-state.claimed { color: #6b7280; background: #eef0f3; }
.ill-reward-state.ready { color: #137a54; background: #e7f8f0; }
.ill-reward-state.locked { color: #9ca3af; background: #f2f3f5; }
.ill-modal-footer { display: flex; min-height: 56px; align-items: center; justify-content: flex-end; padding: 9px 14px; border-top: 1px solid var(--c-border); }
.ill-modal-footer button, .ill-detail-buy { display: inline-flex; min-height: 34px; align-items: center; justify-content: center; gap: 6px; padding: 0 14px; color: #fff; border: 0; border-radius: 7px; background: #3b82f6; font: inherit; font-size: 11px; font-weight: 750; cursor: pointer; }

.ill-detail-modal { position: relative; width: min(390px, 100%); padding: 24px; overflow-y: auto; }
.ill-detail-close { position: absolute; z-index: 2; top: 14px; right: 14px; }
.ill-detail-stage { display: grid; min-height: 122px; margin-bottom: 14px; place-items: center; border-radius: 10px; background: color-mix(in srgb, var(--c-bg) 58%, var(--c-surface)); }
.ill-detail-stage img { width: 88px; height: 88px; object-fit: contain; }
.ill-detail-stage i { color: #9ca3af; font-size: 50px; }
.ill-detail-category { color: #347ff0; font-size: 11px; font-weight: 750; }
.ill-detail-modal h3 { margin: 5px 0 0; font-size: 20px; font-weight: 750; letter-spacing: 0; }
.ill-detail-modal > p { margin: 8px 0 14px; color: var(--c-text-dim); font-size: 12px; }
.ill-detail-metrics { display: grid; gap: 6px; }
.ill-detail-metrics > span { display: grid; min-height: 52px; align-content: center; gap: 3px; padding: 7px 9px; border: 1px solid var(--c-border); border-radius: 8px; background: color-mix(in srgb, var(--c-bg) 45%, var(--c-surface)); }
.ill-detail-metrics small { color: var(--c-text-dim); font-size: 9px; }
.ill-detail-metrics strong { display: inline-flex; align-items: center; gap: 4px; font-size: 14px; font-weight: 780; }
.ill-detail-metrics img { width: 18px; height: 18px; object-fit: contain; }
.ill-detail-buy { width: 100%; min-height: 40px; margin-top: 12px; }

:global(.dark .ill-bonuses strong) { color: #9fc1ff; background: rgba(59, 130, 246, .16); }
:global(.dark .ill-level-card), :global(.dark .ill-reward-button) { border-color: #40516b; }
:global(.dark .ill-modal-title-icon) { color: #9fc1ff; background: #26364d; }
:global(.dark .ill-reward-items span) { color: #e7c565; }
:global(.dark .ill-reward-state.claimed), :global(.dark .ill-reward-state.locked) { color: #aeb7c5; background: #273244; }
:global(.dark .ill-reward-state.ready) { color: #7ee2bd; background: rgba(16, 185, 129, .13); }
:global(.dark .ill-error) { color: #fca5a5; border-color: #713b43; background: #3b2228; }

.ill-modal-enter-active, .ill-modal-leave-active { transition: opacity .16s ease; }
.ill-modal-enter-active .ill-modal, .ill-modal-leave-active .ill-modal { transition: opacity .16s ease, transform .16s ease; }
.ill-modal-enter-from, .ill-modal-leave-to { opacity: 0; }
.ill-modal-enter-from .ill-modal, .ill-modal-leave-to .ill-modal { opacity: 0; transform: translateY(6px) scale(.985); }

@keyframes ill-spin { to { transform: rotate(360deg); } }

@media (max-width: 767px) {
  .ill-heading { min-height: 34px; margin-bottom: 6px; }
  .ill-heading h1 { font-size: 19px; }
  .illustrated-shell { gap: 10px; }
  .ill-page .illustrated-nav { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); overflow: hidden; padding: 5px; gap: 4px; }
  .illustrated-tab { min-width: 0; min-height: 58px; grid-template-columns: 1fr; grid-template-rows: 24px 18px; justify-items: center; align-content: center; gap: 3px; padding: 5px 4px; text-align: center; }
  .illustrated-tab-icon { width: 28px; height: 28px; border-radius: 0; background: transparent; font-size: 19px; }
  .illustrated-tab-icon img { width: 26px; height: 26px; }
  .illustrated-tab.sel .illustrated-tab-icon { background: transparent; }
  .illustrated-tab-copy strong { font-size: 12px; }
  .illustrated-tab-copy small { display: none; }
  .ill-overview { min-height: 0; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 5px; }
  .ill-level-card { min-height: 34px; grid-template-columns: 34px minmax(0, 1fr); gap: 6px; }
  .ill-level-badge { width: 34px; height: 34px; }
  .ill-level-badge img { width: 34px; height: 34px; }
  .ill-level-badge strong { font-size: 15px; line-height: 15px; }
  .ill-level-badge span { font-size: 6px; line-height: 7px; }
  .ill-level-copy { height: 17px; margin-bottom: 4px; font-size: 11px; line-height: 17px; }
  .ill-level-copy img { width: 14px; height: 14px; flex-basis: 14px; }
  .ill-level-copy strong { font-size: 11px; }
  .ill-level-copy span { font-size: 11px; }
  .ill-progress { height: 4px; }
  .ill-next-bonus { margin-top: 4px; font-size: 10px; line-height: 15px; }
  .ill-bonuses { margin-top: 4px; grid-template-columns: 62px repeat(2, minmax(0, 1fr)); gap: 3px 5px; padding-top: 4px; }
  .ill-bonus-title, .ill-bonuses strong { font-size: 9px; line-height: 13px; }
  .ill-reward-button { width: 100%; height: 27px; min-height: 27px; padding: 4px 8px; font-size: 11px; }
  .ill-reward-button img { width: 14px; height: 14px; }
  .ill-reward-button b { top: 3px; right: 5px; }
  .ill-summary-row { min-height: 0; margin-top: 6px; align-items: stretch; flex-direction: column; gap: 6px; }
  .ill-stats { width: 100%; gap: 4px; }
  .ill-stats > span { min-width: 0; height: 46px; flex: 1; padding: 4px 6px; text-align: left; }
  .ill-stats strong { font-size: 12px; }
  .ill-toolbar-row { width: 100%; height: auto; align-items: stretch; flex-direction: column; gap: 6px; }
  .ill-filter, .ill-actions { width: 100%; }
  .ill-filter { gap: 4px; }
  .ill-actions { gap: 6px; }
  .ill-fbtn { flex: 1; height: 24px; padding: 3px 6px; font-size: 11px; }
  .ill-action-button { height: 26px; flex: 1; padding: 3px 6px; font-size: 11px; }
  .ill-content { min-height: 250px; margin-top: 6px; }
  .ill-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }
  .ill-card { height: 105px; min-height: 105px; padding: 20px 3px 5px; }
  .ill-card:hover, .ill-card:focus-visible { transform: none; }
  .ill-tier, .ill-id { top: 5px; font-size: 8px; }
  .ill-tier { left: 5px; }
  .ill-id { right: 5px; }
  .ill-img, .ill-img-fallback { width: 42px; height: 42px; flex-basis: 42px; }
  .ill-name { margin-top: 2px; font-size: 9px; }
  .ill-status, .ill-card-buy { height: 16px; font-size: 8px; line-height: 16px; }
  .ill-card-buy { min-width: 38px; padding: 0 7px; }
  .ill-pagination { min-height: 34px; margin-top: 6px; }
  .ill-modal-overlay { padding: 12px; }
  .ill-modal { max-height: calc(100vh - 24px); border-radius: 12px; }
  .ill-modal-header { min-height: 60px; padding: 9px 10px; }
  .ill-reward-list { max-height: calc(100vh - 150px); padding: 6px 8px; }
  .ill-reward-row { min-height: 54px; grid-template-columns: 36px minmax(72px, .65fr) minmax(0, 1fr) auto; gap: 6px; padding: 6px; }
  .ill-reward-level { width: 36px; height: 36px; }
  .ill-reward-level img { width: 28px; height: 28px; }
  .ill-reward-level strong { font-size: 14px; }
  .ill-reward-copy strong { font-size: 10px; }
  .ill-reward-copy small, .ill-reward-items span, .ill-reward-attribute { font-size: 8px; }
  .ill-reward-items img { width: 15px; height: 15px; }
  .ill-reward-state { min-width: 42px; padding: 3px 4px; font-size: 8px; }
  .ill-detail-modal { width: 100%; padding: 18px; }
  .ill-detail-stage { min-height: 110px; }
}

@media (max-width: 360px) {
  .ill-action-button span { font-size: 10px; }
  .ill-reward-row { grid-template-columns: 34px minmax(68px, .6fr) minmax(0, 1fr); }
  .ill-reward-state { grid-column: 3; justify-self: end; }
}
</style>
