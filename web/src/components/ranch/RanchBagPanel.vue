<script setup lang="ts">
import RanchButton from '@/components/ranch/ui/RanchButton.vue'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { formatCount, formatDuration, useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchAmountDialog from '@/components/ranch/RanchAmountDialog.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ranch/ui/RanchEmpty.vue'
import { useRanchStore } from '@/stores/ranch'

type Category = 'all' | 'product' | 'cub' | 'can' | 'other'
const CATEGORIES: Array<{ value: Category, label: string, icon: string }> = [
  { value: 'all', label: '全部', icon: 'i-carbon-list-boxes' },
  { value: 'product', label: '产物', icon: 'i-carbon-wheat' },
  { value: 'cub', label: '幼崽', icon: 'i-carbon-pet-image-o' },
  { value: 'can', label: '罐头', icon: 'i-carbon-flash' },
  { value: 'other', label: '其他', icon: 'i-carbon-box' },
]
const SHORT: Record<Exclude<Category, 'all'>, string> = { product: '产物', cub: '幼崽', can: '罐头', other: '道具' }

const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('bag')
const { disabled, request } = useRanchActions()

const items = computed<any[]>(() => state.value?.bag || [])
const pens = computed<any[]>(() => (state.value?.facilities || []).filter((f: any) => f.ranch && f.state !== 2))
const category = ref<Category>('all')
const failed = ref<Record<string, boolean>>({})

function categoryOf(item: any): Exclude<Category, 'all'> {
  if (item.can)
    return 'can'
  if (item.animalId)
    return 'cub'
  if (item.product || item.canSell || [106, 107].includes(Number(item.type)))
    return 'product'
  return 'other'
}
const counts = computed(() => {
  const result: Record<Category, number> = { all: items.value.length, product: 0, cub: 0, can: 0, other: 0 }
  for (const item of items.value)
    result[categoryOf(item)]++
  return result
})
const filtered = computed(() => category.value === 'all' ? items.value : items.value.filter(item => categoryOf(item) === category.value))
const sellable = computed(() => items.value.some(item => item.canSell))

function action(item: any) {
  if (item.locked)
    return null
  if (item.can)
    return { key: 'useCan', label: '添加', title: '添加到罐头桶', submit: '添加到罐头桶' }
  if (item.animalId)
    return { key: 'place', label: '放养', title: `放养${item.name}`, submit: '放养' }
  if (item.canSell)
    return { key: 'sell', label: '出售', title: `出售${item.name}`, submit: '出售' }
  return null
}

const active = ref<any>(null)
const destination = ref<string>('')
const activeAction = computed(() => active.value ? action(active.value) : null)
const activeMax = computed(() => {
  const item = active.value
  if (!item)
    return 1
  const owned = Math.min(2147483647, Number(item.count) || 1)
  if (activeAction.value?.key !== 'place')
    return owned
  const pen = pens.value.find(f => f.id === destination.value)
  return pen ? Math.max(1, Math.min(owned, pen.ranch.capacity - pen.ranch.count)) : owned
})
const penOptions = computed(() => pens.value.map(f => ({
  label: `${f.name}（${f.ranch.count} / ${f.ranch.capacity}）`,
  value: f.id,
  disabled: f.ranch.count >= f.ranch.capacity,
})))

function open(item: any) {
  active.value = item
  destination.value = penOptions.value.find(option => !option.disabled)?.value || ''
}
function submit(count: number) {
  const item = active.value
  const chosen = activeAction.value
  active.value = null
  if (item && chosen)
    void request(chosen.key, { uid: item.uid, itemId: item.id, ranchId: chosen.key === 'place' ? destination.value : undefined, count })
}
function caption(item: any) {
  if (!item)
    return ''
  if (item.can?.speed_up_secs)
    return `每个可加速 ${formatDuration(item.can.speed_up_secs)} · 库存 ${formatCount(item.count)}`
  const price = item.sellPrices?.[0]
  return price ? `单价 ${formatCount(price.count)} ${price.name} · 库存 ${formatCount(item.count)}` : `库存 ${formatCount(item.count)}`
}
watch(category, () => failed.value = {})
</script>

<template>
  <div class="personal-panel">
    <div class="flex shrink-0 items-center justify-between gap-3">
      <h2 class="bag-heading">
        <span class="i-carbon-inventory-management" /> 我的背包
      </h2>
      <div class="flex items-center gap-2">
        <span v-if="items.length" class="text-sm text-gray-500">共 {{ items.length }} 种物品</span>
        <RanchButton circle quaternary size="small" title="刷新背包" aria-label="刷新背包" :loading="loading" @click="refresh">
          <template #icon>
            <span class="i-carbon-renew" />
          </template>
        </RanchButton>
      </div>
    </div>

    <RanchGate @retry="refresh">
      <EmptyState v-if="!items.length" title="牧场背包是空的" description="在牧场商店购买幼崽或罐头后会出现在这里" icon="i-carbon-box" />

      <div v-else class="personal-panel__card bag-card farm-card rounded-2xl">
        <div class="bag-toolbar panel-sticky">
          <div class="bag-categories" role="group" aria-label="背包分类">
            <RanchButton
              v-for="cat in CATEGORIES"
              :key="cat.value"
              size="small"
              :type="category === cat.value ? 'primary' : 'default'"
              :secondary="category !== cat.value"
              :aria-pressed="category === cat.value"
              @click="category = cat.value"
            >
              <span :class="cat.icon" class="mr-1.5" />{{ cat.label }}<span class="ml-1 text-xs opacity-70">({{ counts[cat.value] }})</span>
            </RanchButton>
          </div>
          <RanchButton size="small" type="warning" secondary :disabled="disabled || !sellable" @click="request('sell', { all: true })">
            <span class="i-carbon-shopping-cart-arrow-down mr-1" />出售全部产物
          </RanchButton>
        </div>

        <EmptyState v-if="!filtered.length" bare title="这个分类暂无物品" icon="i-carbon-box" />
        <div v-else class="bag-grid">
          <article v-for="item in filtered" :key="item.uid" class="bag-item">
            <span class="bag-item__id">#{{ item.id }}</span>
            <div class="bag-item__thumb">
              <img v-if="item.image && !failed[item.uid]" :src="item.image" :alt="item.name" loading="lazy" @error="failed[item.uid] = true">
              <span v-else class="bag-item__fallback">{{ (item.name || '物').slice(0, 1) }}</span>
              <span v-if="item.locked" class="bag-item__lock" title="已锁定"><span class="i-carbon-locked" /></span>
            </div>
            <strong class="bag-item__name" :title="item.name">{{ item.name }}</strong>
            <div class="bag-item__meta">
              <span class="bag-type" :class="`bag-type--${categoryOf(item)}`">{{ SHORT[categoryOf(item)] }}</span>
              <span v-if="item.giantCub" class="is-giant">巨大</span>
              <span v-if="item.product?.weightX10">{{ (item.product.weightX10 / 100).toFixed(2).replace(/\.?0+$/, '') }}kg</span>
              <span v-if="item.sellPrices?.[0]" title="单价">{{ formatCount(item.sellPrices[0].count) }}{{ item.sellPrices[0].name }}</span>
              <span v-if="item.locked" class="is-locked">已锁定</span>
            </div>
            <footer class="bag-item__foot">
              <span class="bag-item__qty"><small>×</small>{{ formatCount(item.count) }}</span>
              <RanchButton v-if="action(item)" size="tiny" :type="action(item)!.key === 'sell' ? 'default' : 'primary'" secondary :disabled="disabled" :title="action(item)!.title" @click="open(item)">
                {{ action(item)!.label }}
              </RanchButton>
            </footer>
          </article>
        </div>
      </div>
    </RanchGate>

    <RanchAmountDialog
      :show="!!active"
      :title="activeAction?.title || ''"
      :name="active?.name || ''"
      :image="active?.image"
      :caption="caption(active)"
      :max="activeMax"
      :ready="activeAction?.key !== 'place' || !!destination"
      :submit-text="activeAction?.submit"
      @close="active = null"
      @submit="submit"
    >
      <BaseSelect v-if="activeAction?.key === 'place'" v-model="destination" label="放养到" :options="penOptions" placeholder="选择窝或棚" />
      <p v-if="activeAction?.key === 'place' && !penOptions.some(option => !option.disabled)" class="bag-hint">
        所有窝和棚都已住满，先收获或升级设施。
      </p>
    </RanchAmountDialog>
  </div>
</template>

<style scoped>
.bag-card {
  --bag-pad: 16px;
  padding: var(--bag-pad);
}

@media (min-width: 640px) {
  .bag-card {
    --bag-pad: 20px;
  }
}

.bag-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: calc(-1 * var(--bag-pad)) calc(-1 * var(--bag-pad)) 14px;
  padding: 12px var(--bag-pad);
  border-radius: var(--ranch-card-radius) var(--ranch-card-radius) 0 0;
  background: var(--c-bg);
  box-shadow: 0 1px 0 var(--c-border);
}

.bag-categories {
  display: flex;
  min-width: 0;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
}

.bag-categories :deep(.n-button) {
  flex: none;
}

.bag-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  grid-auto-rows: 1fr;
  gap: 14px;
}

.bag-item {
  position: relative;
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 16px 12px 12px;
  border: 1px solid var(--c-border);
  border-radius: var(--ranch-card-radius);
  background: var(--c-surface);
  box-shadow:
    inset 0 1px 0 var(--c-surface-raised),
    var(--ranch-shadow);
  text-align: center;
}

.bag-item__thumb {
  position: relative;
  display: grid;
  width: 72px;
  height: 72px;
  margin-bottom: 8px;
  place-items: center;
  border-radius: 18px;
  background: var(--c-bg);
}

.bag-item__thumb img {
  max-width: 56px;
  max-height: 56px;
  object-fit: contain;
}

.bag-item__fallback {
  color: var(--c-text-dim);
  font-size: 24px;
  font-weight: var(--fw-700);
}

.bag-item__lock {
  position: absolute;
  top: -6px;
  left: -6px;
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border-radius: 999px;
  color: #fff;
  background: var(--ranch-warning);
  box-shadow: 0 0 0 2px var(--c-surface-soft);
  font-size: 12px;
}

.bag-item__name {
  width: 100%;
  overflow: hidden;
  color: var(--c-text);
  font-size: 14px;
  font-weight: var(--fw-650);
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bag-item__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px 8px;
  color: var(--c-text-dim);
  font-size: 11px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
}

.bag-item__meta .is-giant {
  color: #b07a0c;
  font-weight: var(--fw-650);
}

.bag-item__meta .is-locked {
  color: var(--ranch-warning);
  font-weight: var(--fw-600);
}

.bag-type {
  padding: 0 6px;
  border-radius: 5px;
  font-weight: var(--fw-600);
}

.bag-type--product {
  color: var(--ranch-danger);
  background: var(--ranch-danger-soft);
}

.bag-type--cub {
  color: var(--c-accent);
  background: var(--ranch-blue-soft);
}

.bag-type--can {
  color: var(--c-accent);
  background: var(--ranch-blue-soft);
}

.bag-type--other {
  color: var(--c-text-dim);
  background: var(--c-bg);
}

.bag-item__foot {
  display: flex;
  width: 100%;
  min-height: 34px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px dashed var(--c-border);
}

.bag-item__qty {
  min-width: 0;
  overflow: hidden;
  color: var(--c-text);
  font-size: 16px;
  font-weight: var(--fw-700);
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.bag-item__qty small {
  margin-right: 1px;
  color: var(--c-text-dim);
  font-size: 12px;
  font-weight: var(--fw-600);
}

.bag-hint {
  margin: 0;
  color: var(--ranch-warning);
  font-size: 12px;
}

@media (max-width: 520px) {
  .bag-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
}

.bag-heading { display:flex;align-items:center;gap:8px;font-size:24px;font-weight:700; }
.bag-toolbar { margin:0 0 16px;padding:0;background:transparent;box-shadow:none; }
.bag-categories { flex-wrap:wrap;overflow:visible;gap:6px; }
.bag-grid { grid-template-columns:repeat(6,minmax(0,1fr));gap:16px; }
.bag-item { padding:12px;border-radius:8px;box-shadow:none;gap:4px; }
.bag-item__id { position:absolute;top:8px;left:8px;color:var(--c-text-dim);font-size:11px; }
.bag-item__thumb { width:64px;height:64px;margin-top:24px;margin-bottom:8px;border-radius:50%; }
.bag-item__thumb img { max-width:64px;max-height:64px; }
.bag-item__meta { font-size:12px; }
.bag-type { padding:0;color:var(--c-text-dim);background:transparent; }
.bag-item__foot { border:0;padding-top:8px;min-height:24px;justify-content:center; }
.bag-item__qty { font-size:14px;font-weight:500; }
.bag-item__foot :deep(button) { position:absolute;top:4px;right:4px;min-height:20px;padding:2px 5px;font-size:10px; }
@media(max-width:1279px){.bag-grid{grid-template-columns:repeat(5,minmax(0,1fr))}}
@media(max-width:1023px){.bag-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media(max-width:767px){.bag-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.bag-heading{font-size:20px}}
@media(max-width:639px){.bag-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.bag-toolbar{align-items:flex-start}.bag-categories :deep(.n-button){padding:5px 9px}}

</style>
