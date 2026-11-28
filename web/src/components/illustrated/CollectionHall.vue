<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  snapshot: any | null
  loading?: boolean
  error?: string
  operationBusy?: boolean
  operationFinishedKey?: number
  automationStatus?: { enabled?: boolean, active?: boolean, queued?: boolean, paused?: boolean }
}>()

const emit = defineEmits<{
  refresh: []
  operate: [request: { action: 'upgrade' | 'claim' | 'display', input: Record<string, any> }]
}>()

const activeSeriesId = ref(0)
const openSeriesHelp = ref<number | null>(null)
const pinnedSeriesHelp = ref(false)
const operationDialog = ref<any | null>(null)
const showMilestones = ref(false)
const series = computed(() => Array.isArray(props.snapshot?.series) ? props.snapshot.series : [])
const claimableMilestones = computed(() => (props.snapshot?.milestones || []).filter((item: any) => item.reached && !item.claimed))
const selectedSeries = computed(() => series.value.find((item: any) => Number(item.id) === activeSeriesId.value) || series.value[0] || null)
const displayItem = computed(() => {
  const itemId = String(props.snapshot?.display?.itemId || '')
  if (!itemId) return null
  for (const group of series.value) {
    const item = (group.items || []).find((row: any) => String(row.id) === itemId)
    if (item) return item
  }
  return { id: itemId, name: `藏品${itemId}` }
})
const nextRewardProgress = computed(() => {
  const target = Number(props.snapshot?.nextRewardScore) || 0
  const current = Number(props.snapshot?.score) || 0
  if (!target) return 100
  return Math.min(100, Math.max(0, current / target * 100))
})

watch(() => series.value[0]?.id, (id) => {
  if (id && !series.value.some((item: any) => Number(item.id) === activeSeriesId.value))
    activeSeriesId.value = Number(id)
}, { immediate: true })

watch(() => props.operationFinishedKey, (key, previous) => {
  if (key !== previous)
    operationDialog.value = null
})

function formatNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed.toLocaleString('zh-CN') : '0'
}

function formatPercent(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? `${number.toFixed(1)}%` : '-'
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

function requestUpgrade(item: any) {
  operationDialog.value = { action: 'upgrade', item }
}

function requestClaim() {
  operationDialog.value = { action: 'claim' }
}

function requestDisplay(item: any) {
  operationDialog.value = { action: 'display', item, displayed: !item.displayed }
}

function confirmOperation() {
  const pending = operationDialog.value
  if (!pending || props.operationBusy)
    return

  if (pending.action === 'upgrade') {
    emit('operate', {
      action: 'upgrade',
      input: {
        collectionId: Number(pending.item.id),
        expectedStarLevel: Number(pending.item.starLevel) || 0,
        expectedCosts: (pending.item.nextStarCosts || []).map((cost: any) => ({
          itemId: Number(cost.itemId),
          count: String(cost.count),
        })),
      },
    })
  }
  else if (pending.action === 'claim') {
    emit('operate', {
      action: 'claim',
      input: {
        expectedScore: Number(props.snapshot?.score) || 0,
        expectedClaimedScore: Number(props.snapshot?.claimedScore) || 0,
      },
    })
  }
  else {
    emit('operate', {
      action: 'display',
      input: {
        collectionId: Number(pending.item.id),
        displayed: !!pending.displayed,
        expectedDisplayItemId: String(props.snapshot?.display?.itemId || '0'),
      },
    })
  }
}
</script>

<template>
  <section class="collection-hall">
    <header class="collection-heading">
      <div>
        <h2>藏品珍藏室</h2>
        <p>蓝晶土地藏品记录与管理</p>
      </div>
      <button type="button" class="collection-refresh" :disabled="loading" @click="emit('refresh')">
        <i :class="['i-carbon-renew', { spinning: loading }]" />
        <span>刷新</span>
      </button>
    </header>

    <div v-if="loading && !snapshot" class="collection-state" role="status">
      <i class="i-svg-spinners-90-ring-with-bg" />
      <span>正在读取藏品信息</span>
    </div>
    <div v-else-if="error" class="collection-state collection-error" role="alert">
      <i class="i-carbon-warning-alt" />
      <span>{{ error }}</span>
      <button type="button" @click="emit('refresh')">重试</button>
    </div>
    <div v-else-if="snapshot" class="collection-content">
      <div class="collection-auto-status" role="status">
        <i class="i-carbon-checkmark-filled" />
        <strong>自动激活与升星</strong>
        <span>{{ automationStatus?.active ? '正在处理' : automationStatus?.queued ? '等待账号任务空闲' : automationStatus?.paused ? '沉浸务农期间暂停' : automationStatus?.enabled ? '在线自动运行' : '账号运行后自动处理' }}</span>
        <small>先激活，再按低星优先；仅用未锁定材料，不自动购买或领取评分奖励</small>
      </div>
      <section class="collection-overview" aria-label="藏品总览">
        <div class="collection-overview-main">
          <div class="collection-overview-stats">
            <span><small>收藏评分</small><strong>{{ formatNumber(snapshot.score) }}</strong></span>
            <span><small>已生效评分</small><strong>{{ formatNumber(snapshot.claimedScore) }}</strong></span>
            <span><small>已激活</small><strong>{{ formatNumber(snapshot.activatedCount) }}/{{ formatNumber(snapshot.totalCount) }}</strong></span>
            <span><small>下个奖励档位</small><strong>{{ snapshot.nextRewardScore ? formatNumber(snapshot.nextRewardScore) : '已达最高' }}</strong></span>
          </div>
          <div v-if="snapshot.nextRewardScore" class="collection-progress" aria-label="下个奖励档位进度">
            <span :style="{ width: `${nextRewardProgress}%` }" />
          </div>
          <div class="collection-overview-bottom">
            <span class="collection-current-display">
              <i class="i-carbon-star-filled" />
              <span>当前展示：{{ displayItem?.name || '暂无' }}</span>
            </span>
            <span class="collection-pedestal-count">
              展台 {{ (snapshot.pedestals || []).filter((item: any) => item.owned).length }}/{{ (snapshot.pedestals || []).length }}
            </span>
          </div>
          <section class="collection-buffs" aria-label="已生效藏品加成">
            <strong>已生效加成</strong>
            <span v-if="!snapshot.currentBuffs?.length" class="collection-muted">暂无已领取的评分加成</span>
            <span v-for="buff in snapshot.currentBuffs || []" :key="buff.id" class="collection-buff">
              {{ buff.description }}
            </span>
          </section>
        </div>
        <button
          type="button"
          class="collection-rewards-button"
          :disabled="!snapshot.milestones?.length"
          aria-haspopup="dialog"
          @click="showMilestones = true"
        >
          <i class="i-carbon-gift" />
          <span>奖励档位</span>
          <b v-if="claimableMilestones.length">{{ claimableMilestones.length }}</b>
        </button>
      </section>

      <nav class="collection-series-tabs" aria-label="藏品系列">
        <button
          v-for="item in series"
          :key="item.id"
          type="button"
          :class="{ active: Number(selectedSeries?.id) === Number(item.id) }"
          :aria-pressed="Number(selectedSeries?.id) === Number(item.id)"
          @click="activeSeriesId = Number(item.id)"
        >
          <span>{{ item.name }}</span>
          <small>{{ item.activatedCount }}/{{ item.totalCount }}</small>
        </button>
      </nav>

      <section v-if="selectedSeries" class="collection-series">
        <header class="collection-series-heading">
          <div>
            <span class="collection-rarity">{{ selectedSeries.rarityName }}</span>
            <h3>{{ selectedSeries.name }}</h3>
            <p v-if="selectedSeries.description">{{ selectedSeries.description }}</p>
          </div>
          <div
            class="series-help-wrap"
            @mouseenter="enterSeriesHelp(Number(selectedSeries.id))"
            @mouseleave="leaveSeriesHelp"
          >
            <button
              type="button"
              class="series-help-button"
              :aria-label="`${selectedSeries.name}概率说明`"
              :aria-expanded="openSeriesHelp === Number(selectedSeries.id)"
              :aria-describedby="openSeriesHelp === Number(selectedSeries.id) ? `collection-series-help-${selectedSeries.id}` : undefined"
              @focus="enterSeriesHelp(Number(selectedSeries.id))"
              @blur="leaveSeriesHelp"
              @click="toggleSeriesHelp(Number(selectedSeries.id))"
              @keydown.esc="closeSeriesHelp"
            >
              <i class="i-carbon-help" />
            </button>
            <div v-if="openSeriesHelp === Number(selectedSeries.id)" :id="`collection-series-help-${selectedSeries.id}`" class="series-help-popover" role="tooltip">
              <strong>{{ selectedSeries.name }}公示规则</strong>
              <span v-for="rule in selectedSeries.mutationRules || []" :key="rule.name">
                {{ rule.name }}：{{ formatPercent(rule.probability) }}，保底 {{ rule.guarantee || '-' }} 次
              </span>
              <small>概率表示系列变异概率，不代表单款藏品概率。</small>
            </div>
          </div>
        </header>

        <ul v-if="selectedSeries.requirements?.length" class="collection-requirements">
          <li v-for="(requirement, index) in selectedSeries.requirements" :key="index">{{ requirement }}</li>
        </ul>

        <div class="collection-grid">
          <article v-for="item in selectedSeries.items || []" :key="item.id" class="collection-item">
            <div class="collection-item-top">
              <span class="collection-item-id">#{{ item.id }}</span>
              <span v-if="item.isNew" class="collection-new">新</span>
            </div>
            <div class="collection-item-art">
              <img v-if="item.image" :src="item.image" :alt="item.name" loading="lazy">
              <i v-else class="i-carbon-catalog" />
            </div>
            <strong class="collection-item-name">{{ item.name }}</strong>
            <div class="collection-state-tags">
              <span :class="item.activated ? 'is-active' : 'is-inactive'">
                {{ item.activated ? `${item.starLevel}/${item.maxStarLevel} 星` : '未激活' }}
              </span>
              <span v-if="item.displayed" class="is-display">展示中</span>
              <span v-if="item.wished" class="is-wished">已许愿</span>
            </div>
            <dl class="collection-item-data">
              <div><dt>拥有副本</dt><dd>{{ formatNumber(item.ownCount) }}</dd></div>
              <div><dt>当前评分</dt><dd>{{ formatNumber(item.score) }}</dd></div>
            </dl>
            <div v-if="!item.activated && item.requirements?.length" class="collection-costs">
              <small>激活条件</small>
              <span v-for="(requirement, index) in item.requirements" :key="index">{{ requirement }}</span>
            </div>
            <div v-if="item.nextStarCosts?.length" class="collection-costs">
              <small>{{ item.activated ? `升至 ${item.starLevel + 1} 星所需` : '激活所需材料' }}</small>
              <span v-for="cost in item.nextStarCosts" :key="cost.itemId">
                <img v-if="cost.image" :src="cost.image" alt="" loading="lazy">
                {{ cost.name }} ×{{ formatNumber(cost.count) }}
              </span>
            </div>
            <div v-else-if="item.activated && item.starLevel >= item.maxStarLevel" class="collection-costs">
              <small>星级</small>
              <span>已达最高星级</span>
            </div>
            <div class="collection-item-actions">
              <button v-if="item.canUpgrade" type="button" :disabled="operationBusy" @click="requestUpgrade(item)">
                {{ item.activated ? '升星' : '激活' }}
              </button>
              <button v-if="item.activated" type="button" :disabled="operationBusy" @click="requestDisplay(item)">
                {{ item.displayed ? '取消展示' : '设为展示' }}
              </button>
            </div>
          </article>
        </div>
      </section>

      <section v-if="snapshot.pedestals?.length" class="collection-pedestals">
        <strong>展台</strong>
        <span v-for="pedestal in snapshot.pedestals" :key="pedestal.id" :class="{ owned: pedestal.owned }">
          <img v-if="pedestal.image" :src="pedestal.image" alt="" loading="lazy">
          {{ pedestal.name }} · {{ pedestal.owned ? '已拥有' : '未拥有' }}
        </span>
      </section>
    </div>

    <Teleport to="body">
      <Transition name="collection-rewards">
        <div v-if="showMilestones" class="collection-rewards-backdrop" tabindex="-1" @click.self="showMilestones = false" @keydown.esc="showMilestones = false">
          <section class="collection-rewards-dialog" role="dialog" aria-modal="true" aria-labelledby="collection-rewards-title">
            <header class="collection-rewards-header">
              <div>
                <span class="collection-rewards-icon"><i class="i-carbon-gift" /></span>
                <span>
                  <strong id="collection-rewards-title">评分奖励档位</strong>
                  <small>当前 {{ formatNumber(snapshot?.score) }} 收藏评分</small>
                </span>
              </div>
              <button type="button" aria-label="关闭" @click="showMilestones = false">
                <i class="i-carbon-close" />
              </button>
            </header>
            <div class="collection-milestone-list">
              <div v-for="milestone in snapshot?.milestones || []" :key="milestone.level" class="collection-milestone-row" :class="{ reached: milestone.reached }">
                <strong class="collection-milestone-score">{{ formatNumber(milestone.score) }} 分</strong>
                <span class="collection-milestone-level">档位 {{ milestone.level }}</span>
                <span class="collection-milestone-rewards">
                  <span v-for="reward in milestone.rewards || []" :key="reward.itemId">
                    <img v-if="reward.image" :src="reward.image" alt="" loading="lazy">
                    {{ reward.name }} ×{{ formatNumber(reward.count) }}
                  </span>
                  <span v-for="buff in milestone.buffs || []" :key="buff.id">{{ buff.description }}</span>
                  <span v-if="!milestone.rewards?.length && !milestone.buffs?.length" class="collection-muted">无额外奖励</span>
                </span>
                <span :class="['collection-milestone-status', milestone.claimed ? 'claimed' : milestone.reached ? 'ready' : 'locked']">
                  {{ milestone.claimed ? '已领取并生效' : milestone.reached ? '已达成·未领取' : '未达成' }}
                </span>
              </div>
            </div>
            <footer v-if="claimableMilestones.length" class="collection-rewards-footer">
              <button type="button" :disabled="operationBusy" @click="showMilestones = false; requestClaim()">
                <i :class="operationBusy ? 'i-svg-spinners-90-ring-with-bg' : 'i-carbon-gift'" />
                <span>{{ operationBusy ? '领取中...' : '领取评分奖励' }}</span>
              </button>
            </footer>
          </section>
        </div>
      </Transition>
    </Teleport>

    <div v-if="operationDialog" class="collection-dialog-backdrop" @click.self="operationDialog = null" @keydown.esc="operationDialog = null" tabindex="-1">
      <section class="collection-dialog" role="dialog" aria-modal="true" aria-labelledby="collection-dialog-title">
        <header>
          <h3 id="collection-dialog-title">
            {{ operationDialog.action === 'upgrade'
              ? (operationDialog.item.activated ? '确认升星' : '确认激活')
              : operationDialog.action === 'claim' ? '确认领取评分奖励' : operationDialog.displayed ? '确认设置展示' : '确认取消展示' }}
          </h3>
          <button type="button" aria-label="关闭" :disabled="operationBusy" @click="operationDialog = null"><i class="i-carbon-close" /></button>
        </header>

        <template v-if="operationDialog.action === 'upgrade'">
          <p class="collection-dialog-lead">{{ operationDialog.item.name }}：{{ operationDialog.item.activated ? `${operationDialog.item.starLevel} 星 → ${operationDialog.item.starLevel + 1} 星` : '未激活 → 1 星' }}</p>
          <div class="collection-dialog-costs">
            <strong>将消耗</strong>
            <span v-for="cost in operationDialog.item.nextStarCosts || []" :key="cost.itemId">
              <img v-if="cost.image" :src="cost.image" alt="">
              {{ cost.name }} ×{{ formatNumber(cost.count) }}
            </span>
          </div>
        </template>

        <template v-else-if="operationDialog.action === 'claim'">
          <p class="collection-dialog-lead">将领取当前已达成且未领取的评分奖励。</p>
          <div class="collection-dialog-costs">
            <strong>待领取档位</strong>
            <span v-for="milestone in claimableMilestones" :key="milestone.level">
              {{ formatNumber(milestone.score) }} 分
              <template v-if="milestone.rewards?.length">：{{ milestone.rewards.map((reward: any) => `${reward.name} ×${formatNumber(reward.count)}`).join('、') }}</template>
              <template v-if="milestone.buffs?.length">{{ milestone.rewards?.length ? '；' : '：' }}{{ milestone.buffs.map((buff: any) => buff.description).join('、') }}</template>
            </span>
          </div>
        </template>

        <template v-else>
          <p class="collection-dialog-lead">{{ operationDialog.item.displayed ? '取消' : '设置' }}展示：{{ operationDialog.item.name }}</p>
          <p class="collection-dialog-muted">当前展示：{{ displayItem?.name || '暂无' }}</p>
        </template>

        <p class="collection-dialog-muted">每次操作前都会重新核对账号状态。回包无法确认时只刷新数据，不会自动重复提交。</p>
        <footer>
          <button type="button" :disabled="operationBusy" @click="operationDialog = null">取消</button>
          <button type="button" class="primary" :disabled="operationBusy" @click="confirmOperation">
            {{ operationBusy ? '正在提交…' : '确认操作' }}
          </button>
        </footer>
      </section>
    </div>
  </section>
</template>

<style scoped>
.collection-hall { min-width: 0; color: var(--c-text); }
.collection-heading { display: flex; min-height: 54px; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.collection-heading h2 { margin: 0; font-size: 17px; font-weight: 760; line-height: 1.35; }
.collection-heading p { margin: 3px 0 0; color: var(--c-text-dim); font-size: 12px; line-height: 1.45; }
.collection-refresh { display: inline-flex; min-height: 28px; align-items: center; justify-content: center; gap: 5px; padding: 0 10px; color: #fff; border: 1px solid #3b82f6; border-radius: 8px; background: #3b82f6; font: inherit; font-size: 12px; font-weight: 650; cursor: pointer; }
.collection-refresh:hover:not(:disabled) { background: #2563eb; }
.collection-refresh:disabled { opacity: .55; cursor: wait; }
.collection-refresh i { font-size: 13px; }
.collection-state { display: flex; min-height: 180px; align-items: center; justify-content: center; gap: 9px; color: var(--c-text-dim); font-size: 12px; }
.collection-state > i { font-size: 18px; }
.collection-auto-status { display: flex; min-height: 32px; align-items: center; flex-wrap: wrap; gap: 4px 7px; margin-bottom: 8px; padding: 6px 9px; color: #2867bd; border: 1px solid color-mix(in srgb, #3b82f6 28%, var(--c-border)); border-radius: 6px; background: color-mix(in srgb, #dbeafe 30%, var(--c-surface)); font-size: 11px; }
.collection-auto-status > i { font-size: 13px; }
.collection-auto-status strong { font-size: 11px; font-weight: 750; }
.collection-auto-status > span { padding: 1px 5px; border-radius: 4px; background: color-mix(in srgb, #bfdbfe 45%, transparent); font-size: 10px; font-weight: 700; }
.collection-auto-status small { color: var(--c-text-dim); font-size: 10px; }
.collection-error { color: #dc2626; }
.collection-error button { padding: 5px 9px; color: #1d4ed8; border: 1px solid var(--c-border); border-radius: 5px; background: var(--c-surface); font: inherit; font-size: 11px; cursor: pointer; }
.collection-overview { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 16px; padding: 10px; border: 1px solid var(--c-border); border-radius: 8px; background: color-mix(in srgb, var(--c-bg) 28%, var(--c-surface)); }
.collection-overview-main { min-width: 0; }
.collection-overview-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.collection-overview-stats span { display: grid; min-width: 0; gap: 3px; }
.collection-overview-stats small { color: var(--c-text-dim); font-size: 12px; }
.collection-overview-stats strong { font-size: 16px; font-weight: 780; }
.collection-progress { height: 5px; margin-top: 9px; overflow: hidden; border-radius: 4px; background: color-mix(in srgb, var(--c-border) 75%, transparent); }
.collection-progress span { display: block; height: 100%; border-radius: inherit; background: #3b82f6; transition: width .2s ease; }
.collection-overview-bottom { display: flex; min-width: 0; justify-content: space-between; gap: 10px; margin-top: 8px; color: var(--c-text-dim); font-size: 12px; }
.collection-current-display { display: inline-flex; min-width: 0; align-items: center; gap: 5px; }
.collection-current-display i { flex: 0 0 auto; color: #d97706; }
.collection-current-display span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.collection-pedestal-count { flex: 0 0 auto; }
.collection-buffs { display: flex; min-height: 32px; align-items: center; flex-wrap: wrap; gap: 6px 10px; padding-top: 7px; }
.collection-buffs > strong { margin-right: 2px; font-size: 12px; font-weight: 750; }
.collection-muted { color: var(--c-text-dim); font-size: 12px; }
.collection-buff { color: #3469c1; font-size: 13px; font-weight: 650; }
.collection-rewards-button { position: relative; display: inline-flex; min-width: 96px; min-height: 30px; align-items: center; justify-content: center; gap: 5px; padding: 4px 9px; color: #2f70d7; border: 1px solid #bdd3f2; border-radius: 6px; background: var(--c-surface); font: inherit; font-size: 12px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.collection-rewards-button:hover:not(:disabled) { border-color: #8cb7f3; background: color-mix(in srgb, var(--c-surface) 92%, #eff6ff); }
.collection-rewards-button:disabled { opacity: .5; cursor: not-allowed; }
.collection-rewards-button i { font-size: 15px; }
.collection-rewards-button b { position: absolute; top: -5px; right: -5px; display: grid; min-width: 18px; height: 18px; place-items: center; padding: 0 4px; color: #fff; border: 2px solid var(--c-surface); border-radius: 10px; background: #ef4444; font-size: 10px; line-height: 1; }
.collection-item-actions button { min-height: 27px; padding: 0 8px; color: #075985; border: 1px solid color-mix(in srgb, #0ea5e9 45%, var(--c-border)); border-radius: 5px; background: color-mix(in srgb, #0ea5e9 8%, var(--c-surface)); font: inherit; font-size: 12px; cursor: pointer; }
.collection-item-actions button:disabled { opacity: .5; cursor: wait; }
.collection-series-tabs { display: flex; gap: 4px; margin: 9px 0 10px; }
.collection-series-tabs button { display: flex; min-height: 30px; min-width: 0; align-items: center; gap: 6px; padding: 4px 9px; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 6px; background: var(--c-surface); font: inherit; font-size: 12px; cursor: pointer; }
.collection-series-tabs button.active { color: #075985; border-color: color-mix(in srgb, #0ea5e9 48%, var(--c-border)); background: color-mix(in srgb, #0ea5e9 11%, var(--c-surface)); }
.collection-series-tabs small { opacity: .75; font-size: 12px; }
.collection-series { min-width: 0; }
.collection-series-heading { position: relative; display: flex; min-height: 58px; align-items: center; gap: 8px; }
.collection-series-heading > div:first-child { min-width: 0; }
.collection-series-heading h3 { display: inline; margin: 0 7px 0 0; font-size: 17px; font-weight: 780; }
.collection-rarity { display: inline-block; margin-right: 6px; padding: 3px 6px; color: #075985; border-radius: 4px; background: color-mix(in srgb, #0ea5e9 12%, var(--c-surface)); font-size: 11px; }
.collection-series-heading p { margin: 4px 0 0; color: var(--c-text-dim); font-size: 13px; line-height: 1.45; }
.series-help-wrap { position: relative; margin-left: auto; flex: 0 0 auto; }
.series-help-button { display: grid; width: 30px; height: 30px; place-items: center; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 50%; background: var(--c-surface); font: inherit; font-size: 14px; cursor: pointer; }
.series-help-button:hover, .series-help-button:focus-visible { color: #0369a1; border-color: #38bdf8; outline: 2px solid color-mix(in srgb, #38bdf8 25%, transparent); outline-offset: 1px; }
.series-help-popover { position: absolute; z-index: 4; top: 34px; right: 0; display: grid; width: min(300px, calc(100vw - 56px)); gap: 6px; padding: 10px 12px; color: var(--c-text-soft); border: 1px solid var(--c-border-strong); border-radius: 6px; background: var(--c-surface-raised); box-shadow: 0 8px 22px rgba(15, 23, 42, .16); font-size: 12px; line-height: 1.45; }
.series-help-popover strong { color: var(--c-text); font-size: 13px; }
.series-help-popover small { color: var(--c-text-dim); }
.collection-requirements { display: flex; flex-wrap: wrap; gap: 5px 14px; margin: 3px 0 8px; padding: 0; color: var(--c-text-dim); list-style: none; font-size: 12px; }
.collection-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 7px; }
.collection-item { display: flex; min-width: 0; min-height: 252px; flex-direction: column; padding: 9px; border: 1px solid var(--c-border); border-radius: 7px; background: var(--c-surface); }
.collection-item-top { display: flex; min-height: 18px; align-items: center; justify-content: space-between; color: var(--c-text-dim); font-size: 11px; }
.collection-new { padding: 2px 5px; color: #fff; border-radius: 3px; background: #ef4444; font-size: 11px; }
.collection-item-art { display: grid; height: 96px; flex: 0 0 96px; place-items: center; }
.collection-item-art img { width: 90px; height: 90px; object-fit: contain; }
.collection-item-art i { color: #0ea5e9; font-size: 36px; }
.collection-item-name { display: -webkit-box; min-height: 36px; overflow: hidden; font-size: 13px; font-weight: 750; line-height: 1.4; text-align: center; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.collection-state-tags { display: flex; min-height: 24px; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.collection-state-tags span { padding: 3px 6px; border-radius: 4px; font-size: 11px; line-height: 1.2; }
.is-active { color: #047857; background: color-mix(in srgb, #10b981 12%, var(--c-surface)); }
.is-inactive { color: var(--c-text-dim); background: color-mix(in srgb, var(--c-border) 32%, transparent); }
.is-display { color: #0369a1; background: color-mix(in srgb, #38bdf8 13%, var(--c-surface)); }
.is-wished { color: #be185d; background: color-mix(in srgb, #ec4899 12%, var(--c-surface)); }
.collection-item-data { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; margin: 7px 0 0; }
.collection-item-data div { min-width: 0; }
.collection-item-data dt { color: var(--c-text-dim); font-size: 11px; }
.collection-item-data dd { overflow: hidden; margin: 2px 0 0; font-size: 13px; font-weight: 750; text-overflow: ellipsis; white-space: nowrap; }
.collection-costs { display: grid; gap: 3px; margin-top: 7px; padding-top: 6px; border-top: 1px solid color-mix(in srgb, var(--c-border) 75%, transparent); }
.collection-costs small { color: var(--c-text-dim); font-size: 11px; }
.collection-costs span { display: flex; min-width: 0; align-items: center; gap: 5px; color: var(--c-text-soft); font-size: 11px; line-height: 1.4; }
.collection-costs img { width: 22px; height: 22px; flex: 0 0 22px; object-fit: contain; }
.collection-item-actions { display: flex; min-height: 31px; align-items: end; justify-content: center; flex-wrap: wrap; gap: 6px; margin-top: auto; padding-top: 7px; }
.collection-dialog-backdrop { position: fixed; z-index: 1000; inset: 0; display: grid; place-items: center; padding: 16px; background: rgb(15 23 42 / 45%); }
.collection-dialog { width: min(100%, 440px); max-height: min(85vh, 640px); overflow: auto; padding: 16px; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); box-shadow: 0 18px 48px rgb(15 23 42 / 22%); }
.collection-dialog > header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.collection-dialog h3 { margin: 0; font-size: 16px; font-weight: 760; }
.collection-dialog > header button { display: grid; width: 30px; height: 30px; place-items: center; color: var(--c-text-dim); border: 0; border-radius: 5px; background: transparent; cursor: pointer; }
.collection-dialog-lead { margin: 13px 0 8px; color: var(--c-text); font-size: 14px; font-weight: 700; }
.collection-dialog-costs { display: grid; gap: 7px; padding: 10px; border: 1px solid var(--c-border); border-radius: 6px; background: color-mix(in srgb, var(--c-border) 12%, var(--c-surface)); }
.collection-dialog-costs strong { font-size: 12px; }
.collection-dialog-costs span { display: flex; align-items: center; gap: 6px; color: var(--c-text-soft); font-size: 13px; line-height: 1.45; }
.collection-dialog-costs img { width: 22px; height: 22px; object-fit: contain; }
.collection-dialog-muted { margin: 10px 0 0; color: var(--c-text-dim); font-size: 12px; line-height: 1.5; }
.collection-dialog > footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.collection-dialog > footer button { min-height: 34px; padding: 0 12px; color: var(--c-text-soft); border: 1px solid var(--c-border); border-radius: 5px; background: var(--c-surface); font: inherit; font-size: 12px; cursor: pointer; }
.collection-dialog > footer button.primary { color: #fff; border-color: #0284c7; background: #0284c7; }
.collection-dialog > footer button:disabled { opacity: .55; cursor: wait; }
.collection-rewards-backdrop { position: fixed; z-index: 170; inset: 0; display: grid; padding: 18px; place-items: center; background: rgb(15 23 42 / 50%); }
.collection-rewards-dialog { display: flex; width: min(720px, 100%); max-height: min(760px, calc(100vh - 36px)); flex-direction: column; overflow: hidden; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 12px; background: var(--c-surface); box-shadow: 0 20px 48px rgb(15 23 42 / 22%); }
.collection-rewards-header { display: flex; min-height: 66px; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 14px; border-bottom: 1px solid var(--c-border); }
.collection-rewards-header > div { display: flex; min-width: 0; align-items: center; gap: 10px; }
.collection-rewards-header > div > span:last-child { display: grid; min-width: 0; gap: 2px; }
.collection-rewards-header strong { font-size: 16px; font-weight: 800; }
.collection-rewards-header small { color: var(--c-text-dim); font-size: 11px; }
.collection-rewards-icon { display: grid; width: 38px; height: 38px; flex: 0 0 38px; place-items: center; color: #347ff0; border-radius: 8px; background: #edf5ff; font-size: 20px; }
.collection-rewards-header > button { display: grid; width: 32px; height: 32px; flex: 0 0 32px; place-items: center; color: var(--c-text-dim); border: 0; border-radius: 50%; background: color-mix(in srgb, var(--c-border) 35%, transparent); cursor: pointer; }
.collection-milestone-list { display: grid; max-height: min(620px, calc(100vh - 180px)); overflow-y: auto; padding: 8px 12px; gap: 6px; }
.collection-milestone-row { display: grid; min-height: 50px; grid-template-columns: minmax(82px, .5fr) 68px minmax(0, 1fr) 112px; align-items: center; gap: 10px; padding: 7px 9px; border: 1px solid var(--c-border); border-radius: 7px; background: color-mix(in srgb, var(--c-bg) 42%, var(--c-surface)); font-size: 12px; }
.collection-milestone-row.reached { background: color-mix(in srgb, var(--c-surface) 92%, #eff6ff); }
.collection-milestone-score { color: var(--c-text); font-size: 13px; font-weight: 750; white-space: nowrap; }
.collection-milestone-level { color: var(--c-text-dim); white-space: nowrap; }
.collection-milestone-rewards { display: flex; min-width: 0; flex-wrap: wrap; gap: 4px 10px; color: #3469c1; }
.collection-milestone-rewards > span { display: inline-flex; align-items: center; gap: 4px; line-height: 1.4; }
.collection-milestone-rewards img { width: 20px; height: 20px; object-fit: contain; }
.collection-milestone-status { justify-self: end; padding: 4px 7px; border-radius: 5px; font-size: 11px; font-weight: 700; text-align: center; white-space: nowrap; }
.collection-milestone-status.claimed { color: #137a54; background: #e7f8f0; }
.collection-milestone-status.ready { color: #137a54; background: #e7f8f0; }
.collection-milestone-status.locked { color: var(--c-text-dim); background: color-mix(in srgb, var(--c-border) 32%, transparent); }
.collection-rewards-footer { display: flex; min-height: 56px; align-items: center; justify-content: flex-end; padding: 9px 14px; border-top: 1px solid var(--c-border); }
.collection-rewards-footer button { display: inline-flex; min-height: 34px; align-items: center; justify-content: center; gap: 6px; padding: 0 14px; color: #fff; border: 0; border-radius: 7px; background: #3b82f6; font: inherit; font-size: 12px; font-weight: 750; cursor: pointer; }
.collection-rewards-footer button:disabled { cursor: wait; opacity: .5; }
.collection-pedestals { display: flex; min-height: 42px; align-items: center; flex-wrap: wrap; gap: 6px 12px; margin-top: 7px; color: var(--c-text-dim); font-size: 12px; }
.collection-pedestals > strong { color: var(--c-text); font-size: 13px; }
.collection-pedestals > span { display: inline-flex; align-items: center; gap: 4px; }
.collection-pedestals > span.owned { color: #047857; }
.collection-pedestals img { width: 24px; height: 24px; object-fit: contain; }
.spinning { animation: collection-spin 1s linear infinite; }
@keyframes collection-spin { to { transform: rotate(360deg); } }
@media (max-width: 1100px) { .collection-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (max-width: 760px) {
  .collection-overview { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .collection-overview-stats small { font-size: 10px; }
  .collection-overview-stats strong { font-size: 13px; }
  .collection-overview-bottom { font-size: 10px; }
  .collection-buffs > strong, .collection-muted { font-size: 10px; }
  .collection-buff { font-size: 11px; }
  .collection-rewards-button { min-height: 29px; justify-self: start; font-size: 11px; }
  .collection-rewards-button i { font-size: 13px; }
  .collection-overview-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px 12px; }
  .collection-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  .collection-item { min-height: 258px; padding: 8px; }
  .collection-item-art { height: 86px; flex-basis: 86px; }
  .collection-item-art img { width: 80px; height: 80px; }
  .collection-series-tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); overflow: visible; }
  .collection-series-tabs button { min-height: 30px; justify-content: center; gap: 5px; padding: 4px 6px; font-size: 12px; }
  .collection-series-tabs button > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .collection-series-tabs small { flex: 0 0 auto; font-size: 11px; }
  .collection-rewards-backdrop { padding: 12px; }
  .collection-rewards-dialog { max-height: calc(100vh - 24px); border-radius: 10px; }
  .collection-milestone-list { max-height: calc(100vh - 150px); padding: 6px 8px; }
  .collection-milestone-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 5px 8px; padding: 7px; }
  .collection-milestone-score { font-size: 12px; }
  .collection-milestone-rewards { grid-column: 1 / -1; grid-row: 2; }
  .collection-milestone-status { font-size: 10px; }
}

:global(.dark) .collection-buff,
:global(.dark) .collection-milestone-rewards { color: #9fc1ff; }
:global(.dark) .collection-rewards-icon { color: #9fc1ff; background: #26364d; }
:global(.dark) .collection-auto-status { color: #a9ccff; border-color: #354d72; background: #1f2e43; }
:global(.dark) .collection-auto-status > span { background: #263d5a; }
:global(.dark) .collection-milestone-status.claimed { color: #7ee2bd; background: rgba(16, 185, 129, .13); }
:global(.dark) .collection-milestone-status.ready { color: #7ee2bd; background: rgba(16, 185, 129, .13); }
.collection-rewards-enter-active, .collection-rewards-leave-active { transition: opacity .16s ease; }
.collection-rewards-enter-active .collection-rewards-dialog, .collection-rewards-leave-active .collection-rewards-dialog { transition: opacity .16s ease, transform .16s ease; }
.collection-rewards-enter-from, .collection-rewards-leave-to { opacity: 0; }
.collection-rewards-enter-from .collection-rewards-dialog, .collection-rewards-leave-to .collection-rewards-dialog { opacity: 0; transform: translateY(6px) scale(.985); }
</style>
