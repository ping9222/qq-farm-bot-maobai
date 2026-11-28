import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { captureAccountRequest, isAccountRequestCurrent } from './account-selection'

export interface AutomationConfig {
  farm?: boolean
  farm_push?: boolean
  land_upgrade?: boolean
  friend?: boolean
  task?: boolean
  sell?: boolean
  fertilizer?: string
  fertilizer_multi_season?: boolean
  fertilizer_land_types?: string[]
  fertilizer_phase?: 'none' | 'seed' | 'germination' | 'small_leaves' | 'large_leaves' | 'blooming'
  fertilizer_smart_seconds?: number
  friend_steal?: boolean
  friend_help?: boolean
  friend_bad?: boolean
  mystery_shop_auto_buy?: boolean
}

export interface IntervalsConfig {
  farm?: number
  friend?: number
  farmMin?: number
  farmMax?: number
  friendMin?: number
  friendMax?: number
  helpMin?: number
  helpMax?: number
  stealMin?: number
  stealMax?: number
}

export interface FriendQuietHoursConfig {
  enabled?: boolean
  start?: string
  end?: string
}

export interface FastFarmingConfig {
  enabled: boolean
  mode: 'fast' | 'immersive'
  periods: Array<{ id: string, start: string, end: string }>
  friendDelayMinMs: number
  friendDelayMaxMs: number
  idleScanMinSec: number
  idleScanMaxSec: number
}

export interface IdleEntertainmentConfig {
  enabled: boolean
  returnBeforeMinutes: number
  stayHomeAfterHarvestMinutes: number
}

export interface ScheduledBadConfig {
  enabled: boolean
  friendGid: number
  friendName: string
  start: string
  end: string
  retrySeconds: number
}

export interface FriendAutomationScheduleConfig {
  steal: { enabled: boolean, start: string, end: string }
  help: { enabled: boolean, start: string, end: string }
}

export interface PetScheduleSlot {
  start: string
  end: string
  dogId: number
}

export interface PetScheduleConfig {
  enabled: boolean
  slots: PetScheduleSlot[]
}

export interface InstantHarvestConfig {
  enabled: boolean
  leadMs: number
  retryCount: number
  retryIntervalMs: number
}

export interface OfflineConfig {
  channel: string
  reloginUrlMode: string
  endpoint: string
  token: string
  title: string
  msg: string
  offlineDeleteSec: number
  smtpHost: string
  smtpPort: number
  smtpUser: string
  smtpPass: string
  senderName: string
  recipientEmail: string
  emailContent: string
}

const DEFAULT_OFFLINE_CONFIG: OfflineConfig = {
  channel: 'smtp',
  reloginUrlMode: 'none',
  endpoint: '',
  token: '',
  title: 'QQ农场挂机掉线通知',
  msg: 'QQ农场挂机掉线，请尽快查看',
  offlineDeleteSec: 0,
  smtpHost: 'smtp.qq.com',
  smtpPort: 465,
  smtpUser: '',
  smtpPass: '',
  senderName: 'QQ农场挂机提醒',
  recipientEmail: '',
  emailContent: 'QQ农场挂机掉线，请尽快查看',
}

export interface UIConfig {
  theme?: string
}

export interface SettingsState {
  plantingStrategy: string
  bagPriorityLandTypes: string[]
  landTypeFallbackStrategy: string
  landTypeSeedConfig: Record<string, number>
  preferredSeedId: number
  instantHarvest: InstantHarvestConfig
  bagSeedPriority: number[]
  bagSeedSeparateByLand: boolean
  bagSeedPriorityByLand: Record<string, number[]>
  bagSeedFallbackStrategy: string
  intervals: IntervalsConfig
  friendQuietHours: FriendQuietHoursConfig
  fastFarming: FastFarmingConfig
  idleEntertainment: IdleEntertainmentConfig
  scheduledBad: ScheduledBadConfig
  friendAutomationSchedule: FriendAutomationScheduleConfig
  petSchedule: PetScheduleConfig
  automation: AutomationConfig
  ui: UIConfig
  offlineReminder: OfflineConfig
  operationDelayEnabled: boolean
  plantDelayMs: number
  fertilizeDelayMs: number
  harvestDelayMs: number
  stealDelayMs: number
  fertilizerBuyOrganicCount: number
  fertilizerBuyOrganicThresholdHours: number
  fertilizerBuyNormalCount: number
  fertilizerBuyNormalThresholdHours: number
  fertilizerBuyCheckIntervalMinutes: number
}

export const useSettingStore = defineStore('setting', () => {
  const settings = ref<SettingsState>({
    plantingStrategy: 'bag_priority',
    bagPriorityLandTypes: ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal'],
    landTypeFallbackStrategy: 'bag_priority',
    landTypeSeedConfig: { normal: 0, red: 0, black: 0, gold: 0, 'purple-gold': 0, 'blue-crystal': 0 },
    preferredSeedId: 0,
    instantHarvest: { enabled: false, leadMs: 1000, retryCount: 3, retryIntervalMs: 600 },
    bagSeedPriority: [],
    bagSeedSeparateByLand: false,
    bagSeedPriorityByLand: {},
    bagSeedFallbackStrategy: 'level',
    intervals: { farmMin: 2, farmMax: 5, helpMin: 1, helpMax: 2, stealMin: 2, stealMax: 5 },
    friendQuietHours: { enabled: false, start: '01:00', end: '07:30' },
    fastFarming: { enabled: false, mode: 'fast', periods: [], friendDelayMinMs: 0, friendDelayMaxMs: 0, idleScanMinSec: 1, idleScanMaxSec: 1 },
    idleEntertainment: { enabled: false, returnBeforeMinutes: 1, stayHomeAfterHarvestMinutes: 3 },
    scheduledBad: { enabled: false, friendGid: 0, friendName: '', start: '03:00', end: '03:00', retrySeconds: 10 },
    friendAutomationSchedule: {
      steal: { enabled: false, start: '00:00', end: '00:00' },
      help: { enabled: false, start: '00:00', end: '00:00' },
    },
    petSchedule: { enabled: false, slots: [] },
    automation: {},
    ui: {},
    offlineReminder: { ...DEFAULT_OFFLINE_CONFIG },
    operationDelayEnabled: false,
    plantDelayMs: 100,
    fertilizeDelayMs: 100,
    harvestDelayMs: 100,
    stealDelayMs: 100,
    fertilizerBuyOrganicCount: 10,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 10,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 30,
  })
  const defaultSettings = JSON.parse(JSON.stringify(settings.value)) as SettingsState
  const loading = ref(false)
  let fetchRequestId = 0
  let saveRequestId = 0

  function clear() {
    fetchRequestId++
    saveRequestId++
    settings.value = JSON.parse(JSON.stringify(defaultSettings)) as SettingsState
    wxRefreshConfig.value = { enabled: false, offlineRefreshDelaySec: 10, retryMaxCount: 3, retryIntervalSec: 60 }
    qqRefreshConfig.value = { enabled: false, offlineRefreshDelaySec: 10, retryMaxCount: 3, retryIntervalSec: 60 }
    wxCodeRefreshStats.value = null
    loading.value = false
  }

  async function fetchSettings(accountId: string) {
    if (!accountId)
      return
    const requestId = ++fetchRequestId
    const scope = captureAccountRequest(accountId)
    loading.value = true
    try {
      const { data } = await api.get('/api/settings', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId === fetchRequestId && isAccountRequestCurrent(scope) && data && data.ok && data.data) {
        const d = data.data
        settings.value.plantingStrategy = d.strategy || 'bag_priority'
        settings.value.bagPriorityLandTypes = d.bagPriorityLandTypes ?? ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal']
        settings.value.landTypeFallbackStrategy = d.landTypeFallbackStrategy || (d.strategy === 'land_type' ? 'bag_priority' : d.strategy || 'bag_priority')
        settings.value.landTypeSeedConfig = d.landTypeSeedConfig || { normal: 0, red: 0, black: 0, gold: 0, 'purple-gold': 0, 'blue-crystal': 0 }
        settings.value.preferredSeedId = d.preferredSeed || 0
        settings.value.instantHarvest = d.instantHarvest || { enabled: false, leadMs: 1000, retryCount: 3, retryIntervalMs: 600 }
        settings.value.intervals = d.intervals || { farmMin: 2, farmMax: 5, helpMin: 1, helpMax: 2, stealMin: 2, stealMax: 5 }
        settings.value.friendQuietHours = d.friendQuietHours || { enabled: false, start: '01:00', end: '07:30' }
        settings.value.fastFarming = d.fastFarming
          ? { mode: 'fast', ...d.fastFarming }
          : { enabled: false, mode: 'fast', periods: [], friendDelayMinMs: 0, friendDelayMaxMs: 0, idleScanMinSec: 1, idleScanMaxSec: 1 }
    settings.value.idleEntertainment = d.idleEntertainment || { enabled: false, returnBeforeMinutes: 1, stayHomeAfterHarvestMinutes: 3 }
    settings.value.scheduledBad = d.scheduledBad || { enabled: false, friendGid: 0, friendName: '', start: '03:00', end: '03:00', retrySeconds: 10 }
    settings.value.friendAutomationSchedule = d.friendAutomationSchedule || {
      steal: { enabled: false, start: '00:00', end: '00:00' },
      help: { enabled: false, start: '00:00', end: '00:00' },
    }
        settings.value.petSchedule = d.petSchedule || { enabled: false, slots: [] }
        settings.value.automation = d.automation || {}
        settings.value.ui = d.ui || {}
        settings.value.offlineReminder = d.offlineReminder || { ...DEFAULT_OFFLINE_CONFIG }
        settings.value.operationDelayEnabled = d.operationDelayEnabled === true
        settings.value.plantDelayMs = d.plantDelayMs ?? 100
        settings.value.fertilizeDelayMs = d.fertilizeDelayMs ?? 100
        settings.value.harvestDelayMs = d.harvestDelayMs ?? 100
        settings.value.stealDelayMs = d.stealDelayMs ?? 100
        settings.value.fertilizerBuyOrganicCount = d.fertilizerBuyOrganicCount ?? 10
        settings.value.fertilizerBuyOrganicThresholdHours = d.fertilizerBuyOrganicThresholdHours ?? 10
        settings.value.fertilizerBuyNormalCount = d.fertilizerBuyNormalCount ?? 10
        settings.value.fertilizerBuyNormalThresholdHours = d.fertilizerBuyNormalThresholdHours ?? 10
        settings.value.fertilizerBuyCheckIntervalMinutes = d.fertilizerBuyCheckIntervalMinutes ?? 30
        settings.value.bagSeedPriority = d.bagSeedPriority ?? []
        settings.value.bagSeedSeparateByLand = d.bagSeedSeparateByLand === true
        settings.value.bagSeedPriorityByLand = d.bagSeedPriorityByLand ?? {}
        settings.value.bagSeedFallbackStrategy = d.bagSeedFallbackStrategy ?? 'level'
      }
    }
    finally {
      if (requestId === fetchRequestId)
        loading.value = false
    }
  }

  async function saveSettings(accountId: string, newSettings: any) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }
    const requestId = ++saveRequestId
    const scope = captureAccountRequest(accountId)
    loading.value = true
    try {
      const settingsPayload = {
        automation: newSettings.automation,
        plantingStrategy: newSettings.plantingStrategy,
        bagPriorityLandTypes: newSettings.bagPriorityLandTypes ?? ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal'],
        landTypeFallbackStrategy: newSettings.landTypeFallbackStrategy,
        landTypeSeedConfig: newSettings.landTypeSeedConfig,
        preferredSeedId: newSettings.preferredSeedId,
        instantHarvest: newSettings.instantHarvest
          ? {
              enabled: newSettings.instantHarvest.enabled === true,
              leadMs: newSettings.instantHarvest.leadMs ?? 1000,
              retryCount: newSettings.instantHarvest.retryCount ?? 3,
              retryIntervalMs: newSettings.instantHarvest.retryIntervalMs ?? 600,
            }
          : { enabled: false, leadMs: 1000, retryCount: 3, retryIntervalMs: 600 },
        bagSeedPriority: newSettings.bagSeedPriority ?? [],
        bagSeedSeparateByLand: newSettings.bagSeedSeparateByLand,
        bagSeedPriorityByLand: newSettings.bagSeedPriorityByLand,
        bagSeedFallbackStrategy: newSettings.bagSeedFallbackStrategy ?? 'level',
        intervals: newSettings.intervals,
        friendQuietHours: newSettings.friendQuietHours,
        fastFarming: newSettings.fastFarming,
        idleEntertainment: newSettings.idleEntertainment,
        scheduledBad: newSettings.scheduledBad,
        friendAutomationSchedule: newSettings.friendAutomationSchedule,
        petSchedule: newSettings.petSchedule,
        operationDelayEnabled: newSettings.operationDelayEnabled === true,
        plantDelayMs: newSettings.plantDelayMs ?? 100,
        fertilizeDelayMs: newSettings.fertilizeDelayMs ?? 100,
        harvestDelayMs: newSettings.harvestDelayMs ?? 100,
        stealDelayMs: newSettings.stealDelayMs ?? 100,
        fertilizerBuyOrganicCount: newSettings.fertilizerBuyOrganicCount ?? 10,
        fertilizerBuyOrganicThresholdHours: newSettings.fertilizerBuyOrganicThresholdHours ?? 10,
        fertilizerBuyNormalCount: newSettings.fertilizerBuyNormalCount ?? 10,
        fertilizerBuyNormalThresholdHours: newSettings.fertilizerBuyNormalThresholdHours ?? 10,
        fertilizerBuyCheckIntervalMinutes: newSettings.fertilizerBuyCheckIntervalMinutes ?? 30,
      }

      // The farm form can contain an older copy of the independently edited ranch settings.
      if (settingsPayload.automation)
        settingsPayload.automation = Object.fromEntries(Object.entries(settingsPayload.automation).filter(([key]) => !key.startsWith('ranch_')))
      await api.post('/api/settings/save', settingsPayload, {
        headers: { 'x-account-id': accountId },
      })

      if (isAccountRequestCurrent(scope))
        await fetchSettings(accountId)
      return { ok: true }
    }
    finally {
      if (requestId === saveRequestId && isAccountRequestCurrent(scope))
        loading.value = false
    }
  }

  async function saveOfflineConfig(config: OfflineConfig) {
    loading.value = true
    try {
      const { data } = await api.post('/api/settings/offline-reminder', config)
      if (data && data.ok) {
        settings.value.offlineReminder = config
        return { ok: true }
      }
      return { ok: false, error: '保存失败' }
    }
    finally {
      loading.value = false
    }
  }

  // ===== 微信 Code 自动刷新 =====
  const wxRefreshConfig = ref({ enabled: false, offlineRefreshDelaySec: 10, retryMaxCount: 3, retryIntervalSec: 60 })
  const qqRefreshConfig = ref({ enabled: false, offlineRefreshDelaySec: 10, retryMaxCount: 3, retryIntervalSec: 60 })
  const globalWxRefreshConfig = ref({ enabled: false, offlineRefreshDelaySec: 10, retryMaxCount: 3, retryIntervalSec: 60 })
  const wxCodeRefreshStats = ref<any>(null)

  async function fetchWxRefreshConfig(accountId: string) {
    const scope = captureAccountRequest(accountId)
    try {
      const { data } = await api.get(`/api/settings/wx-refresh/${accountId}`)
      if (isAccountRequestCurrent(scope) && data?.ok && data?.data) {
        if (data.data.userConfig) wxRefreshConfig.value = { ...data.data.userConfig }
        if (data.data.globalConfig) globalWxRefreshConfig.value = { ...data.data.globalConfig }
        if (data.data.wxCodeRefreshStats) wxCodeRefreshStats.value = data.data.wxCodeRefreshStats
      }
    } catch {}
  }

  async function saveWxRefreshConfig(accountId: string, config: any) {
    const scope = captureAccountRequest(accountId)
    try {
      const { data } = await api.post(`/api/settings/wx-refresh/${accountId}`, config)
      if (data?.ok) {
        if (isAccountRequestCurrent(scope)) {
          wxRefreshConfig.value = { ...config }
          if (data.data?.globalConfig) globalWxRefreshConfig.value = { ...data.data.globalConfig }
        }
        return { ok: true }
      }
      return { ok: false, error: '保存失败' }
    } catch (e: any) {
      return { ok: false, error: e?.response?.data?.error || e?.message || '保存失败' }
    }
  }

  async function fetchQqRefreshConfig(accountId: string) {
    const scope = captureAccountRequest(accountId)
    try {
      const { data } = await api.get(`/api/settings/qq-refresh/${accountId}`)
      if (isAccountRequestCurrent(scope) && data?.ok && data?.data)
        qqRefreshConfig.value = { ...qqRefreshConfig.value, ...data.data }
    }
    catch {}
  }

  async function saveQqRefreshConfig(accountId: string, config: any) {
    const scope = captureAccountRequest(accountId)
    try {
      const { data } = await api.post(`/api/settings/qq-refresh/${accountId}`, config)
      if (data?.ok) {
        if (isAccountRequestCurrent(scope))
          qqRefreshConfig.value = { ...config }
        return { ok: true }
      }
      return { ok: false, error: data?.error || '保存失败' }
    }
    catch (error: any) {
      return { ok: false, error: error?.response?.data?.error || error?.message || '保存失败' }
    }
  }

  async function saveGlobalWxRefreshConfig(config: any) {
    try {
      const { data } = await api.post('/api/settings/wx-refresh-global', config)
      if (data?.ok) {
        const saved = data.data || config
        globalWxRefreshConfig.value = { ...saved }
        wxRefreshConfig.value = { ...saved }
        return { ok: true }
      }
      return { ok: false, error: '保存失败' }
    }
    catch (e: any) {
      return { ok: false, error: e?.response?.data?.error || e?.message || '保存失败' }
    }
  }

  return { settings, loading, clear, fetchSettings, saveSettings, saveOfflineConfig, wxRefreshConfig, qqRefreshConfig, globalWxRefreshConfig, wxCodeRefreshStats, fetchWxRefreshConfig, saveWxRefreshConfig, fetchQqRefreshConfig, saveQqRefreshConfig, saveGlobalWxRefreshConfig }
})
