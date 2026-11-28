<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import { formatCount, useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchAmountDialog from '@/components/ranch/RanchAmountDialog.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import CommerceItemImage from '@/components/ranch/ui/CommerceItemImage.vue'
import RanchButton from '@/components/ranch/ui/RanchButton.vue'
import EmptyState from '@/components/ranch/ui/RanchEmpty.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useRanchStore } from '@/stores/ranch'

const props = defineProps<{ tab: 'shop' | 'market' | 'cans', tabs?: { key: string, label: string, icon: string }[] }>()
defineEmits<{ 'select-tab': [key: string] }>()
const { state, loading, error: ranchError } = storeToRefs(useRanchStore())
const { disabled, request, purchase } = useRanchActions()

const shopId = ref(5)
const canSlot = ref(6)
const shelf = ref<number | 'all'>('all')
const autoPlace = ref(false)
const { refresh } = useRanchLoader(props.tab, () => ({ shopId: props.tab === 'shop' ? shopId.value : props.tab === 'cans' ? canSlot.value : undefined }))

const ACTION = { shop: 'buy', market: 'exchange', cans: 'buyCan' } as const
const VERB = { shop: '购买', market: '兑换', cans: '购买' } as const

const segments = computed(() => {
  if (props.tab === 'shop')
    return [{ key: 5, label: '幼崽' }, { key: 6, label: '饲料' }]
  if (props.tab === 'cans')
    return [{ key: 6, label: '常驻商品' }, { key: 7, label: '限时商品' }]
  const shelves = [...(state.value?.market?.shelves || [])].sort((a: any, b: any) => a.sort - b.sort)
  return [{ key: 'all' as const, label: '全部' }, ...shelves.map((s: any) => ({ key: s.id as number, label: s.name }))]
})
const segment = computed(() => props.tab === 'shop' ? shopId.value : props.tab === 'cans' ? canSlot.value : shelf.value)
function selectSegment(key: number | 'all') {
  if (props.tab === 'shop')
    shopId.value = key as number
  else if (props.tab === 'cans')
    canSlot.value = key as number
  else shelf.value = key
}

const allGoods = computed<any[]>(() => {
  if (props.tab === 'shop')
    return state.value?.shop?.goods || []
  if (props.tab === 'cans')
    return state.value?.canShop?.goods || []
  return state.value?.market?.goods || []
})
const goods = computed(() => props.tab === 'market' && shelf.value !== 'all' ? allGoods.value.filter(g => g.shelfId === shelf.value) : allGoods.value)

const status = computed(() => {
  if (props.tab === 'market') {
    const market = state.value?.market
    if (!market)
      return { text: '', tone: 'muted' as const }
    return market.present ? { text: '仓鼠驿站今日到访，可用便便兑换', tone: 'muted' as const } : { text: '仓鼠驿站当前未到访', tone: 'warning' as const }
  }
  return { text: props.tab === 'shop' ? '牧场商店 · 购买幼崽与饲料' : '罐头商城 · 使用罐头喂养动物', tone: 'muted' as const }
})
/** 余额栏只列当前商品实际用到的货币（集市同时用便便和松果，罐头商城可能用钻石）。 */
const currencies = computed(() => {
  const result = new Map<number, { id: number, name: string, image: string, amount: number | null }>()
  for (const good of allGoods.value) {
    const id = Number(good.price?.id)
    if (good.free || !id || result.has(id))
      continue
    const owned = state.value?.currencies?.find((c: any) => Number(c.id) === id)
    const balance = good.price.balance ?? owned?.count
    result.set(id, { id, name: good.price.name, image: good.price.image, amount: balance === null || balance === undefined ? null : Number(balance) })
  }
  return [...result.values()]
})
function maxCount(good: any) {
  const configuredMax = Number(good.maxCount)
  const remaining = good.remaining === null || good.remaining === undefined ? 999 : Number(good.remaining)
  const limit = Math.max(0, Math.min(Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : 999, Number.isFinite(remaining) ? remaining : 0))
  const price = Number(good?.price?.count) || 0
  const currency = state.value?.currencies?.find((entry: any) => Number(entry.id) === Number(good?.price?.id))
  const balance = good?.price?.balance ?? currency?.count
  if (!good?.free && price > 0 && balance !== null && balance !== undefined)
    return Math.max(0, Math.min(limit, Math.floor(Number(balance) / price)))
  return limit
}
function unavailableReason(good: any) {
  if (good.remaining === 0)
    return '已售罄'
  if (good.available && props.tab !== 'market' && maxCount(good) < 1)
    return `${good.price?.name || '余额'}不足`
  if (good.available)
    return ''
  if (good.requiredLevel && Number(state.value?.level) < Number(good.requiredLevel))
    return `需牧场 ${good.requiredLevel} 级`
  if (props.tab === 'market' && !state.value?.market?.present)
    return '未到访'
  return '暂不可购买'
}

const active = ref<any>(null)
const purchaseBusy = ref(false)
const purchaseCount = ref(1)
function purchaseBalance(good: any) {
  const currency = state.value?.currencies?.find((entry: any) => Number(entry.id) === Number(good?.price?.id))
  return good?.price?.balance ?? currency?.count
}
const purchaseQuoteLoading = computed(() => {
  const good = active.value
  return !!good && !good.free && Number(good.price?.count) > 0 && purchaseBalance(good) == null
})
const purchaseError = computed(() => {
  if (ranchError.value)
    return ranchError.value
  const good = active.value
  if (good && !good.free && Number(good.price?.count) > 0 && maxCount(good) < 1)
    return `${good.price?.name || '余额'}不足`
  return ''
})
function input(good: any, count: number) {
  return { goodsId: good.id, count, shopId: shopId.value, slotType: canSlot.value, autoPlace: props.tab === 'shop' && autoPlace.value }
}
function buy(good: any) {
  // 只能买一个时直接进入确认，省掉选数量这一步。
  if (maxCount(good) <= 1)
    void request(ACTION[props.tab], input(good, 1))
  else active.value = good
}
function submit(count: number) {
  const good = active.value
  active.value = null
  if (good)
    void request(ACTION[props.tab], input(good, count))
}
async function submitPurchase(count: number) {
  const good = active.value
  if (!good || purchaseBusy.value)
    return
  const quantity = Math.min(maxCount(good), Math.max(1, Math.floor(Number(count) || 1)))
  if (quantity < 1 || purchaseError.value)
    return
  purchaseBusy.value = true
  try {
    const success = await purchase(ACTION[props.tab], input(good, quantity))
    if (success)
      active.value = null
  }
  finally {
    purchaseBusy.value = false
  }
}
function priceCaption(good: any) {
  if (!good)
    return ''
  if (good.free)
    return '免费领取'
  const balance = good.price.balance === null || good.price.balance === undefined ? '' : ` · 余额 ${formatCount(good.price.balance)}`
  return `单价 ${formatCount(good.price.count)} ${good.price.name}${balance}`
}
function scaledCount(value: number | string, multiplier: number) {
  try {
    return (BigInt(String(value || 0)) * BigInt(multiplier)).toString()
  }
  catch {
    return String((Number(value) || 0) * multiplier)
  }
}
const purchaseCosts = computed(() => {
  const good = active.value
  if (!good || good.free || !good.price?.id)
    return []
  return [{ id: good.price.id, name: good.price.name, image: good.price.image, count: scaledCount(good.price.count, purchaseCount.value) }]
})
const purchaseRewards = computed(() => {
  const good = active.value
  if (!good)
    return []
  const rewards = Array.isArray(good.rewards) && good.rewards.length
    ? good.rewards
    : good.reward ? [good.reward] : []
  return rewards.map((reward: any) => ({
    id: reward.id,
    name: reward.name,
    image: reward.image,
    count: scaledCount(reward.count || 1, purchaseCount.value),
  }))
})
function openPurchase(good: any) {
  if (!good.available || disabled.value)
    return
  active.value = good
  purchaseCount.value = 1
}
</script>

<template>
  <div class="mall">
    <header class="shop-header">
      <div class="asset-strip"><div v-for="currency in currencies" :key="currency.id" class="asset-pill" :title="currency.name"><img :src="currency.image" :alt="currency.name"><span>{{ currency.amount === null ? '—' : formatCount(currency.amount) }}</span></div></div>
      <div class="shop-nav-row">
        <div class="shop-tabs" role="tablist" aria-label="商城分类"><button v-for="entry in tabs" :key="entry.key" type="button" role="tab" :aria-selected="tab === entry.key" :class="{sel:tab === entry.key}" :title="entry.label" :disabled="disabled && !loading && tab !== entry.key" @click="$emit('select-tab', entry.key)"><i :class="entry.icon" /><span>{{ entry.label }}</span></button></div>
        <button type="button" class="limited-refresh-button" :disabled="loading || disabled" title="刷新商品" aria-label="刷新商品" @click="refresh"><i class="i-carbon-renew" :class="{spinning:loading}" /><span>刷新</span></button>
      </div>
    </header>
    <RanchGate @retry="refresh">
      <p v-if="tab === 'market'" class="mall-status">{{ status.text }}</p>
      <section class="mall-filters" aria-label="商品分类">
        <div class="mall-filters__chips" role="group" aria-label="商品分类">
          <RanchButton
            v-for="entry in segments"
            :key="entry.key"
            size="small"
            :type="segment === entry.key ? 'primary' : 'default'"
            :secondary="segment !== entry.key"
            :disabled="disabled && segment !== entry.key"
            :aria-pressed="segment === entry.key"
            @click="selectSegment(entry.key)"
          >
            {{ entry.label }}
          </RanchButton>
        </div>
        <BaseSwitch v-if="tab === 'shop' && shopId === 5" v-model="autoPlace" label="购买后自动放养" :disabled="disabled" />
      </section>

      <EmptyState v-if="!goods.length && !loading" :title="tab === 'market' ? '集市暂无商品' : '暂无商品'" :description="tab === 'market' ? '仓鼠驿站到访时会上架新的商品' : '换个分类看看'" icon="i-carbon-store" />

      <section v-else class="goods-grid" aria-live="polite">
        <article v-for="good in goods" :key="good.id" class="goods-card" :class="{unavailable:!good.available}">
          <div class="goods-meta"><span>#{{ good.id }}<template v-if="good.remaining !== null && good.remaining !== undefined"> · 剩余 {{ good.remaining }}</template></span><b>{{ good.free ? '免费' : good.price.name }}</b></div>
          <div class="goods-image" :class="{bundle:good.rewards?.length > 1}">
            <template v-if="good.rewards?.length > 1"><div v-for="reward in good.rewards" :key="reward.id" class="goods-image-item"><img :src="reward.image" :alt="reward.name"><span>×{{ formatCount(reward.count) }}</span></div></template>
            <div v-else class="goods-image-item"><CommerceItemImage :src="good.reward.image" :alt="good.reward.name" size="lg" /><span v-if="Number(good.reward.count)>1">×{{ formatCount(good.reward.count) }}</span></div>
          </div>
          <h3>{{ good.name || good.reward.name }}</h3>
          <p>{{ !good.available ? unavailableReason(good) : good.requiredLevel > 1 ? '牧场 ' + good.requiredLevel + ' 级可购买' : good.reward.name }}</p>
          <div class="goods-price"><template v-if="!good.free"><img :src="good.price.image" :alt="good.price.name"><strong>{{ formatCount(good.price.count) }}</strong></template><strong v-else>免费</strong></div>
          <button type="button" :disabled="disabled || !good.available || tab !== 'market' && maxCount(good) < 1" @click="tab === 'market' ? buy(good) : openPurchase(good)">{{ !good.available || tab !== 'market' && maxCount(good) < 1 ? unavailableReason(good) : good.free ? '领取' : VERB[tab] }}</button>
        </article>
      </section>
    </RanchGate>

    <RanchAmountDialog
      v-if="tab === 'market'"
      :show="!!active"
      :title="`${VERB[tab]}${active?.name || active?.reward?.name || ''}`"
      :name="active ? `${active.reward.name} ×${formatCount(active.reward.count)}` : ''"
      :image="active?.reward?.image"
      :caption="priceCaption(active)"
      :max="active ? maxCount(active) : 1"
      :submit-text="VERB[tab]"
      @close="active = null"
      @submit="submit"
    />
    <PurchaseDialog
      v-else
      :show="!!active"
      :title="`${active?.free ? '领取' : '购买'}商品`"
      :name="active?.name || active?.reward?.name || ''"
      :image="active?.image || active?.reward?.image"
      :caption="priceCaption(active)"
      v-model:count="purchaseCount"
      :max="active && !purchaseQuoteLoading ? maxCount(active) : 1"
      :costs="purchaseCosts"
      :rewards="purchaseRewards"
      :loading="purchaseBusy"
      :quote-loading="purchaseQuoteLoading"
      :disabled="disabled && !!active"
      :error="purchaseError"
      :submit-text="active?.free ? '确认领取' : '确认购买'"
      @close="active = null"
      @submit="submitPurchase(purchaseCount)"
    />
  </div>
</template>

<style scoped>

.shop-page { min-height: 100%; }
.shop-header { display: flex; min-height: 70px; align-items: center; gap: 16px; padding: 12px 16px; border-bottom: 1px solid var(--c-border); background: color-mix(in srgb, var(--c-surface) 96%, transparent); }
.shop-title { display: flex; align-items: center; gap: 9px; }
.shop-title i { color: #3b82f6; font-size: 27px; }
.shop-title h1 { margin: 0; color: var(--c-text); font-size: 22px; font-weight: 700; }
.asset-strip { display: flex; min-width: 0; align-items: center; gap: 8px; }
.asset-pill { display: flex; align-items: center; gap: 6px; padding: 5px 9px; border-radius: 7px; background: color-mix(in srgb, var(--c-bg) 86%, var(--c-surface)); font-size: 12px; }
.asset-pill img { width: 18px; height: 18px; object-fit: contain; }
.asset-pill.gold { color: #b7791f; }.asset-pill.coupon { color: #0f9f6e; }.asset-pill.bean { color: #b7791f; }.asset-pill.diamond { color: #2875bd; }
.shop-nav-row { display: flex; margin-left: auto; align-items: center; gap: 8px; }
.shop-tabs { display: flex; align-items: center; padding: 3px; gap: 2px; border: 1px solid var(--c-border); border-radius: 9px; background: var(--c-surface); box-shadow: none; }
.shop-tabs button { display: inline-flex; min-height: 34px; align-items: center; gap: 6px; padding: 0 11px; color: var(--c-text-dim); border: 0; border-radius: 7px; background: transparent; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.shop-tabs button > i,
.shop-tabs button > img { width: 15px; height: 15px; flex: 0 0 15px; object-fit: contain; }
.shop-tabs button.sel { color: #fff; background: #3b82f6; }
.limited-refresh-button { display: inline-flex; height: 40px; flex: 0 0 auto; align-items: center; justify-content: center; gap: 6px; padding: 0 13px; color: #fff; border: 0; border-radius: 8px; background: #3b82f6; font: inherit; font-size: 12px; font-weight: 650; cursor: pointer; box-shadow: 0 3px 8px rgba(59, 130, 246, .18); }
.limited-refresh-button:hover:not(:disabled) { background: #2563eb; }
.limited-refresh-button:disabled { cursor: wait; }
.limited-refresh-button > i { width: 15px; height: 15px; flex: 0 0 15px; }
.limited-refresh-button > i.spinning { animation: shop-refresh-spin .65s linear infinite; }
@keyframes shop-refresh-spin { to { transform: rotate(360deg); } }
.goods-grid { display: grid; padding: 8px; grid-template-columns: repeat(5, minmax(0, 1fr)); align-items: start; gap: 8px; }
.goods-card { position: relative; display: flex; min-height: 228px; overflow: hidden; flex-direction: column; align-items: center; border: 1px solid #bfdbfe; border-radius: 8px; background: color-mix(in srgb, #eff6ff 50%, var(--c-surface)); }
.goods-card.unavailable { opacity: .72; }
.goods-meta { display: flex; width: 100%; justify-content: space-between; padding: 4px 7px; color: #8b7b43; font-size: 9px; }
.goods-meta b { font-weight: 650; }
.goods-image { display: grid; width: 100%; height: 94px; place-items: center; }
.goods-image-item { position: relative; display: grid; place-items: center; }
.goods-image img { width: 72px; height: 72px; object-fit: contain; }
.goods-image.bundle { display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px; }
.goods-image.bundle .goods-image-item { width: 58px; height: 66px; border-radius: 7px; background: color-mix(in srgb, var(--c-surface) 82%, transparent); }
.goods-image.bundle img { width: 48px; height: 48px; }
.goods-image-item span { position: absolute; right: -2px; bottom: 0; min-width: 22px; padding: 1px 4px; color: #fff; border-radius: 5px; background: #3b82f6; font-size: 9px; font-weight: 700; text-align: center; }
.goods-image i { color: #3b82f6; font-size: 42px; }
.goods-card h3 { max-width: 100%; margin: 0; padding: 0 8px; color: var(--c-text); font-size: 13px; font-weight: 700; line-height: 18px; text-align: center; }
.goods-card p { display: -webkit-box; max-width: 100%; min-height: 26px; margin: 4px 0 0; overflow: hidden; padding: 0 8px; color: var(--c-text-dim); font-size: 9px; line-height: 1.45; text-align: center; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.goods-price { display: flex; margin-top: auto; align-items: center; gap: 5px; padding: 6px; color: #b7791f; }
.goods-price img { width: 16px; height: 16px; object-fit: contain; }
.goods-price strong { font-size: 12px; }
.goods-card > button { width: calc(100% - 16px); min-height: 28px; margin: 0 8px 8px; color: #2563eb; border: 0; border-radius: 6px; background: #dbeafe; font: inherit; font-size: 11px; font-weight: 650; cursor: pointer; }
.goods-card > button:not(:disabled):hover { color: #fff; background: #3b82f6; }.goods-card > button:disabled { cursor: not-allowed; }
.shop-empty { display: flex; min-height: 260px; align-items: center; justify-content: center; gap: 8px; color: var(--c-text-dim); font-size: 14px; }.shop-empty.error { color: #dc2626; }
@media (max-width: 1200px) { .goods-grid { grid-template-columns: repeat(3, minmax(180px, 1fr)); } }
@media (max-width: 760px) { .shop-header { flex-wrap: wrap; }.asset-strip { order: 3; width: 100%; overflow-x: auto; }.shop-nav-row { margin-left: auto; }.goods-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 520px) { .shop-header { padding: 10px 8px; }.shop-title h1 { font-size: 20px; }.shop-nav-row { width: 100%; justify-content: space-between; }.shop-tabs { width: auto; overflow: hidden; }.shop-tabs button { width: 34px; height: 34px; min-height: 34px; flex: 0 0 34px; justify-content: center; padding: 0; }.shop-tabs button span { display: none; }.shop-tabs button > i, .shop-tabs button > img { width: 16px; height: 16px; flex-basis: 16px; }.limited-refresh-button { width: 34px; height: 34px; padding: 0; }.limited-refresh-button span { display: none; }.goods-grid { padding: 8px 2px; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }.goods-card { min-height: 216px; }.goods-image { height: 84px; }.goods-image img { width: 64px; height: 64px; } }

.mall { min-width:0; padding-bottom: 16px; }
.shop-header { padding: 0 0 14px; min-height: 52px; background: transparent; }
.goods-grid { grid-template-columns: repeat(5,minmax(0,1fr)); padding:8px 0; gap:8px; }
.goods-image :deep(.item-image) { width:72px; height:72px; }
.mall-filters { display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding-top:14px; }
.mall-filters__chips { display:flex;flex-wrap:wrap;gap:6px; }
@media(max-width:1200px){.goods-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:760px){.goods-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.shop-header{padding:0 0 12px;flex-wrap:wrap}.asset-strip{order:0;width:auto;flex-wrap:wrap;overflow:visible}}
@media(max-width:520px){.goods-image :deep(.item-image){width:64px;height:64px}}
.goods-image :deep(.item-image){border:0;border-radius:0;background:transparent}.goods-image :deep(.item-image img){width:100%;height:100%}.mall-status{margin:12px 0 0;color:var(--c-text-dim);font-size:12px}

/* Keep the ranch mall as compact as the farm mall while preserving readable controls. */
.goods-grid { grid-template-columns: repeat(7, minmax(0, 1fr)); padding: 6px 0; gap: 6px; }
.goods-card { min-height: 176px; border-radius: 7px; }
.goods-meta { padding: 3px 6px; font-size: 8px; }
.goods-image { height: 64px; }
.goods-image img, .goods-image :deep(.item-image) { width: 50px; height: 50px; }
.goods-image.bundle .goods-image-item { width: 44px; height: 48px; }
.goods-image.bundle img { width: 36px; height: 36px; }
.goods-image i { font-size: 34px; }
.goods-card h3 { padding: 0 6px; font-size: 11px; line-height: 14px; }
.goods-card p { min-height: 22px; margin-top: 3px; padding: 0 6px; font-size: 9px; line-height: 1.25; }
.goods-price { gap: 4px; padding: 4px; }
.goods-price img { width: 13px; height: 13px; }
.goods-price strong { font-size: 11px; }
.goods-card > button { width: calc(100% - 12px); min-height: 26px; margin: 0 6px 6px; border-radius: 5px; font-size: 10px; }
@media (max-width: 1500px) { .goods-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
@media (max-width: 1200px) { .goods-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
@media (max-width: 980px) { .goods-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (max-width: 760px) { .goods-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 520px) { .goods-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 6px 0; gap: 6px; } .goods-card { min-height: 164px; } .goods-image { height: 54px; } .goods-image img, .goods-image :deep(.item-image) { width: 44px; height: 44px; } }
</style>
