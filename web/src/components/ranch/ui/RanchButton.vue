<script setup lang="ts">
import BaseButton from '@/components/ui/BaseButton.vue'
defineProps<{ type?: string, size?: string, secondary?: boolean, quaternary?: boolean, circle?: boolean, loading?: boolean, disabled?: boolean }>()
defineEmits<{ click: [event: MouseEvent] }>()
</script>
<template>
  <BaseButton :variant="type === 'error' ? 'danger' : type === 'primary' && !secondary ? 'primary' : 'secondary'" size="sm" :loading="loading" :disabled="disabled" class="n-button" :class="{ 'ranch-round': circle, 'n-button--circle': circle, 'ranch-tiny': size === 'tiny' }" @click="$emit('click', $event)"><span class="n-button__content"><slot name="icon" /><slot /></span></BaseButton>
</template>
<style scoped>.ranch-round { width:30px; min-width:30px; padding:5px; }.n-button__content{display:inline-flex;align-items:center;justify-content:center;gap:4px}.ranch-tiny{min-height:24px;padding:3px 7px;font-size:11px;gap:3px}</style>
