<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import api, { getApiErrorMessage } from '@/api'
import PageHero from '@/components/PageHero.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'

interface BulletinItem {
  id: number
  title: string
  status: number
  type: number
}

interface BulletinDetail extends BulletinItem {
  content: string
  beginTime: string
  endTime: string
  imageUrl: string
}

const accountStore = useAccountStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const items = ref<BulletinItem[]>([])
const selected = ref<BulletinDetail | null>(null)
const loading = ref(false)
const detailLoading = ref(false)
const error = ref('')

const selectedId = computed(() => Number(selected.value?.id || 0))

function typeLabel(type: number) {
  if (type === 2) return '活动'
  if (type === 3) return '商城'
  return '公告'
}

function formatDate(value: string) {
  const text = String(value || '').trim()
  if (!text) return ''
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? text : date.toLocaleString('zh-CN', { hour12: false })
}

async function loadList(preferredId?: number) {
  if (!currentAccountId.value) return
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/game/bulletins', { params: { pageSize: 6 } })
    items.value = Array.isArray(response.data?.data) ? response.data.data : []
    const id = preferredId || selectedId.value || items.value[0]?.id
    if (id) await loadDetail(Number(id))
    else selected.value = null
  }
  catch (err) {
    error.value = getApiErrorMessage(err, '游戏公告加载失败')
    items.value = []
    selected.value = null
  }
  finally {
    loading.value = false
  }
}

async function loadDetail(id: number) {
  if (!id || !currentAccountId.value) return
  detailLoading.value = true
  try {
    const response = await api.get(`/api/game/bulletins/${id}`)
    const detail = response.data?.data
    if (detail) selected.value = { ...items.value.find(item => item.id === id), ...detail }
  }
  catch (err) {
    error.value = getApiErrorMessage(err, '公告详情加载失败')
  }
  finally {
    detailLoading.value = false
  }
}

function selectItem(item: BulletinItem) {
  if (item.id !== selectedId.value) loadDetail(item.id)
}

watch(currentAccountId, () => loadList())
onMounted(() => loadList())
</script>

<template>
  <div class="bulletin-page ui-page">
    <PageHero title="游戏公告" description="游戏公告与活动消息" icon="i-carbon-volume-up" />
    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
    <div v-else class="bulletin-shell">
      <aside class="bulletin-list" aria-label="游戏公告列表">
        <header class="bulletin-list-header">
          <div><strong>游戏公告</strong><small>{{ items.length }} 条消息</small></div>
          <button type="button" title="刷新公告" :disabled="loading" @click="loadList(selectedId)"><i :class="['i-carbon-renew', { spinning: loading }]" /></button>
        </header>
        <UiStatePanel v-if="loading && items.length === 0" kind="loading" title="正在加载" description="正在读取游戏公告" compact />
        <UiStatePanel v-else-if="error && items.length === 0" kind="error" title="公告加载失败" :description="error" action-label="重试" compact @retry="loadList" />
        <button v-for="item in items" :key="item.id" type="button" :class="['bulletin-item', { active: item.id === selectedId, unread: item.status !== 1 }]" @click="selectItem(item)">
          <span class="bulletin-item-icon"><i :class="item.type === 2 ? 'i-carbon-event-schedule' : item.type === 3 ? 'i-carbon-shopping-cart' : 'i-carbon-notification'" /></span>
          <span class="bulletin-item-copy"><strong>{{ item.title || '未命名公告' }}</strong><small>{{ typeLabel(item.type) }}<b v-if="item.status !== 1">未读</b></small></span>
        </button>
        <p v-if="!loading && !items.length && !error" class="bulletin-empty">暂无游戏公告</p>
      </aside>

      <article class="bulletin-detail">
        <UiStatePanel v-if="detailLoading" kind="loading" title="正在加载详情" description="正在读取公告内容" />
        <template v-else-if="selected">
          <header class="bulletin-detail-header"><span class="bulletin-type">{{ typeLabel(selected.type) }}</span><h2>{{ selected.title }}</h2><p v-if="selected.beginTime">{{ formatDate(selected.beginTime) }}<span v-if="selected.endTime">至 {{ formatDate(selected.endTime) }}</span></p></header>
          <img v-if="selected.imageUrl" class="bulletin-image" :src="selected.imageUrl" alt="">
          <div class="bulletin-content" v-text="selected.content || '暂无正文'" />
        </template>
        <UiStatePanel v-else kind="empty" title="选择一条公告" description="公告详情会显示在这里" />
      </article>
    </div>
  </div>
</template>

<style scoped>
.bulletin-page { min-height: 100%; }
.bulletin-shell { display: grid; min-width: 0; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; }
.bulletin-list, .bulletin-detail { min-width: 0; border: 1px solid var(--c-border); border-radius: 10px; background: var(--c-surface); }
.bulletin-list { overflow: hidden; }
.bulletin-list-header { display: flex; min-height: 58px; align-items: center; justify-content: space-between; padding: 12px 14px; border-bottom: 1px solid var(--c-border); }
.bulletin-list-header div { display: grid; gap: 3px; }
.bulletin-list-header strong { color: var(--c-text); font-size: 14px; }
.bulletin-list-header small { color: var(--c-text-dim); font-size: 11px; }
.bulletin-list-header button { display: grid; width: 30px; height: 30px; place-items: center; color: var(--c-text-dim); border: 0; border-radius: 7px; background: var(--c-surface-soft); cursor: pointer; }
.bulletin-list-header button:hover { color: var(--c-accent); }
.bulletin-item { display: grid; width: 100%; min-height: 68px; grid-template-columns: 34px minmax(0, 1fr); align-items: center; gap: 9px; padding: 10px 13px; color: var(--c-text); border: 0; border-bottom: 1px solid color-mix(in srgb, var(--c-border) 65%, transparent); background: transparent; font: inherit; text-align: left; cursor: pointer; }
.bulletin-item:hover { background: var(--c-surface-soft); }
.bulletin-item.active { background: color-mix(in srgb, var(--c-accent) 10%, var(--c-surface)); }
.bulletin-item-icon { display: grid; width: 32px; height: 32px; place-items: center; color: var(--c-accent); border-radius: 8px; background: color-mix(in srgb, var(--c-accent) 12%, var(--c-surface)); }
.bulletin-item-copy { display: grid; min-width: 0; gap: 4px; }
.bulletin-item-copy strong { overflow: hidden; text-overflow: ellipsis; font-size: 13px; font-weight: 650; white-space: nowrap; }
.bulletin-item-copy small { display: flex; align-items: center; gap: 7px; color: var(--c-text-dim); font-size: 11px; }
.bulletin-item-copy b { color: #ef4444; font-size: 10px; font-weight: 650; }
.bulletin-item.unread .bulletin-item-copy strong { font-weight: 750; }
.bulletin-empty { padding: 28px 14px; color: var(--c-text-dim); font-size: 12px; text-align: center; }
.bulletin-detail { min-height: 440px; padding: 24px 28px; }
.bulletin-detail-header { padding-bottom: 18px; border-bottom: 1px solid var(--c-border); }
.bulletin-type { display: inline-flex; padding: 3px 7px; color: var(--c-accent); border-radius: 5px; background: color-mix(in srgb, var(--c-accent) 12%, var(--c-surface)); font-size: 11px; }
.bulletin-detail h2 { margin: 12px 0 6px; color: var(--c-text); font-size: 22px; line-height: 1.35; }
.bulletin-detail-header p { margin: 0; color: var(--c-text-dim); font-size: 12px; }
.bulletin-detail-header p span { margin-left: 8px; }
.bulletin-image { display: block; max-width: 100%; max-height: 260px; margin: 20px auto 0; border-radius: 8px; object-fit: contain; }
.bulletin-content { padding-top: 20px; color: var(--c-text-soft); font-size: 14px; line-height: 1.9; white-space: pre-wrap; overflow-wrap: anywhere; }
.spinning { animation: bulletin-spin .8s linear infinite; }
@keyframes bulletin-spin { to { transform: rotate(360deg); } }
@media (max-width: 900px) { .bulletin-shell { grid-template-columns: 1fr; } .bulletin-list { max-height: 310px; overflow: auto; } .bulletin-detail { min-height: 320px; padding: 20px; } }
</style>
