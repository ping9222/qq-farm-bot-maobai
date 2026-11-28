<script setup lang="ts">
import RanchButton from '@/components/ranch/ui/RanchButton.vue'
import RanchCard from '@/components/ranch/ui/RanchCard.vue'
import RanchModal from '@/components/ranch/ui/RanchModal.vue'
import { storeToRefs } from 'pinia'
import { computed, nextTick, ref, watch } from 'vue'
import { formatCount, useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ranch/ui/RanchEmpty.vue'
import { useRanchStore } from '@/stores/ranch'

const props = defineProps<{ kind: 'normal' | 'giant' }>()
const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('illustrated')
const { disabled, request } = useRanchActions()

const isGiant = computed(() => props.kind === 'giant')
const book = computed(() => state.value?.book || null)
const animals = computed<any[]>(() => book.value?.animals || [])
const owned = (entry: any) => isGiant.value ? !!entry.giant?.unlocked : !!entry.unlocked
const ownedCount = computed(() => animals.value.filter(owned).length)

const filter = ref('all')
const query = ref('')
const detailsOpen = ref(false)
const detailItem = ref<any>(null)
const page = ref(1)
const rewardList = ref<HTMLElement | null>(null)
watch(() => props.kind, () => {
  filter.value = 'all'
  query.value = ''
  detailsOpen.value = false
  detailItem.value = null
  page.value = 1
})

const filters = computed(() => [
  { value: 'all', label: '全部', count: animals.value.length },
  { value: 'owned', label: '已点亮', count: ownedCount.value },
  { value: 'missing', label: '未点亮', count: animals.value.length - ownedCount.value },
])
const visible = computed(() => animals.value.filter((entry) => {
  const keyword = query.value.trim()
  if (keyword && !String(entry.name || '').includes(keyword))
    return false
  if (filter.value === 'owned')
    return owned(entry)
  if (filter.value === 'missing')
    return !owned(entry)
  return true
}))

const pageCount = computed(() => Math.max(1, Math.ceil(visible.value.length / 36)))
const paged = computed(() => visible.value.slice((page.value - 1) * 36, page.value * 36))
watch([filter, query], () => page.value = 1)
watch(pageCount, count => { if (page.value > count) page.value = count })
const LEVEL_BG = '/game-config/seed_images_named/illustratedLevel/img_level_bg.png'
const LEVEL_ICON = '/game-config/seed_images_named/illustratedLevel/img_icon_1.png'
const GOLD_ICON = '/game-config/seed_images_named/illustratedLevel/icon_coin_gold.png'

/** 普通图鉴：按收集进度升级；巨大图鉴：按体重总分逐档领奖。 */
const levels = computed<any[]>(() => book.value?.giant?.levels || [])
const nextLevel = computed(() => levels.value.find(level => !level.claimed && !level.canClaim) || null)
const claimable = computed(() => isGiant.value ? levels.value.some(level => level.canClaim) : !!book.value?.normal?.canClaim)
const overview = computed(() => {
  if (!book.value)
    return null
  if (isGiant.value) {
    const score = Number(book.value.giant.score) || 0
    const target = Number(nextLevel.value?.score) || 0
    return {
      badge: formatCount(score),
      badgeLabel: '总分',
      progressText: target ? `${formatCount(score)} / ${formatCount(target)}` : formatCount(score),
      percent: target ? Math.min(100, score / target * 100) : 100,
      hint: claimable.value ? '有可领取的体重奖励' : target ? `距下一档还差 ${formatCount(target - score)} 分` : '已达成全部体重奖励',
    }
  }
  const normal = book.value.normal
  const progress = Number(normal.progress) || 0
  const next = Number(normal.nextProgress) || 0
  return {
    badge: normal.level,
    badgeLabel: '等级',
    progressText: `${progress} / ${next || '—'}`,
    percent: next ? Math.min(100, progress / next * 100) : 100,
    hint: normal.canClaim ? '有可领取的收集奖励' : next > progress ? `距下一级还差 ${next - progress} 进度` : '已达到最高等级',
  }
})

function tileMeta(entry: any) {
  if (!isGiant.value)
    return entry.unlocked ? '已收集' : '未收集'
  if (!entry.giant?.unlocked)
    return entry.giant?.harvestCount && entry.giant.harvestCount !== '0' ? `已收获 ${entry.giant.harvestCount} 次` : '未收集'
  return `${entry.giant.tierName ? `${entry.giant.tierName} · ` : ''}${entry.giant.weightKg} kg`
}
async function scrollToNext() {
  await nextTick()
  const target = rewardList.value?.querySelector<HTMLElement>('[data-next="true"]')
  if (target && rewardList.value)
    rewardList.value.scrollTop = target.offsetTop - rewardList.value.offsetTop
}
</script>

<template>
  <div class="book-page">
    <RanchGate @retry="refresh">
      <template v-if="book && overview">
        <div class="ill-overview">
          <div class="ill-level-card">
            <div class="ill-level-badge"><img :src="LEVEL_BG" alt=""><strong>{{ isGiant ? '巨' : overview.badge }}</strong><span>{{ isGiant ? '图鉴' : 'LV' }}</span></div>
            <div class="ill-level-main">
              <div class="ill-level-copy"><img :src="LEVEL_ICON" alt=""><strong>{{ isGiant ? '巨大图鉴评分' : '动物等级' }}</strong><span>{{ overview.progressText }}</span></div>
              <div class="ill-progress" aria-label="图鉴等级进度"><span :style="{width:overview.percent+'%'}" /></div>
              <p class="ill-next-bonus">{{ overview.hint }}</p>
              <div v-if="isGiant && book.mutations?.length" class="ranch-book-rules"><span v-for="mutation in book.mutations" :key="mutation.type">{{ mutation.name }} · {{ mutation.description }} · 基础概率 {{ mutation.baseProbabilityPercent }}%</span></div>
            </div>
          </div>
          <button type="button" class="ill-reward-button" @click="detailsOpen = true"><img :src="GOLD_ICON" alt=""><span>{{ isGiant ? '体重奖励' : '等级奖励' }}</span><b v-if="claimable" aria-label="有可领取奖励" /></button>
        </div>
        <div class="ill-summary-row">
          <div class="ill-stats"><span><small>已点亮</small><strong>{{ ownedCount }}/{{ animals.length }}</strong></span><span><small>未点亮</small><strong>{{ animals.length-ownedCount }}</strong></span></div>
          <div class="ill-toolbar-row"><div class="ill-filter" role="group" aria-label="点亮状态筛选"><button v-for="item in filters" :key="item.value" type="button" class="ill-fbtn" :class="{sel:filter===item.value}" @click="filter=item.value">{{ item.label }}</button></div><div class="ill-actions"><button type="button" class="ill-action-button" :disabled="loading" aria-label="刷新图鉴" @click="refresh"><i class="i-carbon-renew" :class="{spinning:loading}" /><span>刷新</span></button></div></div>
        </div>
        <div class="book-search"><input v-model="query" type="search" placeholder="搜索动物" aria-label="搜索动物"><span>共 {{ visible.length }} 项</span></div>
        <div class="ill-content">
          <div v-if="paged.length" class="ill-grid"><article v-for="entry in paged" :key="entry.id" class="ill-card" :class="{locked:!owned(entry)}" tabindex="0" role="button" :aria-label="(isGiant?'巨大':'')+entry.name+'，'+(owned(entry)?'已点亮':'未点亮')" @click="detailItem=entry" @keydown.enter.prevent="detailItem=entry" @keydown.space.prevent="detailItem=entry">
            <span class="ill-tier">{{ entry.rarity || 1 }}品</span><strong class="ill-id">#{{ entry.id }}</strong>
            <img v-if="entry.image" :src="entry.image" :alt="entry.name" class="ill-img" loading="lazy"><span v-else class="ill-img-fallback"><i class="i-carbon-pet-image-o" /></span>
            <span class="ill-name">{{ isGiant ? '巨大'+entry.name : entry.name }}</span><span class="ill-status" :class="owned(entry)?'done':'pending'">{{ tileMeta(entry) }}</span>
          </article></div>
          <EmptyState v-else bare :title="animals.length ? '没有符合条件的动物' : '暂无图鉴记录'" icon="i-carbon-book" />
        </div>
        <div v-if="pageCount > 1" class="ill-pagination"><button type="button" :disabled="page<=1" aria-label="上一页" @click="page--"><i class="i-carbon-chevron-left" /></button><span>{{ page }} / {{ pageCount }}</span><button type="button" :disabled="page>=pageCount" aria-label="下一页" @click="page++"><i class="i-carbon-chevron-right" /></button></div>
        <RanchModal :show="!!detailItem" @update:show="detailItem=null"><RanchCard v-if="detailItem" :title="(isGiant?'巨大':'')+detailItem.name" closable class="book-detail-modal" @close="detailItem=null"><div class="book-detail"><img :src="detailItem.image" :alt="detailItem.name"><strong>{{ tileMeta(detailItem) }}</strong><span>图鉴编号 #{{ detailItem.id }}</span><span v-if="isGiant && detailItem.giant?.harvestCount">累计收获 {{ formatCount(detailItem.giant.harvestCount) }} 次</span></div></RanchCard></RanchModal>

        <RanchModal v-model:show="detailsOpen" @after-enter="scrollToNext">
          <RanchCard :title="isGiant ? '巨大图鉴体重奖励' : '动物图鉴等级奖励'" closable class="book-rewards-modal max-w-2xl w-[calc(100vw-24px)]" @close="detailsOpen = false">
            <div v-if="isGiant" ref="rewardList" class="reward-list custom-scrollbar" role="region" aria-label="体重奖励" tabindex="0">
              <div
                v-for="level in levels"
                :key="level.id"
                :data-next="level.id === nextLevel?.id"
                class="reward-row"
                :class="{ 'is-claimed': level.claimed, 'is-claimable': level.canClaim }"
              >
                <div class="reward-row__level">
                  <b>{{ formatCount(level.score) }} 分</b><small>第 {{ level.id }} 档</small>
                </div>
                <div class="reward-row__items">
                  <span v-for="reward in level.rewards" :key="reward.id" :title="reward.name">
                    <img :src="reward.image" :alt="reward.name" loading="lazy">×{{ formatCount(reward.count) }}
                  </span>
                </div>
                <span class="reward-row__state">
                  <span v-if="level.claimed" class="i-carbon-checkmark" aria-hidden="true" />{{ level.claimed ? '已领取' : level.canClaim ? '可领取' : '未达成' }}
                </span>
              </div>
            </div>
            <div v-else class="normal-rewards"><p>{{ overview.hint }}</p><span v-for="reward in book.normal.rewards" :key="reward.id"><img :src="reward.image" :alt="reward.name">{{ reward.name }} ×{{ formatCount(reward.count) }}</span></div>
            <template v-if="claimable" #footer>
              <RanchButton block type="primary" :disabled="disabled" @click="detailsOpen = false; request('claimIllustrated', { kind })">
                领取奖励
              </RanchButton>
            </template>
          </RanchCard>
        </RanchModal>
      </template>
    </RanchGate>
  </div>
</template>

<style scoped>
.ill-overview { display: grid; min-height: 66px; grid-template-columns: minmax(0, 1fr) 88px; align-items: center; gap: 10px; padding: 8px; border: 1px solid #d7e4f7; border-radius: 8px; background: color-mix(in srgb, var(--c-surface) 92%, #eef6ff); }
.ill-level-card { position: relative; display: grid; min-width: 0; grid-template-columns: 48px minmax(0, 1fr); align-items: center; gap: 10px; }
.ill-level-card.mutant { align-items: start; }
.ill-level-main { display: block; min-width: 0; }
.ill-level-badge { position: relative; display: flex; width: 48px; height: 48px; align-items: center; justify-content: center; flex-direction: column; gap: 0; }
.ill-level-badge img { position: absolute; inset: 0; width: 48px; height: 48px; object-fit: contain; }
.ill-level-badge strong { position: relative; z-index: 1; color: #fff; font-size: 20px; font-weight: 850; line-height: 20px; text-shadow: 0 1px 2px rgba(83, 54, 8, .55); }
.ill-level-badge span { position: relative; z-index: 1; color: #fff; font-size: 8px; font-weight: 850; line-height: 9px; text-shadow: 0 1px 2px rgba(83, 54, 8, .45); }
.ill-level-copy { display: flex; min-width: 0; height: 18px; margin-bottom: 6px; align-items: center; gap: 6px; font-size: 12px; line-height: 18px; }
.ill-level-copy img { width: 16px; height: 16px; flex: 0 0 16px; object-fit: contain; }
.ill-level-copy strong { font-size: 12px; font-weight: 750; }
.ill-level-copy span { margin-left: auto; color: var(--c-text-dim); font-size: 12px; font-weight: 650; white-space: nowrap; }
.ill-progress { height: 6px; overflow: hidden; border-radius: 999px; background: color-mix(in srgb, var(--c-border) 75%, transparent); }
.ill-progress span { display: block; height: 100%; border-radius: inherit; background: #3b82f6; transition: width .25s ease; }
.ill-next-bonus { margin: 6px 0 0; color: var(--c-text-dim); font-size: 12px; font-weight: 500; line-height: 18px; }
.ill-next-bonus b { color: #3469c1; font-weight: 750; }
.ill-reward-button { position: relative; display: flex; width: 88px; height: 30px; min-height: 30px; align-items: center; justify-content: center; gap: 4px; padding: 5px 10px; color: #2f70d7; border: 1px solid #bdd3f2; border-radius: 8px; background: var(--c-surface); font: inherit; font-size: 12px; font-weight: 750; cursor: pointer; }
.ill-reward-button:hover { border-color: #8cb7f3; background: color-mix(in srgb, var(--c-surface) 92%, #eff6ff); }
.ill-reward-button img { width: 16px; height: 16px; object-fit: contain; }
.ill-reward-button span { white-space: nowrap; }
.ill-reward-button b { position: absolute; top: 3px; right: 3px; width: 6px; height: 6px; border-radius: 50%; background: #ef4444; }

.ill-bonuses { display: grid; margin-top: 6px; grid-template-columns: 76px repeat(2, minmax(0, 1fr)); gap: 4px 10px; padding-top: 6px; color: #3469c1; border-top: 1px solid color-mix(in srgb, var(--c-border) 70%, transparent); }
.ill-bonus-title { grid-row: span 2; color: var(--c-text-dim); font-size: 12px; font-weight: 500; line-height: 18px; }
.ill-bonuses strong { overflow: hidden; color: #3469c1; font-size: 12px; font-weight: 750; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; }

.ill-summary-row { display: flex; min-height: 49px; margin-top: 8px; align-items: flex-end; justify-content: space-between; gap: 8px; }
.ill-stats { display: flex; align-items: center; gap: 8px; }
.ill-stats > span { display: grid; min-width: 64px; height: 49px; align-content: center; padding: 4px 8px; gap: 1px; border: 1px solid color-mix(in srgb, var(--c-border) 80%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--c-bg) 58%, var(--c-surface)); }
.ill-stats small { color: var(--c-text-dim); font-size: 10px; }
.ill-stats strong { font-size: 12px; font-weight: 800; line-height: 18px; }
.ill-toolbar-row { display: flex; min-width: 0; height: 28px; align-items: center; justify-content: flex-end; gap: 6px; }
.ill-filter, .ill-actions { display: flex; align-items: center; gap: 8px; }
.ill-actions { gap: 6px; }
.ill-fbtn, .ill-action-button { display: inline-flex; height: 28px; align-items: center; justify-content: center; gap: 4px; padding: 4px 10px; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); font: inherit; font-size: 12px; font-weight: 650; cursor: pointer; white-space: nowrap; }
.ill-fbtn:hover, .ill-action-button:hover:not(:disabled) { background: color-mix(in srgb, var(--c-border) 30%, transparent); }
.ill-fbtn.sel { color: #fff; background: #3b82f6; }
.ill-action-button, .ill-action-button.buy-all { color: #fff; border-color: #3b82f6; background: #3b82f6; }
.ill-action-button:disabled { cursor: not-allowed; opacity: .48; }
.ill-action-button i { font-size: 13px; }
.spinning { animation: ill-spin .7s linear infinite; }

.ill-content { min-height: 280px; margin-top: 9px; }
.ill-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; padding: 4px 16px 16px; }
.ill-card { position: relative; display: flex; min-width: 0; height: 153px; align-items: center; flex-direction: column; padding: 26px 8px 8px; overflow: hidden; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); cursor: pointer; transition: border-color .16s ease, box-shadow .16s ease, transform .16s ease; }
.ill-card:hover, .ill-card:focus-visible { z-index: 1; border-color: #9fc0ef; outline: 0; box-shadow: 0 6px 14px rgba(15, 23, 42, .08); transform: translateY(-1px); }
.ill-card.locked { background: color-mix(in srgb, var(--c-bg) 70%, var(--c-surface)); }
.ill-card.locked .ill-img { filter: grayscale(.82); opacity: .52; }
.ill-card.buyable { border-color: #bdd5fa; }
.ill-tier { position: absolute; top: 6px; left: 6px; color: #347ff0; font-size: 9px; font-weight: 800; }
.ill-id { position: absolute; top: 6px; right: 6px; overflow: hidden; max-width: 68%; color: var(--c-text-dim); font-size: 9px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.ill-img, .ill-img-fallback { width: 60px; height: 60px; flex: 0 0 60px; object-fit: contain; }
.ill-img-fallback { display: grid; place-items: center; color: #aeb9c8; font-size: 24px; }
.ill-name { display: -webkit-box; width: 100%; min-height: 28px; margin-top: 4px; overflow: hidden; font-size: 12px; font-weight: 700; line-height: 1.35; text-align: center; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.ill-status, .ill-card-buy { height: 19px; margin-top: auto; font-size: 9px; font-weight: 750; line-height: 19px; }
.ill-status.done { color: #347ff0; }
.ill-status.pending { color: #9ca3af; }
.ill-card-buy { min-width: 44px; padding: 0 10px; color: #fff; border: 0; border-radius: 5px; background: #3b82f6; font: inherit; font-size: 9px; cursor: pointer; }
.ill-card-buy:disabled { opacity: .55; }
.ill-state { display: grid; min-height: 280px; place-items: center; align-content: center; gap: 10px; color: var(--c-text-dim); font-size: 12px; }
.ill-state i { font-size: 28px; }
.ill-error { padding: 15px; color: #dc2626; border: 1px solid #fecaca; border-radius: 8px; background: #fef2f2; font-size: 12px; text-align: center; }

.ill-pagination { display: flex; min-height: 38px; margin-top: 10px; align-items: center; justify-content: center; gap: 8px; color: var(--c-text-dim); }
.ill-pagination button { display: grid; width: 28px; height: 28px; place-items: center; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 6px; background: var(--c-surface); cursor: pointer; }
.ill-pagination button:disabled { cursor: not-allowed; opacity: .35; }
@media(max-width:767px){
  .ill-overview { min-height: 0; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 5px; }
  .ill-level-card { min-height: 34px; grid-template-columns: 34px minmax(0, 1fr); gap: 6px; }
  .ill-level-badge { width: 34px; height: 34px; }
  .ill-level-badge img { width: 34px; height: 34px; }
  .ill-level-badge strong { font-size: 15px; line-height: 15px; }
  .ill-level-badge span { font-size: 6px; line-height: 7px; }
  .ill-level-copy { height: 17px; margin-bottom: 4px; font-size: 11px; line-height: 17px; }
  .ill-level-copy img { width: 14px; height: 14px; flex-basis: 14px; }
  .ill-level-copy strong { font-size: 11px; }
  .ill-level-copy span { font-size: 11px; }
  .ill-progress { height: 4px; }
  .ill-next-bonus { margin-top: 4px; font-size: 10px; line-height: 15px; }
  .ill-bonuses { margin-top: 4px; grid-template-columns: 62px repeat(2, minmax(0, 1fr)); gap: 3px 5px; padding-top: 4px; }
  .ill-bonus-title, .ill-bonuses strong { font-size: 9px; line-height: 13px; }
  .ill-reward-button { width: 100%; height: 27px; min-height: 27px; padding: 4px 8px; font-size: 11px; }
  .ill-reward-button img { width: 14px; height: 14px; }
  .ill-reward-button b { top: 3px; right: 5px; }
  .ill-summary-row { min-height: 0; margin-top: 6px; align-items: stretch; flex-direction: column; gap: 6px; }
  .ill-stats { width: 100%; gap: 4px; }
  .ill-stats > span { min-width: 0; height: 46px; flex: 1; padding: 4px 6px; text-align: left; }
  .ill-stats strong { font-size: 12px; }
  .ill-toolbar-row { width: 100%; height: auto; align-items: stretch; flex-direction: column; gap: 6px; }
  .ill-filter, .ill-actions { width: 100%; }
  .ill-filter { gap: 4px; }
  .ill-actions { gap: 6px; }
  .ill-fbtn { flex: 1; height: 25px; padding: 3px 6px; font-size: 10px; }
  .ill-action-button { height: 28px; flex: 1; padding: 4px 6px; font-size: 10px; }
  .ill-content { min-height: 250px; margin-top: 6px; }
  .ill-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }
  .ill-card { height: 118px; min-height: 118px; padding: 20px 3px 5px; }
  .ill-card:hover, .ill-card:focus-visible { transform: none; }
  .ill-tier, .ill-id { top: 5px; font-size: 8px; }
  .ill-tier { left: 5px; }
  .ill-id { right: 5px; }
  .ill-img, .ill-img-fallback { width: 42px; height: 42px; flex-basis: 42px; }
  .ill-name { margin-top: 2px; font-size: 9px; }
  .ill-status, .ill-card-buy { height: 16px; font-size: 8px; line-height: 16px; }
  .ill-card-buy { min-width: 38px; padding: 0 7px; }
  .ill-pagination { min-height: 34px; margin-top: 6px; }

}

.book-page {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 0;
  padding-bottom: 16px;
}

.book-new {
  position: absolute;
  top: 5px;
  left: 5px;
  padding: 0 5px;
  border-radius: 999px;
  color: #fff;
  background: var(--ranch-danger);
  font-size: 10px;
  font-weight: var(--fw-700);
  line-height: 16px;
}

.book-rewards-modal {
  max-height: calc(100dvh - 32px);
}

.book-rewards-modal :deep(.n-card__content) {
  display: flex;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
}

.reward-list {
  display: flex;
  max-height: 60vh;
  min-height: 0;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
}

.reward-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr) 64px;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--c-border);
  border-radius: 12px;
}

.reward-row.is-claimable {
  border-color: color-mix(in srgb, var(--c-accent) 45%, var(--c-border));
  background: var(--ranch-blue-soft);
}

.reward-row.is-claimed {
  opacity: 0.55;
}

.reward-row__level {
  display: flex;
  flex-direction: column;
}

.reward-row__level b {
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.reward-row__level small {
  color: var(--c-text-dim);
  font-size: 11px;
}

.reward-row__items {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 6px 12px;
}

.reward-row__items > span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--c-text-dim);
  font-size: 12px;
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.reward-row__items img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.reward-row__state {
  color: var(--c-text-dim);
  font-size: 12px;
  text-align: right;
  white-space: nowrap;
}

.reward-row.is-claimable .reward-row__state {
  color: var(--c-accent);
  font-weight: var(--fw-600);
}

@media (max-width: 520px) {
  .reward-row {
    grid-template-columns: 64px minmax(0, 1fr);
  }

  .reward-row__state {
    grid-column: 2;
    text-align: left;
  }
}

.book-search { display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px;color:var(--c-text-dim);font-size:12px; }
.book-search input { width:min(230px,70%);height:32px; }
.ranch-book-rules { display:grid;gap:4px;margin-top:6px;color:var(--c-accent);font-size:12px; }
.normal-rewards { display:grid;gap:12px;font-size:13px; }
.normal-rewards>span { display:flex;align-items:center;gap:8px; }
.normal-rewards img { width:32px;height:32px;object-fit:contain; }
.book-detail-modal { width:min(420px,calc(100vw - 24px)); }
.book-detail { display:grid;justify-items:center;gap:12px;color:var(--c-text-dim);font-size:13px; }
.book-detail img { width:110px;height:110px;object-fit:contain; }
.book-detail strong { color:var(--c-accent); }
@keyframes ill-spin { to{transform:rotate(360deg)} }
.ill-grid { padding:4px 0 16px; }
@media(max-width:767px){.book-search input{height:28px;font-size:12px}.ranch-book-rules{font-size:10px}.ill-grid{padding:0;}}
</style>
