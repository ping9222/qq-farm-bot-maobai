<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useNow } from '@vueuse/core'
import { useAccountStore } from '@/stores/account'
import { useMysteryShopStore } from '@/stores/mystery-shop'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { getCurrencyIcon } from '@/utils/currency-icons'

defineProps<{ show: boolean, inline?: boolean }>()

const emit = defineEmits<{
  close: []
  purchased: []
}>()

const accountStore = useAccountStore()
const mysteryStore = useMysteryShopStore()
const statusStore = useStatusStore()
const toast = useToastStore()
const { status } = storeToRefs(statusStore)
const now = useNow({ interval: 1000 })

const offer = computed(() => mysteryStore.offer)
const currencyIcon = computed(() => getCurrencyIcon(offer.value?.currencyId, offer.value?.currencyName))
const accountBalance = computed(() => {
  const currencyId = Number(offer.value?.currencyId || 0)
  const accountStatus = status.value?.status || {}
  if (currencyId === 1002) return Number(accountStatus.coupon || 0)
  if (currencyId === 1004) return Number(accountStatus.diamond || 0)
  if (currencyId === 1005) return Number(accountStatus.goldBean || 0)
  return Number(accountStatus.gold || 0)
})

const canBuy = computed(() => {
  const value = offer.value
  return !!value?.active
    && !value.purchased
    && accountBalance.value >= Number(value.price || 0)
    && !mysteryStore.buying
})

const discountLabel = computed(() => {
  const discount = Number(offer.value?.discount || 0)
  if (!discount) return ''
  return `${Number((discount / 10).toFixed(1))}折`
})

const remainingLabel = computed(() => {
  const endTime = Number(offer.value?.endTime || 0) * 1000
  if (!endTime) return '限时停留'
  const seconds = Math.max(0, Math.floor((endTime - now.value.getTime()) / 1000))
  if (seconds <= 0) return '即将离开'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours > 0) return `${hours}小时${minutes}分钟后离开`
  return `${Math.max(1, minutes)}分钟后离开`
})

function formatNumber(value: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}

async function buyOffer() {
  const value = offer.value
  if (!value || !canBuy.value)
    return
  try {
    const result = await mysteryStore.buyMysteryShopGoods(value.npcId)
    const count = Number(result.reward?.count || value.itemCount || 0)
    toast.success(`已购买 ${value.itemName} × ${count}`)
    if (accountStore.currentAccountId)
      await statusStore.fetchStatus(String(accountStore.currentAccountId)).catch(() => {})
    emit('purchased')
    emit('close')
  }
  catch (error: any) {
    toast.error(error?.response?.data?.error || error?.message || '购买失败')
  }
}
</script>

<template>
  <Teleport to="body" :disabled="inline">
    <Transition name="mystery-modal">
      <div v-if="show" class="mystery-offer-overlay" :class="{ inline }" @click.self="!inline && emit('close')">
        <section class="mystery-offer-modal" role="dialog" aria-modal="true" aria-labelledby="mystery-offer-title" data-testid="mystery-shop-modal">
          <template v-if="offer?.active && !offer.purchased">
            <header class="mystery-offer-header">
              <span class="mystery-offer-shop-icon"><i class="i-carbon-shopping-cart" /></span>
              <span>
                <strong id="mystery-offer-title">土拨鼠的神秘商店</strong>
                <small>坑壁土拨鼠给你带来了你最喜欢的稀有物品！</small>
              </span>
            </header>

            <div class="mystery-product-stage">
              <span class="mystery-product-image">
                <img v-if="offer.itemImage" :src="offer.itemImage" :alt="offer.itemName">
                <i v-else class="i-carbon-gift" />
              </span>
              <strong>{{ offer.itemName }}</strong>
              <span class="mystery-product-meta">
                <b>×{{ offer.itemCount }}</b>
                <em v-if="discountLabel">{{ discountLabel }}</em>
              </span>
            </div>

            <div class="mystery-price-row">
              <span class="mystery-price-icon">
                <img v-if="currencyIcon" :src="currencyIcon" :alt="offer.currencyName">
                <i v-else class="i-carbon-currency" />
              </span>
              <span class="mystery-price-copy">
                <small>价格</small>
                <strong>{{ formatNumber(offer.price) }} {{ offer.currencyName }}</strong>
              </span>
              <span class="mystery-limit-pill">限购一次</span>
            </div>

            <div class="mystery-offer-actions">
              <button type="button" class="mystery-buy-button" :disabled="!canBuy" @click="buyOffer">
                {{ mysteryStore.buying ? '购买中...' : accountBalance >= offer.price ? '有钱 买！' : `${offer.currencyName}不足` }}
              </button>
              <button type="button" class="mystery-close-button" :disabled="mysteryStore.buying" @click="emit('close')">
                没钱 滚！
              </button>
            </div>
            <p class="mystery-countdown">{{ remainingLabel }}</p>
          </template>

          <div v-else class="mystery-offer-state">
            <i v-if="mysteryStore.loading" class="i-svg-spinners-90-ring-with-bg" />
            <i v-else class="i-carbon-store" />
            <strong>{{ mysteryStore.loading ? '正在查询神秘商店...' : '神秘商店已经离开' }}</strong>
            <button v-if="!mysteryStore.loading" type="button" @click="emit('close')">知道了</button>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.mystery-offer-overlay {
  position: fixed;
  inset: 0;
  z-index: 150;
  display: grid;
  padding: 20px;
  place-items: center;
  background: rgba(15, 23, 42, .52);
}

.mystery-offer-overlay.inline {
  position: static;
  z-index: auto;
  min-height: 0;
  padding: 20px;
  background: transparent;
  backdrop-filter: none;
}

.mystery-offer-overlay.inline .mystery-offer-modal {
  box-shadow: 0 8px 24px rgba(30, 64, 175, .12);
}

.mystery-offer-modal {
  width: min(448px, 100%);
  overflow: hidden;
  padding: 24px;
  color: var(--c-text);
  border: 1px solid #bfd6ff;
  border-radius: 24px;
  background: color-mix(in srgb, #edf5ff 72%, var(--c-surface));
  box-shadow: 0 18px 42px rgba(30, 64, 175, .18);
}

.mystery-offer-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.mystery-offer-header > span:last-child { display: grid; min-width: 0; gap: 2px; }
.mystery-offer-header strong { font-size: 18px; font-weight: 700; }
.mystery-offer-header small { color: #347ff0; font-size: 12px; font-weight: 600; }

.mystery-offer-shop-icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  place-items: center;
  color: #6887b9;
  border-radius: 12px;
  background: #dceaff;
  font-size: 20px;
}

.mystery-product-stage {
  display: flex;
  min-height: 178px;
  margin-top: 18px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 8px;
  border: 1px solid #c8dcff;
  border-radius: 15px;
  background: color-mix(in srgb, var(--c-surface) 82%, transparent);
}

.mystery-product-image {
  display: grid;
  width: 80px;
  height: 80px;
  place-items: center;
  border-radius: 16px;
  background: #e7effc;
}
.mystery-product-image img { width: 68px; height: 68px; object-fit: contain; }
.mystery-product-image i { color: #6683b3; font-size: 40px; }
.mystery-product-stage > strong { font-size: 14px; font-weight: 800; }
.mystery-product-meta { display: flex; align-items: center; gap: 8px; color: var(--c-text-dim); font-size: 12px; }
.mystery-product-meta b { font-weight: 600; }
.mystery-product-meta em { padding: 1px 7px; color: #347ff0; border-radius: 4px; background: #dce9ff; font-style: normal; font-weight: 800; }

.mystery-price-row {
  display: grid;
  min-height: 64px;
  margin-top: 16px;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-surface) 88%, transparent);
}
.mystery-price-icon { display: grid; width: 34px; height: 34px; place-items: center; border-radius: 9px; background: #eef5ff; }
.mystery-price-icon img { width: 25px; height: 25px; object-fit: contain; }
.mystery-price-copy { display: grid; }
.mystery-price-copy small { color: var(--c-text-dim); font-size: 11px; }
.mystery-price-copy strong { font-size: 17px; font-weight: 800; }
.mystery-limit-pill { padding: 4px 12px; color: #347ff0; border-radius: 999px; background: #e3efff; font-size: 11px; font-weight: 700; }

.mystery-offer-actions { display: grid; margin-top: 16px; grid-template-columns: minmax(0, 1fr) 94px; gap: 12px; }
.mystery-offer-actions button { min-height: 46px; border-radius: 12px; font: inherit; font-size: 14px; font-weight: 800; cursor: pointer; }
.mystery-buy-button { color: #fff; border: 1px solid #2f75ee; background: #347ff0; box-shadow: 0 5px 12px rgba(52, 127, 240, .24); }
.mystery-buy-button:hover:not(:disabled) { background: #2868d6; }
.mystery-buy-button:disabled { cursor: not-allowed; opacity: .55; }
.mystery-close-button { color: var(--c-text); border: 1px solid var(--c-border); background: var(--c-surface); }
.mystery-close-button:hover:not(:disabled) { background: color-mix(in srgb, var(--c-border) 30%, var(--c-surface)); }
.mystery-countdown { margin: 10px 0 0; color: var(--c-text-dim); font-size: 12px; text-align: center; }

.mystery-offer-state { display: grid; min-height: 280px; place-items: center; align-content: center; gap: 14px; color: var(--c-text-dim); }
.mystery-offer-state > i { font-size: 38px; }
.mystery-offer-state button { min-height: 36px; padding: 0 16px; color: #fff; border: 0; border-radius: 9px; background: #347ff0; font: inherit; cursor: pointer; }

:global(.dark .mystery-offer-modal) {
  border-color: #40516b;
  background: color-mix(in srgb, var(--c-surface) 92%, #1d4ed8 8%);
  box-shadow: 0 20px 48px rgba(0, 0, 0, .42);
}
:global(.dark .mystery-offer-shop-icon),
:global(.dark .mystery-product-image),
:global(.dark .mystery-price-icon) { background: #26364d; }
:global(.dark .mystery-product-stage) { border-color: #40516b; background: #1a2536; }
:global(.dark .mystery-price-row) { background: #1a2536; }
:global(.dark .mystery-product-meta em),
:global(.dark .mystery-limit-pill) { color: #9ec2ff; background: rgba(59, 130, 246, .18); }

.mystery-modal-enter-active,
.mystery-modal-leave-active { transition: opacity .18s ease; }
.mystery-modal-enter-active .mystery-offer-modal,
.mystery-modal-leave-active .mystery-offer-modal { transition: transform .18s ease, opacity .18s ease; }
.mystery-modal-enter-from,
.mystery-modal-leave-to { opacity: 0; }
.mystery-modal-enter-from .mystery-offer-modal,
.mystery-modal-leave-to .mystery-offer-modal { opacity: 0; transform: translateY(8px) scale(.98); }

@media (max-width: 520px) {
  .mystery-offer-overlay { padding: 12px; }
  .mystery-offer-modal { padding: 18px; border-radius: 18px; }
  .mystery-offer-header strong { font-size: 16px; }
  .mystery-offer-header small { line-height: 1.35; }
  .mystery-product-stage { min-height: 166px; margin-top: 14px; }
  .mystery-price-row { margin-top: 12px; }
  .mystery-offer-actions { grid-template-columns: minmax(0, 1fr) 88px; gap: 8px; }
}
</style>
