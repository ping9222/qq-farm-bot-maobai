<script setup lang="ts">
import RanchModal from './RanchModal.vue'
import RanchCard from './RanchCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
defineProps<{ show: boolean, title?: string, message?: string, confirmText?: string, loading?: boolean, type?: string }>()
defineEmits<{ confirm: [], cancel: [] }>()
</script>
<template><RanchModal :show="show" @update:show="!loading && $emit('cancel')"><RanchCard :title="title || '确认操作'" :closable="!loading" @close="$emit('cancel')"><p v-if="message" class="ranch-confirm-message">{{ message }}</p><slot /><template #footer><div class="ranch-confirm-buttons"><BaseButton variant="secondary" :disabled="loading" @click="$emit('cancel')">取消</BaseButton><BaseButton :variant="type === 'danger' ? 'danger' : 'primary'" :loading="loading" @click="$emit('confirm')">{{ confirmText || '确认' }}</BaseButton></div></template></RanchCard></RanchModal></template>
<style scoped>.ranch-confirm-message{white-space:pre-line;color:var(--c-text-dim);line-height:1.7}.ranch-confirm-buttons{display:flex;justify-content:flex-end;gap:10px}</style>
