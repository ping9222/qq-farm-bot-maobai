import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { captureAccountRequest, isAccountRequestCurrent } from './account-selection'

export interface ActivityReward {
  itemId: number
  count: number
  name: string
  image: string
}

export interface ActivityHead {
  id: number
  groupId: number
  type: number
  name: string
  desc: string
  startTime: number
  endTime: number
  status: number
  hasRedDot: boolean
}

export type ActivityListStatus = 'active' | 'upcoming' | 'permanent' | 'ended'

export interface ActivityListItem {
  id: string
  parentId: string
  name: string
  category: 'main' | 'sub'
  startTs: number
  endTs: number
  status: ActivityListStatus
  gameplayKey?: string | null
  detailTarget?: string | null
}

export interface ActivityShopGoods {
  goodsId: number
  name: string
  groupName: string
  desc: string
  order: number
  purchaseLimit: number
  purchasedCount: number
  remaining: number
  unlimited: boolean
  item: ActivityReward[]
  cost: ActivityReward[]
  canBuy: boolean
}

export interface SeasonActivityOverview {
  activity: ActivityHead
  season: {
    id: number
    name: string
    phase: number
    startTime: number
    endTime: number
    serverTime: number
  }
  battlepass: {
    id: number
    name: string
    level: number
    maxLevel: number
    totalExp: number
    currentLevelExp: number
    nextLevelNeedExp: number
    freeClaimedLevel: number
    canClaim: boolean
    levels: Array<{
      level: number
      freeRewards: ActivityReward[]
      premiumRewards: ActivityReward[]
      keyLevel: boolean
    }>
  }
  stargazing: {
    activity: ActivityHead | null
    available: boolean
    canClaim: boolean
    currentDay: number
    totalDays: number
    claimedCount: number
    days: Array<{
      day: number
      name: string
      category: string
      explanation: string
      starMap: string
      available: boolean
      claimed: boolean
      rewards: ActivityReward[]
    }>
  }
  starSand: {
    itemId: number
    name: string
    count: number
    image: string
  }
  shop: {
    activity: ActivityHead | null
    available: boolean
    goods: ActivityShopGoods[]
  }
  safety: {
    automaticClaim: boolean
    automaticStargazingClaim: boolean
    automaticPurchase: boolean
    note: string
  }
  source: {
    accountId: string
    platform: string
    gid: number
    name: string
    fetchedAt: number
  }
}

export interface SolarTermsOverview {
  serverTime: number
  activityId: number
  status: number
  terms: Array<{
    id: number
    name: string
    status: number
    state: 'locked' | 'active' | 'available' | 'claimed' | 'ended'
    beginTime: number
    endTime: number
    rewards: ActivityReward[]
  }>
}

export interface SolarCalendarV2Overview {
  serverTime: number
  defaultEventId: number
  entryRedDot: boolean
  albumRedDot: boolean
  events: Array<{
    id: number
    name: string
    description: string
    question: string
    options: string[]
    answerIndex: number | null
    errorTips: string
    rules: string[]
    status: number
    startTime: number
    endTime: number
    directClaimed: boolean
    quizClaimed: boolean
    quizWrongToday: boolean
    wrongOptions: number[]
    canClaim: boolean
    canAnswer: boolean
    rewards: Array<{ id: number, count: number, name: string, image: string }>
    questionRewards: Array<{ id: number, count: number, name: string, image: string }>
  }>
  seasons: Array<{
    id: number
    name: string
    year: string
    description: string
    eventIds: number[]
    litCount: number
    totalCount: number
    claimed: boolean
    canClaim: boolean
    rewards: Array<{ id: number, count: number, name: string, image: string }>
  }>
}

export const useSeasonActivityStore = defineStore('season-activity', () => {
  const overview = ref<SeasonActivityOverview | null>(null)
  const solarTerms = ref<SolarTermsOverview | null>(null)
  const solarCalendar = ref<SolarCalendarV2Overview | null>(null)
  // Keep the snapshot tied to the account that produced it. A slow response
  // from the previous account must never become the current account's data.
  const solarCalendarAccountId = ref('')
  const activities = ref<ActivityListItem[]>([])
  const loading = ref(false)
  const solarLoading = ref(false)
  const solarCalendarLoading = ref(false)
  const solarCalendarActionLoading = ref(false)
  const activityListLoading = ref(false)
  const autoClaimEnabled = ref(false)
  const autoStargazingEnabled = ref(false)
  const savingAutoClaim = ref(false)
  const error = ref('')
  const solarError = ref('')
  const solarCalendarError = ref('')
  const activityListError = ref('')
  const activityListFetchedAt = ref(0)
  let requestId = 0
  let solarRequestId = 0
  let solarCalendarRequestId = 0
  let solarCalendarActionRequestId = 0
  let activityListRequestId = 0
  let actionRequestId = 0
  const solarCalendarAuto = ref({ claimEvents: false, claimSeasons: false, answerQuiz: false })

  function applyActivityCenterSnapshot(snapshot: any) {
    const payload = snapshot && typeof snapshot === 'object' ? snapshot : {}
    const entries = payload.activities && typeof payload.activities === 'object' ? payload.activities : {}
    const season = entries.season && entries.season.ok ? entries.season.data : null
    const activityList = entries.activityList && entries.activityList.ok ? entries.activityList.data : null
    const solar = entries.solarTerms && entries.solarTerms.ok ? entries.solarTerms.data : null
    if (season)
      overview.value = season as SeasonActivityOverview
    if (Array.isArray(activityList?.activities)) {
      activities.value = activityList.activities as ActivityListItem[]
      activityListFetchedAt.value = Number(activityList.fetchedAt) || Number(payload.updatedAt) || Date.now()
    }
    if (solar && Array.isArray(solar.terms))
      solarTerms.value = solar as SolarTermsOverview
    return !!season
  }

  async function fetchOverview(accountId: string) {
    if (!accountId)
      return
    const currentRequest = ++requestId
    const scope = captureAccountRequest(accountId)
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.get('/api/activity-center/overview', {
        headers: { 'x-account-id': accountId },
      })
      if (!data.ok)
        throw new Error(data.error || '获取活动数据失败')
      if (currentRequest === requestId && isAccountRequestCurrent(scope) && !applyActivityCenterSnapshot(data.data))
        throw new Error('当前没有可用的活动数据')
    }
    catch (e: any) {
      if (currentRequest === requestId && isAccountRequestCurrent(scope)) {
        overview.value = null
        error.value = e?.response?.data?.error || e?.message || '获取活动数据失败'
      }
      throw e
    }
    finally {
      if (currentRequest === requestId)
        loading.value = false
    }
  }

  async function fetchSolarTerms(accountId: string) {
    if (!accountId)
      return
    const currentRequest = ++solarRequestId
    const scope = captureAccountRequest(accountId)
    solarLoading.value = true
    solarError.value = ''
    try {
      const { data } = await api.get('/api/season-activity/solar-terms', {
        headers: { 'x-account-id': accountId },
      })
      if (!data.ok)
        throw new Error(data.error || '获取节气小礼失败')
      if (currentRequest === solarRequestId && isAccountRequestCurrent(scope))
        solarTerms.value = data.data || null
    }
    catch (e: any) {
      if (currentRequest === solarRequestId && isAccountRequestCurrent(scope)) {
        solarTerms.value = null
        solarError.value = e?.response?.data?.error || e?.message || '获取节气小礼失败'
      }
      throw e
    }
    finally {
      if (currentRequest === solarRequestId)
        solarLoading.value = false
    }
  }

  async function fetchSolarCalendar(accountId: string) {
    if (!accountId)
      return
    const currentRequest = ++solarCalendarRequestId
    const scope = captureAccountRequest(accountId)
    solarCalendarAccountId.value = accountId
    solarCalendarLoading.value = true
    solarCalendarError.value = ''
    try {
      const { data } = await api.get('/api/season-activity/solar-calendar-v2', {
        headers: { 'x-account-id': accountId },
      })
      if (!data.ok)
        throw new Error(data.error || '获取节令日历失败')
      if (currentRequest === solarCalendarRequestId && isAccountRequestCurrent(scope) && solarCalendarAccountId.value === accountId)
        solarCalendar.value = data.data || null
    }
    catch (e: any) {
      if (currentRequest === solarCalendarRequestId && isAccountRequestCurrent(scope) && solarCalendarAccountId.value === accountId) {
        solarCalendar.value = null
        solarCalendarError.value = e?.response?.data?.error || e?.message || '获取节令日历失败'
      }
      throw e
    }
    finally {
      if (currentRequest === solarCalendarRequestId && isAccountRequestCurrent(scope) && solarCalendarAccountId.value === accountId)
        solarCalendarLoading.value = false
    }
  }

  async function operateSolarCalendar(accountId: string, action: 'claim' | 'answer' | 'season', input: Record<string, any>) {
    if (!accountId || solarCalendarActionLoading.value)
      return null
    const currentAction = ++solarCalendarActionRequestId
    const scope = captureAccountRequest(accountId)
    solarCalendarAccountId.value = accountId
    solarCalendarActionLoading.value = true
    solarCalendarError.value = ''
    try {
      const { data } = await api.post(`/api/season-activity/solar-calendar-v2/${action}`, input, {
        headers: { 'x-account-id': accountId },
      })
      if (!data.ok)
        throw new Error(data.error || '节令操作失败')
      if (currentAction !== solarCalendarActionRequestId || !isAccountRequestCurrent(scope) || solarCalendarAccountId.value !== accountId)
        return data.data
      if (data.data?.calendar)
        solarCalendar.value = data.data.calendar as SolarCalendarV2Overview
      else
        await fetchSolarCalendar(accountId)
      return data.data
    }
    catch (e: any) {
      if (currentAction === solarCalendarActionRequestId && isAccountRequestCurrent(scope) && solarCalendarAccountId.value === accountId)
        solarCalendarError.value = e?.response?.data?.error || e?.message || '节令操作失败'
      throw e
    }
    finally {
      if (currentAction === solarCalendarActionRequestId)
        solarCalendarActionLoading.value = false
    }
  }

  async function fetchActivityList(accountId: string) {
    if (!accountId)
      return
    const currentRequest = ++activityListRequestId
    const scope = captureAccountRequest(accountId)
    activityListLoading.value = true
    activityListError.value = ''
    try {
      const { data } = await api.get('/api/season-activity/list', {
        headers: { 'x-account-id': accountId },
      })
      if (!data.ok)
        throw new Error(data.error || '获取活动列表失败')
      if (currentRequest === activityListRequestId && isAccountRequestCurrent(scope)) {
        activities.value = Array.isArray(data.data?.activities) ? data.data.activities : []
        activityListFetchedAt.value = Number(data.data?.fetchedAt) || Date.now()
      }
    }
    catch (e: any) {
      if (currentRequest === activityListRequestId && isAccountRequestCurrent(scope)) {
        activities.value = []
        activityListFetchedAt.value = 0
        activityListError.value = e?.response?.data?.error || e?.message || '获取活动列表失败'
      }
      throw e
    }
    finally {
      if (currentRequest === activityListRequestId)
        activityListLoading.value = false
    }
  }

  async function postAction(accountId: string, path: string, body: any = {}) {
    const currentAction = ++actionRequestId
    const scope = captureAccountRequest(accountId)
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.post(path, body, {
        headers: { 'x-account-id': accountId },
      })
      if (!data.ok)
        throw new Error(data.error || '活动操作失败')
      if (currentAction === actionRequestId && isAccountRequestCurrent(scope))
        overview.value = data.data || null
      return data.data as SeasonActivityOverview
    }
    catch (e: any) {
      if (currentAction === actionRequestId && isAccountRequestCurrent(scope))
        error.value = e?.response?.data?.error || e?.message || '活动操作失败'
      throw e
    }
    finally {
      if (currentAction === actionRequestId)
        loading.value = false
    }
  }

  async function fetchAutoClaimSetting(accountId: string) {
    if (!accountId)
      return
    const scope = captureAccountRequest(accountId)
    const { data } = await api.get('/api/settings', {
      headers: { 'x-account-id': accountId },
    })
    if (isAccountRequestCurrent(scope) && data?.ok) {
      autoClaimEnabled.value = !!data.data?.automation?.season_activity_auto_claim
      autoStargazingEnabled.value = !!data.data?.automation?.season_activity_stargazing_auto_claim
      solarCalendarAuto.value = {
        claimEvents: !!data.data?.automation?.solar_calendar_claim_events,
        claimSeasons: !!data.data?.automation?.solar_calendar_claim_seasons,
        answerQuiz: !!data.data?.automation?.solar_calendar_answer_quiz,
      }
    }
  }

  async function setAutoClaimEnabled(
    accountId: string,
    key: 'season_activity_auto_claim' | 'season_activity_stargazing_auto_claim'
      | 'solar_calendar_claim_events' | 'solar_calendar_claim_seasons' | 'solar_calendar_answer_quiz',
    enabled: boolean,
  ) {
    if (!accountId || savingAutoClaim.value)
      return
    const scope = captureAccountRequest(accountId)
    savingAutoClaim.value = true
    try {
      const { data } = await api.post('/api/automation', {
        [key]: !!enabled,
      }, {
        headers: { 'x-account-id': accountId },
      })
      if (!data?.ok)
        throw new Error(data?.error || '保存自动领取设置失败')
      if (!isAccountRequestCurrent(scope))
        return
      if (key === 'season_activity_auto_claim')
        autoClaimEnabled.value = !!enabled
      else if (key === 'season_activity_stargazing_auto_claim')
        autoStargazingEnabled.value = !!enabled
      if (key === 'solar_calendar_claim_events')
        solarCalendarAuto.value.claimEvents = !!enabled
      if (key === 'solar_calendar_claim_seasons')
        solarCalendarAuto.value.claimSeasons = !!enabled
      if (key === 'solar_calendar_answer_quiz')
        solarCalendarAuto.value.answerQuiz = !!enabled
    }
    finally {
      if (isAccountRequestCurrent(scope))
        savingAutoClaim.value = false
    }
  }

  function claimSeasonRewards(accountId: string) {
    return postAction(accountId, '/api/season-activity/claim-season')
  }

  function claimStargazingRewards(accountId: string) {
    return postAction(accountId, '/api/season-activity/claim-stargazing')
  }

  function buyGoods(accountId: string, goodsId: number, count: number, expectedUnitCost: number) {
    return postAction(accountId, '/api/season-activity/shop/buy', {
      goodsId,
      count,
      expectedUnitCost,
    })
  }

  function clear() {
    requestId++
    solarRequestId++
    solarCalendarRequestId++
    solarCalendarActionRequestId++
    activityListRequestId++
    actionRequestId++
    overview.value = null
    solarTerms.value = null
    solarCalendar.value = null
    solarCalendarAccountId.value = ''
    activities.value = []
    loading.value = false
    solarLoading.value = false
    solarCalendarLoading.value = false
    solarCalendarActionLoading.value = false
    activityListLoading.value = false
    autoClaimEnabled.value = false
    autoStargazingEnabled.value = false
    savingAutoClaim.value = false
    error.value = ''
    solarError.value = ''
    solarCalendarError.value = ''
    solarCalendarAuto.value = { claimEvents: false, claimSeasons: false, answerQuiz: false }
    activityListError.value = ''
    activityListFetchedAt.value = 0
  }

  return {
    overview,
    solarTerms,
    solarCalendar,
    activities,
    loading,
    solarLoading,
    solarCalendarLoading,
    solarCalendarActionLoading,
    activityListLoading,
    autoClaimEnabled,
    autoStargazingEnabled,
    savingAutoClaim,
    error,
    solarError,
    solarCalendarError,
    solarCalendarAuto,
    solarCalendarAccountId,
    activityListError,
    activityListFetchedAt,
    fetchOverview,
    fetchSolarTerms,
    fetchSolarCalendar,
    operateSolarCalendar,
    fetchActivityList,
    fetchAutoClaimSetting,
    setAutoClaimEnabled,
    claimSeasonRewards,
    claimStargazingRewards,
    buyGoods,
    clear,
  }
})
