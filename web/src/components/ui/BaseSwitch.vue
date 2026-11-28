<script setup lang="ts">
defineProps<{ label?: string, disabled?: boolean }>()
const model = defineModel<boolean>()
</script>

<template>
  <label class="switch" :class="{ disabled }">
    <input v-model="model" type="checkbox" class="sr-only" :disabled="disabled">
    <span class="switch-track" />
    <span v-if="label" class="switch-label">{{ label }}</span>
  </label>
</template>

<style scoped>
.switch {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  user-select: none;
}
.switch.disabled { opacity: .55; cursor: wait; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); }
.switch-track {
  flex-shrink: 0;
  width: 38px;
  height: 22px;
  background: var(--c-border);
  border-radius: 11px;
  position: relative;
  transition: background var(--fast);
}
.switch-track::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  background: #fff;
  border-radius: 50%;
  transition: transform var(--fast);
  box-shadow: 0 1px 3px rgba(0,0,0,0.3);
}
input:checked + .switch-track {
  background: var(--c-accent);
}
input:checked + .switch-track::after {
  transform: translateX(16px);
}
.switch-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--c-text);
}
</style>
