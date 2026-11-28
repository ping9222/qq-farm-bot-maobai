<script setup lang="ts">
import { ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'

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

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ close: [] }>()

const items = ref<BulletinItem[]>([])
const selected = ref<BulletinDetail | null>(null)
const loading = ref(false)
const detailLoading = ref(false)
const error = ref('')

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

async function loadDetail(id: number) {
  if (!id) return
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

async function loadList(preferredId?: number) {
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/game/bulletins', { params: { pageSize: 6 } })
    items.value = Array.isArray(response.data?.data) ? response.data.data : []
    const selectedId = preferredId || selected.value?.id || items.value[0]?.id
    if (selectedId) await loadDetail(Number(selectedId))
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

function selectItem(item: BulletinItem) {
  if (item.id !== selected.value?.id) loadDetail(item.id)
}

function close() {
  emit('close')
}

watch(() => props.show, (show) => {
  if (show) loadList()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="show" class="game-bulletin-overlay" @click.self="close">
        <section class="game-bulletin-modal" role="dialog" aria-modal="true" aria-labelledby="game-bulletin-title">
          <header class="game-bulletin-header">
            <div class="game-bulletin-heading">
              <span class="game-bulletin-icon"><i class="i-carbon-volume-up" /></span>
              <div>
                <h2 id="game-bulletin-title">游戏公告</h2>
                <p>查看游戏内的公告与活动消息</p>
              </div>
            </div>
            <div class="game-bulletin-actions">
              <button type="button" title="刷新公告" aria-label="刷新公告" :disabled="loading" @click="loadList(selected?.id)">
                <i :class="['i-carbon-renew', { spinning: loading }]" />
              </button>
              <button type="button" title="关闭" aria-label="关闭" @click="close"><i class="i-carbon-close" /></button>
            </div>
          </header>

          <div v-if="error && !items.length" class="game-bulletin-state">
            <UiStatePanel kind="error" title="公告加载失败" :description="error" action-label="重试" compact @retry="loadList" />
          </div>
          <div v-else-if="loading && !items.length" class="game-bulletin-state">
            <UiStatePanel kind="loading" title="正在加载" description="正在读取游戏公告" compact />
          </div>
          <div v-else-if="!items.length" class="game-bulletin-state">
            <UiStatePanel kind="empty" title="暂无游戏公告" description="当前账号没有可显示的游戏公告" compact />
          </div>
          <div v-else class="game-bulletin-body">
            <aside class="game-bulletin-list" aria-label="公告列表">
              <button
                v-for="item in items"
                :key="item.id"
                type="button"
                :class="['game-bulletin-item', { active: item.id === selected?.id, unread: item.status !== 1 }]"
                @click="selectItem(item)"
              >
                <span class="game-bulletin-item-icon"><i :class="item.type === 2 ? 'i-carbon-event-schedule' : item.type === 3 ? 'i-carbon-shopping-cart' : 'i-carbon-notification'" /></span>
                <span class="game-bulletin-item-copy">
                  <strong>{{ item.title || '未命名公告' }}</strong>
                  <small>{{ typeLabel(item.type) }}<b v-if="item.status !== 1">未读</b></small>
                </span>
              </button>
            </aside>
            <article class="game-bulletin-detail">
              <UiStatePanel v-if="detailLoading" kind="loading" title="正在加载详情" description="正在读取公告内容" compact />
              <template v-else-if="selected">
                <header>
                  <span class="game-bulletin-type">{{ typeLabel(selected.type) }}</span>
                  <h3>{{ selected.title || '未命名公告' }}</h3>
                  <p v-if="selected.beginTime">{{ formatDate(selected.beginTime) }}<span v-if="selected.endTime">至 {{ formatDate(selected.endTime) }}</span></p>
                </header>
                <img v-if="selected.imageUrl" class="game-bulletin-image" :src="selected.imageUrl" alt="">
                <div class="game-bulletin-content" v-text="selected.content || '暂无正文'" />
              </template>
            </article>
          </div>

        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.game-bulletin-overlay { position: fixed; z-index: 1000; inset: 0; display: grid; place-items: center; padding: 16px; background: rgba(15, 23, 42, .46); backdrop-filter: blur(2px); }
.game-bulletin-modal { display: flex; width: min(780px, calc(100vw - 24px)); max-height: min(760px, calc(100vh - 32px)); flex-direction: column; overflow: hidden; border: 1px solid var(--c-border); border-radius: 14px; color: var(--c-text); background: var(--c-surface); box-shadow: 0 22px 70px rgba(15, 23, 42, .28); }
.game-bulletin-header { display: flex; min-height: 72px; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--c-border); }
.game-bulletin-heading { display: flex; min-width: 0; align-items: center; gap: 11px; }
.game-bulletin-icon { display: grid; width: 38px; height: 38px; flex: 0 0 38px; place-items: center; color: var(--c-accent); border-radius: 10px; background: color-mix(in srgb, var(--c-accent) 13%, var(--c-surface)); font-size: 19px; }
.game-bulletin-heading h2 { margin: 0; font-size: 18px; line-height: 1.3; }
.game-bulletin-heading p { margin: 3px 0 0; color: var(--c-text-dim); font-size: 11px; }
.game-bulletin-actions { display: flex; gap: 6px; }
.game-bulletin-actions button { display: grid; width: 32px; height: 32px; place-items: center; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface-soft); cursor: pointer; }
.game-bulletin-actions button:hover:not(:disabled) { color: var(--c-accent); border-color: var(--c-accent); }
.game-bulletin-actions button:disabled { cursor: wait; opacity: .55; }
.game-bulletin-body { display: grid; min-height: 340px; grid-template-columns: 250px minmax(0, 1fr); overflow: auto; }
.game-bulletin-list { border-right: 1px solid var(--c-border); background: var(--c-surface-soft); }
.game-bulletin-item { display: grid; width: 100%; min-height: 68px; grid-template-columns: 32px minmax(0, 1fr); align-items: center; gap: 9px; padding: 10px 12px; color: var(--c-text); border: 0; border-bottom: 1px solid color-mix(in srgb, var(--c-border) 70%, transparent); background: transparent; font: inherit; text-align: left; cursor: pointer; }
.game-bulletin-item:hover { background: color-mix(in srgb, var(--c-border) 42%, transparent); }
.game-bulletin-item.active { background: color-mix(in srgb, var(--c-accent) 12%, var(--c-surface)); }
.game-bulletin-item-icon { display: grid; width: 30px; height: 30px; place-items: center; color: var(--c-accent); border-radius: 8px; background: color-mix(in srgb, var(--c-accent) 12%, var(--c-surface)); }
.game-bulletin-item-copy { display: grid; min-width: 0; gap: 4px; }
.game-bulletin-item-copy strong { overflow: hidden; font-size: 12px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.game-bulletin-item-copy small { display: flex; gap: 7px; color: var(--c-text-dim); font-size: 10px; }
.game-bulletin-item-copy b { color: #ef4444; font-size: 10px; font-weight: 650; }
.game-bulletin-item.unread .game-bulletin-item-copy strong { font-weight: 750; }
.game-bulletin-detail { min-width: 0; padding: 22px 24px; overflow: auto; }
.game-bulletin-detail header { padding-bottom: 14px; border-bottom: 1px solid var(--c-border); }
.game-bulletin-type { display: inline-flex; padding: 3px 7px; color: var(--c-accent); border-radius: 5px; background: color-mix(in srgb, var(--c-accent) 12%, var(--c-surface)); font-size: 10px; }
.game-bulletin-detail h3 { margin: 10px 0 5px; font-size: 20px; line-height: 1.4; }
.game-bulletin-detail header p { margin: 0; color: var(--c-text-dim); font-size: 11px; }
.game-bulletin-detail header p span { margin-left: 8px; }
.game-bulletin-image { display: block; max-width: 100%; max-height: 220px; margin: 16px auto 0; border-radius: 8px; object-fit: contain; }
.game-bulletin-content { padding-top: 16px; color: var(--c-text-soft); font-size: 13px; line-height: 1.85; white-space: pre-wrap; overflow-wrap: anywhere; }
.game-bulletin-state { min-height: 260px; padding: 24px; }
.spinning { animation: game-bulletin-spin .8s linear infinite; }
@keyframes game-bulletin-spin { to { transform: rotate(360deg); } }
@media (max-width: 640px) {
  .game-bulletin-modal { max-height: calc(100vh - 20px); }
  .game-bulletin-body { grid-template-columns: 1fr; }
  .game-bulletin-list { display: flex; max-height: 150px; overflow-x: auto; overflow-y: hidden; border-right: 0; border-bottom: 1px solid var(--c-border); }
  .game-bulletin-item { min-width: 190px; border-bottom: 0; }
  .game-bulletin-detail { min-height: 250px; padding: 18px; }
}
</style>
