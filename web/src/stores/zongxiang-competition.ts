import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { captureAccountRequest, isAccountRequestCurrent } from './account-selection'

export interface ZongxiangOverview {
  readOnly: boolean
  activity: null | {
    id: number
    groupId: number
    name: string
    status: number
    beginTime: number
    endTime: number
    type: number
    iconUrl: string
    sortOrder: number
  }
  confirmedActivity: {
    id: number
    groupId: number
    type: number
    name: string
    beginTime: number
    endTime: number
    settlementTime: number
  }
  state: {
    campId: number
    personalCheer: number
    campProgress: Array<{ campId: number, score: number }>
    settled: boolean
    winnerCamp: number
  }
  seed: {
    itemId: number
    name: string
    image: string
    count: number
  }
  cheerItem: {
    itemId: number
    name: string
    count: number
  }
  rules: {
    dailySeedSource: string
    harvestDrop: string
    mutationDrops: Array<{ type: string, label: string, count: number }>
    personalRewardThresholds: number[]
    personalRewardTiers: RewardTier[]
    teamRewardMinimum: number
    teamRewardDelivery: string
    winnerRewards: Array<{
      campId: number
      minimumPersonalCheer: number
      rewards: RewardItem[]
    }>
  }
  safety: {
    teamSelectionEnabled: boolean
    cheerSubmissionEnabled: boolean
    rewardClaimEnabled: boolean
    reason: string
  }
  source: {
    accountId: string
    platform: string
    gid: number
    name: string
    fetchedAt: number
    serverTime: number
  }
}

export interface RewardItem {
  itemId: number
  count: number
  name: string
  image: string
}

export interface RewardTier {
  tierIndex: number
  score: number
  claimed: boolean
  rewards: RewardItem[]
  campRewards: Array<{
    campId: number
    rewards: RewardItem[]
  }>
}

export const useZongxiangCompetitionStore = defineStore('zongxiang-competition', () => {
  const overview = ref<ZongxiangOverview | null>(null)
  const loading = ref(false)
  const error = ref('')
  let request: { accountId: string, promise: Promise<void> } | null = null
  let requestId = 0
  let actionRequestId = 0

  async function fetchOverview(accountId: string) {
    if (!accountId)
      return
    if (request?.accountId === accountId)
      return request.promise
    const currentRequest = ++requestId
    const scope = captureAccountRequest(accountId)
    const promise = (async () => {
      loading.value = true
      error.value = ''
      try {
        const { data } = await api.get('/api/zongxiang-competition/overview', {
          headers: { 'x-account-id': accountId },
        })
        if (!data.ok)
          throw new Error(data.error || '获取粽香大比拼失败')
        if (currentRequest === requestId && isAccountRequestCurrent(scope))
          overview.value = data.data || null
      }
      catch (e: any) {
        if (currentRequest === requestId && isAccountRequestCurrent(scope)) {
          overview.value = null
          error.value = e?.response?.data?.error || e?.message || '获取粽香大比拼失败'
        }
        throw e
      }
      finally {
        if (currentRequest === requestId) {
          loading.value = false
          request = null
        }
      }
    })()
    request = { accountId, promise }
    return promise
  }

  async function postAction(accountId: string, path: string, body: any) {
    const currentAction = ++actionRequestId
    const scope = captureAccountRequest(accountId)
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.post(path, body, {
        headers: { 'x-account-id': accountId },
      })
      if (!data.ok)
        throw new Error(data.error || '粽香大比拼操作失败')
      if (currentAction === actionRequestId && isAccountRequestCurrent(scope))
        overview.value = data.data || null
      return data.data
    }
    catch (e: any) {
      if (currentAction === actionRequestId && isAccountRequestCurrent(scope))
        error.value = e?.response?.data?.error || e?.message || '粽香大比拼操作失败'
      throw e
    }
    finally {
      if (currentAction === actionRequestId)
        loading.value = false
    }
  }

  function selectCamp(accountId: string, campId: number) {
    return postAction(accountId, '/api/zongxiang-competition/select-camp', { campId })
  }

  function submitAllCheer(accountId: string, expectedLeafCount: number) {
    return postAction(accountId, '/api/zongxiang-competition/cheer', { expectedLeafCount })
  }

  function claimReward(accountId: string, tierIndex: number) {
    return postAction(accountId, '/api/zongxiang-competition/claim', { tierIndex })
  }

  function clear() {
    requestId++
    actionRequestId++
    request = null
    overview.value = null
    loading.value = false
    error.value = ''
  }

  return { overview, loading, error, fetchOverview, selectCamp, submitAllCheer, claimReward, clear }
})
