<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'

type ActivityKey = 'wish' | 'happy'
const props = withDefaults(defineProps<{ kind?: ActivityKey }>(), { kind: 'wish' })
const toast = useToastStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const data = ref<any>(null)
const loading = ref(false)
const action = ref('')
const selectedChoice = ref(1)
const title = computed(() => props.kind === 'wish' ? '秋祈良愿' : '快乐不独享')
const automationKey = computed(() => props.kind === 'wish' ? 'autumn_wish_auto_draw_claim' : 'autumn_happy_auto_analyze_claim')
const automationEnabled = ref(false)
const savingAutomation = ref(false)
const loadingAutomation = ref(false)
const errorMessage = ref('')
let context = 0
let refreshSequence = 0

function isCurrent(version: number, account: string) {
  return version === context && account === String(currentAccountId.value || '')
}

async function refreshAutomation() {
  const account = String(currentAccountId.value || '')
  const version = context
  if (!account) return
  loadingAutomation.value = true
  try {
    const response = await api.get('/api/settings')
    if (isCurrent(version, account) && response.data?.ok)
      automationEnabled.value = !!response.data.data?.automation?.[automationKey.value]
  }
  catch (error) {
    if (isCurrent(version, account)) toast.error(getApiErrorMessage(error, '自动化设置获取失败'))
  }
  finally { if (isCurrent(version, account)) loadingAutomation.value = false }
}

async function setAutomation(enabled: boolean | undefined) {
  const account = String(currentAccountId.value || '')
  const version = context
  if (!account || savingAutomation.value) return
  const nextEnabled = enabled === true
  const previous = automationEnabled.value
  automationEnabled.value = nextEnabled
  savingAutomation.value = true
  try {
    const response = await api.post('/api/automation', { [automationKey.value]: nextEnabled })
    if (!isCurrent(version, account)) return
    if (!response.data?.ok) throw new Error(response.data?.error || '自动化设置保存失败')
    toast.success(`${title.value}${nextEnabled ? '自动处理已开启' : '自动处理已关闭'}`)
  }
  catch (error) {
    if (!isCurrent(version, account)) return
    automationEnabled.value = previous
    toast.error(getApiErrorMessage(error, '自动化设置保存失败'))
  }
  finally { if (isCurrent(version, account)) savingAutomation.value = false }
}

async function refresh() {
  const account = String(currentAccountId.value || '')
  const version = context
  if (!account) return
  const sequence = ++refreshSequence
  loading.value = true
  errorMessage.value = ''
  try {
    const response = await api.get(`/api/autumn-activity/${props.kind}`)
    if (!isCurrent(version, account) || sequence !== refreshSequence) return
    if (!response.data?.ok) throw new Error(response.data?.error || '活动状态获取失败')
    data.value = response.data?.data || null
    if (data.value?.choices?.length && !data.value.choices.some((entry: any) => entry.id === selectedChoice.value))
      selectedChoice.value = data.value.choices[0].id
  }
  catch (error) {
    if (!isCurrent(version, account) || sequence !== refreshSequence) return
    data.value = null
    errorMessage.value = getApiErrorMessage(error, `${title.value}状态获取失败`)
    toast.error(errorMessage.value)
  }
  finally {
    if (isCurrent(version, account) && sequence === refreshSequence) loading.value = false
  }
}

async function operate(name: string, input: any = {}) {
  const account = String(currentAccountId.value || '')
  const version = context
  if (!account || action.value || loading.value) return
  refreshSequence++
  action.value = name
  try {
    const response = await api.post(`/api/autumn-activity/${props.kind}/${name}`, input)
    if (!isCurrent(version, account)) return
    if (!response.data?.ok) throw new Error(response.data?.error || '活动操作失败')
    const payload = response.data?.data
    if (payload?.activity)
      data.value = payload.activity
    else if (payload?.refreshRequired) {
      data.value = null
      errorMessage.value = '操作已成功，请刷新确认最新进度'
      toast.warning(errorMessage.value)
      return
    }
    else {
      await refresh()
      if (!isCurrent(version, account)) return
    }
    toast.success(name === 'draw' ? '祈愿完成' : name === 'claim' ? '祈愿奖励已领取' : '活动操作完成')
  }
  catch (error) {
    if (isCurrent(version, account)) toast.error(getApiErrorMessage(error, '活动操作失败'))
  }
  finally { if (isCurrent(version, account)) action.value = '' }
}

watch([currentAccountId, () => props.kind], () => {
  context++
  refreshSequence++
  data.value = null
  errorMessage.value = ''
  loading.value = false
  action.value = ''
  automationEnabled.value = false
  savingAutomation.value = false
  loadingAutomation.value = false
  void refresh()
  void refreshAutomation()
}, { immediate: true })
onUnmounted(() => context++)
</script>

<template>
  <section class="autumn-panel">
    <div class="section-title actions">
      <div>
        <h2>{{ title }}</h2>
        <p>{{ data ? (data.active ? '活动进行中' : '活动尚未开放或已经结束') : loading ? '正在加载' : '当前暂无可用状态' }}</p>
      </div>
      <div class="autumn-header-actions">
        <BaseSwitch
          :model-value="automationEnabled"
          :label="kind === 'wish' ? '自动抽取并领取' : '自动分享并领取'"
          :disabled="savingAutomation || loadingAutomation || !currentAccountId"
          @update:model-value="setAutomation"
        />
        <BaseButton size="sm" :disabled="loading || !!action || !currentAccountId" @click="refresh"><i class="i-carbon-renew" /> 刷新</BaseButton>
      </div>
    </div>

    <div v-if="loading && !data" class="empty-panel">正在获取活动状态...</div>
    <div v-else-if="!data" class="empty-panel">{{ errorMessage || (currentAccountId ? '活动状态暂时不可用。' : '请先选择账号') }}</div>
    <template v-else-if="kind === 'wish'">
      <div class="autumn-summary">
        <strong>第 {{ data.day || 0 }} 天</strong>
        <span>剩余祈愿 {{ data.remaining || 0 }} 次</span>
        <span v-if="data.pending">待领取第 {{ data.pending.day }} 天奖励</span>
      </div>
      <div class="autumn-actions">
        <select v-model="selectedChoice" :disabled="!!data.pending || !data.canDraw">
          <option v-for="choice in data.choices || []" :key="choice.id" :value="choice.id">{{ choice.name }}</option>
        </select>
        <BaseButton :disabled="!data.canDraw || !!action || loading" :loading="action === 'draw'" @click="operate('draw', { chooseId: selectedChoice })">抽签祈愿</BaseButton>
        <BaseButton variant="secondary" :disabled="!data.canClaim || !!action || loading" :loading="action === 'claim'" @click="operate('claim')">领取奖励</BaseButton>
      </div>
      <p v-if="data.pending?.text" class="autumn-result">{{ data.pending.text }}</p>
    </template>
    <template v-else>
      <div class="autumn-summary">
        <strong>快乐值 {{ data.score || 0 }}</strong>
        <span>今日分享 {{ data.claimedCount || 0 }} / {{ data.claimLimit || 0 }}</span>
        <span>好友池 {{ data.poolClaimedCount || 0 }} / {{ data.poolClaimLimit || 0 }}</span>
      </div>
      <div class="autumn-actions">
        <BaseButton :disabled="!data.canShare || !!action || loading" :loading="action === 'share'" @click="operate('share')">记录分享</BaseButton>
        <BaseButton variant="secondary" :disabled="!data.canClaimDaily || !!action || loading" :loading="action === 'daily'" @click="operate('daily')">领取每日奖励</BaseButton>
        <BaseButton variant="secondary" :disabled="!data.canClaimMilestones || !!action || loading" :loading="action === 'milestones'" @click="operate('milestones')">领取里程碑</BaseButton>
      </div>
      <div v-if="data.milestones?.length" class="autumn-milestones">
        <span v-for="milestone in data.milestones" :key="milestone.id">{{ milestone.threshold }}：{{ milestone.state === 2 ? '可领取' : milestone.state === 3 ? '已领取' : '进行中' }}</span>
      </div>
    </template>
  </section>
</template>

<style scoped>
.autumn-panel { padding: 18px; font-family: var(--font); color: var(--c-text); background: var(--c-surface); border: 1px solid var(--c-border); border-radius: 8px; }
.autumn-panel .section-title { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.autumn-panel .section-title h2 { margin: 0; color: var(--c-text); font-size: 17px; }
.autumn-panel .section-title p { margin: 4px 0 0; color: var(--c-text-dim); font-size: 12px; }
.autumn-header-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.empty-panel { padding: 16px 0 0; color: var(--c-text-dim); font-size: 13px; }
.autumn-summary { display: flex; flex-wrap: wrap; gap: 16px; margin: 18px 0; color: var(--c-text-dim); }
.autumn-summary strong { color: var(--c-text); }
.autumn-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.autumn-actions select { min-height: 36px; padding: 0 10px; border: 1px solid var(--c-border); border-radius: 6px; background: var(--c-surface); color: var(--c-text); }
.autumn-result { white-space: pre-line; margin-top: 18px; line-height: 1.7; }
.autumn-milestones { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
.autumn-milestones span { padding: 6px 10px; border: 1px solid var(--c-border); border-radius: 6px; }
@media (max-width: 640px) {
  .autumn-panel .section-title { align-items: flex-start; flex-direction: column; }
  .autumn-header-actions { width: 100%; justify-content: flex-start; }
}
</style>
