<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const { currentAccount } = storeToRefs(accountStore)
const { status } = storeToRefs(statusStore)

interface ProtocolLane { queue?: unknown[] }

const modeLabels: Record<string, string> = { normal: '普通模式', fast: '极速务农', immersive: '沉浸式务农' }
const engine = computed(() => status.value?.v4 || { version: 4, running: false, mode: 'normal', active: null, queue: [], jobs: [], history: [], landState: {}, friendRegistry: {}, protocol: {} })
const modeLabel = computed(() => modeLabels[String(engine.value.mode || 'normal')] || String(engine.value.mode || 'normal'))
const protocolQueueCount = computed(() => Object.values((engine.value.protocol?.bus?.lanes || {}) as Record<string, ProtocolLane>).reduce((total, lane) => total + Number(lane.queue?.length || 0), 0))

function duration(ms: number) {
  const value = Math.max(0, Number(ms) || 0)
  if (value < 1000)
    return `${value}ms`
  if (value < 60000)
    return `${(value / 1000).toFixed(1)}秒`
  return `${Math.floor(value / 60000)}分${Math.floor(value % 60000 / 1000)}秒`
}

function time(value: number) {
  if (!value)
    return '-'
  return new Date(value).toLocaleTimeString('zh-CN', { hour12: false })
}

onMounted(async () => {
  const id = String(currentAccount.value?.id || '')
  if (id)
    await statusStore.fetchStatus(id)
})
</script>

<template>
  <div class="task-center ui-page space-y-4 p-4 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-semibold text-gray-900 dark:text-white">V4 任务中心</h1>
        <p class="mt-1 text-sm text-gray-500">单账号运行时 · 统一状态 · 分离协议通道</p>
      </div>
      <span class="rounded-full px-3 py-1 text-sm" :class="engine.running ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'">
        {{ engine.running ? `运行中 · ${modeLabel}` : '运行时已停止' }}
      </span>
    </div>

    <UiStatePanel v-if="!currentAccount" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="currentAccount.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看任务运行时" />

    <template v-else>

    <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <section class="rounded-xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950/30">
        <div class="text-xs text-blue-600">正在执行</div>
        <div class="mt-2 text-lg font-semibold text-gray-900 dark:text-white">{{ engine.active?.label || '空闲' }}</div>
        <div v-if="engine.active" class="mt-2 text-xs text-gray-500">优先级 {{ engine.active.priority }} · {{ duration(engine.active.runningMs) }}</div>
      </section>
      <section class="rounded-xl border bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        <div class="text-xs text-gray-500">等待队列</div>
        <div class="mt-2 text-2xl font-semibold">{{ engine.queue?.length || 0 }} / {{ protocolQueueCount }}</div>
        <div class="mt-2 text-xs text-gray-500">自动任务 / 协议请求，全部自动去重</div>
      </section>
      <section class="rounded-xl border bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        <div class="text-xs text-gray-500">好友实时快照</div>
        <div class="mt-2 text-2xl font-semibold">{{ engine.friendRegistry?.total || 0 }} 位</div>
        <div class="mt-2 text-xs text-gray-500">已映射 {{ engine.friendRegistry?.mapped || 0 }} · 版本 {{ engine.friendRegistry?.revision || 0 }}</div>
      </section>
      <section class="rounded-xl border bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        <div class="text-xs text-gray-500">土地状态仓库</div>
        <div class="mt-2 text-2xl font-semibold">{{ engine.landState?.count || 0 }} 块</div>
        <div class="mt-2 text-xs text-gray-500">版本 {{ engine.landState?.revision || 0 }} · 按推送增量更新</div>
      </section>
    </div>

    <section class="overflow-hidden rounded-xl border bg-white dark:border-gray-700 dark:bg-gray-800">
      <div class="border-b px-4 py-3 font-medium dark:border-gray-700">任务计划</div>
      <div class="overflow-x-auto">
        <table class="w-full text-left text-sm">
          <thead class="bg-gray-50 text-xs text-gray-500 dark:bg-gray-900/40"><tr><th class="px-4 py-3">任务</th><th class="px-4 py-3">优先级</th><th class="px-4 py-3">下次执行</th><th class="px-4 py-3">上次耗时</th><th class="px-4 py-3">结果</th></tr></thead>
          <tbody>
            <tr v-for="job in engine.jobs" :key="job.key" class="border-t dark:border-gray-700">
              <td class="px-4 py-3 font-medium">
                {{ job.label }}
                <span v-if="!job.enabled" class="ml-2 rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-400">未开启</span>
              </td>
              <td class="px-4 py-3">{{ job.priority }}</td>
              <td class="px-4 py-3">{{ !job.enabled ? '-' : job.showSchedule ? duration(job.remainMs) : '后台维护' }}</td>
              <td class="px-4 py-3">{{ job.enabled && job.showSchedule && job.lastAt ? duration(job.lastDurationMs) : '-' }}</td>
              <td class="px-4 py-3" :class="job.enabled ? '' : 'text-gray-400'">{{ !job.enabled ? '未启用' : job.showSchedule ? job.lastResult : '已启用' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="rounded-xl border bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
      <div class="mb-3 font-medium">最近执行记录</div>
      <div v-if="!engine.history?.length" class="py-6 text-center text-sm text-gray-400">暂无记录</div>
      <div v-for="item in engine.history" :key="`${item.key}-${item.startedAt}`" class="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm first:border-0 dark:border-gray-700">
        <span class="font-medium">{{ item.label }}</span><span class="text-gray-500">{{ time(item.startedAt) }} · {{ duration(item.durationMs) }} · {{ item.reason }}</span><span :class="item.result === 'ok' ? 'text-green-600' : 'text-red-500'">{{ item.result }}</span>
      </div>
    </section>
    </template>
  </div>
</template>
