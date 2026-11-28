<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ career: any | null | undefined }>()

const harvest = computed(() => Math.max(0, Number(props.career?.totalHarvest ?? props.career?.harvest ?? props.career?.total ?? 0) || 0))
const steal = computed(() => Math.max(0, Number(props.career?.totalSteal ?? props.career?.steal ?? 0) || 0))
const ratio = computed(() => {
  if (harvest.value <= 0)
    return steal.value > 0 ? '--' : '0%'
  return `${((steal.value / harvest.value) * 100).toFixed(1)}%`
})
function format(value: number) {
  return value.toLocaleString('zh-CN')
}
</script>

<template>
  <div v-if="career" class="mb-3 rounded-lg border border-amber-100 bg-amber-50/70 px-3 py-2 dark:border-amber-900/50 dark:bg-amber-950/20">
    <div class="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-amber-900 dark:text-amber-100">
      <span class="font-medium">生涯数据</span>
      <span v-if="career.level">Lv.{{ career.level }}</span>
      <span v-if="career.name">{{ career.name }}</span>
    </div>
    <div class="grid grid-cols-3 gap-2 text-center">
      <div>
        <div class="text-base font-semibold text-emerald-600 dark:text-emerald-400">{{ format(harvest) }}</div>
        <div class="text-[11px] text-gray-500">生涯收获</div>
      </div>
      <div>
        <div class="text-base font-semibold text-purple-600 dark:text-purple-400">{{ format(steal) }}</div>
        <div class="text-[11px] text-gray-500">生涯偷菜</div>
      </div>
      <div>
        <div class="text-base font-semibold text-amber-600 dark:text-amber-400">{{ ratio }}</div>
        <div class="text-[11px] text-gray-500">收偷比</div>
      </div>
    </div>
  </div>
  <div v-else class="mb-3 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-800/60">
    暂无生涯数据
  </div>
</template>
