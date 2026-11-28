import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'
import { captureAccountRequest, isAccountRequestCurrent } from '@/stores/account-selection'
import { useToastStore } from '@/stores/toast'

export interface MugeReward { id: number, count: number, name: string, image: string }
export interface MugeTier { id: string, threshold: number, status: number, rewards: MugeReward[] }
export interface MugeState {
  activityId: string
  title: string
  serverTime: number
  startTime: number
  endTime: number
  active: boolean
  rules: string[]
  celebration: { total: number, tiers: MugeTier[] } | null
  friends: { count: number, tiers: MugeTier[] } | null
  handbook: { points: number, tiers: MugeTier[], tasks: Array<{ id: string, description: string, progress: number, target: number, status: number, unlockDay: number, points: number, rewards: MugeReward[] }> } | null
  personality: { answers: Record<string, number>, personalityId: number, settleCount: number, image: string, shareRewardClaimed: boolean } | null
  questions: Array<{ id: number, title: string, options: Array<{ value: number, text: string, label: string }> }>
}
export type MugeAction = 'claimCelebration' | 'claimFriends' | 'claimTask' | 'claimHandbook' | 'saveAnswers' | 'settle' | 'claimShare'

export const useMugeStore = defineStore('muge', () => {
  const account = useAccountStore()
  const toast = useToastStore()
  const state = ref<MugeState | null>(null)
  const busy = ref(false)
  const error = ref('')
  const needsRefresh = ref(false)
  let sequence = 0
  let automationSequence = 0
  const autoClaimRewards = ref(false)
  const loadingAutomation = ref(false)
  const savingAutomation = ref(false)

  watch(() => account.currentAccountId, () => {
    sequence++
    automationSequence++
    state.value = null
    busy.value = false
    error.value = ''
    needsRefresh.value = false
    autoClaimRewards.value = false
    loadingAutomation.value = false
    savingAutomation.value = false
  }, { flush: 'sync' })

  async function fetchAutomationSettings() {
    const accountId = String(account.currentAccountId || '')
    if (!accountId)
      return
    const currentSequence = ++automationSequence
    const scope = captureAccountRequest(accountId)
    loadingAutomation.value = true
    try {
      const { data } = await api.get('/api/settings', { headers: { 'x-account-id': accountId } })
      if (currentSequence === automationSequence && isAccountRequestCurrent(scope) && data?.ok)
        autoClaimRewards.value = data.data?.automation?.muge_auto_claim_rewards === true
    }
    finally {
      if (currentSequence === automationSequence && isAccountRequestCurrent(scope))
        loadingAutomation.value = false
    }
  }

  async function setAutoClaimRewards(enabled: boolean) {
    const accountId = String(account.currentAccountId || '')
    if (!accountId || savingAutomation.value || loadingAutomation.value)
      return false
    const currentSequence = automationSequence
    const scope = captureAccountRequest(accountId)
    savingAutomation.value = true
    try {
      const { data } = await api.post('/api/automation', { muge_auto_claim_rewards: !!enabled }, {
        headers: { 'x-account-id': accountId },
      })
      if (!data?.ok)
        throw new Error(data?.error || '保存牧歌初启设置失败')
      if (currentSequence !== automationSequence || !isAccountRequestCurrent(scope))
        return false
      autoClaimRewards.value = !!enabled
      toast.success(`牧歌初启自动领取已${enabled ? '开启' : '关闭'}`)
      return true
    }
    catch (cause: any) {
      if (currentSequence === automationSequence && isAccountRequestCurrent(scope))
        toast.error(cause?.response?.data?.error || cause?.message || '保存牧歌初启设置失败')
      return false
    }
    finally {
      if (currentSequence === automationSequence && isAccountRequestCurrent(scope))
        savingAutomation.value = false
    }
  }

  async function request(action?: MugeAction, input: Record<string, unknown> = {}) {
    const accountId = String(account.currentAccountId || '')
    if (!accountId || busy.value || (action && needsRefresh.value))
      return false
    const currentSequence = ++sequence
    const scope = captureAccountRequest(accountId)
    busy.value = true
    error.value = ''
    try {
      const url = `/api/activities/muge${action ? `/${action}` : ''}`
      const options = { headers: { 'x-account-id': accountId }, skipErrorToast: true } as any
      const response = action ? await api.post(url, input, options) : await api.get(url, options)
      if (currentSequence !== sequence || !isAccountRequestCurrent(scope))
        return false
      if (!response.data?.ok)
        throw new Error(response.data?.error || '牧歌初启请求失败')
      const result = response.data.data
      if (action) {
        if (result.activity)
          state.value = result.activity as MugeState
        needsRefresh.value = result.refreshRequired === true || !result.activity
        if (action !== 'saveAnswers') {
          const rewards = (result.rewards || []).map((reward: MugeReward) => `${reward.name} ×${reward.count}`).join('、')
          toast.success(rewards || (action === 'settle' ? '牧场人格已生成' : '操作已完成'))
        }
        if (needsRefresh.value)
          error.value = '操作已确认，请刷新获取最新进度'
      }
      else {
        state.value = result as MugeState
        needsRefresh.value = false
      }
      return true
    }
    catch (cause: any) {
      if (currentSequence === sequence && isAccountRequestCurrent(scope)) {
        error.value = cause?.response?.data?.error || cause?.message || '读取失败，请刷新重试'
        needsRefresh.value = !!action
      }
      return false
    }
    finally {
      if (currentSequence === sequence)
        busy.value = false
    }
  }

  return {
    state, busy, error, needsRefresh,
    autoClaimRewards, loadingAutomation, savingAutomation,
    fetchAutomationSettings, setAutoClaimRewards, request,
  }
})
