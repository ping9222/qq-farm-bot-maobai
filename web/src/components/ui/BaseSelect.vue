<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

const props = defineProps<{
  label?: string
  options?: { label: string; value: string | number; disabled?: boolean }[]
  disabled?: boolean
  placeholder?: string
}>()

const emit = defineEmits<{ (e: 'change', v: string | number): void }>()
const model = defineModel<string | number>()
const open = ref(false)
const el = ref<HTMLElement | null>(null)

const selectedLabel = computed(() => {
  const sel = props.options?.find(o => o.value === model.value)
  return sel ? sel.label : (props.placeholder || '请选择')
})

function close(e: MouseEvent) {
  if (el.value && !el.value.contains(e.target as Node)) open.value = false
}

function selectOption(value: string | number) {
  model.value = value
  open.value = false
  emit('change', value)
}

onMounted(() => document.addEventListener('click', close))
onUnmounted(() => document.removeEventListener('click', close))
</script>

<template>
  <div ref="el" class="field">
    <label v-if="label" class="field-label">{{ label }}</label>
    <div class="field-wrap">
      <button
        type="button"
        class="select-trigger"
        :class="{ open }"
        :disabled="disabled"
        @click="!disabled && (open = !open)"
      >
        <span class="truncate">{{ selectedLabel }}</span>
        <span class="select-arrow" :class="{ open }">▾</span>
      </button>

      <Transition name="drop">
        <div v-if="open" class="select-drop">
          <template v-if="options?.length">
            <button
              v-for="opt in options"
              :key="opt.value"
              type="button"
              class="select-option"
              :class="{ active: model === opt.value }"
              :disabled="opt.disabled"
              @click="!opt.disabled && selectOption(opt.value)"
            >
              <span v-if="model === opt.value" class="mr-2">●</span>
              {{ opt.label }}
            </button>
          </template>
          <div v-else class="select-empty">暂无选项</div>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 4px; }
.field-label { font-size: 12px; font-weight: 600; color: var(--c-text-dim); }
.field-wrap { position: relative; }

.select-trigger {
  width: 100%;
  height: var(--control-height);
  min-height: var(--control-height);
  padding: 1px 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--control-radius, 6px);
  color: var(--c-text);
  font-family: var(--font);
  font-size: 12px;
  line-height: calc(var(--control-height) - 2px);
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.select-trigger:hover { border-color: #94a3b8; }
.select-trigger.open { border-color: var(--c-accent); box-shadow: 0 0 0 3px var(--c-accent-dim); }
.select-trigger:disabled { opacity: 0.4; cursor: not-allowed; }
.select-arrow { font-size: 10px; transition: transform var(--fast); color: var(--c-text-dim); }
.select-arrow.open { transform: rotate(180deg); }

.select-drop {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 6px);
  z-index: 100;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: 8px;
  box-shadow: 0 8px 32px rgba(0,0,0,0.12);
  max-height: 220px;
  overflow-y: auto;
  padding: 4px;
}
.select-option {
  width: 100%;
  padding: 6px 8px;
  text-align: left;
  background: none;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--c-text);
  font-family: var(--font);
  font-size: 12px;
  cursor: pointer;
  transition: background var(--fast);
}
.select-option:hover { background: color-mix(in srgb, var(--c-border) 34%, transparent); }
.select-option.active { color: var(--c-accent); font-weight: 600; }
.select-option:disabled { opacity: 0.3; cursor: not-allowed; }
.select-empty { padding: 16px; text-align: center; color: var(--c-text-dim); font-size: 12px; }

.drop-enter-active { animation: scale-in 0.15s var(--ease); }
.drop-leave-active { animation: scale-in 0.1s var(--ease) reverse; }
</style>
