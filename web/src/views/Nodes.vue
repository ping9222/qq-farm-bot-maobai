<script setup lang="ts">
import { ref } from 'vue'
import api from '@/api'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useVisiblePolling } from '@/composables/useVisiblePolling'

const loading = ref(false)
const nodes = ref<any[]>([])

async function loadNodes() {
  loading.value = true
  try {
    // 先上报本机数据，等待完成
    await api.post('/api/node/report')
    // 再获取所有节点数据
    const res = await api.get('/api/nodes')
    if (res.data.ok) {
      nodes.value = res.data.data || []
    }
  } catch (_) {}
  loading.value = false
}

function getStatus(n: any) {
  if (n.maxUsers <= 0) return { text: '♾ 不限', color: '#60a5fa' }
  const r = n.currentUsers / n.maxUsers
  if (r >= 0.85) return { text: '🔴 满载', color: '#ef4444' }
  if (r >= 0.5) return { text: '🟡 繁忙', color: '#f59e0b' }
  return { text: '🟢 空闲', color: '#22c55e' }
}

function pct(n: any) {
  if (n.maxUsers <= 0) return 0
  return Math.min(Math.round((n.currentUsers / n.maxUsers) * 100), 100)
}

useVisiblePolling(loadNodes, 30_000)
</script>

<template>
  <div class="nodes-page ui-page flex h-full flex-col p-4">

    <div class="mb-4 flex items-center justify-between">
      <h2 class="flex items-center gap-2 text-2xl font-bold">
        <div class="i-carbon-network-4" />
        节点状态
      </h2>
      <button
        class="flex items-center gap-1 border border-gray-200 rounded-lg bg-white px-3 py-2 text-sm text-gray-600 transition-colors dark:border-gray-600 dark:bg-gray-800 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
        :disabled="loading"
        @click="loadNodes"
      >
        <div class="i-carbon-renew text-sm" :class="{ 'animate-spin': loading }" />
        {{ loading ? '刷新中' : '刷新' }}
      </button>
    </div>

    <p class="mb-4 text-sm text-gray-500 dark:text-gray-400">
      共 <strong style="color:var(--theme-primary)">{{ nodes.length }}</strong> 个节点
    </p>

    <UiStatePanel v-if="loading && !nodes.length" kind="loading" title="正在加载" description="正在读取节点状态" />
    <UiStatePanel v-else-if="!nodes.length" kind="empty" title="暂无节点数据" description="暂时没有可展示的节点信息" icon="i-carbon-cloud" />

    <template v-else>
      <div class="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div class="rounded-xl border border-gray-200 bg-white p-3 sm:p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div class="text-xs text-gray-500 dark:text-gray-400">📡 总节点</div>
          <div class="mt-1 text-xl sm:text-2xl font-bold" style="color:var(--theme-primary)">{{ nodes.length }}</div>
        </div>
        <div class="rounded-xl border border-gray-200 bg-white p-3 sm:p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div class="text-xs text-gray-500 dark:text-gray-400">🟢 空闲</div>
          <div class="mt-1 text-xl sm:text-2xl font-bold text-green-600 dark:text-green-400">{{ nodes.filter(n => n.maxUsers <= 0 || n.currentUsers / n.maxUsers < 0.5).length }}</div>
        </div>
        <div class="rounded-xl border border-gray-200 bg-white p-3 sm:p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div class="text-xs text-gray-500 dark:text-gray-400">🟡 繁忙</div>
          <div class="mt-1 text-xl sm:text-2xl font-bold text-orange-600 dark:text-orange-400">{{ nodes.filter(n => n.maxUsers > 0 && n.currentUsers / n.maxUsers >= 0.5 && n.currentUsers / n.maxUsers < 0.85).length }}</div>
        </div>
        <div class="rounded-xl border border-gray-200 bg-white p-3 sm:p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div class="text-xs text-gray-500 dark:text-gray-400">🔴 满载</div>
          <div class="mt-1 text-xl sm:text-2xl font-bold text-red-600 dark:text-red-400">{{ nodes.filter(n => n.maxUsers > 0 && n.currentUsers / n.maxUsers >= 0.85).length }}</div>
        </div>
        <div class="rounded-xl border border-gray-200 bg-white p-3 sm:p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div class="text-xs text-gray-500 dark:text-gray-400">♾ 不限</div>
          <div class="mt-1 text-xl sm:text-2xl font-bold text-blue-600 dark:text-blue-400">{{ nodes.filter(n => n.maxUsers <= 0).length }}</div>
        </div>
      </div>

      <div class="grid gap-3 sm:gap-4" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">
        <div
          v-for="(n, idx) in nodes"
          :key="idx"
          class="rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-all duration-200 dark:border-gray-700 dark:bg-gray-800 flex flex-col"
          @mouseenter="($event.currentTarget as HTMLElement).style.borderColor = getStatus(n).color"
          @mouseleave="($event.currentTarget as HTMLElement).style.borderColor = ''"
        >
          <div class="mb-3 flex items-center justify-between">
            <div class="flex items-center gap-2">
              <span
                class="flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold"
                :style="{ background: getStatus(n).color + '18', color: getStatus(n).color }"
              >{{ n.jd || idx + 1 }}</span>
              <span class="text-sm font-bold text-gray-900 dark:text-gray-100">{{ n.name }}</span>
            </div>
            <span
              class="rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
              :style="{ background: getStatus(n).color + '15', color: getStatus(n).color }"
            >{{ getStatus(n).text }}</span>
          </div>

          <div class="mb-3 flex items-baseline gap-1.5">
            <span class="text-xs text-gray-500 dark:text-gray-400">当前</span>
            <span class="text-2xl font-bold leading-none" :style="{ color: getStatus(n).color }">{{ n.currentUsers }}</span>
            <span class="text-xs text-gray-500 dark:text-gray-400">/ {{ n.maxUsers > 0 ? n.maxUsers : '∞' }}</span>
          </div>

          <div v-if="n.maxUsers > 0" class="mb-3">
            <div class="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
              <div
                class="h-full rounded-full transition-all duration-500"
                :style="{ width: pct(n) + '%', background: getStatus(n).color }"
              />
            </div>
            <div class="mt-1 flex justify-between text-[10px] text-gray-400">
              <span>使用率</span>
              <span class="font-bold" :style="{ color: getStatus(n).color }">{{ pct(n) }}%</span>
            </div>
          </div>
          <div v-else class="mb-3 py-1 text-xs text-gray-400">容量不限</div>

          <a
            :href="n.url"
            target="_blank"
            class="mt-auto flex items-center justify-center gap-1 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 transition-all hover:bg-gray-50 active:scale-[0.98] dark:border-gray-600 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600 min-h-[40px]"
          >
            进入 {{ n.name }}
            <div class="i-carbon-arrow-right text-xs" />
          </a>
        </div>
      </div>
    </template>
  </div>
</template>
