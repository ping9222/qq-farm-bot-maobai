<script setup lang="ts">
defineProps<{ title?: string, description?: string, icon?: string, tone?: string, bare?: boolean }>()
</script>
<template><div class="ranch-empty-state" role="status"><span :class="icon || 'i-carbon-information'" /><strong>{{ title }}</strong><p>{{ description }}</p><slot /></div></template>
<style scoped>.ranch-empty-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:220px;padding:24px;color:var(--c-text-dim);text-align:center;font-size:13px}.ranch-empty-state>span{font-size:30px}.ranch-empty-state strong{color:var(--c-text)}.ranch-empty-state p{margin:0;max-width:520px;overflow-wrap:anywhere}</style>
