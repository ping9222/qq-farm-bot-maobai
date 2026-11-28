<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import PageHero from '@/components/PageHero.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import SectionNav from '@/components/ui/SectionNav.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'
import '@/components/ranch/ranch.css'

const { currentAccountId, currentAccount } = storeToRefs(useAccountStore())
const toast = useToastStore()
const config = ref<Record<string, any>>({})
const original = ref<Record<string, any>>({})
const changes = computed(() => Object.fromEntries(Object.entries(config.value).filter(([key, value]) =>
  JSON.stringify(value) !== JSON.stringify(original.value[key]))))
const settingsReady = ref(false)
const optionsLoading = ref(false)
const optionsError = ref('')
let pageRequest: AbortController | undefined
const animals = ref<any[]>([])
const cubs = ref<any[]>([])
const bagAnimals = ref<any[]>([])
const bagLoading = ref(false)
const bagError = ref('')
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const tabs = [
  { key: 'automation', label: '自动控制', description: '牧场日常与好友互动', icon: 'i-carbon-toggle-on' },
]
let generation = 0
let bagRequest = 0
const activePen = ref('coop')
const automationGroups = [
  { title: '牧场日常', icon: 'i-carbon-home', switches: [
    ['ranch_patrol', '牧场巡查'],
    ['ranch_auto_production', '自动生产收获'],
    ['ranch_clean', '自动清理'],
    ['ranch_sell', '自动出售产物'],
    ['ranch_upgrade', '自动升级建筑'],
    ['ranch_grass', '自动补充牧草'],
    ['ranch_grass_buy', '牧草不足时购买'],
    ['ranch_fill_cans', '自动填充罐头桶'],
  ] as const },
  { title: '奖励与兑换', icon: 'i-carbon-gift', switches: [
    ['ranch_auto_tasks', '自动做任务'],
    ['ranch_claim_book_normal', '自动领取普通图鉴奖励'],
    ['ranch_claim_book_giant', '自动领取巨大图鉴奖励'],
    ['ranch_market_organic', '自动兑换有机化肥'],
    ['ranch_market_pinecone', '自动使用松果兑换'],
  ] as const },
  { title: '好友互动', icon: 'i-carbon-user-multiple', switches: [
    ['ranch_friend_steal', '好友产物偷取'],
    ['ranch_friend_steal_giant_only', '只偷巨大动物和幼崽'],
    ['ranch_friend_clean', '清理好友牧场'],
    ['ranch_friend_exp_limit_poop', '经验满后停止清理'],
    ['ranch_friend_produce', '催生好友动物'],
    ['ranch_stroke', '抚摸巨大动物'],
    ['ranch_friend_mosquito', '向好友放蚊子'],
  ] as const },
] as const
const feedStageOptions = [
  { value: 'any', label: '任意可喂阶段' },
  { value: 'longest', label: '最长阶段' },
  { value: 'to_production', label: '成长期' },
  { value: 'near_harvest', label: '临近收获' },
]
const feedStrategyOptions = computed(() => [
  { value: 'never', label: '不喂养' },
  { value: 'normal', label: '无机罐头' },
  { value: 'organic', label: '有机罐头' },
  ...(config.value.ranch_feed_normal && config.value.ranch_feed_organic
    ? [{ value: 'both', label: '无机 + 有机（当前设置）' }]
    : []),
])
const feedStrategy = computed({
  get: () => config.value.ranch_feed_normal && config.value.ranch_feed_organic
    ? 'both'
    : config.value.ranch_feed_organic ? 'organic' : config.value.ranch_feed_normal ? 'normal' : 'never',
  set: (value: string | number) => {
    config.value.ranch_feed_normal = value === 'normal' || value === 'both'
    config.value.ranch_feed_organic = value === 'organic' || value === 'both'
  },
})
const feedStage = computed({
  get: () => config.value.ranch_feed_organic && !config.value.ranch_feed_normal
    ? config.value.ranch_feed_organic_stage
    : config.value.ranch_feed_normal_stage,
  set: (value: string | number) => {
    if (feedStrategy.value === 'organic') {
      config.value.ranch_feed_organic_stage = value
    }
    else if (feedStrategy.value === 'both') {
      config.value.ranch_feed_normal_stage = value
      config.value.ranch_feed_organic_stage = value
    }
    else {
      config.value.ranch_feed_normal_stage = value
    }
  },
})
function acceptSettings(automation: Record<string, any>) {
  const ranch = Object.fromEntries(Object.entries(automation).filter(([key]) => key.startsWith('ranch_')))
  original.value = ranch
  config.value = JSON.parse(JSON.stringify(ranch))
}
const strategyOptions = [
  { value: 'level', label: '按牧场等级选择' },
  { value: 'preferred', label: '指定动物' },
  { value: 'bag_priority', label: '背包幼崽优先' },
]
const penKinds = [
  { key: 'coop', label: '窝', husbandry: '窝' },
  { key: 'shed', label: '棚', husbandry: '棚' },
]
const currentPen = computed(() => penKinds.find(pen => pen.key === activePen.value) || penKinds[0]!)
const cubByItemId = computed(() => new Map(cubs.value.map(cub => [Number(cub.value), cub])))
function settingKey(kind: string, rank: 'first' | 'second') {
  return `ranch_${kind}_${rank}_strategy`
}
function usesStrategy(kind: string, strategy: string) {
  return [config.value[settingKey(kind, 'first')], config.value[settingKey(kind, 'second')]].includes(strategy)
}
function secondStrategyOptions(kind: string) {
  const options = strategyOptions
  return config.value[settingKey(kind, 'first')] === 'bag_priority'
    ? options.filter(option => option.value !== 'bag_priority')
    : options
}
function animalOptions(kind: string) {
  const available = animals.value.filter(a => a.kind === kind)
  return [{ value: 0, label: '请选择动物' }, ...available]
}
function cubPriorityKey(kind: string) {
  return kind === 'coop' ? 'ranch_coop_cub_priority' : 'ranch_shed_cub_priority'
}
function cubPriority(kind: string): number[] {
  const value = config.value[cubPriorityKey(kind)]
  return Array.isArray(value) ? value.map(Number) : []
}
function bagCandidates(kind: string) {
  const priority = cubPriority(kind)
  return bagAnimals.value.filter((item) => {
    const cub = cubByItemId.value.get(Number(item.id))
    return cub?.kind === (kind === 'coop' ? '窝' : '棚') && !item.locked && Number(item.count) > 0 && !priority.includes(Number(item.id))
  }).sort((a, b) => Number(cubByItemId.value.get(Number(b.id))?.animalId || 0) - Number(cubByItemId.value.get(Number(a.id))?.animalId || 0))
}
function orderedCubRows(kind: string) {
  return cubPriority(kind).flatMap((id) => {
    const cub = cubByItemId.value.get(id)
    const item = bagAnimals.value.find(row => Number(row.id) === id)
    if (!cub || !item || item.locked || Number(item.count) <= 0)
      return []
    return [{ id, name: cub.label, count: item.count, image: item.image || '' }]
  })
}
function addCubPriority(kind: string, id: number) {
  const key = cubPriorityKey(kind)
  if (!cubPriority(kind).includes(id))
    config.value[key] = [...cubPriority(kind), id]
}
function removeCubPriority(kind: string, id: number) {
  const key = cubPriorityKey(kind)
  config.value[key] = cubPriority(kind).filter(value => value !== id)
}
function moveCubPriority(kind: string, id: number, direction: -1 | 1) {
  const key = cubPriorityKey(kind)
  const next = [...cubPriority(kind)]
  const visible = orderedCubRows(kind)
  const position = visible.findIndex(row => row.id === id)
  const neighbor = visible[position + direction]
  if (position < 0 || !neighbor) {
    return
  }
  const index = next.indexOf(id)
  const target = next.indexOf(neighbor.id)
  const current = next[index]
  next[index] = next[target]!
  next[target] = current!
  config.value[key] = next
}
function resetCubPriority(kind: string) {
  const key = cubPriorityKey(kind)
  config.value[key] = []
}
async function loadBag(id: string, version: number) {
  const request = ++bagRequest
  bagAnimals.value = []
  bagError.value = ''
  const needsBag = penKinds.some(({ key }) => usesStrategy(key, 'bag_priority'))
  if (!needsBag) {
    bagLoading.value = false
    return
  }
  bagLoading.value = true
  try {
    const result = await api.get('/api/ranch?view=bag', { headers: { 'x-account-id': id }, signal: pageRequest?.signal })
    if (version !== generation || request !== bagRequest || id !== String(currentAccountId.value))
      return
    if (!result.data?.ok)
      throw new Error(result.data?.error || '读取背包幼崽失败')
    bagAnimals.value = result.data.data?.bag || []
  }
  catch (cause) {
    if (version === generation && request === bagRequest)
      bagError.value = getApiErrorMessage(cause)
  }
  finally {
    if (version === generation && request === bagRequest)
      bagLoading.value = false
  }
}
async function loadOptions() {
  const version = generation
  optionsLoading.value = true
  optionsError.value = ''
  try {
    const { data } = await api.get('/api/ranch/automation-options', { signal: pageRequest?.signal })
    if (version !== generation) return
    if (!data?.ok) throw new Error(data?.error || '读取幼崽资料失败')
    animals.value = data.data.animals
    cubs.value = data.data.cubs
  }
  catch (cause) {
    if (version === generation) optionsError.value = getApiErrorMessage(cause)
  }
  finally {
    if (version === generation) optionsLoading.value = false
  }
}
async function load() {
  const id = String(currentAccountId.value || '')
  const version = ++generation
  pageRequest?.abort()
  pageRequest = new AbortController()
  settingsReady.value = false
  original.value = {}
  config.value = {}
  bagRequest++
  bagAnimals.value = []
  bagError.value = ''
  bagLoading.value = false
  error.value = ''
  loading.value = !!id
  if (!id)
    return
  void loadOptions()
  try {
    const settings = await api.get('/api/settings', { headers: { 'x-account-id': id }, signal: pageRequest.signal })
    if (version !== generation || id !== String(currentAccountId.value))
      return
    if (!settings.data?.ok || !settings.data.data?.automation)
      throw new Error(settings.data?.error || '读取设置失败')
    acceptSettings(settings.data.data.automation)
    settingsReady.value = true
  }
  catch (cause) {
    if (version === generation)
      error.value = getApiErrorMessage(cause)
  }
  finally {
    if (version === generation)
      loading.value = false
  }
}
async function save() {
  const id = String(currentAccountId.value || '')
  const version = generation
  const patch = changes.value
  if (!id || !settingsReady.value || saving.value || !Object.keys(patch).length)
    return
  const interval = Number(config.value.ranch_check_interval_seconds)
  if (!Number.isInteger(interval) || interval < 10 || interval > 3600) {
    toast.error('巡查间隔请填写 10–3600 秒')
    return
  }
  saving.value = true
  try {
    const result = await api.post('/api/settings/save', { automation: patch }, { headers: { 'x-account-id': id } })
    if (version !== generation || id !== String(currentAccountId.value))
      return
    if (!result.data?.ok)
      throw new Error(result.data?.error || '保存失败')
    const savedAutomation = result.data.data?.automation
    for (const [key, value] of Object.entries(patch)) {
      if (JSON.stringify(savedAutomation?.[key]) !== JSON.stringify(value))
        throw new Error('牧场设置没有完整保存，请重试；如果连续出现，请重启本地服务后再保存')
    }
    acceptSettings(savedAutomation)
    toast.success('牧场设置已保存')
  }
  catch (cause) {
    if (version === generation)
      toast.error(getApiErrorMessage(cause, '牧场设置保存失败'))
  }
  finally {
    if (version === generation)
      saving.value = false
  }
}
watch(currentAccountId, () => {
  saving.value = false
  void load()
}, { immediate: true })
watch(() => penKinds.map(({ key }) => [config.value[settingKey(key, 'first')], config.value[settingKey(key, 'second')]].join(':')).join('|'), () => {
  for (const { key } of penKinds) {
    if (config.value[settingKey(key, 'first')] === 'bag_priority' && config.value[settingKey(key, 'second')] === 'bag_priority')
      config.value[settingKey(key, 'second')] = 'level'
  }
})
watch(() => settingsReady.value && penKinds.some(({ key }) => usesStrategy(key, 'bag_priority')), (needed) => {
  if (needed) void loadBag(String(currentAccountId.value), generation)
  else { bagRequest++; bagLoading.value = false }
})
onBeforeUnmount(() => {
  generation++
  pageRequest?.abort()
  bagRequest++
})
</script>

<template>
  <div class="settings-page ranch-settings ui-page">
    <PageHero title="设置" description="养殖策略、巡查与牧场自动控制" icon="i-carbon-settings" />
    <div class="settings-shell">
      <SectionNav :items="tabs" selected="automation" label="牧场设置功能" />
      <section class="settings-content">
        <header class="settings-heading">
          <h3><i class="i-fas-cog" />自动控制<span v-if="currentAccount">（{{ currentAccount.nick || currentAccount.name }}）</span></h3>
        </header>
        <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再设置" compact />
        <UiStatePanel v-else-if="loading" kind="loading" title="正在加载" description="正在读取当前账号牧场设置" compact />
        <UiStatePanel v-else-if="error" kind="error" title="设置读取或保存失败" :description="error" action-label="重新读取" compact @retry="load" />
        <template v-else-if="Object.keys(config).length">
          <div class="strategy-panel">
            <h4 class="settings-section-title">
              <i class="i-carbon-settings-adjust" />养殖与巡查
            </h4>
            <div class="pen-tabs" aria-label="选择配置栏舍">
              <button v-for="pen in penKinds" :key="pen.key" type="button" :aria-pressed="activePen === pen.key" :class="{ active: activePen === pen.key }" @click="activePen = pen.key">
                {{ pen.label }} · 养殖策略
              </button>
            </div>
            <section v-for="pen in [currentPen]" :key="pen.key" class="pen-strategy">
              <div class="settings-fields">
                <BaseSelect v-model="config[settingKey(pen.key, 'first')]" :label="`${pen.label} · 第一优先策略`" :options="strategyOptions" :disabled="saving" />
                <BaseSelect v-if="usesStrategy(pen.key, 'preferred')" v-model="config[pen.key === 'coop' ? 'ranch_coop_animal' : 'ranch_shed_animal']" label="指定动物" :options="animalOptions(pen.husbandry)" :disabled="saving || optionsLoading || !!optionsError" />
              </div>
              <BaseSelect v-model="config[settingKey(pen.key, 'second')]" label="第二优先策略" :options="secondStrategyOptions(pen.key)" :disabled="saving" />
              <p v-if="optionsError" class="list-state list-state--error">{{ optionsError }} <button type="button" @click="loadOptions">重新读取幼崽资料</button></p>
              <section v-if="usesStrategy(pen.key, 'bag_priority')" class="cub-priority">
                <header class="cub-priority-header">
                  <div>
                    <h6>背包幼崽优先顺序</h6>
                    <p>按列表顺序放养；列表为空时跳过背包策略，采用第二优先策略。</p>
                  </div>
                  <button type="button" class="reset-button" :disabled="saving || bagLoading || optionsLoading || !!bagError || !!optionsError" @click="resetCubPriority(pen.key)">
                    重置顺序
                  </button>
                </header>
                <p v-if="bagLoading || optionsLoading" class="list-state">
                  正在读取牧场背包…
                </p>
                <p v-else-if="bagError" class="list-state list-state--error">
                  {{ bagError }} <button type="button" @click="loadBag(String(currentAccountId), generation)">重新读取背包</button>
                </p>
                <template v-else-if="!optionsError">
                  <div class="cub-list">
                    <div v-for="(row, index) in orderedCubRows(pen.key)" :key="row.id" class="cub-row cub-row--selected">
                      <span class="cub-leading"><img v-if="row.image" :src="row.image" :alt="row.name" class="cub-image" loading="lazy">
                        <span v-else class="cub-image cub-image--empty">幼</span>
                        <span class="cub-rank">{{ index + 1 }}</span></span>
                      <span class="cub-copy"><strong>{{ row.name }}</strong><small>背包数量：{{ row.count }}</small></span>
                      <div class="cub-actions">
                        <button type="button" :disabled="saving || index === 0" :aria-label="`上移${row.name}`" title="上移" @click="moveCubPriority(pen.key, row.id, -1)">
                          <i class="i-carbon-chevron-up" />
                        </button>
                        <button type="button" :disabled="saving || index === orderedCubRows(pen.key).length - 1" :aria-label="`下移${row.name}`" title="下移" @click="moveCubPriority(pen.key, row.id, 1)">
                          <i class="i-carbon-chevron-down" />
                        </button>
                        <button type="button" :disabled="saving" :aria-label="`移除${row.name}`" title="移除" @click="removeCubPriority(pen.key, row.id)">
                          <i class="i-carbon-close" />
                        </button>
                      </div>
                    </div>
                  </div>
                  <p v-if="!orderedCubRows(pen.key).length" class="list-state">
                    尚未选择优先幼崽；将跳过背包策略，采用第二优先策略。
                  </p>
                  <div class="cub-available">
                    <h6>可添加的背包幼崽</h6>
                    <div v-if="!bagCandidates(pen.key).length" class="list-state">
                      没有可添加的{{ pen.label }}幼崽
                    </div>
                    <div v-else class="cub-list">
                      <div v-for="item in bagCandidates(pen.key)" :key="item.id" class="cub-row cub-row--available">
                        <img v-if="item.image" :src="item.image" :alt="item.name" class="cub-image" loading="lazy">
                        <span v-else class="cub-image cub-image--empty">幼</span>
                        <span class="cub-copy"><strong>{{ cubByItemId.get(Number(item.id))?.label || item.name }}</strong><small>背包数量：{{ item.count }}</small></span>
                        <button type="button" class="cub-add" :disabled="saving" :aria-label="`添加${item.name}`" title="加入优先顺序" @click="addCubPriority(pen.key, Number(item.id))">
                          <i class="i-carbon-add" />
                        </button>
                      </div>
                    </div>
                  </div>
                </template>
              </section>
            </section>
            <section class="patrol-interval-section">
              <h4><i class="i-carbon-time" />巡查间隔</h4>
              <div class="patrol-interval-row">
                <BaseInput v-model.number="config.ranch_check_interval_seconds" label="巡查间隔（秒）" type="number" min="10" max="3600" step="1" :disabled="saving" />
                <span>最低 10 秒，最大 3600 秒（1 小时）</span>
              </div>
            </section>
            <p class="settings-hint">
              在下方开启对应任务后，设置的养殖策略和巡查间隔才会生效。自家牧场与好友清理、催生、偷取共用此间隔；成熟时会提前巡查。抚摸和放蚊子会在同一轮好友巡查中执行。
            </p>
          </div>
          <div class="automation-panel">
            <section v-for="group in automationGroups" :key="group.title" class="automation-group">
              <h4><i :class="group.icon" />{{ group.title }}</h4>
              <div class="settings-switches">
                <div v-for="[key, label] in group.switches" :key="key" class="settings-switch-row">
                  <BaseSwitch v-model="config[key]" :label="label" :disabled="saving" />
                </div>
              </div>
            </section>
            <section class="automation-group">
              <h4><i class="i-carbon-restaurant" />罐头喂养</h4>
              <div class="feed-strategy-row">
                <BaseSelect
                  v-model="feedStrategy"
                  label="喂养策略"
                  :options="feedStrategyOptions"
                  :disabled="saving"
                />
                <BaseSelect
                  v-model="feedStage"
                  label="喂养阶段"
                  :options="feedStageOptions"
                  :disabled="saving || feedStrategy === 'never'"
                />
              </div>
            </section>
          </div>
          <footer class="settings-save">
            <BaseButton :loading="saving" :disabled="!settingsReady || !Object.keys(changes).length" @click="save">
              <i class="i-carbon-save" />保存自动控制
            </BaseButton>
          </footer>
        </template>
      </section>
    </div>
  </div>
</template>

<style scoped>
.ranch-settings {
  min-height: 100%;
  padding-bottom: 24px;
}
.ranch-settings :deep(.page-hero) {
  margin-bottom: 16px;
}
.settings-content {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--c-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-surface) 94%, transparent);
  box-shadow: 0 3px 14px rgba(15, 23, 42, 0.05);
}
.settings-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}
.settings-heading h3 {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}
.settings-heading h3 span {
  color: var(--c-text-dim);
  font-size: 14px;
  font-weight: 400;
}
.automation-panel {
  display: grid;
  gap: 12px;
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--c-border);
}
.settings-section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--c-text);
  font-size: 14px;
  font-weight: 650;
}
.settings-section-title i {
  width: 16px;
  height: 16px;
  color: var(--c-text-dim);
}
.automation-group {
  min-width: 0;
  padding: 2px 0 14px;
  border-bottom: 1px solid var(--c-border);
}
.automation-group:last-child {
  padding-bottom: 2px;
  border-bottom: 0;
}
.automation-group h4 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px;
  color: var(--c-text);
  font-size: 14px;
  font-weight: 650;
}
.automation-group h4 i {
  width: 16px;
  height: 16px;
  color: var(--c-text-dim);
}
.settings-switches {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 24px;
}
.settings-switches :deep(.switch) {
  min-width: 0;
  min-height: 30px;
}
.settings-switch-row {
  display: flex;
  min-width: 0;
  align-items: center;
}
.feed-strategy-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.settings-fields,
.interval-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.strategy-panel {
  display: grid;
  gap: 16px;
}
.patrol-interval-section {
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-surface) 86%, #f1f5f9);
}
.patrol-interval-section h4 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.patrol-interval-section h4 i {
  color: var(--c-text-dim);
}
.patrol-interval-row {
  display: grid;
  grid-template-columns: minmax(120px, 144px) minmax(0, 1fr);
  align-items: end;
  gap: 14px;
}
.patrol-interval-row > span {
  padding-bottom: 8px;
  color: var(--c-text-dim);
  font-size: 12px;
}
.pen-strategy {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.pen-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pen-tabs button {
  height: 28px;
  padding: 4px 10px;
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.pen-tabs button.active {
  border-color: #3b82f6;
  background: color-mix(in srgb, #3b82f6 12%, var(--c-surface));
  color: #2563eb;
  font-weight: 600;
}
.settings-hint {
  margin: 0;
  color: var(--c-text-dim);
  font-size: 12px;
  line-height: 1.7;
}
.cub-priority {
  display: grid;
  gap: 12px;
  padding: 12px;
  border: 1px solid #fde68a;
  border-radius: 8px;
  background: rgba(255, 251, 235, 0.7);
}
.cub-priority-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.cub-priority-header h6,
.cub-available h6 {
  margin: 0;
  color: var(--c-text);
  font-size: 14px;
  font-weight: 600;
}
.cub-priority-header h6 {
  color: #78350f;
}
.cub-priority-header p {
  margin: 4px 0 0;
  color: var(--c-text);
  font-size: 13px;
  line-height: 1.625;
}
.reset-button {
  flex: 0 0 auto;
  min-height: 32px;
  padding: 6px 12px;
  border: 1px solid #fcd34d;
  border-radius: 4px;
  background: var(--c-surface);
  color: #b45309;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.reset-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.cub-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.cub-row {
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: 64px;
  gap: 9px;
  padding: 8px 9px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: var(--c-surface);
}
.cub-row--selected {
  border-color: color-mix(in srgb, #f59e0b 38%, var(--c-border));
}
.cub-row--available {
  background: color-mix(in srgb, var(--c-surface) 82%, var(--c-bg));
}
.cub-leading {
  position: relative;
  display: grid;
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  place-items: center;
}
.cub-image {
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  object-fit: contain;
}
.cub-image--empty {
  display: grid;
  place-items: center;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-accent) 10%, var(--c-surface));
  color: var(--c-text-dim);
  font-size: 13px;
  font-weight: 700;
}
.cub-rank {
  position: absolute;
  right: -3px;
  bottom: -3px;
  display: grid;
  width: 19px;
  height: 19px;
  place-items: center;
  border: 2px solid var(--c-surface);
  border-radius: 50%;
  background: #f59e0b;
  color: #fff;
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
}
.cub-copy {
  display: grid;
  flex: 1 1 auto;
  min-width: 0;
  gap: 2px;
}
.cub-copy strong {
  overflow: hidden;
  color: var(--c-text);
  font-size: 13px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cub-copy small {
  color: var(--c-text-dim);
  font-size: 11px;
  line-height: 16px;
}
.cub-actions {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 4px;
}
.cub-actions button,
.cub-add {
  display: grid;
  width: 18px;
  height: 14px;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
}
.cub-add {
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  color: #16a34a;
  background: #dcfce7;
}
.cub-actions button:hover {
  background: color-mix(in srgb, var(--c-border) 40%, transparent);
  color: var(--c-text);
}
.cub-actions button:disabled,
.cub-add:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.cub-available {
  display: grid;
  gap: 8px;
}
.list-state {
  margin: 0;
  padding: 8px 0;
  color: var(--c-text-dim);
  font-size: 13px;
  line-height: 1.5;
}
.list-state--error {
  color: #dc2626;
}
.settings-save {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--c-border);
}
@media (max-width: 960px) {
  .cub-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 767px) {
  .settings-content {
    padding: 12px;
  }
  .settings-switches {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 10px;
  }
  .feed-strategy-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .settings-fields {
    grid-template-columns: minmax(0, 1fr);
  }
  .patrol-interval-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  .patrol-interval-row > span {
    padding-bottom: 0;
  }
  .settings-switches :deep(.switch-label) {
    font-size: 12px;
  }
  .settings-heading h3 {
    font-size: 16px;
  }
}
@media (max-width: 560px) {
  .cub-list {
    grid-template-columns: minmax(0, 1fr);
  }
  .cub-row {
    min-height: 60px;
    padding: 7px 8px;
  }
  .cub-actions {
    flex-direction: row;
    gap: 5px;
  }
  .cub-actions button {
    width: 32px;
    height: 32px;
  }
}
:global(.dark) .cub-priority {
  border-color: rgba(146, 64, 14, 0.5);
  background: rgba(120, 53, 15, 0.2);
}
:global(.dark) .cub-priority-header h6 {
  color: #fde68a;
}
:global(.dark) .reset-button {
  border-color: #b45309;
  color: #fbbf24;
  background: var(--c-surface);
}
</style>
