<script setup lang="ts">
import { ref } from 'vue'
defineProps<{ options: Array<{ key: any, label: string, disabled?: boolean }>, trigger?: string, placement?: string }>()
const emit = defineEmits<{ select: [key: any] }>()
const open = ref(false)
</script>
<template><div class="ranch-dropdown" @focusout="open = false"><div @click="open = !open"><slot /></div><div v-if="open" class="ranch-dropdown-menu"><button v-for="option in options" :key="option.key" :disabled="option.disabled" @mousedown.prevent @click="emit('select', option.key); open = false">{{ option.label }}</button></div></div></template>
<style scoped>.ranch-dropdown{position:relative}.ranch-dropdown-menu{position:absolute;bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);z-index:20;padding:4px;background:var(--c-surface);border:1px solid var(--c-border);border-radius:8px;box-shadow:0 4px 16px #0002;min-width:155px}.ranch-dropdown-menu button{display:block;width:100%;min-height:28px;border:0;border-radius:5px;padding:5px 8px;background:transparent;color:var(--c-text);font-size:12px;text-align:left;cursor:pointer}.ranch-dropdown-menu button:hover{background:var(--c-bg)}.ranch-dropdown-menu button:disabled{opacity:.4}</style>
