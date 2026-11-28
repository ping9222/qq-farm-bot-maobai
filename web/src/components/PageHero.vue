<script setup lang="ts">
withDefaults(defineProps<{
  title: string
  description: string
  icon: string
  eyebrow?: string
}>(), {
  eyebrow: '',
})
</script>

<template>
  <header class="page-hero">
    <div class="page-hero-main">
      <span class="page-hero-icon"><i :class="icon" /></span>
      <div class="page-hero-copy">
        <div class="page-hero-title-row">
          <h1>{{ title }}</h1>
          <span v-if="eyebrow" class="page-hero-eyebrow">{{ eyebrow }}</span>
        </div>
        <small>{{ description }}</small>
      </div>
    </div>
    <div v-if="$slots.default" class="page-hero-actions">
      <slot />
    </div>
  </header>
</template>

<style scoped>
.page-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 36px;
  padding: 0 0 6px;
}
.page-hero-main {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
}
.page-hero-icon {
  display: none;
}
.page-hero h1,
.page-hero small { margin: 0; }
.page-hero-copy { min-width: 0; }
.page-hero-title-row { display: flex; align-items: center; gap: 8px; }
.page-hero h1 { color: var(--c-text); font-size: 18px; font-weight: 700; line-height: 1.35; }
.page-hero small { display: none; }
.page-hero-eyebrow { padding: 2px 6px; border-radius: 4px; background: #eaf2ff; color: #3473cf; font-size: 11px; font-weight: 700; }
.page-hero-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
@media (max-width: 640px) {
  .page-hero { min-height: 36px; padding: 0 0 8px; }
  .page-hero h1 { font-size: 18px; }
  .page-hero-actions { margin-left: auto; }
}
</style>
