<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import LandCard from '@/components/LandCard.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useFarmStore } from '@/stores/farm'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const farmStore = useFarmStore()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const { lands, summary, loading } = storeToRefs(farmStore)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status, loading: statusLoading } = storeToRefs(statusStore)

const operating = ref(false)
const confirmVisible = ref(false)
const confirmConfig = ref({
  title: '',
  message: '',
  opType: '',
})

async function executeOperate() {
  const aid = currentAccountId.value
  const op = confirmConfig.value.opType
  if (!aid || !op)
    return
  confirmVisible.value = false
  operating.value = true
  try {
    if (op === 'fertilizeAllNormal') {
      const { data } = await api.post('/api/farm/fertilize-all-normal', {}, { headers: { 'x-account-id': aid }, timeout: 120000 })
      if (data.ok) {
        const count = data.data?.count || 0
        useToastStore().success(count > 0 ? `已对 ${count} 块土地施加无机肥` : '所有地块已施过肥或无机肥不足')
      } else {
        useToastStore().error(data.error || '施无机肥失败')
      }
    } else if (op === 'fertilizeAll') {
      const { data } = await api.post('/api/farm/fertilize-all', {}, { headers: { 'x-account-id': aid }, timeout: 120000 })
      if (data.ok) {
        const count = data.data?.count || 0
        useToastStore().success(count > 0 ? `已对 ${count} 块土地施加有机肥` : '所有地块已施过肥或有机肥不足')
      } else {
        useToastStore().error(data.error || '施有机肥失败')
      }
    } else {
      const res = await api.post('/api/farm/operate', { opType: op, landIds: [] }, { headers: { 'x-account-id': aid } })
      if (res.data?.ok) {
        const actions = res.data?.data?.actions || []
        const msg = actions.length > 0 ? actions.join('，') : '操作完成'
        useToastStore().success(msg)
      }
    }
  } catch (e: any) {
    if (!e.toString().includes('401') && !e.toString().includes('403'))
      useToastStore().error(e?.response?.data?.error || e?.message || '操作失败')
  } finally {
    operating.value = false
    await farmStore.fetchLands(aid)
  }
}

async function handleLandAction(action: string, landId: number) {
  if (!currentAccountId.value) return
  operating.value = true
  try {
    const toast = useToastStore()
    if (action === 'fertilize') {
      const { data } = await api.post('/api/land/fertilize', { landId }, { headers: { 'x-account-id': currentAccountId.value }, timeout: 30000 })
      if (data.ok) toast.success(`地块 #${landId} 催熟成功`)
      else toast.error(data.error || '催熟失败')
    } else if (action === 'remove') {
      const { data } = await api.post('/api/land/remove', { landId }, { headers: { 'x-account-id': currentAccountId.value }, timeout: 30000 })
      if (data.ok) toast.success(`地块 #${landId} 已铲除`)
      else toast.error(data.error || '铲除失败')
    }
  } catch (e: any) {
    useToastStore().error(e?.response?.data?.error || e?.message || '操作失败')
  } finally {
    operating.value = false
    await farmStore.fetchLands(currentAccountId.value)
  }
}

function handleOperate(opType: string) {
  if (!currentAccountId.value)
    return

  const confirmMap: Record<string, string> = {
    harvest: '确定要收获所有成熟作物吗？',
    clear: '确定要一键浇水、除草、除虫吗？',
    plant: '确定要一键种植吗？(根据策略配置)',
    removeAll: '确定要一键铲除所有作物吗？(不可恢复)',
  }

  confirmConfig.value = {
    title: '确认操作',
    message: confirmMap[opType] || '确定执行此操作吗？',
    opType,
  }
  confirmVisible.value = true
}

const operations = [
  { type: 'harvest', label: '收获', icon: 'i-carbon-wheat', variant: 'farm-action-btn--harvest' },
  { type: 'clear', label: '一键务农', icon: 'i-carbon-clean', variant: 'farm-action-btn--farm' },
  { type: 'plant', label: '种植', icon: 'i-carbon-sprout', variant: 'farm-action-btn--plant' },
  { type: 'fertilizeAllNormal', label: '一键施无机肥', icon: 'i-carbon-chemistry', variant: 'farm-action-btn--chem' },
  { type: 'fertilizeAll', label: '一键施有机肥', icon: 'i-carbon-chemistry', variant: 'farm-action-btn--organic' },
  { type: 'removeAll', label: '一键铲除', icon: 'i-carbon-trash-can', variant: 'farm-action-btn--remove' },
]

async function refresh() {
  if (!currentAccountId.value || !currentAccount.value) return
  await statusStore.fetchStatus(currentAccountId.value)
  farmStore.fetchLands(currentAccountId.value)
}

watch([currentAccountId, currentAccount], () => {
  refresh()
}, { immediate: true })

const { pause, resume } = useIntervalFn(() => {
  if (lands.value) {
    lands.value = lands.value.map((l: any) =>
      l.matureInSec > 0 ? { ...l, matureInSec: l.matureInSec - 1 } : l,
    )
  }
}, 1000)

const { pause: pauseRefresh, resume: resumeRefresh } = useIntervalFn(refresh, 60000)

onMounted(async () => {
  if (currentAccountId.value && !currentAccount.value) await accountStore.fetchAccounts()
  refresh()
  resume()
  resumeRefresh()
})
watch(currentAccount, (acc) => { if (acc && currentAccountId.value) refresh() })

onUnmounted(() => {
  pause()
  pauseRefresh()
})
</script>

<template>
  <div class="farm-panel space-y-4">
    <div class="rounded-lg bg-white shadow dark:bg-gray-800">
      <div class="flex flex-col items-center justify-between gap-4 border-b border-gray-100 p-4 sm:flex-row dark:border-gray-700">
        <h3 class="flex shrink-0 items-center gap-2 whitespace-nowrap text-[18px] font-bold leading-7">
          <div class="i-carbon-grid text-[20px]" />
          土地详情
        </h3>
        <div class="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:flex-nowrap">
          <button
            v-for="op in operations"
            :key="op.type"
            class="farm-action-btn"
            :class="op.variant"
            :disabled="operating"
            @click="handleOperate(op.type)"
          >
            <div :class="op.icon" />
            <span>{{ op.label }}</span>
          </button>
        </div>
      </div>

      <!-- Summary -->
      <div class="farm-summary flex flex-wrap gap-4 border-b border-gray-100 bg-gray-50 p-4 text-sm dark:border-gray-700 dark:bg-gray-900/50">
        <div class="flex items-center gap-1.5 rounded-full bg-orange-100 px-3 py-1 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400">
          <div class="i-carbon-clean" />
          <span class="font-medium">可收: {{ summary?.harvestable || 0 }}</span>
        </div>
        <div class="flex items-center gap-1.5 rounded-full bg-green-100 px-3 py-1 text-green-700 dark:bg-green-900/30 dark:text-green-400">
          <div class="i-carbon-sprout" />
          <span class="font-medium">生长: {{ summary?.growing || 0 }}</span>
        </div>
        <div class="flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 text-gray-700 dark:bg-gray-800 dark:text-gray-400">
          <div class="i-carbon-checkbox" />
          <span class="font-medium">空闲: {{ summary?.empty || 0 }}</span>
        </div>
        <div class="flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-red-700 dark:bg-red-900/30 dark:text-red-400">
          <div class="i-carbon-warning" />
          <span class="font-medium">枯萎: {{ summary?.dead || 0 }}</span>
        </div>
      </div>

      <!-- Grid -->
      <div class="p-4">
        <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
        <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
        <UiStatePanel v-else-if="loading || statusLoading" kind="loading" title="正在加载" description="正在读取农场土地数据" />
        <UiStatePanel v-else-if="!status?.connection?.connected" kind="error" title="账号连接已断开" description="请检查网络连接或重新启动账号" compact />
        <UiStatePanel v-else-if="!lands || lands.length === 0" kind="empty" title="暂无土地数据" description="当前账号没有返回可展示的土地信息" compact />

        <div v-else class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          <LandCard
            v-for="land in lands"
            :key="land.id"
            :land="land"
            :show-actions="true"
            @fertilize="handleLandAction('fertilize', $event)"
            @remove="handleLandAction('remove', $event)"
          />
        </div>
      </div>
    </div>

    <ConfirmModal
      :show="confirmVisible"
      :title="confirmConfig.title"
      :message="confirmConfig.message"
      @confirm="executeOperate"
      @cancel="confirmVisible = false"
    />
  </div>
</template>

<style scoped>
.farm-action-btn {
  position: relative;
  display: inline-flex;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 30px;
  padding: 4px 8px;
  color: #fff;
  border: 0;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: .2s cubic-bezier(.4, 0, .2, 1);
}
.farm-action-btn::before {
  position: absolute;
  top: 0;
  left: -100%;
  width: 100%;
  height: 100%;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, .2), transparent);
  content: '';
  transition: left .5s;
}
.farm-action-btn:hover::before { left: 100%; }
.farm-action-btn:active { transform: scale(.95); transition: transform .1s; }
.farm-action-btn:disabled { opacity: .6; cursor: not-allowed; }
.farm-action-btn div { font-size: 14px; }
.farm-action-btn--harvest { background: linear-gradient(135deg, #3b82f6, #2563eb); box-shadow: 0 4px 12px rgba(59, 130, 246, .4); }
.farm-action-btn--harvest:hover { background: linear-gradient(135deg, #60a5fa, #3b82f6); box-shadow: 0 6px 16px rgba(59, 130, 246, .5); transform: translateY(-2px); }
.farm-action-btn--farm { background: linear-gradient(135deg, #14b8a6, #0d9488); box-shadow: 0 4px 12px rgba(20, 184, 166, .4); }
.farm-action-btn--farm:hover { background: linear-gradient(135deg, #2dd4bf, #14b8a6); box-shadow: 0 6px 16px rgba(20, 184, 166, .5); transform: translateY(-2px); }
.farm-action-btn--plant { background: linear-gradient(135deg, #22c55e, #16a34a); box-shadow: 0 4px 12px rgba(34, 197, 94, .4); }
.farm-action-btn--plant:hover { background: linear-gradient(135deg, #4ade80, #22c55e); box-shadow: 0 6px 16px rgba(34, 197, 94, .5); transform: translateY(-2px); }
.farm-action-btn--chem { background: linear-gradient(135deg, #06b6d4, #0891b2); box-shadow: 0 4px 12px rgba(6, 182, 212, .4); }
.farm-action-btn--chem:hover { background: linear-gradient(135deg, #22d3ee, #06b6d4); box-shadow: 0 6px 16px rgba(6, 182, 212, .5); transform: translateY(-2px); }
.farm-action-btn--organic { background: linear-gradient(135deg, #10b981, #059669); box-shadow: 0 4px 12px rgba(16, 185, 129, .4); }
.farm-action-btn--organic:hover { background: linear-gradient(135deg, #34d399, #10b981); box-shadow: 0 6px 16px rgba(16, 185, 129, .5); transform: translateY(-2px); }
.farm-action-btn--remove { background: linear-gradient(135deg, #ef4444, #dc2626); box-shadow: 0 4px 12px rgba(239, 68, 68, .4); }
.farm-action-btn--remove:hover { background: linear-gradient(135deg, #f87171, #ef4444); box-shadow: 0 6px 16px rgba(239, 68, 68, .5); transform: translateY(-2px); }
:global(.dark) .farm-action-btn--harvest { background: linear-gradient(135deg, #60a5fa, #3b82f6); box-shadow: 0 4px 12px rgba(96, 165, 250, .3); }
:global(.dark) .farm-action-btn--farm { background: linear-gradient(135deg, #2dd4bf, #14b8a6); box-shadow: 0 4px 12px rgba(45, 212, 191, .3); }
:global(.dark) .farm-action-btn--plant { background: linear-gradient(135deg, #4ade80, #22c55e); box-shadow: 0 4px 12px rgba(74, 222, 128, .3); }
:global(.dark) .farm-action-btn--chem { background: linear-gradient(135deg, #22d3ee, #06b6d4); box-shadow: 0 4px 12px rgba(34, 211, 238, .3); }
:global(.dark) .farm-action-btn--organic { background: linear-gradient(135deg, #34d399, #10b981); box-shadow: 0 4px 12px rgba(52, 211, 153, .3); }
:global(.dark) .farm-action-btn--remove { background: linear-gradient(135deg, #f87171, #ef4444); box-shadow: 0 4px 12px rgba(248, 113, 113, .3); }

@media (max-width: 767px) {
  .farm-summary {
    display: grid;
    grid-template-columns: repeat(2, max-content);
    gap: 8px 12px;
  }
}
</style>
