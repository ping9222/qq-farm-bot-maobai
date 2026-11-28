<script setup lang="ts">
import { computed } from 'vue'
import RanchButton from '@/components/ranch/ui/RanchButton.vue'
import RanchCard from '@/components/ranch/ui/RanchCard.vue'
import RanchModal from '@/components/ranch/ui/RanchModal.vue'

interface LineItem {
  id: number | string
  name?: string
  image?: string
  count: number | string
}

const props = withDefaults(defineProps<{
  show: boolean
  title?: string
  name: string
  image?: string
  caption?: string
  count: number
  max: number
  costs?: LineItem[]
  rewards?: LineItem[]
  loading?: boolean
  quoteLoading?: boolean
  disabled?: boolean
  error?: string
  submitText?: string
}>(), {
  title: '购买商品',
  image: '',
  caption: '',
  costs: () => [],
  rewards: () => [],
  loading: false,
  quoteLoading: false,
  disabled: false,
  error: '',
  submitText: '确认购买',
})

const emit = defineEmits<{
  'close': []
  'update:count': [count: number]
  'submit': []
}>()

const limit = computed(() => Math.max(1, Math.floor(Number(props.max) || 1)))
const validCount = computed(() => Math.min(limit.value, Math.max(1, Math.floor(Number(props.count) || 1))))
const canSubmit = computed(() => Number(props.max) >= 1 && !props.disabled && !props.loading && !props.quoteLoading && !props.error && validCount.value >= 1)

function setCount(value: unknown) {
  const next = Math.min(limit.value, Math.max(1, Math.floor(Number(value) || 1)))
  emit('update:count', next)
}

function formatCount(value: number | string) {
  const n = Number(value)
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : String(value)
}
</script>

<template>
  <RanchModal :show="show" @update:show="value => !value && !loading && emit('close')">
    <RanchCard class="purchase-card" :title="title" closable @close="!loading && emit('close')">
      <div class="purchase-body">
        <div class="purchase-product">
          <span class="purchase-product__image"><img v-if="image" :src="image" alt=""></span>
          <div>
            <strong>{{ name }}</strong>
            <small v-if="caption">{{ caption }}</small>
          </div>
        </div>

        <div v-if="costs.length" class="purchase-group">
          <h4>消耗</h4>
          <div v-for="item in costs" :key="`cost-${item.id}`" class="purchase-line">
            <span class="purchase-line__image"><img v-if="item.image" :src="item.image" alt=""></span>
            <span class="purchase-line__name">{{ item.name || '道具' }}</span>
            <b class="purchase-line__count is-cost">×{{ formatCount(item.count) }}</b>
          </div>
        </div>

        <div v-if="rewards.length" class="purchase-group">
          <h4>获得</h4>
          <div v-for="item in rewards" :key="`reward-${item.id}`" class="purchase-line">
            <span class="purchase-line__image"><img v-if="item.image" :src="item.image" alt=""></span>
            <span class="purchase-line__name">{{ item.name || '商品' }}</span>
            <b class="purchase-line__count">×{{ formatCount(item.count) }}</b>
          </div>
        </div>

        <div class="purchase-quantity">
          <span>数量</span>
          <div class="purchase-stepper">
            <input :value="validCount" type="number" min="1" :max="limit" aria-label="购买数量" @input="setCount(($event.target as HTMLInputElement).value)">
            <RanchButton size="small" secondary :disabled="validCount === limit" @click="setCount(limit)">
              最大
            </RanchButton>
          </div>
        </div>
        <p v-if="quoteLoading" class="purchase-hint">
          正在核对价格和库存…
        </p>
        <p v-else-if="error" class="purchase-error">
          {{ error }}
        </p>
      </div>
      <template #footer>
        <div class="purchase-actions">
          <RanchButton secondary :disabled="loading" @click="emit('close')">
            取消
          </RanchButton>
          <RanchButton type="primary" :disabled="!canSubmit" :loading="loading" @click="emit('submit')">
            {{ submitText }}
          </RanchButton>
        </div>
      </template>
    </RanchCard>
  </RanchModal>
</template>

<style scoped>
.purchase-card {
  width: min(440px, calc(100vw - 32px));
}
.purchase-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.purchase-product {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--c-bg);
}
.purchase-product__image {
  display: grid;
  width: 48px;
  height: 48px;
  flex: none;
  place-items: center;
  border-radius: 9px;
  background: var(--c-surface-soft);
}
.purchase-product__image img {
  width: 76%;
  height: 76%;
  object-fit: contain;
}
.purchase-product > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}
.purchase-product strong {
  overflow: hidden;
  color: var(--c-text);
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.purchase-product small {
  color: var(--c-text-dim);
  font-size: 11px;
}
.purchase-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.purchase-group h4 {
  margin: 0 0 1px;
  color: var(--c-text-dim);
  font-size: 11px;
  font-weight: var(--fw-600);
}
.purchase-line {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 5px 8px 5px 5px;
  border-radius: 8px;
  background: var(--c-bg);
}
.purchase-line__image {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 7px;
  background: var(--c-surface-soft);
}
.purchase-line__image img {
  width: 78%;
  height: 78%;
  object-fit: contain;
}
.purchase-line__name {
  min-width: 0;
  overflow: hidden;
  color: var(--c-text);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.purchase-line__count {
  color: var(--c-accent);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.purchase-line__count.is-cost {
  color: var(--ranch-warning, #b7791f);
}
.purchase-quantity {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--c-border);
  color: var(--c-text-dim);
  font-size: 12px;
}
.purchase-stepper {
  display: flex;
  align-items: center;
  gap: 7px;
}
.purchase-stepper input {
  width: 94px;
  height: 30px;
  padding: 0 8px;
  color: var(--c-text);
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-surface);
  font: inherit;
  font-variant-numeric: tabular-nums;
}
.purchase-hint,
.purchase-error {
  margin: 0;
  font-size: 11px;
}
.purchase-hint {
  color: var(--c-text-dim);
}
.purchase-error {
  color: #c24141;
}
.purchase-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
