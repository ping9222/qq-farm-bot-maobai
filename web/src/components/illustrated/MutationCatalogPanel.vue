<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{
  catalog: any
  loading?: boolean
  error?: string
}>()

const emit = defineEmits<{
  refresh: []
}>()

type CatalogTab = 'normal' | 'decoration' | 'collections'

const activeTab = ref<CatalogTab>('normal')
const openSeriesHelp = ref<number | null>(null)
const pinnedSeriesHelp = ref(false)

const tabs: Array<{ key: CatalogTab, label: string }> = [
  { key: 'normal', label: '常规变异' },
  { key: 'decoration', label: '装扮变异' },
  { key: 'collections', label: '藏品系列' },
]

const effects = computed(() => Array.isArray(props.catalog?.[activeTab.value]) ? props.catalog[activeTab.value] : [])

function formatPercent(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? `${number.toFixed(1)}%` : '-'
}

function rarityLabel(value: unknown) {
  const rarity = Number(value)
  return ['', '普通', '稀有', '珍品', '天工'][rarity] || ''
}

function enterSeriesHelp(id: number) {
  if (!pinnedSeriesHelp.value) openSeriesHelp.value = id
}

function leaveSeriesHelp() {
  if (!pinnedSeriesHelp.value) openSeriesHelp.value = null
}

function toggleSeriesHelp(id: number) {
  if (openSeriesHelp.value === id && pinnedSeriesHelp.value) {
    openSeriesHelp.value = null
    pinnedSeriesHelp.value = false
    return
  }
  openSeriesHelp.value = id
  pinnedSeriesHelp.value = true
}

function closeSeriesHelp() {
  openSeriesHelp.value = null
  pinnedSeriesHelp.value = false
}
</script>

<template>
  <section class="mutation-catalog">
    <header class="catalog-heading">
      <div>
        <h2>变异宝典</h2>
        <p>查看变异效果、公开概率与藏品系列规则</p>
      </div>
      <button type="button" class="catalog-refresh" :disabled="loading" @click="emit('refresh')">
        <i :class="['i-carbon-renew', { spinning: loading }]" />
        <span>刷新</span>
      </button>
    </header>

    <nav class="catalog-tabs" role="tablist" aria-label="变异分类">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.key"
        :class="{ active: activeTab === tab.key }"
        @click="activeTab = tab.key"
      >
        {{ tab.label }}
        <span>{{ catalog?.[tab.key]?.length || 0 }}</span>
      </button>
    </nav>

    <div v-if="loading && !catalog" class="catalog-state">
      <i class="i-svg-spinners-90-ring-with-bg" />
      <span>正在读取宝典配置</span>
    </div>
    <div v-else-if="error" class="catalog-state catalog-error" role="alert">
      <i class="i-carbon-warning-alt" />
      <span>{{ error }}</span>
      <button type="button" @click="emit('refresh')">重试</button>
    </div>
    <div v-else-if="activeTab === 'collections'" class="mutation-series-list">
      <article v-for="series in effects" :key="series.id" class="mutation-series">
        <header class="mutation-series-heading">
          <img v-if="series.items?.[0]?.image" :src="series.items[0].image" :alt="series.name" loading="lazy">
          <span v-else class="mutation-series-fallback"><i class="i-carbon-catalog" /></span>
          <div class="mutation-series-copy">
            <strong>{{ series.name }}</strong>
            <span>{{ series.rarityName }}系列 · {{ series.items?.length || 0 }} 款藏品</span>
          </div>
          <div
            class="series-help-wrap"
            @mouseenter="enterSeriesHelp(series.id)"
            @mouseleave="leaveSeriesHelp"
          >
            <button
              type="button"
              class="series-help-button"
              :aria-label="`${series.name}概率说明`"
              :aria-expanded="openSeriesHelp === series.id"
              :aria-describedby="openSeriesHelp === series.id ? `mutation-series-help-${series.id}` : undefined"
              @focus="enterSeriesHelp(series.id)"
              @blur="leaveSeriesHelp"
              @click="toggleSeriesHelp(series.id)"
              @keydown.esc="closeSeriesHelp"
            >
              <i class="i-carbon-help" />
            </button>
            <div v-if="openSeriesHelp === series.id" :id="`mutation-series-help-${series.id}`" class="series-help-popover" role="tooltip">
              <strong>{{ series.name }}公示规则</strong>
              <span v-for="rule in series.mutationRules || []" :key="rule.name">
                {{ rule.name }}：{{ formatPercent(rule.probability) }}，保底 {{ rule.guarantee || '-' }} 次
              </span>
              <small>概率表示系列变异概率，不代表单款藏品概率。</small>
            </div>
          </div>
        </header>
        <p v-if="series.description" class="mutation-series-description">{{ series.description }}</p>
        <div class="mutation-series-items">
          <div v-for="item in series.items || []" :key="item.id" class="mutation-collection-item">
            <img v-if="item.image" :src="item.image" :alt="item.name" loading="lazy">
            <span v-else class="mutation-item-fallback"><i class="i-carbon-catalog" /></span>
            <span>{{ item.name }}</span>
          </div>
        </div>
      </article>
      <div v-if="effects.length === 0" class="catalog-empty">暂无可展示的藏品系列</div>
    </div>
    <div v-else class="mutation-effect-grid">
      <article v-for="effect in effects" :key="effect.id" class="mutation-effect">
        <div class="mutation-effect-art">
          <img v-if="effect.image" :src="effect.image" :alt="effect.name" loading="lazy">
          <i v-else class="i-carbon-sprout" />
        </div>
        <div class="mutation-effect-copy">
          <header>
            <strong>{{ effect.name }}</strong>
            <span v-if="effect.tag">{{ effect.tag }}</span>
          </header>
          <p v-if="effect.effect">{{ effect.effect }}</p>
          <p v-if="effect.description" class="mutation-effect-description">{{ effect.description }}</p>
          <div v-if="effect.probabilities?.length" class="mutation-probabilities">
            <span v-for="(probability, index) in effect.probabilities" :key="`${effect.id}-${probability.rarity}-${index}`">
              <small>{{ rarityLabel(probability.rarity) || '公示概率' }}</small>
              <strong>{{ formatPercent(probability.percent) }}</strong>
            </span>
          </div>
        </div>
      </article>
      <div v-if="effects.length === 0" class="catalog-empty">暂无此类变异配置</div>
    </div>
  </section>
</template>

<style scoped>
.mutation-catalog { min-width: 0; color: var(--c-text); }
.catalog-heading { display: flex; min-height: 54px; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.catalog-heading h2 { margin: 0; font-size: 17px; font-weight: 760; line-height: 1.35; }
.catalog-heading p { margin: 3px 0 0; color: var(--c-text-dim); font-size: 12px; line-height: 1.45; }
.catalog-refresh { display: inline-flex; min-height: 28px; align-items: center; justify-content: center; gap: 5px; padding: 0 10px; color: #fff; border: 1px solid #3b82f6; border-radius: 8px; background: #3b82f6; font: inherit; font-size: 12px; font-weight: 650; cursor: pointer; }
.catalog-refresh:hover:not(:disabled) { background: #2563eb; }
.catalog-refresh:disabled { opacity: .55; cursor: wait; }
.catalog-refresh i { font-size: 13px; }
.catalog-tabs { display: flex; width: fit-content; max-width: 100%; gap: 3px; margin-bottom: 12px; padding: 3px; overflow-x: auto; border: 1px solid var(--c-border); border-radius: 7px; background: color-mix(in srgb, var(--c-bg) 45%, var(--c-surface)); }
.catalog-tabs button { display: inline-flex; min-height: 28px; align-items: center; gap: 6px; padding: 4px 8px; color: var(--c-text-dim); border: 0; border-radius: 5px; background: transparent; font: inherit; font-size: 12px; font-weight: 650; white-space: nowrap; cursor: pointer; }
.catalog-tabs button.active { color: #1d4ed8; background: color-mix(in srgb, #3b82f6 13%, var(--c-surface)); }
.catalog-tabs button span { min-width: 18px; padding: 2px 5px; border-radius: 9px; background: color-mix(in srgb, var(--c-border) 45%, transparent); font-size: 10px; text-align: center; }
.catalog-state { display: flex; min-height: 180px; align-items: center; justify-content: center; gap: 9px; color: var(--c-text-dim); font-size: 12px; }
.catalog-state > i { font-size: 18px; }
.catalog-error { color: #dc2626; }
.catalog-error button { padding: 5px 9px; color: #1d4ed8; border: 1px solid var(--c-border); border-radius: 5px; background: var(--c-surface); font: inherit; font-size: 11px; cursor: pointer; }
.mutation-effect-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.mutation-effect { display: grid; min-width: 0; grid-template-columns: 72px minmax(0, 1fr); align-items: start; gap: 12px; padding: 11px; border: 1px solid var(--c-border); border-radius: 7px; background: var(--c-surface); }
.mutation-effect-art { display: grid; width: 72px; height: 72px; place-items: center; border-radius: 6px; background: color-mix(in srgb, #38bdf8 12%, var(--c-bg)); }
.mutation-effect-art img { width: 64px; height: 64px; object-fit: contain; }
.mutation-effect-art > i { color: #0284c7; font-size: 26px; }
.mutation-effect-copy { min-width: 0; }
.mutation-effect-copy header { display: flex; min-height: 20px; align-items: center; gap: 7px; }
.mutation-effect-copy header strong { overflow: hidden; font-size: 15px; font-weight: 760; text-overflow: ellipsis; white-space: nowrap; }
.mutation-effect-copy header span { padding: 2px 6px; color: #0369a1; border-radius: 4px; background: color-mix(in srgb, #0ea5e9 12%, var(--c-surface)); font-size: 10px; white-space: nowrap; }
.mutation-effect-copy p { margin: 4px 0 0; color: var(--c-text-soft); font-size: 13px; line-height: 1.5; }
.mutation-effect-copy .mutation-effect-description { color: var(--c-text-dim); }
.mutation-probabilities { display: flex; flex-wrap: wrap; gap: 5px 12px; margin-top: 6px; }
.mutation-probabilities span { display: inline-flex; align-items: baseline; gap: 4px; }
.mutation-probabilities small { color: var(--c-text-dim); font-size: 12px; }
.mutation-probabilities strong { color: #347ff0; font-size: 13px; font-weight: 750; }
.mutation-series-list { display: grid; gap: 0; }
.mutation-series { padding: 11px 2px 13px; border-bottom: 1px solid var(--c-border); }
.mutation-series:first-child { padding-top: 4px; }
.mutation-series-heading { position: relative; display: flex; min-width: 0; align-items: center; gap: 9px; }
.mutation-series-heading > img, .mutation-series-fallback { display: grid; width: 62px; height: 62px; flex: 0 0 62px; place-items: center; border-radius: 6px; background: color-mix(in srgb, #0ea5e9 12%, var(--c-bg)); object-fit: contain; }
.mutation-series-heading > img { padding: 3px; }
.mutation-series-fallback { color: #0284c7; font-size: 24px; }
.mutation-series-copy { display: grid; min-width: 0; gap: 2px; }
.mutation-series-copy strong { font-size: 16px; font-weight: 760; }
.mutation-series-copy span { color: var(--c-text-dim); font-size: 13px; }
.series-help-wrap { position: relative; margin-left: auto; }
.series-help-button { display: grid; width: 30px; height: 30px; place-items: center; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 50%; background: var(--c-surface); font: inherit; font-size: 14px; cursor: pointer; }
.series-help-button:hover, .series-help-button:focus-visible { color: #0369a1; border-color: #38bdf8; outline: 2px solid color-mix(in srgb, #38bdf8 25%, transparent); outline-offset: 1px; }
.series-help-popover { position: absolute; z-index: 4; top: 34px; right: 0; display: grid; width: min(300px, calc(100vw - 56px)); gap: 6px; padding: 10px 12px; color: var(--c-text-soft); border: 1px solid var(--c-border-strong); border-radius: 6px; background: var(--c-surface-raised); box-shadow: 0 8px 22px rgba(15, 23, 42, .16); font-size: 12px; line-height: 1.45; }
.series-help-popover strong { color: var(--c-text); font-size: 13px; }
.series-help-popover small { color: var(--c-text-dim); }
.mutation-series-description { margin: 7px 0; color: var(--c-text-dim); font-size: 13px; line-height: 1.5; }
.mutation-series-items { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 9px; }
.mutation-collection-item { display: flex; min-width: 140px; min-height: 48px; align-items: center; gap: 8px; padding: 6px 9px; color: var(--c-text-soft); border: 1px solid color-mix(in srgb, var(--c-border) 82%, transparent); border-radius: 5px; font-size: 13px; }
.mutation-collection-item > span:last-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mutation-collection-item img, .mutation-item-fallback { width: 38px; height: 38px; flex: 0 0 38px; object-fit: contain; }
.mutation-item-fallback { display: grid; place-items: center; color: var(--c-text-dim); }
.catalog-empty { display: grid; min-height: 130px; place-items: center; color: var(--c-text-dim); font-size: 12px; }
:global(.dark) .mutation-probabilities strong { color: #9fc1ff; }
.spinning { animation: catalog-spin 1s linear infinite; }
@keyframes catalog-spin { to { transform: rotate(360deg); } }
@media (max-width: 760px) {
  .mutation-effect-grid { grid-template-columns: 1fr; gap: 6px; }
  .mutation-effect { grid-template-columns: 64px minmax(0, 1fr); gap: 10px; padding: 9px; }
  .mutation-effect-art { width: 64px; height: 64px; }
  .mutation-effect-art img { width: 56px; height: 56px; }
  .mutation-effect-copy header strong { font-size: 14px; }
  .mutation-effect-copy p { font-size: 12px; }
  .mutation-series-heading > img, .mutation-series-fallback { width: 56px; height: 56px; flex-basis: 56px; }
  .mutation-series-copy strong { font-size: 15px; }
  .mutation-series-copy span, .mutation-series-description { font-size: 12px; }
  .catalog-tabs { width: 100%; }
  .catalog-tabs button { flex: 1; justify-content: center; padding-inline: 6px; }
  .mutation-series-items { gap: 6px; }
  .mutation-collection-item { min-width: min(132px, calc(50% - 3px)); flex: 1 1 calc(50% - 3px); }
}
</style>
