<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import MysteryShopOfferModal from '@/components/MysteryShopOfferModal.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useMysteryShopStore } from '@/stores/mystery-shop'
import { useShopStore } from '@/stores/shop'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { CURRENCY_ICONS } from '@/utils/currency-icons'

type ShopTab = 'pet' | 'avatar' | 'props' | 'svip' | 'limited'

const shopStore = useShopStore()
const mysteryStore = useMysteryShopStore()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const toast = useToastStore()
const route = useRoute()
const router = useRouter()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)

const activeTab = ref<ShopTab>('pet')
const buying = ref(false)
const pendingGoods = ref<any>(null)
const buyCount = ref(1)
const limitedRefreshLoading = ref(false)
const showMysteryOffer = ref(false)

const avatarFrameImages: Record<number, string> = {
  2130: '/game-config/seed_images_named/seed_images/2130.png',
  2131: '/game-config/seed_images_named/seed_images/2131.png',
}

const tabs = [
  { key: 'pet' as const, label: '宠物商店', icon: 'i-fas-dog' },
  { key: 'avatar' as const, label: '头像商城', icon: 'i-carbon-user-avatar' },
  { key: 'props' as const, label: '道具商城', icon: 'i-carbon-shopping-cart' },
  { key: 'svip' as const, label: 'SVIP商城', icon: 'i-fas-crown' },
  { key: 'limited' as const, label: '限时商城', image: CURRENCY_ICONS.diamond },
]

const assets = computed(() => [
  { label: '金币', value: shopStore.currencyLoaded && currentAccount.value?.running ? Number(shopStore.userGold || 0) : 0, icon: CURRENCY_ICONS.gold, tone: 'gold' },
  { label: '点券', value: shopStore.currencyLoaded && currentAccount.value?.running ? Number(shopStore.userTicket || 0) : 0, icon: CURRENCY_ICONS.coupon, tone: 'coupon' },
  { label: '金豆豆', value: shopStore.currencyLoaded && currentAccount.value?.running ? Number(shopStore.userGoldBean || 0) : 0, icon: CURRENCY_ICONS.goldBean, tone: 'bean' },
  { label: '钻石', value: shopStore.currencyLoaded && currentAccount.value?.running ? Number(shopStore.userDiamond || 0) : 0, icon: CURRENCY_ICONS.diamond, tone: 'diamond' },
])

const goods = computed<any[]>(() => {
  if (activeTab.value === 'pet') return shopStore.petGoods
  if (activeTab.value === 'avatar') return shopStore.decorationGoods
  if (activeTab.value === 'props') return shopStore.mallGoods
  if (activeTab.value === 'svip') return shopStore.svipGoods
  return shopStore.limitedGoods
})

const loading = computed(() => {
  if (activeTab.value === 'pet') return shopStore.petLoading
  if (activeTab.value === 'avatar') return shopStore.decorationLoading
  if (activeTab.value === 'props') return shopStore.mallLoading
  if (activeTab.value === 'svip') return shopStore.svipLoading
  return shopStore.limitedLoading
})

const error = computed(() => {
  if (activeTab.value === 'pet') return shopStore.petError
  if (activeTab.value === 'avatar') return shopStore.decorationError
  if (activeTab.value === 'props') return shopStore.mallError
  if (activeTab.value === 'svip') return shopStore.svipError
  return shopStore.limitedError
})

function formatNumber(value: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}

function goodsId(item: any) {
  return item.goodsId || item.id || item.itemId || '-'
}

function goodsImage(item: any) {
  const itemId = Number(item.itemId || item.goodsId || item.id || 0)
  return item.image || item.images?.[0] || avatarFrameImages[itemId] || ''
}

function goodsImages(item: any) {
  const images = Array.isArray(item.images) ? item.images.filter(Boolean) : []
  if (images.length) return images
  const image = goodsImage(item)
  return image ? [image] : []
}

function currencyMeta(item: any) {
  const currencyId = Number(item.currencyId || 0)
  if (currencyId === 1004) return { label: item.currencyName || '钻石', icon: CURRENCY_ICONS.diamond }
  if (currencyId === 1002) return { label: item.currencyName || '点券', icon: CURRENCY_ICONS.coupon }
  if (currencyId === 1005) return { label: item.currencyName || '金豆豆', icon: CURRENCY_ICONS.goldBean }
  if (item.isGoldenBean) return { label: '金豆豆', icon: CURRENCY_ICONS.goldBean }
  if (activeTab.value === 'props' || activeTab.value === 'svip') return { label: '点券', icon: CURRENCY_ICONS.coupon }
  return { label: '金币', icon: CURRENCY_ICONS.gold }
}

function isSoldOut(item: any) {
  return !!item.isSoldOut || (Number(item.limitCount) > 0 && Number(item.boughtNum) >= Number(item.limitCount))
}

function currencyBalance(item: any) {
  const currencyId = Number(item.currencyId || 0)
  if (currencyId === 1004) return shopStore.diamondLoaded ? Number(shopStore.userDiamond || 0) : null
  if (currencyId === 1002) return shopStore.currencyLoaded ? Number(shopStore.userTicket || 0) : null
  if (currencyId === 1005) return shopStore.currencyLoaded ? Number(shopStore.userGoldBean || 0) : null
  if (currencyId === 1001) return shopStore.currencyLoaded ? Number(shopStore.userGold || 0) : null
  if (activeTab.value === 'props' || activeTab.value === 'svip') return shopStore.currencyLoaded ? Number(shopStore.userTicket || 0) : null
  return shopStore.currencyLoaded ? Number(shopStore.userGold || 0) : null
}

function unitPrice(item: any) {
  return Math.max(0, Number(item?.price) || 0)
}

function purchaseLimit(item: any) {
  const configured = Number(item?.limitCount) || 0
  if (configured <= 0) return 999
  const bought = Math.max(0, Number(item?.boughtNum) || 0)
  return Math.max(0, Number(item?.remainingNum ?? configured - bought) || 0)
}

function purchaseMax(item: any) {
  const limit = Math.max(0, purchaseLimit(item))
  const price = unitPrice(item)
  const balance = currencyBalance(item)
  if (price > 0 && balance !== null)
    return Math.max(0, Math.min(limit, Math.floor(balance / price)))
  return limit
}

const purchaseQuoteLoading = computed(() => {
  const item = pendingGoods.value
  return !!item && item.isFree !== true && item.free !== true && unitPrice(item) > 0 && currencyBalance(item) === null
})

function hasInsufficientBalance(item: any, count = 1) {
  if (item?.isFree === true || item?.free === true) return false
  const price = unitPrice(item)
  const balance = currencyBalance(item)
  return price > 0 && balance !== null && price * Math.max(1, Number(count) || 1) > balance
}

function limitStatusLabel(item: any) {
  if (!item.limitLabel) return ''
  if (item.purchaseStateKnown !== true) return item.limitLabel
  const bought = Math.max(0, Number(item.boughtNum) || 0)
  const remaining = Math.max(0, Number(item.remainingNum ?? (Number(item.limitCount) - bought)) || 0)
  return `${item.limitLabel} · 已购 ${bought} · 剩余 ${remaining}`
}

function canBuy(item: any) {
  return item.owned !== true && item.canBuy !== false && item.unlocked !== false && !isSoldOut(item) && !hasInsufficientBalance(item)
}

function buyButtonLabel(item: any) {
  if (item.owned === true) return '已拥有'
  if (isSoldOut(item)) return '已售罄'
  if (item.unlocked === false) return '未解锁'
  if (item.membershipRequired) return '需要 SVIP'
  if (item.canBuy === false) return item.unavailableReason || '当前不可购买'
  if (activeTab.value !== 'limited' && item.boughtNum) return '已拥有'
  if (hasInsufficientBalance(item)) return `${currencyMeta(item).label}不足`
  return '购买'
}

async function loadCurrent(force = false) {
  if (!currentAccountId.value) {
    shopStore.clearShopData()
    return
  }
  if (activeTab.value === 'pet') await shopStore.fetchPetGoods(force)
  else if (activeTab.value === 'avatar') await shopStore.fetchDecorationGoods(force)
  else if (activeTab.value === 'props') await shopStore.fetchMallGoods(force)
  else if (activeTab.value === 'svip') await shopStore.fetchSvipGoods(force)
  else await shopStore.fetchLimitedGoods(force)
}

async function refreshLimitedData() {
  if (!currentAccountId.value || limitedRefreshLoading.value)
    return
  limitedRefreshLoading.value = true
  try {
    await Promise.allSettled([
      shopStore.fetchLimitedGoods(true),
      shopStore.fetchDiamondBalance(true),
    ])
  }
  finally {
    limitedRefreshLoading.value = false
  }
}

async function loadShopEntry() {
  if (!currentAccountId.value) {
    shopStore.clearShopData()
    return
  }
  await Promise.allSettled([
    shopStore.fetchBalances(),
    shopStore.fetchDiamondBalance(),
    loadCurrent(),
  ])
}

async function openMysteryOffer() {
  if (!currentAccountId.value)
    return
  showMysteryOffer.value = true
  await Promise.allSettled([
    mysteryStore.fetchAutoBuySetting(String(currentAccountId.value)),
    mysteryStore.fetchMysteryShop(String(currentAccountId.value)),
    statusStore.fetchStatus(String(currentAccountId.value)),
  ])
}

function closeMysteryOffer() {
  showMysteryOffer.value = false
  if (route.query.mystery) {
    const query = { ...route.query }
    delete query.mystery
    delete query.notice
    router.replace({ query })
  }
}

function markLimitedSoldOut(goodsIdValue: string | number, accountId: string) {
  if (currentAccountId.value !== accountId) return
  const target = shopStore.limitedGoods.find(item => Number(goodsId(item)) === Number(goodsIdValue))
  if (!target) return
  target.isSoldOut = true
  target.canBuy = false
  target.purchaseStateKnown = true
  target.boughtNum = Number(target.limitCount) || target.boughtNum || 0
  target.remainingNum = 0
}

function openBuy(item: any) {
  if (!canBuy(item)) return
  pendingGoods.value = item
  buyCount.value = 1
}

const purchaseCosts = computed(() => {
  const item = pendingGoods.value
  if (!item || item.isFree === true || item.free === true || unitPrice(item) <= 0) return []
  const currency = currencyMeta(item)
  return [{ id: item.currencyId || currency.label, name: currency.label, image: currency.icon, count: unitPrice(item) * Math.max(1, Number(buyCount.value) || 1) }]
})

const purchaseRewards = computed(() => {
  const item = pendingGoods.value
  if (!item) return []
  const rewards = Array.isArray(item.contents) && item.contents.length
    ? item.contents
    : Array.isArray(item.rewards) && item.rewards.length
      ? item.rewards
      : item.reward ? [item.reward] : []
  const items = rewards.length ? rewards : [{
    id: item.itemId || goodsId(item),
    name: item.name || '商品',
    image: goodsImage(item),
    count: 1,
  }]
  return items.map((reward: any) => ({
    id: reward.id || reward.itemId,
    name: reward.name || item.name || '商品',
    image: reward.image || item.image || goodsImage(item),
    count: (Number(reward.count) || 1) * Math.max(1, Number(buyCount.value) || 1),
  }))
})

const purchaseError = computed(() => {
  const item = pendingGoods.value
  if (!item) return ''
  if (hasInsufficientBalance(item, buyCount.value)) return `${currencyMeta(item).label}不足`
  return ''
})

async function confirmBuy() {
  if (!pendingGoods.value || buying.value) return
  const purchaseAccountId = currentAccountId.value
  const purchaseTab = activeTab.value
  const item = pendingGoods.value
  const count = Math.min(purchaseMax(item), Math.max(1, Math.floor(Number(buyCount.value) || 1)))
  if (!purchaseAccountId || purchaseMax(item) < 1 || hasInsufficientBalance(item, count)) return
  const purchaseSlotType = purchaseTab === 'svip' ? 4 : purchaseTab === 'limited' ? 5 : 0
  buying.value = true
  try {
    // V2 mall goods and the legacy pet shop use different purchase protocols.
    // The pet tab can contain both, so route by the normalized purchaseType
    // supplied by the backend instead of by the active tab alone.
    const result = item.purchaseType === 'mall'
      ? await shopStore.buyMallGoods(goodsId(item), count, { id: item.currencyId, count: item.price }, purchaseSlotType)
      : await shopStore.buyGoods(goodsId(item), count, Number(item.price || 0))
    if (currentAccountId.value !== purchaseAccountId) return
    if (result?.ok === false) throw new Error(result.error || '购买失败')
    toast.success(`${item.isFree === true || item.free === true ? '已领取' : '已购买'} ${item.name || '商品'} ×${count}`)
    pendingGoods.value = null
    await Promise.allSettled([
      loadCurrent(true),
      shopStore.fetchBalances(true),
      shopStore.fetchDiamondBalance(true),
    ])
  } catch (e: any) {
    if (currentAccountId.value !== purchaseAccountId) return
    const message = String(e?.message || e?.response?.data?.error || e?.response?.data?.message || '')
    const exhausted = purchaseTab === 'limited'
      && (/103003/.test(message) || message.includes('限购次数已用完') || message.includes('限购数量已用完'))
    if (exhausted) {
      const exhaustedId = goodsId(item)
      pendingGoods.value = null
      await loadCurrent()
      markLimitedSoldOut(exhaustedId, purchaseAccountId)
      if (currentAccountId.value !== purchaseAccountId) return
      toast.error('该礼包限购次数已用完，已停止购买')
    } else {
      toast.error(e?.message || '购买失败')
    }
  } finally {
    buying.value = false
  }
}

watch(currentAccountId, () => {
  shopStore.clearShopData()
  pendingGoods.value = null
  buyCount.value = 1
  loadShopEntry()
  if (route.query.mystery === 'open')
    openMysteryOffer()
})
watch(() => route.query.mystery, (value) => {
  if (value === 'open')
    openMysteryOffer()
  else
    showMysteryOffer.value = false
}, { immediate: true })
function refreshSvipOnFocus() {
  if (activeTab.value === 'svip' && currentAccountId.value && currentAccount.value?.running === true)
    shopStore.fetchSvipGoods(true)
}

function handleVisibilityChange() {
  if (!document.hidden)
    refreshSvipOnFocus()
}

watch(activeTab, (tab) => {
  // SVIP purchase limits can change outside this panel (for example in the
  // game client), so entering the tab always reads a fresh account snapshot.
  loadCurrent(tab === 'svip')
})

onMounted(() => {
  loadShopEntry()
  window.addEventListener('focus', refreshSvipOnFocus)
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('focus', refreshSvipOnFocus)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
</script>

<template>
  <div class="shop-page ui-page">
    <header class="shop-header">
      <div class="shop-title"><i class="i-carbon-store" /><h1>商城</h1></div>
      <div v-if="currentAccount?.running === true" class="asset-strip">
        <div v-for="asset in assets" :key="asset.label" class="asset-pill" :class="asset.tone">
          <img :src="asset.icon" :alt="asset.label">
          <span>{{ formatNumber(asset.value) }}</span>
        </div>
      </div>
      <div class="shop-nav-row">
        <div class="shop-tabs" role="tablist" aria-label="商城分类">
          <button v-for="tab in tabs" :key="tab.key" type="button" :class="{ sel: activeTab === tab.key }" :title="tab.label" @click="activeTab = tab.key">
            <img v-if="tab.image" :src="tab.image" alt="">
            <i v-else :class="tab.icon" />
            <span>{{ tab.label }}</span>
          </button>
        </div>
        <button
          type="button"
          class="limited-refresh-button"
          title="刷新限时商城购买次数和钻石余额"
          aria-label="刷新限时商城购买次数和钻石余额"
          :disabled="limitedRefreshLoading || currentAccount?.running !== true"
          @click="refreshLimitedData"
        >
          <i class="i-carbon-renew" :class="{ spinning: limitedRefreshLoading }" />
          <span>刷新</span>
        </button>
      </div>
    </header>

    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
    <UiStatePanel v-else-if="loading && !goods.length" kind="loading" title="正在加载" description="正在读取商城商品" />
    <UiStatePanel v-else-if="error" kind="error" title="商城数据加载失败" :description="error" action-label="重试" @retry="loadShopEntry" />
    <UiStatePanel v-else-if="!goods.length" kind="empty" title="暂无商品" description="当前分类没有可展示的商品" />
    <section v-else class="goods-grid">
      <article v-for="item in goods" :key="goodsId(item)" class="goods-card" :class="{ unavailable: !canBuy(item) }">
        <div class="goods-meta"><span>#{{ goodsId(item) }}<template v-if="limitStatusLabel(item)"> · {{ limitStatusLabel(item) }}</template></span><b>{{ item.discount || currencyMeta(item).label }}</b></div>
        <div class="goods-image" :class="{ bundle: goodsImages(item).length > 1 }">
          <template v-if="goodsImages(item).length">
            <div v-for="(image, index) in goodsImages(item)" :key="image" class="goods-image-item">
              <img :src="image" :alt="item.contents?.[index]?.name || item.name">
              <span v-if="item.contents?.[index]?.count">×{{ item.contents[index].count }}</span>
            </div>
          </template>
          <i v-else class="i-carbon-gift" />
        </div>
        <h3>{{ item.name || `商品 #${goodsId(item)}` }}</h3>
        <p v-if="item.effectDesc || item.desc">{{ item.effectDesc || item.desc }}</p>
        <div class="goods-price"><img :src="currencyMeta(item).icon" alt=""><strong>{{ formatNumber(item.price || 0) }}</strong></div>
        <button type="button" :disabled="!canBuy(item)" @click="openBuy(item)">
          {{ buyButtonLabel(item) }}
        </button>
      </article>
    </section>

    <PurchaseDialog
      :show="!!pendingGoods"
      :title="pendingGoods?.isFree === true || pendingGoods?.free === true ? '领取商品' : '购买商品'"
      :name="pendingGoods?.name || `商品 #${goodsId(pendingGoods || {})}`"
      :image="goodsImage(pendingGoods || {})"
      :caption="pendingGoods ? `单价 ${formatNumber(pendingGoods.price || 0)} ${currencyMeta(pendingGoods).label}` : ''"
      v-model:count="buyCount"
      :max="pendingGoods && !purchaseQuoteLoading ? purchaseMax(pendingGoods) : 1"
      :costs="purchaseCosts"
      :rewards="purchaseRewards"
      :loading="buying"
      :quote-loading="purchaseQuoteLoading"
      :error="purchaseError"
      :submit-text="pendingGoods?.isFree === true || pendingGoods?.free === true ? '确认领取' : '确认购买'"
      @close="pendingGoods = null"
      @submit="confirmBuy"
    />

    <MysteryShopOfferModal
      :show="showMysteryOffer"
      @close="closeMysteryOffer"
      @purchased="loadShopEntry"
    />
  </div>
</template>

<style scoped>
.shop-page { min-height: 100%; }
.shop-header { display: flex; min-height: 44px; align-items: center; gap: 10px; padding: 6px 8px; border-bottom: 1px solid var(--c-border); background: color-mix(in srgb, var(--c-surface) 96%, transparent); }
.shop-title { display: flex; align-items: center; gap: 9px; }
.shop-title i { color: #3b82f6; font-size: 22px; }
.shop-title h1 { margin: 0; color: var(--c-text); font-size: 18px; font-weight: 700; }
.asset-strip { display: flex; min-width: 0; align-items: center; gap: 8px; }
.asset-pill { display: flex; align-items: center; gap: 6px; padding: 5px 9px; border-radius: 7px; background: color-mix(in srgb, var(--c-bg) 86%, var(--c-surface)); font-size: 12px; }
.asset-pill img { width: 18px; height: 18px; object-fit: contain; }
.asset-pill.gold { color: #b7791f; }.asset-pill.coupon { color: #0f9f6e; }.asset-pill.bean { color: #b7791f; }.asset-pill.diamond { color: #2875bd; }
.shop-nav-row { display: flex; margin-left: auto; align-items: center; gap: 8px; }
.shop-tabs { display: flex; align-items: center; padding: 3px; gap: 2px; border: 1px solid var(--c-border); border-radius: 9px; background: var(--c-surface); box-shadow: none; }
.shop-tabs button { display: inline-flex; min-height: 30px; align-items: center; gap: 6px; padding: 3px 9px; color: var(--c-text-dim); border: 0; border-radius: 6px; background: transparent; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.shop-tabs button > i,
.shop-tabs button > img { width: 15px; height: 15px; flex: 0 0 15px; object-fit: contain; }
.shop-tabs button.sel { color: #fff; background: #3b82f6; }
.limited-refresh-button { display: inline-flex; height: 28px; min-height: 28px; flex: 0 0 auto; align-items: center; justify-content: center; gap: 5px; padding: 0 8px; color: #fff; border: 0; border-radius: 6px; background: #3b82f6; font: inherit; font-size: 12px; font-weight: 650; cursor: pointer; box-shadow: none; }
.limited-refresh-button:hover:not(:disabled) { background: #2563eb; }
.limited-refresh-button:disabled { cursor: wait; }
.limited-refresh-button > i { width: 15px; height: 15px; flex: 0 0 15px; }
.limited-refresh-button > i.spinning { animation: shop-refresh-spin .65s linear infinite; }
@keyframes shop-refresh-spin { to { transform: rotate(360deg); } }
.goods-grid { display: grid; padding: 6px; grid-template-columns: repeat(7, minmax(0, 1fr)); align-items: start; gap: 6px; }
.goods-card { position: relative; display: flex; min-height: 176px; overflow: hidden; flex-direction: column; align-items: center; border: 1px solid #bfdbfe; border-radius: 7px; background: color-mix(in srgb, #eff6ff 50%, var(--c-surface)); }
.goods-card.unavailable { opacity: .72; }
.goods-meta { display: flex; width: 100%; justify-content: space-between; padding: 3px 6px; color: #8b7b43; font-size: 8px; }
.goods-meta b { font-weight: 650; }
.goods-image { display: grid; width: 100%; height: 64px; place-items: center; }
.goods-image-item { position: relative; display: grid; place-items: center; }
.goods-image img { width: 50px; height: 50px; object-fit: contain; }
.goods-image.bundle { display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px; }
.goods-image.bundle .goods-image-item { width: 44px; height: 48px; border-radius: 6px; background: color-mix(in srgb, var(--c-surface) 82%, transparent); }
.goods-image.bundle img { width: 36px; height: 36px; }
.goods-image-item span { position: absolute; right: -2px; bottom: 0; min-width: 22px; padding: 1px 4px; color: #fff; border-radius: 5px; background: #3b82f6; font-size: 9px; font-weight: 700; text-align: center; }
.goods-image i { color: #3b82f6; font-size: 34px; }
.goods-card h3 { max-width: 100%; margin: 0; padding: 0 6px; color: var(--c-text); font-size: 11px; font-weight: 700; line-height: 14px; text-align: center; }
.goods-card p { display: -webkit-box; max-width: 100%; min-height: 22px; margin: 3px 0 0; overflow: hidden; padding: 0 6px; color: var(--c-text-dim); font-size: 9px; line-height: 1.25; text-align: center; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.goods-price { display: flex; margin-top: auto; align-items: center; gap: 4px; padding: 4px; color: #b7791f; }
.goods-price img { width: 13px; height: 13px; object-fit: contain; }
.goods-price strong { font-size: 11px; }
.goods-card > button { width: calc(100% - 12px); min-height: 26px; margin: 0 6px 6px; color: #2563eb; border: 0; border-radius: 5px; background: #dbeafe; font: inherit; font-size: 10px; font-weight: 650; cursor: pointer; }
.goods-card > button:not(:disabled):hover { color: #fff; background: #3b82f6; }.goods-card > button:disabled { cursor: not-allowed; }
.shop-empty { display: flex; min-height: 260px; align-items: center; justify-content: center; gap: 8px; color: var(--c-text-dim); font-size: 14px; }.shop-empty.error { color: #dc2626; }
@media (max-width: 1500px) { .goods-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
@media (max-width: 1200px) { .goods-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
@media (max-width: 980px) { .goods-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (max-width: 760px) { .shop-header { flex-wrap: wrap; }.asset-strip { order: 3; width: 100%; overflow-x: auto; }.shop-nav-row { margin-left: auto; }.goods-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 520px) { .shop-header { padding: 8px 6px; }.shop-title h1 { font-size: 19px; }.shop-nav-row { width: 100%; justify-content: space-between; }.shop-tabs { width: auto; overflow: hidden; }.shop-tabs button { width: 30px; height: 30px; min-height: 30px; flex: 0 0 30px; justify-content: center; padding: 0; }.shop-tabs button span { display: none; }.shop-tabs button > i, .shop-tabs button > img { width: 16px; height: 16px; flex-basis: 16px; }.limited-refresh-button { width: 30px; height: 28px; padding: 0 !important; }.limited-refresh-button span { display: none; }.goods-grid { padding: 6px 2px; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }.goods-card { min-height: 164px; }.goods-image { height: 54px; }.goods-image img { width: 44px; height: 44px; } }
</style>
