<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api from '@/api'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'

const accountStore = useAccountStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const careerData = ref<any>(null)
const loading = ref(false)
const error = ref('')
const imageErrors = ref<Set<number>>(new Set())
let requestId = 0

const ranchCareer = computed(() => careerData.value?.ranch || null)
const accountName = computed(() => careerData.value?.name || currentAccount.value?.nick || currentAccount.value?.name || '未知玩家')
const accountAvatar = computed(() => careerData.value?.avatar || currentAccount.value?.avatar || '')
const entries = computed(() => [...(ranchCareer.value?.entries || [])].sort((a: any, b: any) => Number(b.count) - Number(a.count)))
const podium = computed(() => {
  const top = entries.value.slice(0, 3)
  return [
    top[1] ? { entry: top[1], rank: 2 } : null,
    top[0] ? { entry: top[0], rank: 1 } : null,
    top[2] ? { entry: top[2], rank: 3 } : null,
  ].filter(Boolean) as Array<{ entry: any, rank: number }>
})
const otherEntries = computed(() => entries.value.slice(3))
const stats = computed(() => [
  { label: '累计收获', icon: 'i-carbon-crop-health', tone: 'harvest', value: ranchCareer.value?.totalHarvest },
  { label: '累计成熟', icon: 'i-carbon-growth', tone: 'mature', value: ranchCareer.value?.totalMature },
  { label: '累计偷取', icon: 'i-carbon-friendship', tone: 'steal', value: ranchCareer.value?.totalSteal },
])

function formatLargeNum(value: unknown) {
  const count = Number(value) || 0
  if (count >= 100_000_000) return `${(count / 100_000_000).toFixed(1)}亿`
  if (count >= 10_000) return `${(count / 10_000).toFixed(1)}万`
  return count.toLocaleString()
}

async function loadCareer() {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || currentAccount.value?.running !== true) {
    requestId += 1
    careerData.value = null
    error.value = ''
    loading.value = false
    return
  }

  const currentRequest = ++requestId
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/career', {
      headers: { 'x-account-id': accountId },
      timeout: 30_000,
      skipErrorToast: true,
    } as any)
    if (currentRequest !== requestId || accountId !== String(currentAccountId.value || '')) return
    if (!response.data?.ok) throw new Error(response.data?.error || '牧场生涯读取失败')
    careerData.value = response.data
  }
  catch (cause: any) {
    if (currentRequest !== requestId || accountId !== String(currentAccountId.value || '')) return
    error.value = cause?.response?.data?.error || cause?.message || '牧场生涯暂不可用'
  }
  finally {
    if (currentRequest === requestId) loading.value = false
  }
}

function onImageError(typeId: number) {
  imageErrors.value.add(typeId)
}

watch([currentAccountId, () => currentAccount.value?.running], () => void loadCareer(), { immediate: true })
</script>

<template>
  <div class="personal-panel ranch-career-panel">
    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后查看牧场生涯" />
    <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="启动当前账号后即可读取牧场生涯" />
    <UiStatePanel v-else-if="loading && !careerData" kind="loading" title="正在读取牧场生涯" description="正在查询累计数据和产物排行" />
    <UiStatePanel v-else-if="error" kind="error" title="牧场生涯读取失败" :description="error" action-label="重试" @retry="loadCareer" />
    <UiStatePanel v-else-if="careerData && !ranchCareer" kind="empty" title="暂未返回牧场生涯" description="当前账号的生涯回包没有牧场数据" action-label="重新读取" @action="loadCareer" />
    <section v-else-if="ranchCareer" class="career-shell" aria-label="牧场个人生涯">
      <header class="career-profile">
        <div class="career-avatar">
          <img v-if="accountAvatar" :src="accountAvatar" :alt="accountName" @error="(event) => (event.target as HTMLImageElement).style.display = 'none'">
          <i v-else class="i-carbon-user-avatar" />
        </div>
        <div class="career-profile-copy">
          <span class="career-account-name">{{ accountName }}</span>
          <span v-if="ranchCareer.level" class="career-level">Lv.{{ ranchCareer.level }}</span>
        </div>
        <button type="button" class="career-refresh" :disabled="loading" title="刷新牧场生涯" @click="loadCareer">
          <i :class="loading ? 'i-svg-spinners-90-ring-with-bg' : 'i-carbon-renew'" />
          <span>刷新</span>
        </button>
      </header>

      <div class="career-summary">
        <div v-for="stat in stats" :key="stat.label" class="career-stat">
          <span class="career-stat-label">{{ stat.label }}</span>
          <div class="career-stat-value">
            <i :class="['career-stat-icon', `career-stat-icon--${stat.tone}`, stat.icon]" />
            <strong>{{ formatLargeNum(stat.value) }}</strong>
          </div>
        </div>
      </div>

      <div class="career-ranking-title">
        <i class="i-carbon-chart-bar" />
        <h3>牧场产物排行</h3>
      </div>

      <div v-if="podium.length" class="career-podium">
        <article v-for="item in podium" :key="item.entry.typeId" class="career-podium-item" :class="{ champion: item.rank === 1 }">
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

      <div v-if="otherEntries.length" class="career-grid">
        <article v-for="entry in otherEntries" :key="entry.typeId" class="career-card">
          <div class="career-card-img">
            <img v-if="entry.image && !imageErrors.has(entry.typeId)" :src="entry.image" :alt="entry.name" loading="lazy" @error="onImageError(entry.typeId)">
            <span v-else>{{ entry.name.slice(0, 1) }}</span>
          </div>
          <strong>{{ formatLargeNum(entry.count) }}</strong>
          <span :title="entry.name">{{ entry.name }}</span>
        </article>
      </div>
      <div v-if="entries.length === 0" class="career-empty">暂无牧场产物记录</div>
    </section>
  </div>
</template>

<style scoped>
.ranch-career-panel { min-width:0; }
.career-shell { overflow:hidden; color:var(--c-text); border:1px solid var(--c-border); border-radius:16px; background:var(--c-surface); box-shadow:0 7px 20px rgba(15,23,42,.08); }
.career-profile { display:flex; min-width:0; align-items:center; gap:14px; padding:20px; }
.career-avatar { display:grid; width:56px; height:56px; flex:0 0 56px; place-items:center; overflow:hidden; color:#22c55e; border:2px solid var(--c-border); border-radius:50%; background:color-mix(in srgb,var(--c-surface) 82%,#22c55e 18%); box-shadow:0 3px 9px rgba(15,23,42,.14); }
.career-avatar img { width:100%; height:100%; object-fit:cover; }
.career-avatar i { width:24px; height:24px; font-size:24px; }
.career-profile-copy { display:flex; min-width:0; flex:1; align-items:center; gap:8px; }
.career-account-name,.career-level { overflow:hidden; max-width:100%; padding:3px 9px; color:#2563eb; border-radius:999px; background:rgba(59,130,246,.1); font-size:14px; font-weight:800; line-height:1.35; text-overflow:ellipsis; white-space:nowrap; }
.career-level { flex:0 0 auto; font-size:12px; font-variant-numeric:tabular-nums; }
.career-refresh { display:inline-flex; min-height:32px; flex:0 0 auto; align-items:center; justify-content:center; gap:6px; padding:6px 10px; color:#2563eb; border:1px solid #bfd5ff; border-radius:6px; background:color-mix(in srgb,#eff6ff 74%,var(--c-surface)); font:inherit; font-size:12px; font-weight:650; cursor:pointer; }
.career-refresh:disabled { opacity:.6; cursor:wait; }
.career-refresh i { width:14px; height:14px; font-size:14px; }
.career-summary { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); border-top:1px solid var(--c-border); border-bottom:1px solid var(--c-border); }
.career-stat { display:flex; min-width:0; min-height:78px; align-items:center; justify-content:center; flex-direction:column; gap:5px; padding:14px 8px; border-right:1px solid var(--c-border); text-align:center; }
.career-stat:last-child { border-right:0; }
.career-stat-label { color:var(--c-text-dim); font-size:11px; font-weight:600; }
.career-stat-value { display:flex; max-width:100%; align-items:center; gap:6px; }
.career-stat-value strong { overflow:hidden; color:var(--c-text); font-size:19px; font-weight:800; line-height:1.2; text-overflow:ellipsis; white-space:nowrap; }
.career-stat-icon { width:17px; height:17px; flex:0 0 17px; font-size:17px; }
.career-stat-icon--harvest { color:#22c55e; }
.career-stat-icon--mature { color:#10b981; }
.career-stat-icon--steal { color:#f59e0b; }
.career-ranking-title { display:flex; align-items:center; gap:8px; padding:12px 20px; border-bottom:1px solid var(--c-border); }
.career-ranking-title i { width:16px; height:16px; color:#3b82f6; font-size:16px; }
.career-ranking-title h3 { margin:0; color:var(--c-text); font-size:14px; font-weight:800; }
.career-podium { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); border-bottom:1px solid var(--c-border); }
.career-podium-item { display:flex; min-width:0; align-items:center; flex-direction:column; gap:7px; padding:16px 12px; border-right:1px solid var(--c-border); text-align:center; }
.career-podium-item:last-child { border-right:0; }
.career-podium-item.champion { padding-top:12px; }
.career-podium-image { position:relative; display:grid; width:64px; height:64px; place-items:center; border:2px solid; border-radius:12px; box-shadow:0 6px 14px rgba(15,23,42,.12); transition:transform .16s ease; }
.career-podium-item:hover .career-podium-image { transform:scale(1.04); }
.career-podium-image.rank-1 { width:72px; height:72px; color:#eab308; border-color:#fde68a; background:linear-gradient(135deg,#fde047,#f59e0b); }
.career-podium-image.rank-2 { color:#64748b; border-color:#e2e8f0; background:linear-gradient(135deg,#e5e7eb,#9ca3af); }
.career-podium-image.rank-3 { color:#ea580c; border-color:#fed7aa; background:linear-gradient(135deg,#fdba74,#f97316); }
.career-rank-badge { position:absolute; top:-7px; right:-7px; display:grid; width:22px; height:22px; place-items:center; color:#2563eb; border:2px solid var(--c-surface); border-radius:50%; background:#fff; font-size:10px; font-weight:800; box-shadow:0 2px 6px rgba(15,23,42,.12); }
.career-podium-image-inner { display:grid; width:44px; height:44px; place-items:center; overflow:hidden; border:2px solid rgba(255,255,255,.92); border-radius:9px; background:var(--c-surface); }
.rank-1 .career-podium-image-inner { width:52px; height:52px; }
.career-podium-image-inner img,.career-card-img img { width:100%; height:100%; padding:4px; object-fit:contain; }
.career-podium-image-inner span,.career-card-img span { color:#94a3b8; font-size:16px; font-weight:700; }
.career-podium-item > strong { color:var(--c-text); font-size:14px; font-weight:800; font-variant-numeric:tabular-nums; }
.career-podium-item > span { width:100%; overflow:hidden; padding:0 4px; color:var(--c-text-dim); font-size:11px; font-weight:700; text-overflow:ellipsis; white-space:nowrap; }
.career-grid { display:grid; grid-template-columns:repeat(8,minmax(0,1fr)); }
.career-card { display:flex; min-width:0; align-items:center; flex-direction:column; gap:5px; padding:10px 6px; border-right:1px solid var(--c-border); border-bottom:1px solid var(--c-border); text-align:center; }
.career-card-img { display:grid; width:42px; height:42px; place-items:center; overflow:hidden; border-radius:8px; background:color-mix(in srgb,var(--c-border) 25%,var(--c-surface)); }
.career-card > strong { color:var(--c-text); font-size:11px; font-weight:800; font-variant-numeric:tabular-nums; }
.career-card > span { width:100%; overflow:hidden; padding:0 2px; color:var(--c-text-dim); font-size:10px; font-weight:700; line-height:1.25; text-overflow:ellipsis; white-space:nowrap; }
.career-empty { padding:32px 20px; color:var(--c-text-dim); font-size:13px; text-align:center; }
@media (max-width:1180px) { .career-grid { grid-template-columns:repeat(6,minmax(0,1fr)); } }
@media (max-width:800px) { .career-grid { grid-template-columns:repeat(4,minmax(0,1fr)); } }
@media (max-width:640px) {
  .career-profile { gap:10px; padding:16px 12px; }
  .career-avatar { width:48px; height:48px; flex-basis:48px; }
  .career-account-name { font-size:12px; }
  .career-summary .career-stat { min-height:66px; padding:10px 3px; }
  .career-stat-label { font-size:10px; }
  .career-stat-value { gap:4px; }
  .career-stat-value strong { font-size:15px; }
  .career-stat-icon { width:14px; height:14px; flex-basis:14px; font-size:14px; }
  .career-ranking-title { padding:11px 14px; }
  .career-podium-item { padding:14px 6px; }
  .career-podium-item.champion { padding-top:10px; }
  .career-podium-image { width:58px; height:58px; }
  .career-podium-image.rank-1 { width:66px; height:66px; }
  .career-podium-image-inner { width:40px; height:40px; }
  .rank-1 .career-podium-image-inner { width:48px; height:48px; }
  .career-podium-item > span { padding:0; font-size:10px; }
}
@media (max-width:420px) { .career-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } }
</style>
