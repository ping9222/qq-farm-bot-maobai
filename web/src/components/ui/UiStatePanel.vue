<script setup lang="ts">
import { computed } from 'vue'
import BaseButton from './BaseButton.vue'

type StateKind = 'account' | 'loading' | 'empty' | 'error'

const props = withDefaults(defineProps<{
  kind?: StateKind
  title: string
  description?: string
  icon?: string
  actionLabel?: string
  actionTo?: string
  actionDisabled?: boolean
  actionTitle?: string
  compact?: boolean
}>(), {
  kind: 'empty',
  description: '',
  icon: '',
  actionLabel: '',
  actionTo: '',
  actionDisabled: false,
  actionTitle: '',
  compact: false,
})

const emit = defineEmits<{
  action: []
  retry: []
}>()

const defaultIcon = computed(() => ({
  account: 'i-carbon-user-avatar',
  loading: 'i-svg-spinners-90-ring-with-bg',
  empty: 'i-carbon-inbox',
  error: 'i-carbon-warning-alt',
})[props.kind])
</script>

<template>
  <section
    class="ui-state-panel"
    :class="[`ui-state-panel--${kind}`, { 'ui-state-panel--compact': compact }]"
    :aria-live="kind === 'loading' ? 'polite' : undefined"
    :role="kind === 'error' ? 'alert' : 'status'"
  >
    <span class="ui-state-panel__icon" aria-hidden="true">
      <i :class="icon || defaultIcon" />
    </span>
    <div class="ui-state-panel__copy">
      <h3>{{ title }}</h3>
      <p v-if="description">{{ description }}</p>
    </div>
    <BaseButton
      v-if="actionLabel"
      :to="actionTo || undefined"
      :disabled="actionDisabled"
      :title="actionTitle || undefined"
      :variant="kind === 'error' ? 'outline' : 'primary'"
      size="sm"
      @click="kind === 'error' ? emit('retry') : emit('action')"
    >
      <i :class="kind === 'error' ? 'i-carbon-renew' : 'i-carbon-arrow-right'" />
      <span>{{ actionLabel }}</span>
    </BaseButton>
  </section>
</template>

<style scoped>
.ui-state-panel {
  display: flex;
  min-height: 220px;
  padding: 28px 20px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--c-text-dim);
  border: 1px solid var(--c-border);
  border-radius: var(--card-radius, 8px);
  background: var(--c-surface);
  text-align: center;
  box-shadow: var(--shadow);
}
.ui-state-panel--compact { min-height: 150px; padding: 20px 16px; }
.ui-state-panel__icon {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  color: color-mix(in srgb, var(--c-accent) 72%, var(--c-text-dim));
  border-radius: 50%;
  background: color-mix(in srgb, var(--c-accent) 10%, var(--c-surface));
}
.ui-state-panel__icon i { width: 22px; height: 22px; font-size: 22px; }
.ui-state-panel--loading .ui-state-panel__icon { color: var(--c-accent); }
.ui-state-panel--error .ui-state-panel__icon {
  color: #dc2626;
  background: color-mix(in srgb, #dc2626 10%, var(--c-surface));
}
.ui-state-panel__copy h3 { margin: 0; color: var(--c-text); font-size: 15px; font-weight: 700; line-height: 1.4; }
.ui-state-panel__copy p { max-width: 480px; margin: 4px 0 0; color: var(--c-text-dim); font-size: 13px; line-height: 1.6; }
@media (max-width: 720px) {
  .ui-state-panel { min-height: 180px; padding: 22px 14px; }
  .ui-state-panel--compact { min-height: 132px; padding: 18px 12px; }
}
</style>
