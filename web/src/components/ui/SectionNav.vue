<script setup lang="ts">
defineProps<{
  items: readonly { key: string, label: string, description?: string, icon: string }[]
  selected: string
  label: string
  disabled?: boolean
}>()
defineEmits<{ select: [key: string] }>()
</script>

<template>
  <nav class="reference-module-nav section-nav" :aria-label="label" :style="{ '--section-count': items.length }">
    <button v-for="item in items" :key="item.key" type="button" class="reference-module-tab" :class="{ sel: selected === item.key }" :aria-current="selected === item.key ? 'page' : undefined" :disabled="disabled && selected !== item.key" @click="$emit('select', item.key)">
      <span class="section-tab-icon"><i :class="item.icon" /></span>
      <span class="section-tab-copy"><strong>{{ item.label }}</strong><small>{{ item.description }}</small></span>
      <span class="section-tab-mark" aria-hidden="true" />
    </button>
  </nav>
</template>

<style scoped>
.section-nav { width: 100%; align-self: start; }
.reference-module-tab { display: grid; grid-template-columns: 40px minmax(0, 1fr) 4px; gap: 10px; padding: 9px 10px; }
.section-tab-icon { display: grid; width: 36px; height: 36px; place-items: center; border-radius: 9px; background: color-mix(in srgb, var(--c-border) 35%, transparent); font-size: 20px; }
.sel .section-tab-icon { background: rgba(255,255,255,.18); }
.section-tab-copy { display: grid; min-width: 0; gap: 2px; }
.section-tab-copy strong, .section-tab-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.section-tab-copy strong { font-size: 14px; line-height: 1.35; font-weight: 600; }
.section-tab-copy small { font-size: 11px; line-height: 1.25; opacity: .72; }
.section-tab-mark { width: 3px; height: 20px; border-radius: 3px; }
.sel .section-tab-mark { background: rgba(255,255,255,.65); }
@media (max-width: 1023px) {
  .section-nav.reference-module-nav { display: grid; grid-template-columns: repeat(var(--section-count), minmax(0, 1fr)) !important; overflow: visible; gap: 4px; padding: 8px; }
  .reference-module-tab { min-width: 0; min-height: 78px; grid-template-columns: minmax(0,1fr); grid-template-rows: 24px 30px; justify-items: center; align-content: center; gap: 5px; padding: 7px 3px; text-align: center; }
  .section-tab-icon { width: 24px; height: 24px; border-radius: 0; background: transparent; font-size: 19px; }
  .sel .section-tab-icon { background: transparent; }
  .section-tab-copy { display: grid; width: 100%; height: 30px; align-items: start; }
  .section-tab-copy strong { white-space: normal; overflow-wrap: anywhere; font-size: 12px; line-height: 1.25; }
  .section-tab-copy small, .section-tab-mark { display: none; }
}
</style>
