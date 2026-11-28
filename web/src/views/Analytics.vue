<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import PageHero from '@/components/PageHero.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { usePlantBlacklistStore } from '@/stores/plant-blacklist'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const plantBlacklistStore = usePlantBlacklistStore()
const toast = useToastStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { blacklist } = storeToRefs(plantBlacklistStore)

const props = withDefaults(defineProps<{
  embedded?: boolean
  initialTab?: 'crops' | 'blacklist'
}>(), {
  embedded: false,
  initialTab: 'crops',
})

const loading = ref(false)
const list = ref<any[]>([])
const sortKey = ref('exp')
const imageErrors = ref<Record<string | number, boolean>>({})
const searchKeyword = ref('')
const batchLoading = ref(false)
const currentPage = ref(1)
const selectedSeedIds = ref<Set<number>>(new Set())
const pageSize = 50

const activeTab = ref<'crops' | 'blacklist'>(props.initialTab)
const filteredList = computed(() => {
  const keyword = searchKeyword.value.trim().toLowerCase()
  if (!keyword)
    return list.value

  return list.value.filter((item: any) => {
    const name = String(item?.name || '').toLowerCase()
    const seedId = String(item?.seedId || '')
    return name.includes(keyword) || seedId.includes(keyword)
  })
})

const sortOptions = [
  { value: 'exp', label: '经验/小时' },
  { value: 'fert', label: '普通肥经验/小时' },
  { value: 'profit', label: '利润/小时' },
  { value: 'fert_profit', label: '普通肥利润/小时' },
  { value: 'level', label: '等级' },
]

const sortOrder = ref<'desc' | 'asc'>('desc')

const sortOrderOptions = [
  { value: 'desc', label: '倒序' },
  { value: 'asc', label: '正序' },
]

const sortedList = computed(() => {
  const metricMap: Record<string, string> = {
    exp: 'expPerHour',
    fert: 'normalFertilizerExpPerHour',
    profit: 'profitPerHour',
    fert_profit: 'normalFertilizerProfitPerHour',
    level: 'level',
  }
  const metric = metricMap[sortKey.value]
  if (!metric)
    return filteredList.value

  const sorted = [...filteredList.value].sort((a, b) => {
    const av = Number(a[metric])
    const bv = Number(b[metric])
    if (!Number.isFinite(av) && !Number.isFinite(bv))
      return 0
    if (!Number.isFinite(av))
      return 1
    if (!Number.isFinite(bv))
      return -1
    return sortOrder.value === 'desc' ? bv - av : av - bv
  })
  return sorted
})

const totalPages = computed(() => Math.max(1, Math.ceil(sortedList.value.length / pageSize)))
const pagedList = computed(() => {
  const start = (currentPage.value - 1) * pageSize
  return sortedList.value.slice(start, start + pageSize)
})

const isSeedBlacklisted = (seedId: any) => blacklist.value.some(id => Number(id) === Number(seedId))

const getCropById = (seedId: any) => list.value.find(item => Number(item?.seedId) === Number(seedId))

const selectedCount = computed(() => selectedSeedIds.value.size)
const allFilteredSelected = computed(() => sortedList.value.length > 0 && sortedList.value.every(item => selectedSeedIds.value.has(Number(item.seedId))))

async function loadAnalytics() {
  if (!currentAccountId.value)
    return
  loading.value = true
  try {
    const res = await api.get(`/api/analytics`, {
      params: { sort: sortKey.value },
      headers: { 'x-account-id': currentAccountId.value },
    })
    const data = res.data.data
    if (Array.isArray(data)) {
      list.value = data
    }
    else {
      list.value = []
    }
  }
  catch (e) {
    console.error(e)
    list.value = []
  }
  finally {
    loading.value = false
  }
}

async function handleToggleBlacklist(item: any) {
  await plantBlacklistStore.toggleBlacklist(item.seedId)
  if (plantBlacklistStore.isBlacklisted(item.seedId)) {
    toast.success(`${item.name} 已加入偷菜黑名单`)
  }
  else {
    toast.success(`${item.name} 已移出偷菜黑名单`)
  }
}

function toggleCropSelection(seedId: any) {
  const next = new Set(selectedSeedIds.value)
  const id = Number(seedId)
  if (next.has(id))
    next.delete(id)
  else
    next.add(id)
  selectedSeedIds.value = next
}

function toggleAllFiltered() {
  if (allFilteredSelected.value) {
    selectedSeedIds.value = new Set()
    return
  }
  selectedSeedIds.value = new Set(sortedList.value.map(item => Number(item.seedId)).filter(id => Number.isFinite(id) && id > 0))
}

function clearSelection() {
  selectedSeedIds.value = new Set()
}

async function handleBatchAdd() {
  if (batchLoading.value)
    return
  const source = selectedCount.value > 0 ? [...selectedSeedIds.value] : sortedList.value.map(item => Number(item.seedId))
  const seedIds = source.filter(id => Number.isFinite(id) && id > 0 && !isSeedBlacklisted(id))
  if (seedIds.length === 0) {
    toast.info('所选作物已在偷菜黑名单中')
    return
  }
  batchLoading.value = true
  try {
    await plantBlacklistStore.addAllToBlacklist(seedIds)
    toast.success(`已将 ${seedIds.length} 种作物加入偷菜黑名单`)
  }
  finally {
    batchLoading.value = false
  }
}

async function handleBatchRemove() {
  if (batchLoading.value || selectedCount.value === 0)
    return
  const seedIds = [...selectedSeedIds.value].filter(id => isSeedBlacklisted(id))
  if (seedIds.length === 0) {
    toast.info('所选作物不在偷菜黑名单中')
    return
  }
  batchLoading.value = true
  try {
    await plantBlacklistStore.removeAllFromBlacklist(seedIds)
    toast.success(`已将 ${seedIds.length} 种作物移出偷菜黑名单`)
  }
  finally {
    batchLoading.value = false
  }
}

async function handleClearBlacklist() {
  if (batchLoading.value)
    return
  batchLoading.value = true
  try {
    await plantBlacklistStore.clearBlacklist()
    toast.success('已清空偷菜黑名单')
  }
  finally {
    batchLoading.value = false
  }
}

onMounted(() => {
  loadAnalytics()
  plantBlacklistStore.fetchBlacklist()
})

watch(() => props.initialTab, value => {
  activeTab.value = value
})

watch([currentAccountId, sortKey], () => {
  currentPage.value = 1
  loadAnalytics()
})

watch([searchKeyword, sortOrder], () => {
  currentPage.value = 1
})

watch(totalPages, pages => {
  if (currentPage.value > pages)
    currentPage.value = pages
})

function formatLv(level: any) {
  if (level === null || level === undefined || level === '' || Number(level) < 0)
    return '未知'
  return String(level)
}

function getSeedNameById(seedId: number) {
  const item = getCropById(seedId)
  return item?.name || `蔬菜ID:${seedId}`
}

function formatGrowTime(seconds: any) {
  const s = Number(seconds)
  if (!Number.isFinite(s) || s <= 0)
    return '0秒'
  if (s < 60)
    return `${s}秒`
  if (s < 3600) {
    const mins = Math.floor(s / 60)
    const secs = s % 60
    return secs > 0 ? `${mins}分${secs}秒` : `${mins}分`
  }
  const hours = Math.floor(s / 3600)
  const mins = Math.floor((s % 3600) / 60)
  return mins > 0 ? `${hours}时${mins}分` : `${hours}时`
}
</script>

<template>
  <div :class="['analytics-page ui-page space-y-4', { embedded: props.embedded }]">
    <PageHero v-if="!props.embedded" title="数据分析" description="作物数据和黑名单集中管理" icon="i-carbon-analytics" />
    <div class="analytics-shell">
    <aside v-if="!props.embedded" class="analytics-tabs analytics-nav" aria-label="分析功能">
      <button
        class="analytics-tab"
        :class="{ sel: activeTab === 'crops' }"
        @click="activeTab = 'crops'"
      >
        <span class="analytics-tab-icon"><i class="i-carbon-sprout" /></span>
        <div class="analytics-tab-copy"><strong>全部作物</strong><small>共 {{ list.length }} 种作物</small></div>
          <span v-if="list.length" class="analytics-tab-badge ml-1 rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-700 dark:bg-green-900/50 dark:text-green-300">
            {{ list.length }}
          </span>
      </button>
      <button
        class="analytics-tab"
        :class="{ sel: activeTab === 'blacklist' }"
        @click="activeTab = 'blacklist'"
      >
        <span class="analytics-tab-icon"><i class="i-carbon-subtract-alt" /></span>
        <div class="analytics-tab-copy"><strong>黑名单作物</strong><small>管理偷菜黑名单</small></div>
          <span v-if="blacklist.length" class="analytics-tab-badge ml-1 rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700 dark:bg-red-900/50 dark:text-red-300">
            {{ blacklist.length }}
          </span>
      </button>
    </aside>

    <section class="analytics-content">
      <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
      <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
      <UiStatePanel v-else-if="loading" kind="loading" title="正在加载" description="正在读取作物分析数据" />

      <template v-else>
        <div v-if="activeTab === 'crops'" class="analytics-crops">
          <div class="analytics-panel-heading">
            <div class="analytics-heading-copy">
              <div class="analytics-heading-icon crop-icon"><i class="i-carbon-sprout" /></div>
              <div>
                <h3>全部作物信息</h3>
                <p>共 {{ list.length }} 种作物</p>
              </div>
            </div>
            <div class="analytics-toolbar">
              <div class="analytics-batch-actions">
                <button type="button" class="analytics-batch-button analytics-select-all-mobile" :disabled="sortedList.length === 0" @click="toggleAllFiltered">
                  <i :class="allFilteredSelected ? 'i-carbon-checkbox-checked' : 'i-carbon-checkbox'" />
                  {{ allFilteredSelected ? '取消全选' : '全选作物' }} ({{ sortedList.length }})
                </button>
                <template v-if="selectedCount > 0">
                  <button type="button" class="analytics-batch-button add" :disabled="batchLoading" @click="handleBatchAdd">
                    <i class="i-carbon-add" /> 加入黑名单 ({{ selectedCount }})
                  </button>
                  <button type="button" class="analytics-batch-button remove" :disabled="batchLoading" @click="handleBatchRemove">
                    <i class="i-carbon-subtract-alt" /> 移出黑名单
                  </button>
                  <button type="button" class="analytics-batch-button cancel" :disabled="batchLoading" @click="clearSelection">
                    <i class="i-carbon-close" /> 取消选择
                  </button>
                </template>
              </div>
              <label class="analytics-search">
                <i class="i-carbon-search" />
                <input v-model="searchKeyword" type="search" placeholder="搜索作物...">
              </label>
              <span class="analytics-result-count">{{ sortedList.length }}/{{ list.length }}</span>
              <span class="analytics-sort-label">排序:</span>
              <BaseSelect v-model="sortKey" :options="sortOptions" class="analytics-sort-select analytics-sort-wide" />
              <BaseSelect v-model="sortOrder" :options="sortOrderOptions" class="analytics-sort-select analytics-sort-order" />
            </div>
          </div>

          <div v-if="list.length === 0" class="analytics-empty analytics-empty-inner">暂无数据</div>
          <template v-else>
            <div class="analytics-mobile-list">
              <article v-for="item in pagedList" :key="item.seedId" class="analytics-crop-card">
                <div class="analytics-crop-card-main">
                  <input class="analytics-checkbox" type="checkbox" :checked="selectedSeedIds.has(Number(item.seedId))" :aria-label="`选择${item.name}`" @change="toggleCropSelection(item.seedId)">
                  <div class="analytics-crop-image">
                    <img v-if="item.image && !imageErrors[item.seedId]" :src="item.image" loading="lazy" @error="imageErrors[item.seedId] = true">
                    <i v-else class="i-carbon-sprout" />
                  </div>
                  <div class="analytics-crop-card-copy">
                    <div class="analytics-crop-title">
                      <strong>{{ item.name }}</strong>
                      <span v-if="isSeedBlacklisted(item.seedId)" class="analytics-blacklist-badge">黑名单</span>
                    </div>
                    <div class="analytics-crop-meta"><span>Lv{{ formatLv(item.level) }}</span><small>ID:{{ item.seedId }}</small></div>
                  </div>
                </div>
                <div class="analytics-crop-stats">
                  <div><small>时间</small><strong>{{ formatGrowTime(item.growTime) }}</strong><em>{{ item.seasons }}季</em></div>
                  <div><small>经验/时</small><strong class="metric-exp">{{ item.expPerHour ?? '-' }}</strong></div>
                  <div><small>普通肥经验/时</small><strong class="metric-fert">{{ item.normalFertilizerExpPerHour ?? '-' }}</strong></div>
                </div>
                <button type="button" class="analytics-row-action" :class="{ danger: isSeedBlacklisted(item.seedId) }" @click="handleToggleBlacklist(item)">
                  {{ isSeedBlacklisted(item.seedId) ? '移出黑名单' : '加入黑名单' }}
                </button>
              </article>
            </div>

            <div class="analytics-table-wrap">
              <table class="analytics-table">
                <thead>
                  <tr>
                    <th><input class="analytics-checkbox" type="checkbox" :checked="allFilteredSelected" aria-label="选择全部作物" @change="toggleAllFiltered"></th>
                    <th>作物 (Lv)</th><th>时间</th><th>经验/时</th><th>普通肥经验/时</th><th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="item in pagedList" :key="item.seedId">
                    <td><input class="analytics-checkbox" type="checkbox" :checked="selectedSeedIds.has(Number(item.seedId))" :aria-label="`选择${item.name}`" @change="toggleCropSelection(item.seedId)"></td>
                    <td>
                      <div class="analytics-crop-cell">
                        <div class="analytics-crop-image">
                          <img v-if="item.image && !imageErrors[item.seedId]" :src="item.image" loading="lazy" @error="imageErrors[item.seedId] = true">
                          <i v-else class="i-carbon-sprout" />
                        </div>
                        <div class="analytics-crop-cell-copy">
                          <strong>{{ item.name }} <span v-if="isSeedBlacklisted(item.seedId)" class="analytics-blacklist-badge">黑名单</span></strong>
                          <small><span>Lv{{ formatLv(item.level) }}</span>ID:{{ item.seedId }}</small>
                        </div>
                      </div>
                    </td>
                    <td><strong>{{ formatGrowTime(item.growTime) }}</strong><small>{{ item.seasons }}季</small></td>
                    <td class="metric-exp">{{ item.expPerHour ?? '-' }}</td>
                    <td class="metric-fert">{{ item.normalFertilizerExpPerHour ?? '-' }}</td>
                    <td><button type="button" class="analytics-row-action" :class="{ danger: isSeedBlacklisted(item.seedId) }" @click="handleToggleBlacklist(item)">{{ isSeedBlacklisted(item.seedId) ? '移出黑名单' : '加入黑名单' }}</button></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <nav v-if="sortedList.length > pageSize" class="analytics-pagination" aria-label="作物分页">
              <button type="button" :disabled="currentPage <= 1" @click="currentPage = 1">首页</button>
              <button type="button" :disabled="currentPage <= 1" @click="currentPage--">上一页</button>
              <span><strong>{{ currentPage }}</strong> / {{ totalPages }}</span>
              <button type="button" :disabled="currentPage >= totalPages" @click="currentPage++">下一页</button>
              <button type="button" :disabled="currentPage >= totalPages" @click="currentPage = totalPages">末页</button>
              <small>共 {{ sortedList.length }} 条</small>
            </nav>
          </template>
        </div>

        <div v-else class="analytics-blacklist-panel">
        <div class="border-b border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-700/50">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <div class="i-carbon-subtract-alt text-xl text-red-500" />
              <div>
                <h3 class="text-gray-700 font-semibold dark:text-gray-300">
                  偷菜黑名单
                </h3>
                <p class="text-xs text-gray-500 dark:text-gray-400">
                  加入黑名单的蔬菜在自动偷菜时会被跳过，但不会影响自己种植
                </p>
              </div>
            </div>
            <div class="flex items-center gap-2">
              <button
                v-if="blacklist.length > 0"
                class="flex items-center gap-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 transition dark:bg-red-900/20 hover:bg-red-100 dark:text-red-400 disabled:opacity-50 dark:hover:bg-red-900/30"
                :disabled="batchLoading"
                @click="handleClearBlacklist"
              >
                <div class="i-carbon-trash-can" />
                清空黑名单
              </button>
            </div>
          </div>
        </div>

        <div class="analytics-blacklist-grid">
          <div v-if="blacklist.length === 0" class="analytics-empty analytics-empty-inner">
            暂无黑名单蔬菜
          </div>
          <div v-else class="analytics-blacklist-items">
            <div
              v-for="seedId in blacklist"
              :key="seedId"
              class="analytics-blacklist-card"
            >
              <div class="analytics-blacklist-card-info">
                <div class="analytics-crop-image">
                  <img v-if="getCropById(seedId)?.image && !imageErrors[seedId]" :src="getCropById(seedId)?.image" loading="lazy" @error="imageErrors[seedId] = true">
                  <i v-else class="i-carbon-sprout" />
                </div>
                <div class="analytics-blacklist-copy">
                  <strong>{{ getSeedNameById(seedId) }}</strong>
                  <small>ID: {{ seedId }}</small>
                </div>
              </div>
              <button
                class="analytics-remove-button"
                @click="plantBlacklistStore.removeFromBlacklist(seedId)"
              >
                移出黑名单
              </button>
            </div>
          </div>
        </div>
      </div>
      </template>

    </section>
    </div>
  </div>
</template>

<style scoped>
.analytics-page { min-height: 100%; }
.analytics-page.embedded { padding: 0; }
.analytics-page.embedded .analytics-shell { display: block; }
.analytics-page.embedded .analytics-content { width: 100%; }
.analytics-page :deep(.page-hero) { margin-bottom: 16px; }
.analytics-tabs { display: grid; padding: 10px; gap: 6px; border: 1px solid var(--c-border); border-radius: 12px; background: var(--c-surface); box-shadow: 0 3px 14px rgba(15,23,42,.05); }
.analytics-tab { display: grid; position: relative; width: 100%; min-height: 64px; grid-template-columns: 38px minmax(0,1fr) auto; align-items: center; gap: 10px; padding: 9px 10px; color: var(--c-text-dim); border: 0; border-radius: 10px; background: transparent; font: inherit; text-align: left; cursor: pointer; }
.analytics-tab:hover { background: color-mix(in srgb, var(--c-border) 30%, transparent); }
.analytics-tab.sel { color: #fff; background: #3b82f6; box-shadow: 0 6px 14px rgba(59,130,246,.24); }
.analytics-tab-icon { display: grid; width: 38px; height: 38px; place-items: center; border-radius: 9px; background: color-mix(in srgb, var(--c-border) 35%, transparent); font-size: 18px; }
.analytics-tab.sel .analytics-tab-icon { background: rgba(255,255,255,.16); }
.analytics-tab-copy { display: grid; min-width: 0; gap: 2px; }
.analytics-tab-copy strong, .analytics-tab-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.analytics-tab-copy strong { font-size: 14px; font-weight: 600; }
.analytics-tab-copy small { font-size: 10px; font-weight: 500; opacity: .72; }
.analytics-content { min-width: 0; overflow: hidden; }
.analytics-crops { min-width: 0; overflow: hidden; }
.analytics-blacklist-panel { min-width: 0; overflow: hidden; border: 1px solid var(--c-border); border-radius: 10px; background: var(--c-surface); box-shadow: 0 3px 14px rgba(15,23,42,.05); }
.analytics-panel-heading { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 4px 16px 10px; }
.analytics-heading-copy { display: flex; min-width: 0; flex: 0 0 auto; align-items: center; gap: 12px; }
.analytics-heading-icon { display: grid; width: 22px; height: 38px; flex: 0 0 22px; place-items: center; color: #22c55e; font-size: 19px; }
.analytics-heading-copy h3, .analytics-blacklist-panel h3 { margin: 0; color: var(--c-text); font-size: 16px; font-weight: 700; }
.analytics-heading-copy h3 { white-space: nowrap; }
.analytics-heading-copy p, .analytics-blacklist-panel p { margin: 3px 0 0; color: var(--c-text-dim); font-size: 12px; }
.analytics-toolbar { display: flex; min-width: 0; flex: 1 1 auto; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; }
.analytics-batch-actions { display: flex; min-width: 0; align-items: center; gap: 6px; }
.analytics-batch-button { display: inline-flex; min-height: 36px; align-items: center; justify-content: center; gap: 4px; padding: 0 10px; border: 0; border-radius: 8px; background: var(--c-surface-soft); font: inherit; font-size: 12px; white-space: nowrap; cursor: pointer; }
.analytics-batch-button.add { color: #ea580c; background: color-mix(in srgb, #f97316 10%, var(--c-surface)); }
.analytics-batch-button.remove { color: #dc2626; background: color-mix(in srgb, #ef4444 10%, var(--c-surface)); }
.analytics-batch-button.cancel { color: var(--c-text-soft); }
.analytics-select-all-mobile { display: none; color: var(--c-accent); }
.analytics-batch-button:hover:not(:disabled) { filter: brightness(.97); }
.analytics-batch-button:disabled { cursor: not-allowed; opacity: .5; }
.analytics-search { position: relative; display: block; width: 155px; flex: 0 1 155px; }
.analytics-search i { position: absolute; top: 50%; left: 11px; color: var(--c-text-dim); transform: translateY(-50%); }
.analytics-search input { width: 100%; height: 32px; padding: 0 10px 0 32px; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 8px; outline: 0; background: var(--c-surface); font: inherit; font-size: 14px; line-height: 30px; }
.analytics-search input:focus { border-color: var(--c-accent); box-shadow: 0 0 0 3px var(--c-accent-dim); }
.analytics-result-count, .analytics-sort-label { color: var(--c-text-dim); font-size: 12px; white-space: nowrap; }
.analytics-sort-select { flex: 0 0 auto; }
.analytics-sort-wide { width: 105px; }
.analytics-sort-order { width: 68px; }
.analytics-sort-select :deep(.select-trigger) { height: 32px; min-height: 32px; padding: 1px 10px; font-size: 13px; line-height: 30px; }
.analytics-mobile-list { display: none; }
.analytics-table-wrap { overflow-x: auto; margin: 16px; border: 1px solid var(--c-border); border-radius: 9px; background: var(--c-surface); }
.analytics-table { width: 100%; border-collapse: collapse; color: var(--c-text); font-size: 13px; white-space: nowrap; }
.analytics-table th { padding: 12px 16px; color: var(--c-text-dim); border-bottom: 1px solid var(--c-border); background: var(--c-surface-soft); font-size: 11px; font-weight: 600; text-align: left; }
.analytics-table th:first-child, .analytics-table td:first-child { width: 38px; padding-right: 4px; text-align: center; }
.analytics-table th:nth-child(n+4), .analytics-table td:nth-child(n+4) { text-align: right; }
.analytics-table th:last-child, .analytics-table td:last-child { text-align: center; }
.analytics-table td { padding: 9px 16px; border-bottom: 1px solid color-mix(in srgb, var(--c-border) 70%, transparent); }
.analytics-table tbody tr:hover { background: color-mix(in srgb, var(--c-surface-soft) 52%, transparent); }
.analytics-table tbody tr:last-child td { border-bottom: 0; }
.analytics-table td > strong, .analytics-table td > small { display: block; }
.analytics-table td > strong { font-weight: 600; }
.analytics-table td > small { margin-top: 2px; color: var(--c-text-dim); font-size: 11px; }
.analytics-crop-cell, .analytics-blacklist-card-info { display: flex; min-width: 0; align-items: center; gap: 10px; }
.analytics-crop-image { display: grid; width: 40px; height: 40px; flex: 0 0 40px; place-items: center; overflow: hidden; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface-soft); color: var(--c-text-dim); font-size: 19px; }
.analytics-crop-image img { width: 32px; height: 32px; object-fit: contain; }
.analytics-crop-cell-copy { min-width: 0; }
.analytics-crop-cell-copy strong { display: block; overflow: hidden; text-overflow: ellipsis; color: var(--c-text); font-size: 13px; font-weight: 600; }
.analytics-crop-cell-copy small { display: flex; align-items: center; gap: 7px; margin-top: 3px; color: var(--c-text-dim); font-size: 10px; }
.analytics-crop-cell-copy small span { padding: 2px 5px; border-radius: 4px; background: var(--c-surface-soft); }
.analytics-checkbox { position: relative; width: 15px; height: 15px; flex: 0 0 15px; appearance: none; border: 1px solid color-mix(in srgb, var(--c-text-dim) 30%, var(--c-border)); border-radius: 50%; outline: 0; background: var(--c-surface); cursor: pointer; transition: border-color .15s, background .15s, box-shadow .15s; }
.analytics-checkbox:hover { border-color: #8bb9f5; }
.analytics-checkbox:checked { border-color: #6ea8f5; background: #6ea8f5; box-shadow: 0 0 0 2px color-mix(in srgb, #6ea8f5 14%, transparent); }
.analytics-checkbox:checked::after { position: absolute; top: 2px; left: 5px; width: 4px; height: 7px; content: ''; border: solid #fff; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
.analytics-blacklist-badge { display: inline-block; margin-left: 4px; padding: 2px 5px; color: #dc2626; border-radius: 4px; background: rgba(239,68,68,.12); font-size: 10px; font-weight: 600; vertical-align: middle; }
.metric-exp { color: #9333ea !important; font-weight: 700; }
.metric-fert { color: #2563eb !important; font-weight: 700; }
.analytics-row-action, .analytics-remove-button { padding: 6px 11px; color: var(--c-text-soft); border: 0; border-radius: 5px; background: var(--c-surface-soft); font: inherit; font-size: 11px; cursor: pointer; transition: background .15s, color .15s; }
.analytics-row-action:hover { color: var(--c-text); background: var(--c-border); }
.analytics-row-action.danger, .analytics-remove-button { color: #b91c1c; background: rgba(239,68,68,.12); }
.analytics-row-action.danger:hover, .analytics-remove-button:hover { color: #991b1b; background: rgba(239,68,68,.2); }
.analytics-pagination { display: flex; min-height: 52px; flex-wrap: wrap; align-items: center; justify-content: center; gap: 7px; padding: 10px 16px; color: var(--c-text-dim); }
.analytics-pagination button { padding: 6px 9px; color: var(--c-text-soft); border: 1px solid var(--c-border); border-radius: 6px; background: var(--c-surface); font: inherit; font-size: 11px; cursor: pointer; }
.analytics-pagination button:hover:not(:disabled) { color: var(--c-accent); border-color: var(--c-accent); }
.analytics-pagination button:disabled { cursor: not-allowed; opacity: .4; }
.analytics-pagination span { margin: 0 4px; font-size: 12px; }
.analytics-pagination span strong { color: var(--c-accent); font-size: 14px; }
.analytics-pagination small { margin-left: 4px; font-size: 11px; }
.analytics-blacklist-panel > .border-b { padding: 16px; border-color: var(--c-border); background: color-mix(in srgb, var(--c-surface-soft) 72%, var(--c-surface)); }
.analytics-blacklist-panel > .border-b > div { gap: 12px; }
.analytics-blacklist-panel > .border-b .i-carbon-subtract-alt { flex: 0 0 auto; }
.analytics-blacklist-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 28px; padding: 24px 28px 28px; background: var(--c-surface); }
.analytics-blacklist-items { display: contents; }
.analytics-blacklist-card { display: flex; min-width: 0; min-height: 64px; align-items: center; justify-content: space-between; gap: 6px; padding: 6px 0; background: transparent; }
.analytics-blacklist-card-info { flex: 1 1 auto; overflow: hidden; }
.analytics-blacklist-card-info { gap: 7px; }
.analytics-blacklist-copy { display: grid; min-width: 0; gap: 3px; }
.analytics-blacklist-copy strong { overflow: hidden; text-overflow: ellipsis; color: var(--c-text); font-size: 13px; font-weight: 600; white-space: nowrap; }
.analytics-blacklist-copy small { color: var(--c-text-dim); font-size: 11px; white-space: nowrap; }
.analytics-remove-button { flex: 0 0 auto; }
.analytics-empty { display: grid; min-height: 180px; place-items: center; padding: 24px; color: var(--c-text-dim); font-size: 13px; text-align: center; }
.analytics-empty-inner { min-height: 160px; }

@media (max-width: 1023px) {
  .analytics-tabs { display: flex; width: 100%; overflow-x: auto; }
  .analytics-tab { min-width: 118px; grid-template-columns: 1fr; justify-items: center; text-align: center; }
  .analytics-tab-copy small { display: none; }
  .analytics-panel-heading { align-items: flex-start; flex-direction: column; padding-top: 0; }
  .analytics-toolbar { width: 100%; justify-content: flex-start; }
}

@media (max-width: 767px) {
  .analytics-nav { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px; overflow: hidden; padding: 8px 5px; }
  .analytics-tab { min-width: 0; min-height: 74px; height: 74px; grid-template-columns: minmax(0,1fr); grid-template-rows: 24px 30px; gap: 5px; padding: 7px 3px; text-align: center; }
  .analytics-tab-icon { width: 24px; height: 24px; border-radius: 0; background: transparent; font-size: 19px; }
  .analytics-tab.sel .analytics-tab-icon { background: transparent; }
  .analytics-tab-copy { width: 100%; height: 30px; align-items: start; justify-items: center; }
  .analytics-tab-copy strong { width: 100%; overflow: visible; white-space: normal; overflow-wrap: anywhere; font-size: 12px; line-height: 1.25; }
  .analytics-tab-badge { position: absolute; top: 4px; right: 4px; margin: 0; padding: 0 5px; font-size: 10px; line-height: 17px; }
  .analytics-content { overflow: visible; }
  .analytics-panel-heading { padding: 13px; gap: 12px; }
  .analytics-heading-copy { gap: 9px; }
  .analytics-heading-icon { width: 20px; height: 32px; flex-basis: 20px; font-size: 16px; }
  .analytics-heading-copy h3, .analytics-blacklist-panel h3 { font-size: 14px; }
  .analytics-heading-copy p, .analytics-blacklist-panel p { font-size: 11px; }
  .analytics-toolbar { display: grid; grid-template-columns: minmax(0, 1fr) 125px 76px; gap: 7px; }
  .analytics-batch-actions { width: 100%; grid-column: 1 / -1; overflow-x: auto; padding-bottom: 1px; }
  .analytics-select-all-mobile { display: inline-flex; }
  .analytics-batch-button { min-height: 34px; padding: 0 9px; font-size: 11px; }
  .analytics-search { width: auto; grid-column: 1 / -1; }
  .analytics-search input { height: 32px; }
  .analytics-result-count { justify-self: start; align-self: center; }
  .analytics-sort-label { display: none; }
  .analytics-sort-wide { width: 125px; }
  .analytics-sort-order { width: 76px; }
  .analytics-mobile-list { display: grid; gap: 9px; padding: 10px; }
  .analytics-table-wrap { display: none; }
  .analytics-crop-card { display: grid; gap: 10px; padding: 12px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); }
  .analytics-crop-card-main { display: flex; min-width: 0; align-items: center; gap: 10px; }
  .analytics-crop-card-copy { min-width: 0; }
  .analytics-crop-title { display: flex; min-width: 0; align-items: center; gap: 3px; }
  .analytics-crop-title strong { overflow: hidden; text-overflow: ellipsis; color: var(--c-text); font-size: 13px; font-weight: 700; white-space: nowrap; }
  .analytics-crop-meta { display: flex; align-items: center; gap: 7px; margin-top: 4px; color: var(--c-text-dim); font-size: 10px; }
  .analytics-crop-meta span { padding: 2px 5px; border-radius: 4px; background: var(--c-surface-soft); }
  .analytics-crop-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }
  .analytics-crop-stats > div { display: grid; gap: 2px; min-width: 0; }
  .analytics-crop-stats small, .analytics-crop-stats em { color: var(--c-text-dim); font-size: 10px; font-style: normal; }
  .analytics-crop-stats strong { color: var(--c-text); font-size: 12px; }
  .analytics-row-action { width: 100%; padding: 7px 10px; }
  .analytics-pagination { gap: 5px; padding: 9px 10px; }
  .analytics-pagination small { width: 100%; margin: 0; text-align: center; }
  .analytics-blacklist-panel > .border-b { padding: 13px; }
  .analytics-blacklist-panel > .border-b > div { align-items: flex-start; }
  .analytics-blacklist-panel > .border-b .flex.items-center.gap-3 { min-width: 0; }
  .analytics-blacklist-panel > .border-b p { line-height: 1.4; }
  .analytics-blacklist-grid { grid-template-columns: 1fr; gap: 6px; padding: 10px 14px 14px; }
  .analytics-blacklist-card { min-height: 58px; gap: 8px; padding: 6px 2px; }
  .analytics-remove-button { flex: 0 0 auto; padding: 6px 9px; }
}
</style>
