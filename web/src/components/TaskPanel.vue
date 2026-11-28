<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, watch } from 'vue'
import DailyOverview from '@/components/DailyOverview.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'

const statusStore = useStatusStore()
const accountStore = useAccountStore()
const { status, dailyGifts } = storeToRefs(statusStore)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)

const growth = computed(() => dailyGifts.value?.growth || null)

async function refresh() {
  if (!currentAccountId.value || !currentAccount.value) return
  await statusStore.fetchStatus(currentAccountId.value)
  statusStore.fetchDailyGifts(currentAccountId.value)
}

onMounted(async () => {
  if (currentAccountId.value && !currentAccount.value) await accountStore.fetchAccounts()
  refresh()
})
watch([currentAccountId, currentAccount], () => { refresh() })
watch(() => status.value?.connection?.connected, (c) => { if (c) refresh() })

function formatTaskProgress(task: any) {
  if (!task)
    return '未开始'
  const rawCurrent = task.progress ?? task.current
  const rawTarget = task.totalProgress ?? task.target

  const current = Number.isFinite(rawCurrent)
    ? rawCurrent
    : (rawCurrent ? Number(rawCurrent) || 0 : 0)

  const target = Number.isFinite(rawTarget)
    ? rawTarget
    : (rawTarget ? Number(rawTarget) || 0 : 0)

  if (!current && !target)
    return '未开始'

  if (target && current >= target)
    return '已完成'

  return `进度：${current}/${target}`
}
</script>

<template>
  <div class="task-panel space-y-6">
    <header class="task-panel-heading">
      <span class="task-panel-icon"><i class="i-carbon-task" /></span>
      <div>
        <p>每日进度</p>
        <h2>我的任务</h2>
        <small>查看每日奖励和成长任务完成情况</small>
      </div>
    </header>
    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
    <template v-else>
    <!-- Daily Overview (Daily Gifts & Tasks) -->
    <DailyOverview :daily-gifts="dailyGifts" />

    <!-- Growth Task -->
    <div class="flex flex-col rounded-lg bg-white p-4 shadow dark:bg-gray-800">
      <div class="mb-3 flex items-center justify-between">
        <h3 class="flex items-center gap-2 font-medium">
          <div class="i-carbon-growth text-green-500" />
          <span>成长任务</span>
        </h3>
        <span
          v-if="growth"
          class="rounded px-2 py-0.5 text-xs font-bold"
          :class="growth.doneToday
            ? 'text-green-600 bg-green-50 dark:text-green-400 dark:bg-green-900/20'
            : 'text-blue-600 bg-blue-50 dark:text-blue-400 dark:bg-blue-900/20'"
        >
          {{ growth.doneToday ? '今日已完成' : `${growth.completedCount}/${growth.totalCount}` }}
        </span>
      </div>

      <UiStatePanel v-if="!status?.connection?.connected" kind="error" title="账号连接已断开" description="请检查网络连接或重新启动账号" compact />
      <div
        v-else-if="growth && growth.tasks && growth.tasks.length"
        class="space-y-2"
      >
        <div
          v-for="(task, idx) in growth.tasks"
          :key="idx"
          class="flex items-center justify-between text-sm"
        >
          <span class="text-gray-600 dark:text-gray-400">{{ task.desc || task.name }}</span>
          <span class="text-xs text-gray-500">{{ formatTaskProgress(task) }}</span>
        </div>
      </div>
      <div v-else class="text-center text-sm text-gray-400">
        暂无任务详情
      </div>
    </div>
    </template>
  </div>
</template>

<style scoped>
.task-panel-heading { display: flex; align-items: center; gap: 12px; padding: 14px 16px; border: 1px solid #e4ebf5; border-radius: 14px; background: #f8fbff; }
.task-panel-icon { display: grid; width: 38px; height: 38px; place-items: center; color: #fff; border-radius: 11px; background: #3b82f6; font-size: 19px; }
.task-panel-heading p, .task-panel-heading h2, .task-panel-heading small { margin: 0; }
.task-panel-heading p { color: #6393e5; font-size: 11px; font-weight: 700; }
.task-panel-heading h2 { margin-top: 1px; color: #182230; font-size: 18px; font-weight: 700; }
.task-panel-heading small { display: block; margin-top: 2px; color: #8793a6; font-size: 11px; }
</style>
