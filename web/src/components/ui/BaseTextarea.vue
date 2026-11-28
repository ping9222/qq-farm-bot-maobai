<script setup lang="ts">
defineProps<{
  placeholder?: string
  label?: string
  disabled?: boolean
  rows?: number
}>()
const model = defineModel<string>()
</script>

<template>
  <div class="field">
    <label v-if="label" class="field-label">{{ label }}</label>
    <textarea
      v-model="model"
      :rows="rows || 3"
      :placeholder="placeholder"
      :disabled="disabled"
      class="field-textarea"
    />
  </div>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 6px; }
.field-label { font-size: 12px; font-weight: 600; color: var(--c-text-dim); }
.field-textarea {
  width: 100%;
  padding: 10px 14px;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: 10px;
  color: var(--c-text);
  font-family: var(--font);
  font-size: 13px;
  outline: none;
  resize: vertical;
  min-height: 60px;
  transition: border-color var(--fast), box-shadow var(--fast);
}
.field-textarea::placeholder { color: #94a3b8; opacity: 0.6; }
.field-textarea:focus {
  border-color: var(--c-accent);
  box-shadow: 0 0 0 3px var(--c-accent-dim);
}
.field-textarea:disabled { opacity: 0.4; cursor: not-allowed; }
</style>
