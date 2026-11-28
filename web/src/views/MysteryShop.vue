<script setup lang="ts">
import type { MysteryShopOffer } from '@/stores/mystery-shop'
import { computed, onMounted, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import MysteryShopOfferModal from '@/components/MysteryShopOfferModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useMysteryShopStore } from '@/stores/mystery-shop'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { CURRENCY_ICONS } from '@/utils/currency-icons'
import { useVisiblePolling } from '@/composables/useVisiblePolling'

defineProps<{ embedded?: boolean }>()

type PendingAction = 'buy' | 'abandon' | null

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const store = useMysteryShopStore()
const toast = useToastStore()

const currentAccountId = computed(() => accountStore.currentAccountId || '')
const currentAccountRunning = computed(() => accountStore.currentAccount?.running === true)
const offer = computed<MysteryShopOffer | null>(() => store.offer)
const loading = computed(() => store.loading)

const currencyOptions = [
  { id: 1001, name: '金币', icon: CURRENCY_ICONS.gold },
  { id: 1002, name: '点券', icon: CURRENCY_ICONS.coupon },
  { id: 1005, name: '金豆豆', icon: CURRENCY_ICONS.goldBean },
  { id: 1004, name: '钻石', icon: CURRENCY_ICONS.diamond },
]

const pendingAction = ref<PendingAction>(null)
const pendingOfferSnapshot = ref<MysteryShopOffer | null>(null)


const confirmTitle = computed(() => pendingAction.value === 'buy' ? '确认购买神秘商品' : '请离神秘商人')
const confirmMessage = computed(() => {
  const value = pendingOfferSnapshot.value
  if (!value)
    return ''
  if (pendingAction.value === 'buy') {
    return [
      `商品：${value.itemName} × ${value.itemCount}`,
      `价格：${formatPrice(value.price)} ${value.currencyName}`,
      `原价：${formatPrice(value.originalPrice)} ${value.currencyName}${value.discount ? `（约 ${value.discount / 10} 折）` : ''}`,
      '购买后神秘商人将离开，请确认是否继续。',
    ].join('\n')
  }
  return '确定请离当前神秘商人吗？请离后本次商品将无法购买。'
})

function formatPrice(value: number) {
  return (Number(value) || 0).toLocaleString('zh-CN')
}

function toggleCurrency(id: number) {
  const selected = new Set(store.autoBuyCurrencies)
  if (selected.has(id))
    selected.delete(id)
  else
    selected.add(id)
  store.autoBuyCurrencies = currencyOptions.map(item => item.id).filter(item => selected.has(item))
}

async function saveAutoBuyConfig() {
  if (!currentAccountId.value || store.savingAutoBuy)
    return
  try {
    await store.setAutoBuyConfig(
      store.autoBuyEnabled,
      store.autoBuyCurrencies,
      currentAccountId.value,
    )
    toast.success(store.autoBuyEnabled ? '神秘商人自动购买设置已保存' : '神秘商人自动购买已关闭')
  }
  catch (error: any) {
    toast.error(error?.response?.data?.error || error?.message || '保存自动购买设置失败')
  }
}

async function refresh(force = true) {
  if (!currentAccountId.value)
    return
  try {
    await Promise.all([
      statusStore.fetchStatus(currentAccountId.value),
      store.fetchMysteryShop(currentAccountId.value, force),
    ])
  }
  catch {}
}

function openAbandonConfirm() {
  if (!offer.value?.active || store.abandoning || store.buying)
    return
  pendingOfferSnapshot.value = offer.value
  pendingAction.value = 'abandon'
}

async function confirmAction() {
  const action = pendingAction.value
  if (!action || !currentAccountId.value)
    return
  try {
    if (action === 'buy') {
      const value = pendingOfferSnapshot.value
      if (!value)
        return
      const result = await store.buyMysteryShopGoods(value.npcId)
      toast.success(`已从神秘商人处购买 ${value.itemName} × ${Number(result.reward?.count || value.itemCount || 0)}`)
    }
    else {
      await store.abandonMysteryShop()
      toast.success('已请离神秘商人')
    }
    pendingAction.value = null
    pendingOfferSnapshot.value = null
    await statusStore.fetchStatus(currentAccountId.value)
  }
  catch (error: any) {
    toast.error(error?.response?.data?.error || error?.message || '操作失败')
  }
}

function cancelAction() {
  if (store.buying || store.abandoning)
    return
  pendingAction.value = null
  pendingOfferSnapshot.value = null
}

useVisiblePolling(async () => {
  if (currentAccountId.value && !store.loading)
    await refresh(true)
}, 15_000, { immediate: false })

onMounted(() => {
  store.fetchAutoBuySetting(currentAccountId.value).catch(() => {})
  if (currentAccountId.value && !store.loaded)
    refresh(false)
})

watch(currentAccountId, () => {
  store.clearMysteryShop()
  refresh(false)
  store.fetchAutoBuySetting(currentAccountId.value).catch(() => {})
})

</script>

<template>
  <div class="mystery-page ui-page" :class="{ embedded }">
    <h1 v-if="!embedded" class="page-title">
      神秘商人
    </h1>

    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="!currentAccountRunning" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />

    <template v-else>
      <header v-if="!embedded" class="mystery-head panel">
        <div>
          <h2>神秘商人</h2>
          <p>神秘商人随机出现，限时出售一件折扣商品。</p>
        </div>
          <BaseButton variant="outline" :loading="loading" @click="refresh(true)">
          刷新
        </BaseButton>
      </header>

      <h2 v-else class="embedded-title">
        神秘商店
      </h2>

      <section class="auto-panel panel">
        <div class="auto-head">
          <BaseSwitch v-model="store.autoBuyEnabled" label="自动购买" />
          <BaseButton size="sm" :loading="store.savingAutoBuy" @click="saveAutoBuyConfig">
            保存
          </BaseButton>
        </div>
        <p>自动购买允许使用的币种（至少选择一种），每三小时检测一次。</p>
        <div class="currency-grid">
          <button
            v-for="currency in currencyOptions"
            :key="currency.id"
            type="button"
            class="currency-option"
            :class="{ selected: store.autoBuyCurrencies.includes(currency.id) }"
            @click="toggleCurrency(currency.id)"
          >
            <img :src="currency.icon" :alt="currency.name">
            {{ currency.name }}
          </button>
        </div>
      </section>

      <div class="mystery-content">
        <div v-if="loading && !offer" class="state-card panel">
          <span class="state-icon">⌛</span>
          <strong>正在查询神秘商人...</strong>
        </div>

        <div v-else-if="store.error" class="state-card error panel">
          <span class="state-icon">⚠</span>
          <strong>{{ store.error }}</strong>
          <span>只读取状态，不会在查询失败时执行购买。</span>
        </div>

        <div v-else-if="!offer || !offer.active" class="state-card empty panel">
          <span class="empty-bag">⌑</span>
          <strong>神秘商店还未出现</strong>
          <span>神秘旅人正在赶路中，稍后再来看看吧</span>
          <BaseButton variant="secondary" :loading="loading" @click="refresh(true)">
            刷新状态
          </BaseButton>
        </div>

        <MysteryShopOfferModal
          v-else
          :show="true"
          inline
          @close="openAbandonConfirm"
          @purchased="refresh"
        />
      </div>
    </template>

    <ConfirmModal
      :show="!!pendingAction"
      :title="confirmTitle"
      :message="confirmMessage"
      confirm-text="确认"
      cancel-text="取消"
      :loading="store.buying || store.abandoning"
      @confirm="confirmAction"
      @cancel="cancelAction"
    />

  </div>
</template>

<style scoped>
.mystery-page {
  display: grid;
  gap: 12px;
  min-height: calc(100dvh - 48px);
  color: var(--theme-text);
}
.mystery-page.embedded {
  min-height: 0;
}
.page-title,
.embedded-title,
.mystery-head h2 {
  margin: 0;
}
.page-title {
  font-size: 21px;
}
.embedded-title {
  font-size: 19px;
}
.panel {
  border: 1px solid #e4e8ef;
  border-radius: 8px;
  background: var(--theme-surface, #fff);
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
}
.mystery-head,
.auto-head,
.offer-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.mystery-head {
  padding: 12px;
}
.mystery-head p,
.auto-panel p {
  margin: 5px 0 0;
  color: #7c879d;
  font-size: 13px;
}
.auto-panel {
  padding: 12px;
}
.currency-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(120px, 1fr));
  gap: 8px;
  margin-top: 10px;
}
.currency-option {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 13px;
  color: #334155;
  border: 1px solid #dfe4ec;
  border-radius: 9px;
  background: #f8fafc;
  cursor: pointer;
}
.currency-option.selected {
  color: #9a4d00;
  border-color: #f4b928;
  background: #fff9e9;
}
.currency-option img {
  width: 26px;
  height: 26px;
  object-fit: contain;
}
.mystery-content {
  min-height: 310px;
}
.state-card {
  display: flex;
  min-height: 280px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 10px;
  color: #8c96aa;
  text-align: center;
}
.state-card strong {
  color: #1f2937;
  font-size: 17px;
}
.state-card.error strong {
  color: #dc2626;
}
.state-icon,
.empty-bag {
  font-size: 42px;
  opacity: 0.45;
}
.offer-card {
  position: relative;
  display: grid;
  grid-template-columns: 170px minmax(220px, 1fr) auto;
  align-items: center;
  gap: 24px;
  padding: 24px;
  overflow: hidden;
}
.discount-tag {
  position: absolute;
  top: 14px;
  right: 14px;
  padding: 5px 9px;
  color: #fff;
  border-radius: 8px;
  background: #f59e0b;
  font-weight: 700;
}
.offer-image {
  display: grid;
  width: 150px;
  height: 150px;
  place-items: center;
  border-radius: 18px;
  background: #f6f8fb;
}
.offer-image img {
  max-width: 128px;
  max-height: 128px;
  object-fit: contain;
}
.offer-image span {
  font-size: 66px;
}
.offer-info h3 {
  margin: 6px 0 14px;
  font-size: 25px;
}
.offer-info small,
.offer-info > span {
  color: #8792a6;
}
.offer-info p {
  display: flex;
  align-items: center;
  gap: 12px;
}
.offer-info b {
  color: #ef8b00;
  font-size: 22px;
}
.offer-info del {
  color: #9ca3af;
}
.offer-actions {
  align-items: flex-end;
  flex-direction: column;
}
.offer-actions > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.currency-inline {
  width: 26px;
  height: 26px;
  object-fit: contain;
}
.offer-actions > div {
  display: flex;
  gap: 10px;
}
.offer-card.sold {
  opacity: 0.65;
}
@media (max-width: 800px) {
  .currency-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .offer-card {
    grid-template-columns: 1fr;
    text-align: center;
  }
  .offer-image {
    margin: auto;
  }
  .offer-actions {
    align-items: center;
  }
}
</style>
