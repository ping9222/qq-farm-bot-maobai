<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api from '@/api'
import PageHero from '@/components/PageHero.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'

interface AccountStat {
  id: string | number
  name?: string
  nick?: string
  avatar?: string
  platform?: string
  running?: boolean
  sellGoldGained?: number
  operations?: Record<string, number>
}

const loading = ref(false)
const rows = ref<AccountStat[]>([])
const activeMetric = ref('sellGold')

const metrics = [
  { key: 'sellGold', label: '金币' },
  { key: 'harvest', label: '收获' },
  { key: 'plant', label: '种植' },
  { key: 'fertilize', label: '施肥' },
  { key: 'steal', label: '偷菜' },
  { key: 'helpTotal', label: '务农' },
  { key: 'sell', label: '出售' },
  { key: 'tongQiGift', label: '礼包' },
]

function valueOf(row: AccountStat, metric = activeMetric.value) {
  if (metric === 'sellGold')
    return Number(row.sellGoldGained || 0)
  return Number(row.operations?.[metric] || 0)
}

const sortedRows = computed(() =>
  [...rows.value].sort((a, b) => valueOf(b) - valueOf(a)),
)

const totals = computed(() => ({
  accounts: rows.value.length,
  running: rows.value.filter(row => row.running).length,
  sellGold: rows.value.reduce((sum, row) => sum + valueOf(row, 'sellGold'), 0),
  help: rows.value.reduce((sum, row) => sum + valueOf(row, 'helpTotal'), 0),
  gifts: rows.value.reduce((sum, row) => sum + valueOf(row, 'tongQiGift'), 0),
}))

function formatNumber(value: number) {
  return new Intl.NumberFormat('zh-CN').format(Number(value || 0))
}

async function loadStats() {
  loading.value = true
  try {
    const { data } = await api.get('/api/statistics/all')
    rows.value = Array.isArray(data?.data) ? data.data : []
  }
  catch {
    rows.value = []
  }
  finally {
    loading.value = false
  }
}

onMounted(loadStats)
</script>

<template>
  <div class="statistics-page ui-page">
    <PageHero title="今日统计" description="所有账号的当日操作汇总与排行" icon="i-carbon-chart-line-data">
      <BaseButton variant="secondary" size="sm" :loading="loading" @click="loadStats">
        <i class="i-carbon-renew mr-1" />刷新
      </BaseButton>
    </PageHero>

    <section class="summary-strip" aria-label="今日汇总">
      <div><span>账号</span><strong>{{ totals.accounts }}</strong></div>
      <div><span>运行中</span><strong>{{ totals.running }}</strong></div>
      <div><span>出售金币</span><strong>{{ formatNumber(totals.sellGold) }}</strong></div>
      <div><span>好友务农</span><strong>{{ formatNumber(totals.help) }}</strong></div>
      <div><span>礼包</span><strong>{{ formatNumber(totals.gifts) }}</strong></div>
    </section>

    <div class="metric-tabs" role="tablist" aria-label="统计项目">
      <button
        v-for="metric in metrics"
        :key="metric.key"
        type="button"
        :class="{ active: activeMetric === metric.key }"
        @click="activeMetric = metric.key"
      >
        {{ metric.label }}
      </button>
    </div>

    <section class="ranking-panel">
      <UiStatePanel v-if="loading" kind="loading" title="正在加载" description="正在汇总所有账号的今日统计" compact />
      <UiStatePanel v-else-if="sortedRows.length === 0" kind="empty" title="暂无今日统计" description="当前还没有可展示的账号统计数据" compact />
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>排名</th>
              <th>账号</th>
              <th>平台</th>
              <th>状态</th>
              <th class="value-column">{{ metrics.find(item => item.key === activeMetric)?.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in sortedRows" :key="row.id">
              <td><span class="rank" :class="{ top: index < 3 }">{{ index + 1 }}</span></td>
              <td>
                <div class="account-cell">
                  <img v-if="row.avatar" :src="row.avatar" alt="" class="avatar">
                  <span v-else class="avatar fallback">{{ (row.name || row.nick || '?')[0] }}</span>
                  <span><strong>{{ row.name || row.nick || `账号 ${row.id}` }}</strong><small>{{ row.nick || `#${row.id}` }}</small></span>
                </div>
              </td>
              <td>{{ row.platform === 'qq' ? 'QQ' : '微信' }}</td>
              <td><span class="status" :class="{ online: row.running }">{{ row.running ? '运行中' : '已停止' }}</span></td>
              <td class="value-column">{{ formatNumber(valueOf(row)) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
.statistics-page { display: flex; flex-direction: column; gap: 14px; }
.summary-strip { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); overflow: hidden; border: 1px solid #e4e9f1; border-radius: 8px; background: #fff; }
.summary-strip div { min-width: 0; padding: 10px 14px; }
.summary-strip div + div { border-left: 1px solid #edf1f6; }
.summary-strip span, .summary-strip strong { display: block; }
.summary-strip span { color: #8490a3; font-size: 11px; }
.summary-strip strong { overflow: hidden; margin-top: 2px; color: #182230; font-size: 18px; text-overflow: ellipsis; white-space: nowrap; }
.metric-tabs { display: flex; width: max-content; max-width: 100%; overflow-x: auto; padding: 3px; border: 1px solid #e4e9f1; border-radius: 7px; background: #f5f7fa; }
.metric-tabs button { min-width: 64px; padding: 6px 12px; border: 0; border-radius: 5px; background: transparent; color: #64748b; cursor: pointer; font-size: 12px; }
.metric-tabs button.active { background: #fff; color: #2563eb; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.1); font-weight: 700; }
.ranking-panel { overflow: hidden; border: 1px solid #e4e9f1; border-radius: 8px; background: #fff; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { padding: 9px 12px; border-bottom: 1px solid #edf1f6; text-align: left; }
th { background: #f8fafc; color: #7b8799; font-size: 11px; font-weight: 700; }
tbody tr:last-child td { border-bottom: 0; }
.value-column { text-align: right; font-weight: 700; }
.rank { display: inline-grid; width: 24px; height: 24px; place-items: center; border-radius: 5px; background: #f1f5f9; color: #64748b; font-size: 11px; font-weight: 700; }
.rank.top { background: #e8f1ff; color: #2563eb; }
.account-cell { display: flex; min-width: 180px; align-items: center; gap: 8px; }
.account-cell > span:last-child { display: flex; flex-direction: column; }
.account-cell small { color: #94a3b8; font-size: 10px; }
.avatar { width: 30px; height: 30px; flex: 0 0 auto; border-radius: 50%; object-fit: cover; }
.avatar.fallback { display: grid; place-items: center; background: #eef2f7; color: #64748b; font-weight: 700; }
.status { padding: 2px 6px; border-radius: 4px; background: #f1f5f9; color: #64748b; font-size: 11px; }
.status.online { background: #dcfce7; color: #15803d; }
.empty-state { display: grid; min-height: 180px; place-items: center; color: #94a3b8; font-size: 13px; }
@media (max-width: 720px) {
  .summary-strip { grid-template-columns: repeat(2, 1fr); }
  .summary-strip div + div { border-left: 0; border-top: 1px solid #edf1f6; }
  .summary-strip div:nth-child(even) { border-left: 1px solid #edf1f6; }
  .summary-strip strong { font-size: 16px; }
  th, td { padding: 8px; }
}
</style>
