<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
const props = defineProps<{ show?: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean], 'after-enter': [] }>()
function escape(event: KeyboardEvent) { if (event.key === 'Escape') emit('update:show', false) }
watch(() => props.show, (show) => { if (show) { document.addEventListener('keydown', escape); emit('after-enter') } else document.removeEventListener('keydown', escape) })
onBeforeUnmount(() => document.removeEventListener('keydown', escape))
</script>
<template><Teleport to="body"><div v-if="show" class="ranch-modal-backdrop" @click.self="emit('update:show', false)"><slot /></div></Teleport></template>
<style>.ranch-modal-backdrop{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px;background:#0008;overflow:auto;color:var(--c-text);font-size:13px}.ranch-modal-backdrop *{box-sizing:border-box}</style>
