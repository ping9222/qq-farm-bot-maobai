<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

const props = defineProps<{
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline' | 'text'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  disabled?: boolean
  block?: boolean
  to?: string
  href?: string
  type?: 'button' | 'submit' | 'reset'
}>()

const emit = defineEmits<{ (e: 'click', ev: MouseEvent): void }>()

const tag = computed(() => (props.to ? RouterLink : props.href ? 'a' : 'button'))
</script>

<template>
  <component
    :is="tag"
    :to="to"
    :href="href"
    :type="!to && !href ? (type || 'button') : undefined"
    :disabled="disabled || loading"
    class="btn"
    :class="[variant || 'primary', size || 'md', { block, loading }]"
    @click="!disabled && !loading && emit('click', $event)"
  >
    <span v-if="loading" class="btn-spinner" />
    <slot />
  </component>
</template>

<style scoped>
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-family: var(--font);
  font-weight: 600;
  border: none;
  border-radius: var(--control-radius, 6px);
  cursor: pointer;
  transition: all 0.15s;
  outline: none;
  text-decoration: none;
  white-space: nowrap;
  user-select: none;
  min-height: var(--control-height);
}
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
.btn:not(:disabled):active { transform: scale(0.97); filter: brightness(0.9); }

.sm { min-height: var(--control-height-sm, 26px); padding: 3px 8px; font-size: 12px; border-radius: var(--control-radius, 6px); }
.md { min-height: var(--control-height, 28px); padding: 4px 9px; font-size: 12px; }
.lg { min-height: var(--control-height-lg, 32px); padding: 5px 12px; font-size: 12px; border-radius: var(--control-radius, 6px); }
.block { width: 100%; }

.primary {
  background: var(--c-accent);
  color: #fff;
  box-shadow: none;
}
.primary:not(:disabled):hover { filter: brightness(1.12); }

.secondary {
  background: var(--c-surface);
  color: var(--c-text);
  border: 1px solid var(--c-border);
}
.secondary:not(:disabled):hover { background: color-mix(in srgb, var(--c-border) 30%, transparent); }

/* danger */
.danger {
  background: #dc2626;
  color: #fff;
}
.danger:not(:disabled):hover { background: #b91c1c; }

.ghost {
  background: var(--c-surface);
  color: var(--c-text-dim);
  border: 1px solid var(--c-border);
}
.ghost:not(:disabled):hover { background: color-mix(in srgb, var(--c-border) 30%, transparent); color: var(--c-text); }

.outline {
  background: transparent;
  color: var(--c-accent);
  border: 1px solid var(--c-accent);
}
.outline:not(:disabled):hover { background: var(--c-accent-dim); }

.text {
  background: transparent;
  color: var(--c-accent);
  padding: 0;
  font-weight: 600;
}
.text:not(:disabled):hover {
  opacity: 0.75;
}

/* 加载 */
.btn-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
</style>
