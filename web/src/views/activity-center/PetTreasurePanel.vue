<script setup lang="ts">
import type { PetItem, PetTreasure } from '@/stores/pet-diary'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { usePetDiaryStore } from '@/stores/pet-diary'

const props = defineProps<{ now: number }>()
const diary = usePetDiaryStore()
const { activity: pet, pending, error, notice, stale, plunderRecords } = storeToRefs(diary)
const dialog = ref<HTMLDialogElement | null>(null)
const opened = ref(false)
const view = ref<'home' | 'queue' | 'logs' | 'charms' | 'choose' | 'rules'>('home')
const art = (name: string) => `/activity-assets/pet-diary/${name}.png`
const busy = computed(() => !!pending.value || stale.value || !pet.value?.active)
const titles = { home: '宝藏护送', queue: '宝藏详情', logs: '护送日志', charms: '锦囊总览', choose: '选择锦囊', rules: '宝藏护送玩法说明' }
const subtitles = {
  home: '查看自己的宝藏、护送状态和可领取奖励',
  queue: '查看每份宝藏的状态、时间、数量和关联锦囊',
  logs: '查看好友挑战结果、宝藏损益及双方锦囊',
  charms: '配置好友夺宝和宝藏护送使用的锦囊',
  choose: '选择一个新锦囊，或保留当前锦囊',
  rules: '了解宝藏护送、好友夺宝和锦囊规则',
}
const ready = (t: PetTreasure) => t.status === 3 || (t.status === 2 && t.endTime > 0 && t.endTime <= props.now)
const treasures = computed(() => [...(pet.value?.treasures || [])].sort((a, b) => a.createdTime - b.createdTime))
const waiting = computed(() => treasures.value.filter(t => t.status === 1))
const underway = computed(() => treasures.value.filter(t => t.status === 2 && !ready(t)))
const completed = computed(() => treasures.value.filter(ready))
const current = computed(() => underway.value[0])
const featuredTreasure = computed(() => current.value || completed.value[0] || waiting.value[0])
const equippedCharm = computed(() => pet.value?.charms.equipped[0])
const charmChoices = computed(() => pet.value?.charms.pool.filter(c => !pet.value?.charms.equipped.some(e => e.id === c.id)) || [])
const refreshLabel = computed(() => {
  const charms = pet.value?.charms
  if (pending.value === 'refreshCharm')
    return '刷新中…'
  if (charms?.canChoose && charms.equipped.length)
    return '替换锦囊'
  if (charms?.freeRefreshRemaining)
    return `免费刷新 ${charms.freeRefreshRemaining}/${charms.freeRefreshLimit}`
  return charms?.paidRefreshRemaining ? `${charms.refreshCost.count} 点券刷新` : '今日刷新已用完'
})
const refreshDisabled = computed(() => busy.value || !(pet.value?.charms.canRefresh || pet.value?.charms.canChoose))
const refreshHint = computed(() => {
  const charms = pet.value?.charms
  if (!charms || charms.canChoose || charms.freeRefreshRemaining || !charms.paidRefreshRemaining)
    return ''
  if (charms.refreshBalance === null)
    return '点券余额暂未读取，请刷新状态'
  return `点券余额 ${charms.refreshBalance} · 今日还可刷新 ${charms.paidRefreshRemaining} 次${!charms.canRefresh ? ' · 点券不足' : ''}`
})
const allCharms = computed(() => {
  const equipped = new Set(pet.value?.charms.equipped.map(charm => charm.id))
  return [...(pet.value?.charms.all || [])].sort((a, b) => Number(equipped.has(b.id)) - Number(equipped.has(a.id)))
})
const rewardItems = computed(() => {
  const grouped = new Map<string, PetItem>()
  for (const { item } of completed.value) {
    const old = grouped.get(item.id)
    grouped.set(item.id, { ...item, count: (BigInt(old?.count || '0') + BigInt(item.count)).toString() })
  }
  return [...grouped.values()]
})
const progress = computed(() => {
  const t = current.value
  return t && t.endTime > t.startTime ? Math.max(0, Math.min(100, (props.now - t.startTime) / (t.endTime - t.startTime) * 100)) : 0
})
function countdown(end: number) {
  const seconds = Math.max(0, Math.ceil((end - props.now) / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}
function status(t: PetTreasure) {
  const names: Record<number, string> = { 1: '待护送', 2: '护送中', 4: '已领取' }
  return ready(t) ? '待领取' : (names[t.status] || '待刷新')
}
function challengeCount(t: PetTreasure) {
  return `${t.plunderCount} / ${t.maxPlunderCount === 0 ? '不限' : t.maxPlunderCount}`
}
function difference(t: PetTreasure) {
  const change = BigInt(t.item.count) - BigInt(t.originalCount)
  return change > 0n ? `+${change}` : String(change)
}
function contested(t: PetTreasure) {
  const count = BigInt(t.item.count) - BigInt(t.protectedCount)
  return String(count > 0n ? count : 0n)
}
function charmNames(ids: number[] = []) {
  return ids.map(id => pet.value?.charms.all.find(c => c.id === id)?.name || `锦囊 ${id}`).join('、') || '无'
}
function items(values: PetItem[] = []) {
  return values.map(i => `${i.name} ×${i.count}`).join('、') || '无'
}
function date(time: number) {
  return time ? new Date(time).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '尚未开始'
}
function open(section: 'home' | 'charms' = 'home') {
  diary.clearNotice()
  view.value = section
  dialog.value?.showModal()
  opened.value = true
}
function closed() {
  opened.value = false
  diary.clearNotice()
}
function showLogs() {
  view.value = 'logs'
  void diary.readExtra('plunder')
}
async function refreshCharms() {
  if (refreshDisabled.value || !pet.value)
    return
  if (pet.value.charms.canChoose) {
    view.value = 'choose'
    return
  }
  const owner = diary.accountId
  const charms = pet.value.charms
  await diary.operate('refreshCharm', { payment: charms.freeRefreshRemaining > 0 ? 'free' : 'tickets', expectedPaidRefreshCount: charms.paidRefreshCount })
  if (owner === diary.accountId && !error.value)
    view.value = 'choose'
}
async function chooseCharm(charmId: number) {
  const owner = diary.accountId
  await diary.operate('equipCharm', { charmId })
  if (owner === diary.accountId && !error.value)
    view.value = 'home'
}
watch(() => diary.accountId, () => dialog.value?.close())
watch(view, () => dialog.value?.querySelector('.escort-body')?.scrollTo(0, 0), { flush: 'post' })
onBeforeUnmount(() => dialog.value?.close())
defineExpose({ open })
</script>

<template>
  <dialog ref="dialog" class="pet-escort" aria-label="宝藏护送" @close="closed">
    <template v-if="pet">
      <header class="escort-header">
        <button v-if="view !== 'home'" class="escort-round escort-back" aria-label="返回护送" @click="view = 'home'">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 5-7 7 7 7M3 12h18" /></svg>
        </button>
        <div class="escort-heading">
          <span class="escort-heading-icon"><img :src="art(view === 'charms' || view === 'choose' ? 'img_s3Treasure_detail' : view === 'logs' ? 'img_s3Treasure_btn1' : 'img_s3Treasure_wait')" alt=""></span>
          <div><h2>{{ titles[view] }}</h2><p>{{ subtitles[view] }}</p></div>
        </div>
        <button class="escort-round escort-close" aria-label="关闭宝藏护送" @click="dialog?.close()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
        </button>
      </header>
      <div class="escort-body">
        <p v-if="error" class="escort-feedback escort-error" role="alert">
          {{ error }}
        </p>
        <p v-if="notice" class="escort-feedback" role="status">
          {{ notice }}
        </p>
        <nav v-if="view !== 'home' && view !== 'choose'" class="escort-tools" aria-label="护送功能">
          <button :aria-current="view === 'queue' ? 'page' : undefined" @click="view = 'queue'">
            <img :src="art('img_s3Treasure_wait')" alt="">待护送 {{ waiting.length }}
          </button>
          <button :aria-current="view === 'logs' ? 'page' : undefined" @click="showLogs">
            <img :src="art('img_s3Treasure_btn1')" alt="">日志
          </button>
          <button :aria-current="view === 'charms' ? 'page' : undefined" @click="view = 'charms'">
            <img :src="art('img_s3Treasure_detail')" alt="">锦囊总览
          </button>
        </nav>
        <template v-if="view === 'home'">
          <div class="escort-home">
            <section class="escort-scene" aria-label="当前护送">
              <div class="escort-time">
                <div class="escort-status-line"><h3>{{ current ? '护送进行中' : completed.length ? '护送完成' : '当前空闲' }}</h3><span v-if="current">剩余 {{ countdown(current.endTime) }}</span></div>
                <div v-if="current" class="escort-progress">
                  <progress :value="progress" max="100" aria-label="护送进度" />
                </div>
                <p v-else>
                  {{ completed.length ? '宝藏已安全抵达，记得领取奖励' : '与成年比熊互动，获得待护送宝藏' }}
                </p>
              </div>
            </section>
            <div class="escort-counts escort-counts--home">
              <span><b>{{ waiting.length }}</b>待护送</span><span><b>{{ underway.length }}</b>护送中</span><span><b>{{ completed.length }}</b>待领取</span>
            </div>
            <section v-if="featuredTreasure" class="escort-value-card">
              <span class="escort-value-icon"><img :src="featuredTreasure.item.image || art('img_s3Treasure_box')" :alt="featuredTreasure.item.name"></span>
              <div><strong>本次宝藏价值 {{ Number(featuredTreasure.item.count).toLocaleString() }}</strong><small>当前锦囊：{{ equippedCharm?.name || '尚未选择' }}<template v-if="equippedCharm?.shortDescription"> · {{ equippedCharm.shortDescription }}</template></small></div>
              <span class="escort-state-pill">{{ status(featuredTreasure) }}</span>
            </section>
            <section v-else class="escort-value-card escort-value-card--empty">
              <span class="escort-value-icon"><img :src="art('img_s3Treasure_box')" alt=""></span><div><strong>暂无宝藏</strong><small>与成年比熊互动后会获得待护送宝藏</small></div>
            </section>
            <div v-if="rewardItems.length" class="escort-reward-items escort-reward-items--home"><span v-for="item in rewardItems" :key="item.id"><img :src="item.image" alt="">{{ item.name }} ×{{ item.count }}</span></div>
            <div class="escort-home-actions">
              <button class="escort-button escort-primary" :disabled="busy || !completed.length" @click="diary.operate('openTreasure')">{{ pending === 'openTreasure' ? '领取中…' : '领取奖励' }}</button>
              <button class="escort-button" @click="view = 'queue'">宝藏详情</button>
              <button class="escort-button" @click="showLogs">互动记录</button>
              <button class="escort-button" @click="view = 'rules'">玩法说明</button>
            </div>
            <button v-if="Number(pet.compensationCount) > 0" class="escort-button escort-compensation" :disabled="busy" @click="diary.operate('compensation')">领取被夺补偿（{{ pet.compensationCount }}）</button>
          </div>
        </template>
        <section v-else-if="view === 'queue'" class="escort-list">
          <div class="escort-counts">
            <span>待护送 <b>{{ waiting.length }}</b></span><span>护送中 <b>{{ underway.length }}</b></span><span>待领取 <b>{{ completed.length }}</b></span>
          </div>
          <p>待护送宝藏将自动开始护送，无需手动激活。</p>
          <p v-if="!treasures.length" class="escort-empty">
            暂无宝藏，与成年比熊互动后再来看看吧
          </p>
          <article v-for="treasure in treasures" :key="treasure.id" class="escort-treasure-card">
            <header><strong><img :src="art('img_s3Treasure_box')" alt="">宝藏价值 {{ treasure.item.count }} {{ treasure.item.name }}</strong><span>{{ status(treasure) }}</span></header>
            <dl>
              <div><dt>初始价值</dt><dd>{{ treasure.originalCount }}</dd></div>
              <div><dt>价值变动</dt><dd>{{ difference(treasure) }}</dd></div>
              <div><dt>保底资金</dt><dd>{{ treasure.protectedCount }}</dd></div>
              <div><dt>博弈资金</dt><dd>{{ contested(treasure) }}</dd></div>
              <div><dt>博弈上限</dt><dd>{{ treasure.maxCount }}</dd></div>
              <div><dt>已被挑战</dt><dd>{{ challengeCount(treasure) }}</dd></div>
            </dl>
            <p v-if="treasure.status === 2 && !ready(treasure)">
              剩余时间 {{ countdown(treasure.endTime) }}
            </p>
            <p v-else-if="treasure.status === 1">
              排队等待护送
            </p>
            <small>获得 {{ date(treasure.createdTime) }} · 开始 {{ date(treasure.startTime) }}</small>
            <p v-if="treasure.sourceCharmIds.length">
              关联锦囊：{{ charmNames(treasure.sourceCharmIds) }}
            </p>
          </article>
        </section>
        <section v-else-if="view === 'logs'" class="escort-list">
          <div class="escort-list-heading">
            <p>查看好友挑战、宝藏损益及双方锦囊。</p><button class="escort-button" :disabled="!!pending" @click="diary.readExtra('plunder')">
              刷新日志
            </button>
          </div>
          <p v-if="plunderRecords === null" class="escort-empty">
            {{ pending === 'plunder' ? '正在读取护送日志…' : '日志暂未载入，请刷新重试' }}
          </p>
          <p v-else-if="!plunderRecords.length" class="escort-empty">
            暂无被挑战记录
          </p>
          <article v-for="(entry, index) in plunderRecords || []" :key="`${entry.time}-${index}`" class="escort-log-card">
            <header><strong>{{ entry.name || '好友' }} <small v-if="entry.level">Lv.{{ entry.level }}</small></strong><time>{{ date(entry.time) }}</time></header>
            <p>{{ entry.fake ? '触发假宝藏' : entry.won ? '对方夺宝成功' : '对方夺宝失败' }}<span v-if="entry.challenge?.id !== '0'"> · {{ entry.challenge?.name }}</span></p>
            <div class="escort-log-change">
              <span>宝藏减少：{{ items(entry.lost) }}</span><span>宝藏增加：{{ items(entry.injected) }}</span>
            </div>
            <details><summary>挑战详情</summary><p>对方锦囊：{{ charmNames(entry.attackerCharms) }}</p><p>我的锦囊：{{ charmNames(entry.defenderCharms) }}</p><small>对应宝藏：{{ entry.treasureId || '未提供' }}</small></details>
          </article>
        </section>
        <section v-else-if="view === 'choose'" class="escort-list escort-choices">
          <template v-if="pet.charms.canChoose">
            <article v-for="charm in pet.charms.equipped" :key="charm.id" class="escort-charm-row escort-charm-option escort-charm-choice">
              <span class="escort-current-ribbon">当前</span>
              <img :src="charm.image" alt=""><div><strong>{{ charm.name }}</strong><p>{{ charm.description }}</p><small v-if="charm.useLimit >= 0">剩余生效 {{ charm.remaining[0] ?? 0 }} / {{ charm.useLimit }} 次</small></div>
              <button class="escort-button" :disabled="busy" @click="chooseCharm(charm.id)">
                保留
              </button>
            </article>
            <article v-for="charm in charmChoices" :key="charm.id" class="escort-charm-row escort-charm-option escort-charm-choice">
              <img :src="charm.image" alt=""><div><strong>{{ charm.name }}</strong><p>{{ charm.description }}</p></div>
              <button class="escort-button" :disabled="busy" @click="chooseCharm(charm.id)">
                {{ pet.charms.equipped.length ? '替换' : '选择' }}
              </button>
            </article>
            <p class="escort-note">
              可选择一个新锦囊，或保留当前锦囊及其剩余效果。关闭后可继续选择，无需再次刷新。
            </p>
          </template>
          <p v-else class="escort-empty">
            本轮选择已完成，返回护送查看当前锦囊。
          </p>
        </section>
        <section v-else-if="view === 'charms'" class="escort-list escort-charms-overview">
          <article v-if="equippedCharm" class="escort-current-feature">
            <img :src="equippedCharm.image" :alt="equippedCharm.name"><div><small>当前锦囊</small><strong>{{ equippedCharm.name }}</strong><p>{{ equippedCharm.shortDescription }}</p></div><span v-if="equippedCharm.useLimit >= 0">剩余生效 {{ equippedCharm.remaining[0] ?? 0 }} / {{ equippedCharm.useLimit }} 次</span>
          </article>
          <article v-else class="escort-current-feature escort-current-feature--empty"><span class="escort-current-empty-icon"><img :src="art('img_s3Treasure_detail')" alt=""></span><div><small>当前锦囊</small><strong>今日尚未选择锦囊</strong><p>刷新候选锦囊后可选择一个使用</p></div></article>
          <div class="escort-section-heading"><h3>今日候选锦囊</h3><span>每日刷新</span></div>
          <div v-if="pet.charms.pool.length" class="escort-charm-grid escort-charm-grid--candidates">
            <article v-for="charm in pet.charms.pool" :key="charm.id" class="escort-charm-tile" :class="{ 'is-equipped': pet.charms.equipped.some(c => c.id === charm.id) }"><img :src="charm.image" :alt="charm.name"><div><strong>{{ charm.name }}</strong><p>{{ charm.shortDescription }}</p><small v-if="charm.useLimit >= 0">最多生效 {{ charm.useLimit }} 次</small></div></article>
          </div>
          <p v-else class="escort-empty">当前没有待选锦囊，请使用下方刷新按钮。</p>
          <div class="escort-section-heading"><h3>全部锦囊</h3><span>{{ pet.charms.all.length }} 种</span></div>
          <div class="escort-charm-grid">
            <article v-for="charm in allCharms" :key="charm.id" class="escort-charm-tile" :class="{ 'is-equipped': pet.charms.equipped.some(c => c.id === charm.id) }"><img :src="charm.image" :alt="charm.name"><div><strong>{{ charm.name }}</strong><span v-if="pet.charms.equipped.some(c => c.id === charm.id)" class="escort-equipped">当前</span><p>{{ charm.shortDescription }}</p></div></article>
          </div>
          <div class="escort-refresh-stats"><span>免费刷新 <b>{{ pet.charms.freeRefreshRemaining }}/{{ pet.charms.freeRefreshLimit }}</b></span><span>点券刷新 <b>{{ pet.charms.paidRefreshRemaining }}/{{ pet.charms.paidRefreshLimit }}</b></span></div>
          <p v-if="refreshHint" class="escort-note">
            {{ refreshHint }}
          </p>
          <p class="escort-note">
            {{ pet.charms.refreshNote }}
          </p>
          <div class="escort-charm-overview-actions"><button class="escort-button" @click="view = 'home'">保留当前</button><button class="escort-button escort-primary" :disabled="refreshDisabled" @click="refreshCharms">{{ refreshLabel }}</button></div>
        </section>
        <section v-else class="escort-rules">
          <p v-for="(line, index) in pet.treasureRules" :key="index" :class="{ 'escort-rule-heading': /^[一二三四五六七八九十]+、/.test(line) }">
            {{ line }}
          </p>
        </section>
        <footer v-if="view !== 'home'" class="escort-footer">
          <button class="escort-text" @click="view = view === 'rules' ? 'home' : 'rules'">
            {{ view === 'rules' ? '返回护送' : '玩法说明' }}
          </button>
          <button class="escort-text" :disabled="!!pending" @click="diary.load(diary.accountId)">
            {{ pending === 'load' ? '刷新中…' : '刷新护送状态' }}
          </button>
        </footer>
      </div>
    </template>
  </dialog>
</template>

<style>
.pet-escort {
  width: min(620px, calc(100vw - 24px));
  max-width: none;
  max-height: calc(100dvh - 24px);
  padding: 0;
  border: 7px solid #997654;
  border-radius: 30px;
  color: #755333;
  background: #f8edd2;
  box-shadow: 0 12px 44px #33291359;
  font:
    14px/1.5 'Microsoft YaHei',
    sans-serif;
  box-sizing: border-box;
}
.pet-escort::backdrop {
  background: #332d24a8;
}
.pet-escort *,
.pet-escort *::before,
.pet-escort *::after {
  box-sizing: border-box;
}
.pet-escort button {
  font: inherit;
  cursor: pointer;
}
.pet-escort button:disabled {
  cursor: default;
  opacity: 0.5;
}
.pet-escort button:focus-visible,
.pet-escort summary:focus-visible {
  outline: 3px solid #c1762e;
  outline-offset: 3px;
}
.pet-escort h2,
.pet-escort h3,
.pet-escort p {
  margin: 0;
}
.escort-header {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 78px;
  padding: 10px 58px;
  background: #f3dfa6;
}
.escort-header h2 {
  flex: 1;
  font-size: 21px;
  text-align: center;
}
.escort-title {
  width: min(100%, 330px);
  height: 68px;
  object-fit: contain;
}
.escort-round {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 2px solid #d59f65;
  border-radius: 50%;
  color: #fff9e6;
  background: #e7b271;
  line-height: 1;
}
.escort-round svg {
  display: block;
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.escort-back {
  left: 13px;
}
.escort-close {
  right: 13px;
}
.escort-body {
  position: relative;
  max-height: calc(100dvh - 126px);
  padding: 0 16px 14px;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.escort-feedback {
  margin: 10px 0 !important;
  padding: 10px 12px;
  border-radius: 10px;
  background: #e8ecc9;
  overflow-wrap: anywhere;
}
.escort-error {
  color: #9c3f2b;
  background: #f9dcc7;
}
.escort-tools {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 13px 0;
}
.escort-tools button {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  padding: 7px 4px;
  border: 1px dashed #cbae75;
  border-radius: 14px;
  background: #fffae6;
  color: #7c593a;
  font-weight: 700;
  white-space: nowrap;
}
.escort-tools button[aria-current] {
  background: #e7ebc6;
  border-color: #9fad69;
}
.escort-tools img {
  width: 34px;
  height: 36px;
  object-fit: contain;
}
.escort-tools--home {
  position: absolute;
  top: 62px;
  right: 4px;
  z-index: 4;
  grid-template-columns: 1fr;
  gap: 9px;
  width: 60px;
  padding: 0;
}
.escort-tools--home button {
  flex-direction: column;
  gap: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: none;
  color: #fff9e8;
  font-size: 12px;
  text-shadow:
    0 1px 2px #644932,
    1px 0 2px #644932,
    -1px 0 2px #644932;
}
.escort-tools--home img {
  width: 39px;
  height: 41px;
}
.escort-journey {
  padding-bottom: 7px;
  overflow: hidden;
  border-radius: 22px 22px 26px 26px;
  background: #91ab54;
}
.escort-scene {
  position: relative;
  width: 100%;
  max-width: 100%;
  aspect-ratio: 610 / 420;
  min-height: 300px;
  overflow: hidden;
  background: linear-gradient(135deg, #eef5ff, #e3efff);
}
.escort-time {
  position: relative;
  z-index: 2;
  width: 72%;
  margin: auto;
  padding-top: 12px;
  text-align: center;
}
.escort-time h3 {
  color: white;
  text-shadow:
    0 2px #6c513d,
    1px 0 #6c513d,
    -1px 0 #6c513d;
  font-size: 23px;
}
.escort-time p {
  max-width: 330px;
  margin: 8px auto;
  color: #45665b;
}
.escort-progress {
  position: relative;
  max-width: 360px;
  height: 23px;
  margin: 6px auto;
  overflow: hidden;
  border: 2px solid #795a48;
  border-radius: 20px;
  background: #876a55;
}
.escort-progress progress {
  display: block;
  width: 100%;
  height: 100%;
  appearance: none;
  border: none;
  background: none;
}
.escort-progress progress::-webkit-progress-bar {
  background: transparent;
}
.escort-progress progress::-webkit-progress-value {
  background: #ffcf40;
  border-radius: 20px;
}
.escort-progress progress::-moz-progress-bar {
  background: #ffcf40;
  border-radius: 20px;
}
.escort-progress span {
  position: absolute;
  inset: 0;
  color: white;
  font-weight: 700;
  line-height: 19px;
  font-size: 12px;
  text-shadow: 0 1px 2px #543b26;
}
.escort-charm-current {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px 12px;
  margin: 0 6px;
  padding: 13px 18px 17px;
  border: 0;
  border-radius: 26px;
  background: #c8d5aa;
}
.escort-charm-current::before {
  position: absolute;
  inset: 5px;
  content: '';
  border: 1px dashed #b4c08d;
  border-radius: 18px;
  pointer-events: none;
}
.escort-charm-current > h3 {
  grid-column: 1 / -1;
  margin-top: -30px !important;
  justify-self: center;
  padding: 0 10px;
  background: transparent;
  color: #7c8c51;
  font-weight: 800;
  -webkit-text-stroke: 5px #d7e3b6;
  paint-order: stroke fill;
}
.escort-charm-current .escort-charm-row strong {
  font-size: 16px;
  color: #fffef0;
  text-shadow:
    0 1px 2px #627d39,
    1px 0 #627d39,
    -1px 0 #627d39;
}
.escort-charm-current .escort-charm-row p {
  color: #a76840;
  font-weight: 700;
}
.escort-charm-current .escort-charm-actions {
  align-self: center;
  margin-top: 0;
}
.escort-refresh-hint {
  grid-column: 1 / -1;
  text-align: right;
  font-size: 11px;
  color: #7d704b;
}
.escort-charm-current > h3,
.escort-rewards > h3 {
  margin-bottom: 10px;
  color: #78854b;
  text-align: center;
  font-size: 18px;
  letter-spacing: 0;
}
.escort-charm-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.escort-charm-row > img {
  flex: none;
  width: 64px;
  height: 70px;
  object-fit: contain;
}
.escort-charm-row > div {
  flex: 1;
  min-width: 0;
}
.escort-charm-row strong {
  font-size: 17px;
}
.escort-charm-row p {
  margin-top: 4px;
}
.escort-charm-row small {
  color: #8c7b55;
}
.escort-charm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 10px;
}
.escort-button {
  border: 2px solid #a87749;
  border-radius: 24px;
  padding: 6px 15px;
  color: #fffbea;
  background: #b88555;
  font-weight: 700 !important;
  white-space: nowrap;
}
.escort-choices {
  padding-top: 8px;
}
.escort-charm-choice {
  position: relative;
  margin: 14px 0 24px;
  border: 5px solid #b7956e;
  border-radius: 22px;
  background: #fff3d5 url('/activity-assets/pet-diary/img_s3Treasure_bg1.png') center / 100% 100%;
  box-shadow: 0 4px #97704b55;
}
.escort-charm-choice .escort-button {
  min-width: 72px;
  padding: 8px 14px;
  border: 2px dashed #fff7d0;
  outline: 2px solid #f1cf68;
  border-radius: 18px;
  color: #a9702e;
  background: #ffdc60;
  box-shadow: 0 3px #b7956e55;
}
.escort-current-ribbon {
  position: absolute;
  top: -12px;
  left: -5px;
  padding: 1px 10px;
  transform: rotate(-5deg);
  border: 2px solid #86c69a;
  color: #fff;
  background: #4caa77;
  font-weight: 700;
}
.escort-primary {
  display: block;
  min-width: 190px;
  max-width: 100%;
  min-height: 48px;
  margin: 14px auto 0;
  color: #855332;
  border-color: #d6a750;
  background: #ffda68;
  font-size: 18px !important;
}
.escort-primary:disabled {
  background: #b7b29c;
  border-color: #999681;
  color: #faf5df;
  opacity: 0.85;
}
.escort-rewards {
  margin: 22px 0 0;
  padding: 16px 12px;
  border: 2px dashed #d7c598;
  border-radius: 18px;
}
.escort-rewards h3 {
  color: #aa8961;
}
.escort-rewards h3 span {
  font-size: 12px;
  letter-spacing: 0;
}
.escort-reward-items {
  display: flex;
  justify-content: center;
  gap: 12px;
  flex-wrap: wrap;
}
.escort-reward-items span {
  display: flex;
  align-items: center;
  gap: 7px;
}
.escort-reward-items img {
  width: 33px;
  height: 33px;
  object-fit: contain;
}
.escort-empty {
  padding: 23px 8px;
  color: #aa9e7b;
  text-align: center;
}
.escort-compensation {
  display: block;
  margin: 14px auto 0;
}
.escort-list {
  padding: 7px 0;
}
.escort-list > p {
  margin-bottom: 15px;
}
.escort-counts {
  display: flex;
  justify-content: space-around;
  gap: 8px;
  margin-bottom: 14px;
  padding: 13px 6px;
  border-radius: 14px;
  background: #e5e6c1;
}
.escort-list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin: 9px 0 16px;
}
.escort-treasure-card,
.escort-log-card,
.escort-charm-option {
  margin-bottom: 14px;
  padding: 16px;
  border: 1px solid #ddcba2;
  border-radius: 16px;
  background: #fff9e8;
}
.escort-treasure-card header,
.escort-log-card header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.escort-treasure-card header strong {
  display: flex;
  align-items: center;
  gap: 7px;
}
.escort-treasure-card header img {
  width: 27px;
  height: 31px;
  object-fit: contain;
}
.escort-treasure-card header > span {
  padding: 2px 9px;
  background: #e0e8bd;
  color: #637b3b;
  border-radius: 15px;
  font-size: 12px;
}
.escort-treasure-card dl {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 13px 8px;
  margin: 15px 0;
}
.escort-treasure-card dt,
.escort-treasure-card small {
  color: #a08d6c;
  font-size: 12px;
}
.escort-treasure-card dd {
  margin: 3px 0 0;
  font-size: 17px;
  font-weight: 700;
}
.escort-treasure-card p {
  margin-top: 8px;
}
.escort-log-card time {
  font-size: 12px;
  color: #a08d6c;
}
.escort-log-change {
  display: grid;
  gap: 4px;
  margin: 10px 0;
}
.escort-log-card details {
  padding-top: 8px;
  border-top: 1px dashed #decba6;
}
.escort-log-card summary {
  cursor: pointer;
}
.escort-log-card details p {
  margin-top: 8px;
}
.escort-log-card small {
  overflow-wrap: anywhere;
}
.escort-equipped {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 10px;
  background: #e2ebc6;
  color: #6d843e;
  font-size: 11px;
  white-space: nowrap;
}
.escort-note {
  color: #9f8d70;
  font-size: 12px;
}
.escort-rules {
  padding: 5px 10px 16px;
}
.escort-rules p {
  margin: 8px 0;
  white-space: pre-line;
}
.escort-rule-heading {
  margin-top: 20px !important;
  font-weight: 800;
  font-size: 18px;
}
.escort-footer {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding-top: 17px;
}
.escort-text {
  padding: 5px 0;
  border: 0;
  color: #a4845b;
  background: transparent;
  font-size: 12px !important;
  text-decoration: underline;
  text-underline-offset: 3px;
}
@media (max-width: 430px) {
  .pet-escort {
    width: calc(100vw - 16px);
    border-width: 5px;
    border-radius: 23px;
  }
  .escort-body {
    padding: 0 10px 12px;
  }
  .escort-header {
    min-height: 65px;
  }
  .escort-header h2 {
    font-size: 17px;
  }
  .escort-title {
    height: 56px;
  }
  .escort-tools {
    gap: 5px;
  }
  .escort-tools button {
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
  }
  .escort-tools img {
    width: 30px;
    height: 32px;
  }
  .escort-tools--home {
    right: 3px;
    top: 74px;
    width: 47px;
    gap: 8px;
  }
  .escort-tools--home img {
    width: 33px;
    height: 35px;
  }
  .escort-scene {
    min-height: 300px;
  }
  .escort-time h3 {
    font-size: 21px;
  }
  .escort-value {
    left: 17%;
    width: 42%;
    top: 33%;
  }
  .escort-cart {
    left: 25%;
    width: 23%;
  }
  .escort-dog {
    width: 27%;
    left: 52%;
  }
  .escort-dog--idle {
    left: 50%;
  }
  .escort-charm-current {
    padding: 14px 10px;
    gap: 8px;
  }
  .escort-charm-row {
    gap: 9px;
  }
  .escort-charm-row > img {
    width: 52px;
    height: 58px;
  }
  .escort-charm-row strong {
    font-size: 15px;
  }
  .escort-charm-row p {
    font-size: 12px;
  }
  .escort-charm-option {
    flex-wrap: wrap;
    padding: 13px;
  }
  .escort-charm-option > button {
    margin-left: auto;
  }
  .escort-treasure-card {
    padding: 13px;
  }
}
@media (max-width: 350px) {
  .escort-charm-current {
    grid-template-columns: 1fr;
  }
  .escort-charm-current .escort-charm-actions {
    justify-content: flex-end;
  }
}

/* Unified blue activity dialog */
.pet-escort {
  --escort-blue: #3f7ff2;
  --escort-blue-soft: #edf4ff;
  --escort-blue-border: #cfe0ff;
  --escort-border: var(--c-border, #dce5f2);
  --escort-surface: var(--c-surface, #fff);
  --escort-surface-soft: var(--c-surface-soft, #f7f9fc);
  --escort-ink: var(--c-text, #263751);
  --escort-muted: var(--c-text-dim, #7c8aa0);
  width: min(760px, calc(100vw - 24px));
  max-height: min(88dvh, 900px);
  overflow: hidden;
  border: 1px solid var(--escort-border);
  border-radius: 18px;
  color: var(--escort-ink);
  background: var(--escort-surface);
  box-shadow: 0 24px 64px #233b6538;
  font: 13px/1.5 'Microsoft YaHei', sans-serif;
}
.pet-escort::backdrop {
  background: #1f293752;
}
.pet-escort[open] {
  position: fixed;
  inset: 50% auto auto 50%;
  max-width: calc(100vw - 24px);
  margin: 0;
  transform: translate(-50%, -50%);
}
.pet-escort button:focus-visible,
.pet-escort summary:focus-visible {
  outline: 2px solid var(--escort-blue);
  outline-offset: 2px;
}
.escort-header {
  min-height: 72px;
  justify-content: flex-start;
  padding: 13px 58px 13px 18px;
  border-bottom: 1px solid var(--escort-border);
  background: var(--escort-surface);
}
.escort-heading {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 11px;
}
.escort-heading-icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  place-items: center;
  border-radius: 12px;
  background: var(--escort-blue-soft);
}
.escort-heading-icon img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}
.escort-heading h2 {
  color: var(--escort-ink);
  font-size: 20px;
  line-height: 1.25;
  text-align: left;
}
.escort-heading p {
  margin-top: 3px;
  overflow: hidden;
  color: var(--escort-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.escort-round {
  width: 32px;
  height: 32px;
  border: 1px solid var(--escort-border);
  border-radius: 10px;
  color: var(--escort-muted);
  background: var(--escort-surface-soft);
}
.escort-round svg {
  width: 17px;
  height: 17px;
  stroke-width: 2.2;
}
.escort-back {
  left: 14px;
}
.escort-back ~ .escort-heading {
  margin-left: 36px;
}
.escort-close {
  right: 14px;
}
.escort-body {
  max-height: calc(min(88dvh, 900px) - 72px);
  padding: 14px 18px 16px;
}
.escort-feedback {
  color: #2f66c5;
  background: var(--escort-blue-soft);
}
.escort-error {
  color: #a34c4c;
  background: #fff1f1;
}
.escort-home {
  display: grid;
  gap: 12px;
}
.escort-journey {
  padding: 0;
  border-radius: 16px;
  background: transparent;
}
.escort-scene {
  display: flex;
  min-height: 112px;
  align-items: center;
  padding: 14px;
  aspect-ratio: auto;
  border: 1px solid #c8dcff;
  border-radius: 16px;
  background: linear-gradient(135deg, #eef5ff, #e3efff);
}
.escort-time {
  position: relative;
  z-index: 1;
  inset: auto;
  width: 100%;
  margin: 0;
  padding: 11px 13px;
  border: 1px solid #dbe6f6;
  border-radius: 13px;
  background: #fffffff0;
  box-shadow: 0 5px 16px #425d8617;
  text-align: left;
}
.escort-status-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.escort-time h3 {
  color: #263751;
  font-size: 14px;
  text-shadow: none;
}
.escort-time p {
  max-width: none;
  margin: 0;
  color: #6d7b91;
  font-size: 12px;
}
.escort-status-line > span {
  color: #56657b;
  font-size: 12px;
  white-space: nowrap;
}
.escort-progress {
  height: 8px;
  max-width: none;
  margin: 8px 0 0;
  border: 0;
  border-radius: 99px;
  background: #e7edf7;
}
.escort-progress progress::-webkit-progress-bar {
  background: #e7edf7;
}
.escort-progress progress::-webkit-progress-value,
.escort-progress progress::-moz-progress-bar {
  border-radius: 99px;
  background: linear-gradient(90deg, var(--escort-blue), #78a6ff);
}
.escort-cart {
  left: 34%;
  bottom: 25%;
  width: 15%;
}
.escort-dog {
  left: 51%;
  bottom: 23%;
  width: 18%;
}
.escort-counts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin: 0;
  padding: 0;
  background: transparent;
}
.escort-counts span {
  display: grid;
  min-height: 68px;
  place-items: center;
  align-content: center;
  border: 1px solid var(--escort-border);
  border-radius: 13px;
  color: var(--escort-muted);
  background: var(--escort-surface-soft);
  font-size: 11px;
}
.escort-counts span b {
  display: block;
  color: var(--escort-blue);
  font-size: 19px;
  line-height: 1.25;
}
.escort-value-card {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) auto;
  align-items: center;
  gap: 11px;
  min-height: 76px;
  padding: 11px 13px;
  border: 1px solid #f0dda9;
  border-radius: 14px;
  background: linear-gradient(135deg, #fff8e9, #fffdf8);
}
.escort-value-icon {
  display: grid;
  width: 48px;
  height: 48px;
  place-items: center;
  border-radius: 13px;
  background: #ffefc9;
}
.escort-value-icon img {
  width: 38px;
  height: 38px;
  object-fit: contain;
}
.escort-value-card strong,
.escort-value-card small {
  display: block;
}
.escort-value-card strong {
  font-size: 14px;
}
.escort-value-card small {
  margin-top: 3px;
  color: #9a7d49;
  font-size: 11px;
}
.escort-state-pill {
  padding: 4px 9px;
  border-radius: 99px;
  color: var(--escort-blue);
  background: var(--escort-blue-soft);
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}
.escort-value-card--empty {
  border-color: var(--escort-border);
  background: var(--escort-surface-soft);
}
.escort-home-actions,
.escort-charm-overview-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.escort-button {
  min-height: 38px;
  padding: 6px 12px;
  border: 1px solid var(--escort-border);
  border-radius: 10px;
  color: #4c6f9f;
  background: var(--escort-surface-soft);
  box-shadow: none;
  font-weight: 700 !important;
}
.escort-primary,
.escort-home-actions .escort-primary,
.escort-charm-overview-actions .escort-primary {
  min-width: 0;
  min-height: 38px;
  margin: 0;
  border-color: var(--escort-blue);
  color: #fff;
  background: linear-gradient(135deg, var(--escort-blue), #6c9df8);
  box-shadow: 0 6px 14px #3f7ff233;
  font-size: 13px !important;
}
.escort-primary:disabled {
  border-color: var(--escort-border);
  color: #9aa6b8;
  background: #eef1f5;
  box-shadow: none;
  opacity: 1;
}
.escort-compensation {
  justify-self: center;
  margin: 0;
}
.escort-reward-items--home {
  justify-content: flex-start;
  padding: 8px 10px;
  border-radius: 11px;
  background: var(--escort-blue-soft);
}
.escort-tools {
  gap: 7px;
  padding: 0 0 12px;
}
.escort-tools button {
  min-height: 38px;
  padding: 5px 8px;
  border: 1px solid var(--escort-border);
  border-radius: 10px;
  color: #60718a;
  background: var(--escort-surface-soft);
}
.escort-tools button[aria-current] {
  border-color: #aac5fa;
  color: var(--escort-blue);
  background: var(--escort-blue-soft);
}
.escort-tools img {
  width: 25px;
  height: 25px;
}
.escort-list {
  padding: 2px 0;
}
.escort-list-heading {
  margin: 4px 0 12px;
}
.escort-treasure-card,
.escort-log-card,
.escort-charm-option {
  margin-bottom: 10px;
  padding: 13px;
  border: 1px solid var(--escort-border);
  border-radius: 13px;
  background: var(--escort-surface);
}
.escort-treasure-card header > span,
.escort-equipped {
  color: var(--escort-blue);
  background: var(--escort-blue-soft);
}
.escort-treasure-card dt,
.escort-treasure-card small,
.escort-log-card time,
.escort-charm-row small,
.escort-note {
  color: var(--escort-muted);
}
.escort-log-card details {
  border-color: var(--escort-border);
}
.escort-choices {
  padding-top: 2px;
}
.escort-charm-choice {
  margin: 8px 0 12px;
  border: 1px solid var(--escort-border);
  border-radius: 13px;
  background: var(--escort-surface-soft);
  box-shadow: none;
}
.escort-charm-choice .escort-button {
  min-width: 70px;
  padding: 6px 11px;
  border: 1px solid #aac5fa;
  outline: 0;
  border-radius: 9px;
  color: var(--escort-blue);
  background: var(--escort-blue-soft);
  box-shadow: none;
}
.escort-current-ribbon {
  top: -8px;
  left: 8px;
  transform: none;
  border: 0;
  border-radius: 7px;
  background: var(--escort-blue);
  font-size: 10px;
}
.escort-current-feature {
  display: grid;
  grid-template-columns: 68px minmax(0, 1fr) auto;
  align-items: center;
  gap: 13px;
  padding: 16px;
  border-radius: 16px;
  color: #fff;
  background: linear-gradient(135deg, #4a7ee2, #6f59d8);
  box-shadow: 0 10px 24px #4657b72e;
}
.escort-current-feature > img,
.escort-current-empty-icon {
  display: grid;
  width: 62px;
  height: 62px;
  place-items: center;
  border: 1px solid #ffffff42;
  border-radius: 17px;
  background: #ffffff1f;
  object-fit: contain;
}
.escort-current-empty-icon img {
  width: 38px;
  height: 38px;
  object-fit: contain;
}
.escort-current-feature strong,
.escort-current-feature small,
.escort-current-feature p {
  display: block;
}
.escort-current-feature strong {
  margin-top: 2px;
  font-size: 19px;
}
.escort-current-feature small,
.escort-current-feature p {
  color: #ffffffcf;
  font-size: 11px;
}
.escort-current-feature > span:last-child {
  font-size: 11px;
  white-space: nowrap;
}
.escort-current-feature--empty {
  grid-template-columns: 68px minmax(0, 1fr);
}
.escort-section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 14px 1px 8px;
}
.escort-section-heading h3 {
  font-size: 14px;
}
.escort-section-heading span {
  color: var(--escort-muted);
  font-size: 10px;
}
.escort-charm-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.escort-charm-tile {
  display: grid;
  grid-template-columns: 45px minmax(0, 1fr);
  align-items: center;
  gap: 9px;
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--escort-border);
  border-radius: 12px;
  background: var(--escort-surface-soft);
}
.escort-charm-tile.is-equipped {
  border-color: #9fbcf8;
  background: var(--escort-blue-soft);
}
.escort-charm-tile > img {
  width: 43px;
  height: 47px;
  object-fit: contain;
}
.escort-charm-tile > div {
  min-width: 0;
}
.escort-charm-tile strong {
  font-size: 12px;
}
.escort-charm-tile p,
.escort-charm-tile small {
  margin-top: 2px;
  overflow: hidden;
  color: var(--escort-muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.escort-charm-tile .escort-equipped {
  display: inline-block;
  margin-left: 4px;
  padding: 1px 5px;
  font-size: 8px;
  vertical-align: 1px;
}
.escort-refresh-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
  margin-top: 13px;
}
.escort-refresh-stats span {
  padding: 9px 11px;
  border-radius: 10px;
  color: var(--escort-muted);
  background: var(--escort-surface-soft);
  font-size: 11px;
}
.escort-refresh-stats b {
  float: right;
  color: var(--escort-ink);
}
.escort-charms-overview > .escort-note {
  margin: 9px 1px 0;
}
.escort-charm-overview-actions {
  margin-top: 13px;
}
.escort-footer {
  padding-top: 12px;
}
.escort-text {
  color: #6381ad;
  text-decoration: none;
}
.escort-rules {
  padding: 2px 4px 12px;
}
.escort-rule-heading {
  color: var(--escort-blue);
  font-size: 16px;
}
.dark .pet-escort {
  --escort-blue: #82adff;
  --escort-ink: var(--c-text, #f8fafc);
  --escort-muted: #9eabc0;
  --escort-blue-soft: #243a5d;
  --escort-blue-border: #385b91;
  color: var(--escort-ink);
  border-color: var(--escort-border);
  background: var(--escort-surface);
  box-shadow: 0 24px 64px rgba(0, 0, 0, .48);
}
.dark .escort-header {
  border-color: var(--escort-border);
  background: var(--escort-surface);
}
.dark .escort-heading-icon,
.dark .escort-round,
.dark .escort-counts span,
.dark .escort-reward-items--home,
.dark .escort-tools button,
.dark .escort-charm-choice,
.dark .escort-charm-tile,
.dark .escort-refresh-stats span {
  color: var(--escort-ink);
  border-color: var(--escort-border);
  background: var(--escort-surface-soft);
}
.dark .escort-button:not(.escort-primary) {
  color: #a9c9ff;
  border-color: var(--escort-border);
  background: var(--escort-surface-soft);
}
.dark .escort-tools button[aria-current],
.dark .escort-charm-tile.is-equipped,
.dark .escort-charm-choice .escort-button {
  color: #a9c9ff;
  border-color: #557dbe;
  background: var(--escort-blue-soft);
}
.dark .escort-scene {
  border-color: #405b83;
  background: linear-gradient(135deg, #20304a, #293f60);
}
.dark .escort-time {
  border-color: #40516c;
  background: #202d40ed;
}
.dark .escort-time h3,
.dark .escort-status-line > span {
  color: #e8eef8;
}
.dark .escort-time p,
.dark .escort-value-card small,
.dark .escort-empty {
  color: var(--escort-muted);
}
.dark .escort-progress,
.dark .escort-progress progress::-webkit-progress-bar {
  background: #334155;
}
.dark .escort-value-card {
  border-color: #665638;
  background: linear-gradient(135deg, #3c3426, #312d28);
}
.dark .escort-value-card:not(.escort-value-card--empty) .escort-value-icon {
  background: #4b3f28;
}
.dark .escort-value-card--empty {
  border-color: var(--escort-border);
  background: var(--escort-surface-soft);
}
.dark .escort-value-card--empty .escort-value-icon {
  background: var(--escort-surface);
}
.dark .escort-treasure-card,
.dark .escort-log-card,
.dark .escort-charm-option {
  color: var(--escort-ink);
  border-color: var(--escort-border);
  background: var(--escort-surface);
}
.dark .escort-error {
  color: #fca5a5;
  background: #3a222a;
}
.dark .escort-feedback {
  color: #a9c9ff;
  background: #243a5d;
}
.dark .escort-text {
  color: #a9c9ff;
}
.dark .escort-primary:disabled {
  color: #7f8b9d;
  border-color: var(--escort-border);
  background: var(--escort-surface-soft);
}
@media (max-width: 560px) {
  .pet-escort {
    width: calc(100vw - 12px);
    max-height: calc(100dvh - 12px);
    border-width: 1px;
    border-radius: 16px;
  }
  .escort-header {
    min-height: 66px;
    padding: 10px 48px 10px 12px;
  }
  .escort-back ~ .escort-heading {
    margin-left: 34px;
  }
  .escort-heading-icon {
    width: 36px;
    height: 36px;
    flex-basis: 36px;
  }
  .escort-heading h2 {
    font-size: 17px;
  }
  .escort-heading p {
    max-width: 245px;
    font-size: 9px;
  }
  .escort-body {
    max-height: calc(100dvh - 78px);
    padding: 10px 10px 12px;
  }
  .escort-scene {
    min-height: 102px;
    aspect-ratio: auto;
  }
  .escort-time {
    inset: auto;
  }
  .escort-counts {
    gap: 6px;
  }
  .escort-counts span {
    min-height: 58px;
  }
  .escort-value-card {
    grid-template-columns: 44px minmax(0, 1fr);
    gap: 8px;
    padding: 9px;
  }
  .escort-value-icon {
    width: 42px;
    height: 42px;
  }
  .escort-state-pill {
    grid-column: 2;
    justify-self: start;
  }
  .escort-tools button {
    flex-direction: row;
    font-size: 10px;
  }
  .escort-tools img {
    width: 21px;
    height: 21px;
  }
  .escort-current-feature {
    grid-template-columns: 54px minmax(0, 1fr);
    padding: 12px;
  }
  .escort-current-feature > img,
  .escort-current-empty-icon {
    width: 50px;
    height: 50px;
  }
  .escort-current-feature > span:last-child {
    grid-column: 2;
  }
  .escort-charm-grid {
    grid-template-columns: 1fr;
  }
  .escort-charm-row > img {
    width: 48px;
    height: 52px;
  }
  .escort-treasure-card dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
