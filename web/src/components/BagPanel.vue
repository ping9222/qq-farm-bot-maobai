<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useBagStore } from '@/stores/bag'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const bagStore = useBagStore()
const statusStore = useStatusStore()
const toastStore = useToastStore()

const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { items, loading: bagLoading, originalItems } = storeToRefs(bagStore)
const { status, loading: statusLoading, error: statusError } = storeToRefs(statusStore)

const imageErrors = ref<Record<string | number, boolean>>({})

const CATEGORY_OPTIONS = [
  { label: '全部', value: 'all' },
  { label: '果实', value: 'fruit' },
  { label: '种子', value: 'seed' },
  { label: '道具', value: 'tool' },
  { label: '其他', value: 'other' },
] as const

type CategoryValue = typeof CATEGORY_OPTIONS[number]['value']

const selectedCategory = ref<CategoryValue>('fruit')

function getItemCategory(item: any): CategoryValue {
  const itemType = Number(item?.itemType || 0)
  if (itemType === 17 || itemType === 6)
    return 'fruit'
  if (itemType === 5)
    return 'seed'
  if (itemType === 11)
    return 'tool'
  const cat = String(item?.category || '')
  if (cat === 'fruit' || cat === 'seed' || cat === 'tool')
    return cat as CategoryValue
  return 'other'
}

const filteredItems = computed(() => {
  if (selectedCategory.value === 'all')
    return items.value
  return items.value.filter((item: any) => getItemCategory(item) === selectedCategory.value)
})

const categoryCounts = computed(() => {
  const counts: Record<CategoryValue, number> = { all: items.value.length, fruit: 0, seed: 0, tool: 0, other: 0 }
  for (const item of items.value) {
    const cat = getItemCategory(item)
    counts[cat]++
  }
  return counts
})

const useItemModal = ref({ show: false, item: null as any, count: 1 })
const confirmModal = ref({
  show: false,
  title: '',
  message: '',
  type: 'primary' as 'primary' | 'danger',
  loading: false,
  action: '' as 'sell' | 'batchSell' | 'use',
  item: null as any,
  selectedItems: [] as any[],
})

const batchMode = ref(false)
const selectedForBatch = ref<Set<number>>(new Set())
const lockBatchMode = ref(false)
const selectedForLock = ref<Set<number>>(new Set())
const batchSellResult = ref<{ gold: number, goldBean: number } | null>(null)

const selectedSellableCount = computed(() => {
  return selectedForBatch.value.size
})

function getPriceClass(item: any) {
  const priceId = Number(item?.priceId || 0)
  if (priceId === 1005)
    return 'text-amber-400 dark:text-amber-300'
  if (priceId === 1002)
    return 'text-sky-400 dark:text-sky-300'
  return 'text-gray-400'
}

function canSell(item: any) {
  return item?.sellable === true
}

function canBatchSell(item: any) {
  return canSell(item) && Number(item.count || 0) > 0
}

function canUse(item: any) {
  const itemType = Number(item?.itemType || 0)
  const interactionType = String(item?.interactionType || '').trim().toLowerCase()
  const isFertilizer = interactionType === 'fertilizer' || interactionType === 'fertilizerpro'
  return (itemType === 11 || isFertilizer) && item?.locked !== true
}

function canLock(item: any) {
  const category = getItemCategory(item)
  return (category === 'fruit' || category === 'seed') && Array.isArray(item?.uids) && item.uids.some((uid: any) => Number(uid) > 0)
}

function getAvailableUseCount(item: any) {
  const itemId = Number(item?.id)
  const stacks = originalItems.value.filter((stack: any) => Number(stack?.id) === itemId)
  if (stacks.length === 0)
    return Math.max(0, Number(item?.count) || 0)
  return stacks.reduce((sum: number, stack: any) => {
    if (stack?.locked === true)
      return sum
    return sum + Math.max(0, Number(stack?.count) || 0)
  }, 0)
}

const selectedLockItems = computed(() => filteredItems.value.filter((item: any) => selectedForLock.value.has(Number(item.id))))
const selectedLockedCount = computed(() => selectedLockItems.value.filter((item: any) => item.locked).length)
const selectedUnlockedCount = computed(() => selectedLockItems.value.filter((item: any) => !item.locked).length)

function handleSellClick(item: any) {
  if (batchMode.value) {
    const isSelected = selectedForBatch.value.has(Number(item.id))
    if (isSelected) {
      selectedForBatch.value.delete(Number(item.id))
    }
    else {
      selectedForBatch.value.add(Number(item.id))
    }
    return
  }
  const totalPrice = (Number(item.count) || 0) * (Number(item.price) || 0)
  const priceUnit = item.priceUnit || '金'
  const messages = [
    `确定要出售全部${item.name || `物品${item.id}`}吗?`,
    `数量：${item.count || 0}`,
  ]
  if (totalPrice > 0) {
    messages.push(`售出总金币：${totalPrice}${priceUnit}`)
  }
  confirmModal.value = {
    show: true,
    title: '确认出售',
    message: messages.join('\n'),
    type: 'danger',
    loading: false,
    action: 'sell',
    item,
    selectedItems: [],
  }
}

function handleUseClick(item: any) {
  const availableCount = getAvailableUseCount(item)
  useItemModal.value = {
    show: true,
    item,
    count: availableCount,
  }
}

async function handleUseConfirm() {
  const { item, count } = useItemModal.value
  if (!item) {
    return
  }
  const availableCount = getAvailableUseCount(item)
  const useCount = Number(count)
  if (!Number.isInteger(useCount) || useCount < 1 || useCount > availableCount) {
    toastStore.error(`使用数量需为 1～${availableCount} 的整数`)
    return
  }
  const res = await bagStore.useItem(currentAccountId.value, Number(item.id), useCount)
  if (res.ok) {
    toastStore.success(`已使用 ${item.name || `物品${item.id}`} ×${useCount}`)
    useItemModal.value.show = false
    await loadBag()
  }
  else {
    toastStore.error(`使用失败: ${res.error || '未知错误'}`)
  }
}

async function handleConfirm() {
  const { action, item, selectedItems } = confirmModal.value
  if (!currentAccountId.value)
    return

  confirmModal.value.loading = true
  try {
    if (action === 'sell' && item) {
      const sellItems = originalItems.value
        .filter((it: any) => Number(it.id) === Number(item.id))
        .map((it: any) => ({ id: it.id, count: it.count, uid: it.uid || 0 }))

      if (sellItems.length === 0) {
        toastStore.error('未找到可出售的物品')
        return
      }

      const res = await bagStore.sellItems(currentAccountId.value, sellItems)
      if (res.ok) {
        toastStore.success(`已出售 ${item.name || `物品${item.id}`}`)
        await loadBag()
      }
      else {
        toastStore.error(`出售失败: ${res.error || '未知错误'}`)
      }
    }
    else if (action === 'batchSell' && selectedItems) {
      const itemsToSell = originalItems.value
        .filter((it: any) => selectedItems.some((si: any) => Number(si.id) === Number(it.id)))
        .map((it: any) => ({ id: it.id, count: it.count, uid: it.uid || 0 }))

      if (itemsToSell.length === 0) {
        toastStore.error('未找到可出售的物品')
        return
      }

      const res = await bagStore.sellItems(currentAccountId.value, itemsToSell)
      if (res.ok) {
        let totalGold = 0
        let totalGoldBean = 0
        for (const si of selectedItems) {
          const fi = filteredItems.value.find((f: any) => Number(f.id) === Number(si.id))
          if (fi) {
            const price = Number(fi.price) || 0
            const count = Number(fi.count) || 0
            const priceId = Number(fi.priceId) || 0
            if (priceId === 1005) {
              totalGoldBean += price * count
            }
            else {
              totalGold += price * count
            }
          }
        }
        batchSellResult.value = { gold: totalGold, goldBean: totalGoldBean }
        toastStore.success(`已批量出售 ${selectedItems.length} 种物品，获得 ${totalGold} 金币, ${totalGoldBean} 金豆豆`)
        selectedForBatch.value.clear()
        batchMode.value = false
        await loadBag()
      }
      else {
        toastStore.error(`批量出售失败: ${res.error || '未知错误'}`)
      }
    }
    else if (action === 'use' && item) {
      const useCount = Number(item._useCount || item.count || 1)
      const res = await bagStore.useItem(currentAccountId.value, Number(item.id), useCount)
      if (res.ok) {
        toastStore.success(`已使用 ${item.name || `物品${item.id}`}`)
        await loadBag()
      }
      else {
        toastStore.error(`使用失败: ${res.error || '未知错误'}`)
      }
    }
  }
  catch (e: any) {
    toastStore.error(`操作失败: ${e.message || '未知错误'}`)
  }
  finally {
    confirmModal.value.loading = false
    confirmModal.value.show = false
  }
}

function handleCancel() {
  confirmModal.value.show = false
}

function toggleBatchMode() {
  batchMode.value = !batchMode.value
  if (!batchMode.value) {
    selectedForBatch.value.clear()
    batchSellResult.value = null
  }
}

function selectAllSellable() {
  selectedForBatch.value.clear()
  for (const item of filteredItems.value) {
    if (canBatchSell(item)) {
      selectedForBatch.value.add(Number(item.id))
    }
  }
}

function toggleLockBatchMode() {
  lockBatchMode.value = !lockBatchMode.value
  if (!lockBatchMode.value) selectedForLock.value.clear()
}

function toggleLockSelection(item: any) {
  if (!canLock(item)) return
  const id = Number(item.id)
  if (selectedForLock.value.has(id)) selectedForLock.value.delete(id)
  else selectedForLock.value.add(id)
}

function selectAllLockable() {
  selectedForLock.value.clear()
  for (const item of filteredItems.value) {
    if (canLock(item)) selectedForLock.value.add(Number(item.id))
  }
}

async function applyLockAction(action: 'lock' | 'unlock') {
  const targets = selectedLockItems.value.filter((item: any) => action === 'lock' ? !item.locked : item.locked)
  const uids = targets.flatMap((item: any) => (item.uids || []).map((uid: any) => Number(uid)).filter((uid: number) => uid > 0))
  if (!uids.length) {
    toastStore.warning(action === 'lock' ? '没有可锁定的物品' : '没有可解锁的物品')
    return
  }
  try {
    const res = action === 'lock'
      ? await bagStore.lockItems(currentAccountId.value, uids)
      : await bagStore.unlockItems(currentAccountId.value, uids)
    if (res.ok) {
      const succeeded = Number(res.data?.succeeded_uids?.length || 0)
      toastStore.success(`${action === 'lock' ? '锁定' : '解锁'}完成${succeeded ? `，成功 ${succeeded} 个` : ''}`)
      selectedForLock.value.clear()
      lockBatchMode.value = false
      await loadBag()
    }
    else toastStore.error(res.error || `${action === 'lock' ? '锁定' : '解锁'}失败`)
  }
  catch (e: any) {
    toastStore.error(`${action === 'lock' ? '锁定' : '解锁'}失败：${e.message || '未知错误'}`)
  }
}

function handleBatchSellClick() {
  const sellableItems = filteredItems.value.filter((item: any) => canBatchSell(item))
  if (sellableItems.length === 0) {
    toastStore.warning('没有可批量出售的物品')
    return
  }
  const selectedList = Array.from(selectedForBatch.value)
  if (selectedList.length === 0) {
    toastStore.warning('请先选择要出售的物品')
    return
  }

  const itemsToSell = originalItems.value
    .filter((it: any) => selectedList.includes(Number(it.id)))
    .map((it: any) => ({ id: it.id, count: it.count, uid: it.uid || 0 }))

  let totalGold = 0
  let totalGoldBean = 0
  for (const it of itemsToSell) {
    const item = filteredItems.value.find((f: any) => Number(f.id) === Number(it.id))
    if (item) {
      const price = Number(item.price) || 0
      const count = Number(item.count) || 0
      const priceId = Number(item.priceId) || 0
      if (priceId === 1005) {
        totalGoldBean += price * count
      }
      else {
        totalGold += price * count
      }
    }
  }

  const messages = [
    `确定要批量出售选中的 ${selectedList.length} 种物品吗?`,
  ]
  if (totalGold > 0) {
    messages.push(`金币：${totalGold}`)
  }
  if (totalGoldBean > 0) {
    messages.push(`金豆豆：${totalGoldBean}`)
  }

  confirmModal.value = {
    show: true,
    title: '批量出售',
    message: messages.join('\n'),
    type: 'danger',
    loading: false,
    action: 'batchSell',
    item: null,
    selectedItems: itemsToSell,
  }
}

async function loadBag() {
  if (!currentAccountId.value)
    return

  if (!currentAccount.value)
    return

  // 先拉状态确保 status.connected 有值
  await statusStore.fetchStatus(currentAccountId.value)
  await bagStore.fetchBag(currentAccountId.value)

  imageErrors.value = {}
}

onMounted(async () => {
  if (currentAccountId.value && !currentAccount.value) await accountStore.fetchAccounts()
  loadBag()
})

watch([currentAccountId, currentAccount], () => {
  loadBag()
}, { immediate: true })

// 账号重连后自动刷新
watch(() => status.value?.connection?.connected, (c) => { if (c) loadBag() })

useIntervalFn(loadBag, 60000)
</script>

<template>
  <div class="bag-panel space-y-4">
    <div class="mb-4 flex items-center justify-between">
      <div class="bag-panel-title">
        <span>物品管理</span>
        <h2 class="flex items-center gap-2 text-2xl font-bold"><div class="i-carbon-inventory-management" />我的背包</h2>
      </div>
      <div v-if="items.length" class="text-sm text-gray-500">
        共 {{ items.length }} 种物品
      </div>
    </div>

    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
    <UiStatePanel v-else-if="bagLoading || statusLoading" kind="loading" title="正在加载" description="正在读取背包数据" />
    <UiStatePanel v-else-if="statusError" kind="error" title="背包数据加载失败" :description="statusError" />
    <UiStatePanel v-else-if="!status?.connection?.connected" kind="error" title="账号连接已断开" description="请检查网络连接或重新启动账号" />
    <UiStatePanel v-else-if="items.length === 0" kind="empty" title="暂无背包数据" description="当前账号没有可展示的物品" />

    <div v-else>
      <div class="bag-filter-bar">
        <div class="bag-category-tabs">
          <button
            v-for="cat in CATEGORY_OPTIONS"
            :key="cat.value"
            class="bag-category-button rounded-lg px-3 py-1.5 text-sm font-medium transition"
            :class="selectedCategory === cat.value
              ? 'bg-blue-500 text-white dark:bg-blue-600'
              : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'"
            @click="selectedCategory = cat.value"
          >
            {{ cat.label }}
            <span class="ml-1 text-xs opacity-70">({{ categoryCounts[cat.value] || 0 }})</span>
          </button>
        </div>

        <div v-if="selectedCategory === 'fruit' || selectedCategory === 'all'" class="bag-batch-actions">
          <button
            class="rounded-lg px-3 py-1.5 text-sm font-medium transition"
            :class="batchMode
              ? 'bg-orange-500 text-white dark:bg-orange-600'
              : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'"
            @click="toggleBatchMode"
          >
            <div v-if="batchMode" class="i-carbon-close mr-1 inline-block" />
            {{ batchMode ? '取消批量' : '批量出售' }}
          </button>
          <template v-if="batchMode">
            <button
              class="rounded-lg bg-blue-500 px-3 py-1.5 text-sm text-white font-medium transition dark:bg-blue-600 hover:bg-blue-600 dark:hover:bg-blue-700"
              @click="selectAllSellable"
            >
              全选
            </button>
            <button
              class="rounded-lg px-3 py-1.5 text-sm font-medium transition"
              :class="selectedSellableCount > 0
                ? 'bg-red-500 text-white hover:bg-red-600 dark:bg-red-600 dark:hover:bg-red-700'
                : 'bg-gray-100 text-gray-400 dark:bg-gray-700 dark:text-gray-500'"
              :disabled="selectedSellableCount === 0"
              @click="handleBatchSellClick"
            >
              出售 ({{ selectedSellableCount }})
            </button>
          </template>
        </div>
        <div v-if="selectedCategory === 'fruit' || selectedCategory === 'seed' || selectedCategory === 'all'" class="bag-lock-actions">
          <button
            class="rounded-lg px-3 py-1.5 text-sm font-medium transition"
            :class="lockBatchMode
              ? 'bg-purple-500 text-white hover:bg-purple-600'
              : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'"
            @click="toggleLockBatchMode"
          >
            <div v-if="lockBatchMode" class="i-carbon-close mr-1 inline-block" />
            {{ lockBatchMode ? '取消批量' : '批量锁定' }}
          </button>
          <template v-if="lockBatchMode">
            <button class="rounded-lg bg-blue-500 px-3 py-1.5 text-sm text-white font-medium transition hover:bg-blue-600" @click="selectAllLockable">全选</button>
            <button
              class="rounded-lg bg-amber-500 px-3 py-1.5 text-sm text-white font-medium transition disabled:cursor-not-allowed disabled:opacity-50 hover:bg-amber-600"
              :disabled="selectedUnlockedCount === 0"
              @click="applyLockAction('lock')"
            >锁定 ({{ selectedUnlockedCount }})</button>
            <button
              class="rounded-lg bg-green-500 px-3 py-1.5 text-sm text-white font-medium transition disabled:cursor-not-allowed disabled:opacity-50 hover:bg-green-600"
              :disabled="selectedLockedCount === 0"
              @click="applyLockAction('unlock')"
            >解锁 ({{ selectedLockedCount }})</button>
          </template>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-4 lg:grid-cols-5 md:grid-cols-4 sm:grid-cols-3 xl:grid-cols-6">
        <div
          v-for="item in filteredItems"
          :key="item.id"
          class="group relative flex flex-col items-center border rounded-lg bg-white p-3 transition dark:border-gray-700 dark:bg-gray-800 hover:shadow-md"
          :class="{
            'ring-2 ring-orange-500 dark:ring-orange-400': batchMode && selectedForBatch.has(Number(item.id)),
            'opacity-50': batchMode && canBatchSell(item) && !selectedForBatch.has(Number(item.id)),
            'ring-2 ring-purple-500 dark:ring-purple-400': lockBatchMode && selectedForLock.has(Number(item.id)),
          }"
          @click="lockBatchMode ? toggleLockSelection(item) : batchMode && canBatchSell(item) && handleSellClick(item)"
        >
          <div class="absolute left-2 top-2 text-xs text-gray-400 font-mono">
            #{{ item.id }}
          </div>

          <div class="absolute right-1 top-1 flex gap-1">
            <button
              v-if="canLock(item)"
              type="button"
              class="bag-lock-checkbox"
              :class="{ selected: lockBatchMode && selectedForLock.has(Number(item.id)), locked: item.locked }"
              :aria-label="item.locked ? '已锁定' : '未锁定'"
              @click.stop="lockBatchMode && toggleLockSelection(item)"
            >
              <div v-if="lockBatchMode && selectedForLock.has(Number(item.id))" class="i-carbon-checkmark text-xs" />
              <div v-else-if="item.locked" class="i-carbon-locked text-xs" />
            </button>
            <template v-if="!batchMode && !lockBatchMode">
              <button
                v-if="canSell(item)"
                class="rounded bg-red-500 px-1.5 py-0.5 text-[10px] text-white opacity-70 transition dark:bg-red-600 hover:opacity-100"
                title="出售全部"
                @click.stop="handleSellClick(item)"
              >
                售
              </button>
              <button
                v-if="canUse(item)"
                class="rounded bg-green-500 px-1.5 py-0.5 text-[10px] text-white opacity-70 transition dark:bg-green-600 hover:opacity-100"
                title="使用全部"
                @click.stop="handleUseClick(item)"
              >
                用
              </button>
            </template>
            <div
              v-else-if="canBatchSell(item)"
              class="h-5 w-5 flex items-center justify-center border-2 rounded transition"
              :class="selectedForBatch.has(Number(item.id))
                ? 'border-orange-500 bg-orange-500 text-white'
                : 'border-gray-300 bg-white dark:border-gray-600 dark:bg-gray-700'"
            >
              <div v-if="selectedForBatch.has(Number(item.id))" class="i-carbon-checkmark text-xs" />
            </div>
          </div>

          <div
            class="thumb-wrap mb-2 mt-6 h-16 w-16 flex items-center justify-center rounded-full bg-gray-50 dark:bg-gray-700/50"
            :data-fallback="(item.name || '物').slice(0, 1)"
          >
            <img
              v-if="item.image && !imageErrors[item.id]"
              :src="item.image"
              :alt="item.name"
              class="max-h-full max-w-full object-contain"
              loading="lazy"
              @error="imageErrors[item.id] = true"
            >
            <div v-else class="text-2xl text-gray-400 font-bold uppercase">
              {{ (item.name || '物').slice(0, 1) }}
            </div>
          </div>

          <div class="mb-1 w-full truncate px-2 text-center text-sm font-bold" :title="item.name">
            {{ item.name || `物品${item.id}` }}
          </div>

          <div class="mb-2 flex flex-col items-center gap-0.5 text-xs text-gray-400">
            <span v-if="item.uid">UID: {{ item.uid }}</span>
            <span>
              类型: {{ item.itemType || 0 }}
              <span v-if="item.level > 0"> · Lv{{ item.level }}</span>
              <span v-if="item.price > 0" :class="getPriceClass(item)"> · {{ item.price }}{{ item.priceUnit || '金' }}</span>
            </span>
          </div>

          <div class="mt-auto font-medium" :class="item.hoursText ? 'text-blue-500' : 'text-gray-600 dark:text-gray-300'">
            {{ item.hoursText || `x${item.count || 0}` }}
          </div>
        </div>
      </div>
    </div>

    <ConfirmModal
      :show="confirmModal.show"
      :title="confirmModal.title"
      :message="confirmModal.message"
      :type="confirmModal.type"
      :loading="confirmModal.loading"
      :confirm-text="confirmModal.action === 'sell' ? '确认出售' : '确认出售'"
      @confirm="handleConfirm"
      @cancel="handleCancel"
    />

    <!-- 使用道具输入框弹窗 -->
    <div v-if="useItemModal.show" class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" @click="useItemModal.show = false">
      <div class="max-w-sm w-full rounded-xl bg-white p-6 shadow-2xl dark:bg-gray-800" @click.stop>
        <h3 class="mb-3 text-xl font-bold text-gray-900 dark:text-gray-100">使用道具</h3>
        <p class="mb-4 text-sm text-gray-600 dark:text-gray-400">
          {{ useItemModal.item?.name || `物品${useItemModal.item?.id}` }}
          ／ 可用 {{ getAvailableUseCount(useItemModal.item) }} 个
        </p>
        <input
          v-model.number="useItemModal.count"
          type="number"
          min="1"
          :max="getAvailableUseCount(useItemModal.item)"
          step="1"
          class="w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-center text-lg font-bold outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
          @keyup.enter="handleUseConfirm"
        />
        <p class="mt-2 text-xs text-gray-400">范围：1 ~ {{ getAvailableUseCount(useItemModal.item) }}</p>
        <div class="mt-6 flex justify-end gap-3">
          <button class="rounded-lg bg-gray-100 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600" @click="useItemModal.show = false">取消</button>
          <button class="rounded-lg bg-blue-500 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-blue-600 active:scale-95" @click="handleUseConfirm">确认使用</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bag-filter-bar {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}
.bag-category-tabs,
.bag-batch-actions {
  display: flex;
  min-width: 0;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.bag-category-tabs { flex: 1 1 auto; }
.bag-batch-actions { flex: 0 0 auto; margin-left: auto; }
.bag-category-button { white-space: nowrap; }
.bag-lock-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-left: auto; }
.bag-lock-checkbox {
  display: grid;
  width: 20px;
  height: 20px;
  place-items: center;
  border: 2px solid #d8dee8;
  border-radius: 5px;
  color: #fff;
  background: #fff;
  cursor: default;
}
.bag-lock-checkbox.locked { color: #fff; border-color: #f59e0b; background: #f59e0b; }
.bag-lock-checkbox.selected { border-color: #a855f7; background: #a855f7; cursor: pointer; }
.bag-lock-checkbox:not(.locked):not(.selected) { cursor: pointer; }
.dark .bag-lock-checkbox { border-color: #475569; background: #1f2937; }
.dark .bag-lock-checkbox.locked { border-color: #f59e0b; background: #d97706; }
@media (max-width: 560px) {
  .bag-filter-bar { align-items: stretch; gap: 10px; }
  .bag-category-tabs,
  .bag-batch-actions { width: 100%; flex: 0 0 100%; }
  .bag-batch-actions { margin-left: 0; }
  .bag-lock-actions { width: 100%; margin-left: 0; }
}
.bag-panel-title > span { display: block; margin-bottom: 2px; color: #6393e5; font-size: 12px; font-weight: 700; }
.bag-panel-title h2 { color: #182230; }
.thumb-wrap.fallback img {
  display: none;
}

.thumb-wrap.fallback::after {
  content: attr(data-fallback);
  font-size: 1.5rem;
  font-weight: bold;
  color: #9ca3af;
  text-transform: uppercase;
}
</style>
