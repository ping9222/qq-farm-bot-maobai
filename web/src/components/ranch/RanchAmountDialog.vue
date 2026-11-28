<script setup lang="ts">
import RanchButton from '@/components/ranch/ui/RanchButton.vue'
import RanchCard from '@/components/ranch/ui/RanchCard.vue'
import RanchModal from '@/components/ranch/ui/RanchModal.vue'
import { computed, ref, watch } from 'vue'

/** 先选数量（和放养设施），再交给报价确认框核对费用与内容。 */
const props = withDefaults(defineProps<{
  show: boolean
  title: string
  name: string
  image?: string
  caption?: string
  max: number
  submitText?: string
  /** 额外条件未满足时（如未选设施）禁止下一步。 */
  ready?: boolean
}>(), { image: '', caption: '', submitText: '下一步', ready: true })

const emit = defineEmits<{ submit: [count: number], close: [] }>()
const count = ref<number | null>(1)
const limit = computed(() => Math.max(1, Math.min(2147483647, Math.floor(props.max) || 1)))
const valid = computed(() => props.ready && Number.isSafeInteger(count.value) && count.value! >= 1 && count.value! <= limit.value)

watch(() => props.show, (show) => {
  if (show)
    count.value = 1
})
</script>

<template>
  <RanchModal :show="show" @update:show="value => !value && emit('close')">
    <RanchCard class="amount-card" :title="title" closable @close="emit('close')">
      <div class="amount">
        <div class="amount__item">
          <span class="amount__well"><img v-if="image" :src="image" alt=""></span>
          <div>
            <strong>{{ name }}</strong>
            <small v-if="caption">{{ caption }}</small>
          </div>
        </div>
        <slot />
        <div class="amount__row">
          <span>数量</span>
          <div class="amount__stepper">
            <input v-model.number="count" type="number" :min="1" :max="limit" class="w-32" aria-label="数量" />
            <RanchButton size="small" secondary :disabled="count === limit" @click="count = limit">
              最大
            </RanchButton>
          </div>
        </div>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <RanchButton secondary @click="emit('close')">
            取消
          </RanchButton>
          <RanchButton type="primary" :disabled="!valid" @click="emit('submit', count!)">
            {{ submitText }}
          </RanchButton>
        </div>
      </template>
    </RanchCard>
  </RanchModal>
</template>

<style scoped>
.amount-card {
  width: min(400px, calc(100vw - 32px));
}

.amount {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.amount__item {
  display: flex;
  align-items: center;
  gap: 12px;
}

.amount__item > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.amount__item strong {
  font-size: 14px;
  font-weight: var(--fw-650);
}

.amount__item small {
  color: var(--c-text-dim);
  font-size: 12px;
}

.amount__well {
  display: grid;
  width: 52px;
  height: 52px;
  flex: none;
  place-items: center;
  border-radius: 12px;
  background: var(--c-bg);
}

.amount__well img {
  width: 72%;
  height: 72%;
  object-fit: contain;
}

.amount__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--c-border);
  font-size: 13px;
}

.amount__stepper {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
