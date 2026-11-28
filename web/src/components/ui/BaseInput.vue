<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{
  type?: string
  placeholder?: string
  label?: string
  disabled?: boolean
  readonly?: boolean
  clearable?: boolean
  autocomplete?: string
  name?: string
  spellcheck?: boolean | 'true' | 'false'
}>()
const emit = defineEmits<{ (e: 'clear'): void }>()
const model = defineModel<string | number>()
const showPw = ref(false)
const inputType = computed(() => (props.type === 'password' && showPw.value) ? 'text' : (props.type || 'text'))
</script>

<template>
  <div class="field">
    <label v-if="label" class="field-label">{{ label }}</label>
    <div class="field-wrap">
      <input
        v-model="model"
        :type="inputType"
        :placeholder="placeholder"
        :disabled="disabled"
        :readonly="readonly"
        :autocomplete="autocomplete"
        :name="name"
        :spellcheck="spellcheck"
        :min="($attrs.min as any)"
        :max="($attrs.max as any)"
        :step="($attrs.step as any)"
        class="field-input"
        :class="{ 'pr-9': type === 'password' || (clearable && model) }"
      >
      <button
        v-if="type === 'password'"
        type="button"
        class="field-icon"
        :aria-label="showPw ? '隐藏密码' : '显示密码'"
        :title="showPw ? '隐藏密码' : '显示密码'"
        @click="showPw = !showPw"
      >
        <i v-if="showPw" class="i-carbon-view-off-filled" />
        <i v-else class="i-carbon-view-filled" />
      </button>
      <button
        v-else-if="clearable && model"
        type="button"
        class="field-icon"
        @click="model = ''; emit('clear')"
      >
        ✕
      </button>
    </div>
  </div>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 4px; }
.field-label { font-size: 12px; font-weight: 600; color: var(--c-text-dim); }
.field-wrap { position: relative; }
.field-input {
  width: 100%;
  height: var(--control-height);
  min-height: var(--control-height);
  padding: 1px 9px;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--control-radius, 6px);
  color: var(--c-text);
  font-family: var(--font);
  font-size: 12px;
  line-height: calc(var(--control-height) - 2px);
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.field-input::placeholder { color: var(--c-text-dim); opacity: 0.82; }
.field-input:focus {
  border-color: var(--c-accent);
  box-shadow: 0 0 0 3px var(--c-accent-dim);
}
.field-input:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.field-icon {
  position: absolute;
  right: 10px;
  top: 50%;
  transform: translateY(-50%);
  background: none;
  border: none;
  color: var(--c-text-dim);
  cursor: pointer;
  font-size: 14px;
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  padding: 0;
}
.field-icon i { display: block; font-size: 16px; }
.field-icon:hover { color: var(--c-text); }
</style>
