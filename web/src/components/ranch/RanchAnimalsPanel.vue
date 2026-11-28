<script setup lang="ts">
import RanchButton from '@/components/ranch/ui/RanchButton.vue'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { BUCKETS, formatCount, formatDuration, formatHours, RANCH_IMAGE, useRanchActions, useRanchClock, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchAnimalCard from '@/components/ranch/RanchAnimalCard.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRanchStore } from '@/stores/ranch'

const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('animals')
const { disabled, request } = useRanchActions()
const { remainingSeconds } = useRanchClock()

const penOrder: Record<string, number> = { 窝: 0, 棚: 1 }
const pens = computed<any[]>(() => (state.value?.facilities || [])
  .filter((f: any) => f.ranch)
  .sort((a: any, b: any) => (penOrder[a.name] ?? 2) - (penOrder[b.name] ?? 2)))
const animals = computed(() => pens.value.flatMap(f => (f.ranch.animals || []).map((animal: any) => ({ animal, pen: f.name }))))
const capacity = computed(() => pens.value.reduce((sum, f) => sum + (Number(f.ranch.capacity) || 0), 0))
const shelves = computed(() => pens.value.flatMap(f => f.ranch.shelves.filter((s: any) => s.canCollect).map((s: any) => ({ ...s, pen: f.name, key: `${f.id}:${s.slot}` }))))
const hazards = computed(() => pens.value.reduce((sum, f) => sum + (f.ranch.hazards?.length || 0), 0))

const canProduce = computed(() => animals.value.some(({ animal }) => animal.canProduce))
const canHarvest = computed(() => animals.value.some(({ animal }) => animal.canHarvest) || shelves.value.length > 0)

const summary = computed(() => [
  { key: 'harvest', label: '可收获', icon: 'i-carbon-wheat text-amber-600 dark:text-amber-400', value: animals.value.filter(({ animal }) => animal.canHarvest).length },
  { key: 'produce', label: '可生产', icon: 'i-carbon-circle-dash text-blue-600 dark:text-blue-400', value: animals.value.filter(({ animal }) => animal.canProduce).length },
  { key: 'blocked', label: '缺草', icon: 'i-carbon-warning-alt text-amber-600 dark:text-amber-400', value: animals.value.filter(({ animal }) => animal.grassBlocked).length },
  { key: 'clean', label: '待清理', icon: 'i-carbon-clean text-violet-500 dark:text-violet-300', value: hazards.value },
])
const stock = computed(() => [
  { key: 'grass', label: '牧草', image: RANCH_IMAGE(7001), value: formatCount(state.value?.grass ?? 0) },
  ...BUCKETS.map(bucket => ({ key: bucket.id, label: bucket.name, image: bucket.image, value: formatHours(state.value?.buckets?.find((b: any) => Number(b.id) === bucket.id)?.seconds ?? 0) })),
])

/** 倒计时已到但服务器尚未推进阶段时，显示阶段名而不是“0秒”。 */
function animalRemaining(animal: any) {
  const seconds = animal.nextAtMs ? remainingSeconds(animal.nextAtMs) : 0
  return seconds > 0 ? formatDuration(seconds) : ''
}
function target(animal: any) {
  return { ranchId: animal.ranchId, animalId: animal.id }
}
</script>

<template>
  <div class="personal-panel">
    <RanchGate @retry="refresh">
      <div class="personal-panel__card farm-card rounded-2xl !p-0">
        <div class="ranch-head panel-sticky">
          <h3 class="flex items-center gap-2 text-lg font-bold">
            <span class="i-carbon-pet-image-o text-blue-600" /> 动物详情
            <small class="ranch-head__count">{{ animals.length }} / {{ capacity }}</small>
          </h3>
          <div class="ranch-actions">
            <RanchButton :disabled="disabled || !hazards" @click="request('clean')">
              <span class="i-carbon-clean" />一键清理
            </RanchButton>
            <RanchButton :disabled="disabled || !canProduce" @click="request('produce', { all: true })">
              <span class="i-carbon-circle-dash" />一键生产
            </RanchButton>
            <RanchButton type="primary" :disabled="disabled || !canHarvest" @click="request('harvest', { all: true })">
              <span class="i-carbon-flash" />一键收获
            </RanchButton>
            <RanchButton circle quaternary title="刷新牧场" aria-label="刷新牧场" :loading="loading" @click="refresh">
              <template #icon>
                <span class="i-carbon-renew" />
              </template>
            </RanchButton>
          </div>
        </div>

        <div class="ranch-summary">
          <div class="ranch-summary__states">
            <span v-for="item in summary" :key="item.key" class="ranch-state" :class="{ 'is-zero': !item.value }">
              <span :class="item.icon" aria-hidden="true" />{{ item.label }}<b>{{ item.value }}</b>
            </span>
          </div>
          <div class="ranch-summary__stock">
            <span v-for="item in stock" :key="item.key" :title="item.label">
              <img :src="item.image" alt="">{{ item.label }}<b>{{ item.value }}</b>
            </span>
          </div>
        </div>

        <div class="p-4 sm:p-5">
          <div v-if="!animals.length" class="ranch-empty">
            <span class="i-carbon-pet-image-o" aria-hidden="true" />
            <strong>还没有饲养动物</strong>
            <p>在牧场商店购买幼崽，到背包里放养到窝或棚。</p>
            <BaseButton variant="secondary" size="sm" to="/ranch/shop">
              去牧场商店
            </BaseButton>
          </div>
          <section v-for="group in pens" v-else :key="group.id" class="pen-group"><div class="ranch-grid">
            <RanchAnimalCard
              v-for="animal in group.ranch.animals"
              :key="`${animal.ranchId}:${animal.id}`"
              :animal="animal"
              :pen="group.name"
              :remaining="animalRemaining(animal)"
              actionable
              :disabled="disabled"
              @produce="request('produce', target(animal))"
              @harvest="request('harvest', target(animal))"
              @feed="type => request('feed', { ...target(animal), bucketType: type })"
              @release="request('release', target(animal))"
            />
          </div></section>

          <section v-if="shelves.length" class="ranch-shelves" aria-label="待收产物">
            <h4><span class="i-carbon-box" aria-hidden="true" />待收产物</h4>
            <div class="ranch-shelves__list">
              <template v-for="shelf in shelves" :key="shelf.key">
                <span v-for="product in shelf.products" :key="`${shelf.key}:${product.id}`" class="ranch-product" :title="`${shelf.pen} · 货架 ${shelf.slot}`">
                  <img :src="product.image" alt="">{{ product.name }}<b>×{{ formatCount(product.count) }}</b>
                </span>
              </template>
            </div>
          </section>
        </div>
      </div>
    </RanchGate>
  </div>
</template>

<style scoped>
.ranch-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--c-border);
  border-radius: var(--ranch-card-radius) var(--ranch-card-radius) 0 0;
}

.ranch-head__count {
  color: var(--c-text-dim);
  font-size: 13px;
  font-weight: var(--fw-500);
  font-variant-numeric: tabular-nums;
}

.ranch-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ranch-actions :deep(.n-button__content) {
  gap: 4px;
}

.ranch-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--c-border);
  font-size: 13px;
}

.ranch-summary__states {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ranch-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px 3px 8px;
  border-radius: 999px;
  color: var(--c-text-dim);
  background: var(--c-bg);
  font-variant-numeric: tabular-nums;
}

.ranch-state b {
  margin-left: 2px;
  color: var(--c-text);
  font-weight: var(--fw-650);
}

.ranch-state.is-zero {
  opacity: 0.65;
}

.ranch-summary__stock {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  color: var(--c-text-dim);
}

.ranch-summary__stock > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.ranch-summary__stock img {
  width: 16px;
  height: 16px;
  object-fit: contain;
}

.ranch-summary__stock b {
  margin-left: 2px;
  color: var(--c-text);
  font-weight: var(--fw-650);
}

.ranch-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(152px, 1fr));
  gap: 12px;
}

.ranch-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 36px 16px;
  color: var(--c-text-dim);
  text-align: center;
}

.ranch-empty > span {
  margin-bottom: 4px;
  color: var(--c-text-dim);
  font-size: 30px;
}

.ranch-empty strong {
  color: var(--c-text);
  font-size: 15px;
}

.ranch-empty p {
  margin: 0 0 8px;
  font-size: 13px;
}

.ranch-shelves {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px dashed var(--c-border);
}

.ranch-shelves h4 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 10px;
  color: var(--c-text);
  font-size: 14px;
  font-weight: var(--fw-650);
}

.ranch-shelves__list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ranch-product {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px 4px 4px;
  border-radius: 10px;
  color: var(--c-text-dim);
  background: var(--c-bg);
  font-size: 13px;
}

.ranch-product img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.ranch-product b {
  color: var(--c-text);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 639px) {
  .ranch-head,
  .ranch-summary {
    padding-inline: 16px;
  }

  .ranch-actions {
    display: grid;
    width: 100%;
    grid-template-columns: repeat(3, minmax(0, 1fr)) auto;
  }

  .ranch-actions :deep(.n-button:not(.n-button--circle)) {
    padding-inline: 8px;
  }

  .ranch-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
}

@media (max-width: 400px) {
  .ranch-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.ranch-head { padding:16px;gap:16px; }
.ranch-head h3 { font-size:18px; }
.ranch-summary { padding:16px;background:color-mix(in srgb,var(--c-bg) 70%,var(--c-surface)); }
.ranch-grid { grid-template-columns:repeat(6,minmax(0,1fr));gap:12px; }
@media(max-width:1279px){.ranch-grid{grid-template-columns:repeat(5,minmax(0,1fr))}}
@media(max-width:1023px){.ranch-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media(max-width:767px){.ranch-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.ranch-head{padding:12px;align-items:flex-start}.ranch-actions{width:100%;display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.ranch-actions :deep(button){width:100%}.ranch-summary{padding:12px}.ranch-summary__stock{gap:8px}}
@media(max-width:639px){.ranch-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}

</style>
