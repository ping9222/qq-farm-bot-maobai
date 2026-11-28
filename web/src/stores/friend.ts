import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { captureAccountRequest, isAccountRequestCurrent } from './account-selection'

export interface BlacklistItem {
  gid: number
  name: string
  avatarUrl: string
  uin?: string
}

export interface KnownFriendSettings {
  knownFriendGids: number[]
  knownFriendGidSyncCooldownSec: number
  friendsListCacheTtlSec: number
}

export const useFriendStore = defineStore('friend', () => {
  const friends = ref<any[]>([])
  const friendsPartial = ref(false)
  const friendsWarning = ref('')
  const loading = ref(false)
  const friendLands = ref<Record<string, any[]>>({})
  const friendLandsLoading = ref<Record<string, boolean>>({})
  const friendCareer = ref<Record<string, any | null>>({})
  const blacklist = ref<BlacklistItem[]>([])
  const interactRecords = ref<any[]>([])
  const interactLoading = ref(false)
  const interactError = ref('')

  const knownFriendGids = ref<number[]>([])
  const knownFriendGidSyncCooldownSec = ref(600)
  const friendsListCacheTtlSec = ref(60)
  const knownFriendSettingsLoading = ref(false)
  const knownFriendSettingsSaving = ref(false)
  let friendsRequestId = 0
  let interactRequestId = 0
  let blacklistRequestId = 0
  let knownSettingsRequestId = 0
  const friendLandRequestIds = new Map<string, number>()
  const operationRequests = new Map<string, Promise<any>>()

  function buildPlantSummaryFromDetail(lands: any[], summary: any) {
    let stealNum = 0
    let dryNum = 0
    let weedNum = 0
    let insectNum = 0

    const detailLands = Array.isArray(lands) ? lands : []
    if (detailLands.length > 0) {
      for (const land of detailLands) {
        if (!land || !land.unlocked)
          continue
        if (land.status === 'stealable')
          stealNum++
        if (land.needWater)
          dryNum++
        if (land.needWeed)
          weedNum++
        if (land.needBug)
          insectNum++
      }
    }
    else {
      stealNum = Array.isArray(summary?.stealable) ? summary.stealable.length : 0
      dryNum = Array.isArray(summary?.needWater) ? summary.needWater.length : 0
      weedNum = Array.isArray(summary?.needWeed) ? summary.needWeed.length : 0
      insectNum = Array.isArray(summary?.needBug) ? summary.needBug.length : 0
    }

    return {
      stealNum: Number(stealNum) || 0,
      dryNum: Number(dryNum) || 0,
      weedNum: Number(weedNum) || 0,
      insectNum: Number(insectNum) || 0,
    }
  }

  function syncFriendPlantSummary(friendId: string, lands: any[], summary: any) {
    const key = String(friendId)
    const idx = friends.value.findIndex(f => String(f?.gid || '') === key)
    if (idx < 0)
      return

    const nextPlant = buildPlantSummaryFromDetail(lands, summary)
    friends.value[idx] = {
      ...friends.value[idx],
      plant: nextPlant,
    }
  }

  async function fetchFriends(accountId: string, forceSync = false) {
    if (!accountId)
      return
    const requestId = ++friendsRequestId
    const scope = captureAccountRequest(accountId)
    loading.value = true
    try {
      const res = await api.get('/api/friends', {
        headers: { 'x-account-id': accountId },
        params: forceSync ? { forceSync: 'true' } : {},
      })
      // Multiple watchers can refresh the same account at once (connection,
      // import completion, and tab activation). Only the newest response may
      // update the list, otherwise an older 10-item response can overwrite a
      // newer full result.
      if (requestId !== friendsRequestId || !isAccountRequestCurrent(scope))
        return
      if (res.data.ok) {
        friends.value = res.data.data || []
        friendsPartial.value = res.data.partial === true
        friendsWarning.value = String(res.data.warning || '')
      }
      else if (forceSync) {
        // A forced refresh is authoritative: do not keep stale placeholder cards
        // when the account is offline or the friend service timed out.
        friends.value = []
        friendsPartial.value = false
        friendsWarning.value = ''
      }
    }
    finally {
      if (requestId === friendsRequestId)
        loading.value = false
    }
  }
  async function fetchInteractRecords(accountId: string) {
    if (!accountId)
      return
    const requestId = ++interactRequestId
    const scope = captureAccountRequest(accountId)
    interactLoading.value = true
    interactError.value = ''

    try {
      const res = await api.get('/api/interact-records', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== interactRequestId || !isAccountRequestCurrent(scope))
        return
      if (res.data.ok) {
        interactRecords.value = Array.isArray(res.data.data) ? res.data.data : []
      }
      else {
        interactError.value = res.data.error || '加载访客记录失败'
      }
    }
    catch (error: any) {
      if (requestId === interactRequestId && isAccountRequestCurrent(scope))
        interactError.value = error?.response?.data?.error || error?.message || '加载访客记录失败'
    }
    finally {
      if (requestId === interactRequestId)
        interactLoading.value = false
    }
  }

  async function fetchBlacklist(accountId: string) {
    if (!accountId)
      return
    const requestId = ++blacklistRequestId
    const scope = captureAccountRequest(accountId)
    try {
      const res = await api.get('/api/friend-blacklist', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId === blacklistRequestId && isAccountRequestCurrent(scope) && res.data.ok) {
        blacklist.value = res.data.data || []
      }
    }
    catch { /* ignore */ }
  }

  async function toggleBlacklist(accountId: string, gid: number, profile: Partial<BlacklistItem> = {}) {
    if (!accountId || !gid)
      return
    const scope = captureAccountRequest(accountId)
    const res = await api.post('/api/friend-blacklist/toggle', {
      gid,
      name: profile.name || '',
      avatarUrl: profile.avatarUrl || '',
      uin: profile.uin || '',
    }, {
      headers: { 'x-account-id': accountId },
    })
    if (isAccountRequestCurrent(scope) && res.data.ok) {
      blacklist.value = res.data.data || []
    }
    return res.data
  }

  async function fetchFriendLands(accountId: string, friendId: string) {
    if (!accountId || !friendId)
      return
    const requestKey = `${accountId}:${friendId}`
    const requestId = (friendLandRequestIds.get(requestKey) || 0) + 1
    friendLandRequestIds.set(requestKey, requestId)
    const scope = captureAccountRequest(accountId)
    friendLandsLoading.value[friendId] = true
    try {
      const res = await api.get(`/api/friend/${friendId}/lands`, {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== friendLandRequestIds.get(requestKey) || !isAccountRequestCurrent(scope))
        return
      if (res.data.ok) {
        const lands = res.data.data.lands || []
        const summary = res.data.data.summary || null
        friendLands.value[friendId] = lands
        friendCareer.value[friendId] = res.data.data.career || null
        syncFriendPlantSummary(friendId, lands, summary)
      }
      else {
        friendCareer.value[friendId] = null
      }
    }
    catch {
      if (requestId === friendLandRequestIds.get(requestKey) && isAccountRequestCurrent(scope))
        friendCareer.value[friendId] = null
    }
    finally {
      if (requestId === friendLandRequestIds.get(requestKey))
        friendLandsLoading.value[friendId] = false
    }
  }

  async function operate(accountId: string, friendId: string, opType: string) {
    if (!accountId || !friendId)
      return { ok: false, message: '参数无效' }
    const scope = captureAccountRequest(accountId)
    const requestKey = `${accountId}:${scope.revision}:${friendId}:${opType}`
    const inFlight = operationRequests.get(requestKey)
    if (inFlight)
      return inFlight

    const task = (async () => {
      try {
        const res = await api.post(`/api/friend/${friendId}/op`, { opType }, {
          headers: { 'x-account-id': accountId },
        })
        const result = res.data?.data || res.data || {}
        if (!isAccountRequestCurrent(scope))
          return result

        // 操作完成后只更新当前好友这一行，避免再次触发完整好友列表同步和
        // “开始获取好友列表”日志。展开详情时再读取该好友的土地作为权威状态。
        const index = friends.value.findIndex(friend => String(friend?.gid || '') === String(friendId))
        if (index >= 0) {
          const previous = friends.value[index]
          const plant = { ...(previous.plant || {}) }
          const decrement = (key: string, amount: any) => {
            const value = Math.max(0, Number(amount) || 0)
            if (value <= 0) return
            plant[key] = Math.max(0, (Number(plant[key]) || 0) - value)
          }
          if (opType === 'steal') decrement('stealNum', result.count)
          if (opType === 'water') decrement('dryNum', result.count)
          if (opType === 'weed') decrement('weedNum', result.count)
          if (opType === 'bug') decrement('insectNum', result.count)
          if (opType === 'farm') {
            decrement('dryNum', result.waterCount)
            decrement('weedNum', result.weedCount)
            decrement('insectNum', result.bugCount)
          }
          friends.value[index] = { ...previous, plant }
        }
        if (friendLands.value[friendId])
          await fetchFriendLands(accountId, friendId)
        return result
      }
      catch (e: any) {
        return { ok: false, message: e?.response?.data?.error || e?.message || '操作失败' }
      }
    })()
    operationRequests.set(requestKey, task)
    try {
      return await task
    }
    finally {
      if (operationRequests.get(requestKey) === task)
        operationRequests.delete(requestKey)
    }
  }

  function applyKnownFriendSettings(data: KnownFriendSettings | null | undefined) {
    if (!data)
      return
    knownFriendGids.value = Array.isArray(data.knownFriendGids) ? data.knownFriendGids : []
    knownFriendGidSyncCooldownSec.value = Number.isFinite(data.knownFriendGidSyncCooldownSec)
      ? Math.max(30, Math.min(86400, data.knownFriendGidSyncCooldownSec))
      : 600
    friendsListCacheTtlSec.value = Number.isFinite(data.friendsListCacheTtlSec)
      ? Math.max(10, Math.min(86400, data.friendsListCacheTtlSec))
      : 60
  }

  async function fetchKnownFriendSettings(accountId: string) {
    if (!accountId)
      return
    const requestId = ++knownSettingsRequestId
    const scope = captureAccountRequest(accountId)
    knownFriendSettingsLoading.value = true
    try {
      const res = await api.get('/api/friend-known-gids', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId === knownSettingsRequestId && isAccountRequestCurrent(scope) && res.data.ok) {
        applyKnownFriendSettings(res.data.data)
      }
    }
    finally {
      if (requestId === knownSettingsRequestId)
        knownFriendSettingsLoading.value = false
    }
  }

  async function saveKnownFriendSettings(accountId: string, payload: Partial<KnownFriendSettings>) {
    if (!accountId)
      return
    const requestId = ++knownSettingsRequestId
    const scope = captureAccountRequest(accountId)
    knownFriendSettingsSaving.value = true
    try {
      const res = await api.post('/api/friend-known-gids', payload, {
        headers: { 'x-account-id': accountId },
      })
      if (requestId === knownSettingsRequestId && isAccountRequestCurrent(scope) && res.data.ok) {
        applyKnownFriendSettings(res.data.data)
      }
    }
    finally {
      if (requestId === knownSettingsRequestId)
        knownFriendSettingsSaving.value = false
    }
  }

  async function syncKnownFriendsFromVisitors(accountId: string) {
    if (!accountId)
      return { ok: false, addedCount: 0, visitorCount: 0, error: '缺少账号标识' }
    const requestId = ++knownSettingsRequestId
    const scope = captureAccountRequest(accountId)
    knownFriendSettingsSaving.value = true
    try {
      const res = await api.post('/api/friend-known-gids/sync-visitors', {}, {
        headers: { 'x-account-id': accountId },
        timeout: 120000,
      })
      if (requestId === knownSettingsRequestId && isAccountRequestCurrent(scope) && res.data.ok)
        applyKnownFriendSettings(res.data.data)
      return {
        ok: res.data.ok === true,
        addedCount: Number(res.data.addedCount) || 0,
        visitorCount: Number(res.data.visitorCount) || 0,
        error: String(res.data.error || ''),
      }
    }
    catch (error: any) {
      return {
        ok: false,
        addedCount: 0,
        visitorCount: 0,
        error: error?.response?.data?.error || error?.message || '访客同步失败',
      }
    }
    finally {
      if (requestId === knownSettingsRequestId)
        knownFriendSettingsSaving.value = false
    }
  }

  async function removeKnownFriendGid(accountId: string, gid: number) {
    if (!accountId || !gid)
      return
    const requestId = ++knownSettingsRequestId
    const scope = captureAccountRequest(accountId)
    knownFriendSettingsSaving.value = true
    try {
      const res = await api.post('/api/friend-known-gids/remove', { gid }, {
        headers: { 'x-account-id': accountId },
      })
      if (requestId === knownSettingsRequestId && isAccountRequestCurrent(scope) && res.data.ok) {
        applyKnownFriendSettings(res.data.data)
      }
      return res.data
    }
    finally {
      if (requestId === knownSettingsRequestId)
        knownFriendSettingsSaving.value = false
    }
  }

  async function batchAddKnownFriendGids(accountId: string, gids: number[]) {
    if (!accountId || !gids || gids.length === 0)
      return {
        ok: false,
        addedCount: 0,
        profileSyncCount: 0,
        profileSyncPendingCount: 0,
        profileSyncUnmappedCount: 0,
      }
    const requestId = ++knownSettingsRequestId
    const scope = captureAccountRequest(accountId)
    knownFriendSettingsSaving.value = true
    try {
      const res = await api.post('/api/friend-known-gids/batch-add', { gids }, {
        headers: { 'x-account-id': accountId },
      })
      if (requestId === knownSettingsRequestId && isAccountRequestCurrent(scope) && res.data.ok) {
        applyKnownFriendSettings(res.data.data)
      }
      return {
        ok: res.data.ok,
        addedCount: Number(res.data.addedCount) || 0,
        profileSyncCount: Number(res.data.profileSyncCount) || 0,
        profileSyncPendingCount: Number(res.data.profileSyncPendingCount) || 0,
        profileSyncUnmappedCount: Number(res.data.profileSyncUnmappedCount) || 0,
      }
    }
    finally {
      if (requestId === knownSettingsRequestId)
        knownFriendSettingsSaving.value = false
    }
  }

  async function importFriendOpenIds(accountId: string, text: string) {
    if (!accountId || !String(text || '').trim())
      return { ok: false, importedCount: 0, format: '' }
    const requestId = ++knownSettingsRequestId
    const scope = captureAccountRequest(accountId)
    knownFriendSettingsSaving.value = true
    try {
      const res = await api.post('/api/friend-open-ids/import', { text }, {
        headers: { 'x-account-id': accountId },
        timeout: 120000,
      })
      if (requestId === knownSettingsRequestId && isAccountRequestCurrent(scope) && res.data.ok) {
        applyKnownFriendSettings(res.data.data)
      }
      return {
        ok: res.data.ok,
        importedCount: Number(res.data.importedCount) || 0,
        format: String(res.data.format || ''),
        error: res.data.error || '',
      }
    }
    catch (error: any) {
      return {
        ok: false,
        importedCount: 0,
        format: '',
        error: error?.response?.data?.error || error?.message || '导入失败',
      }
    }
    finally {
      if (requestId === knownSettingsRequestId)
        knownFriendSettingsSaving.value = false
    }
  }

  async function removeUnsyncedKnownFriendGids(accountId: string, gids: number[]) {
    if (!accountId || !gids || gids.length === 0)
      return { ok: false, removedCount: 0 }
    const requestId = ++knownSettingsRequestId
    const scope = captureAccountRequest(accountId)
    knownFriendSettingsSaving.value = true
    try {
      const res = await api.post('/api/friend-known-gids/batch-remove', { gids }, {
        headers: { 'x-account-id': accountId },
      })
      if (requestId === knownSettingsRequestId && isAccountRequestCurrent(scope) && res.data.ok) {
        applyKnownFriendSettings(res.data.data)
      }
      return { ok: res.data.ok, removedCount: res.data.removedCount || 0 }
    }
    finally {
      if (requestId === knownSettingsRequestId)
        knownFriendSettingsSaving.value = false
    }
  }

  function clearAll() {
    friendsRequestId++
    interactRequestId++
    blacklistRequestId++
    knownSettingsRequestId++
    friendLandRequestIds.clear()
    friends.value = []
    friendsPartial.value = false
    friendsWarning.value = ''
    loading.value = false
    blacklist.value = []
    interactRecords.value = []
    interactLoading.value = false
    friendLands.value = {}
    friendLandsLoading.value = {}
    friendCareer.value = {}
    knownFriendGids.value = []
    knownFriendGidSyncCooldownSec.value = 600
    friendsListCacheTtlSec.value = 60
    interactError.value = ''
    interactLoading.value = false
    knownFriendSettingsLoading.value = false
    knownFriendSettingsSaving.value = false
  }

  return {
    clearAll,
    friends,
    friendsPartial,
    friendsWarning,
    loading,
    friendLands,
    friendLandsLoading,
    friendCareer,
    blacklist,
    interactRecords,
    interactLoading,
    interactError,
    knownFriendGids,
    knownFriendGidSyncCooldownSec,
    friendsListCacheTtlSec,
    knownFriendSettingsLoading,
    knownFriendSettingsSaving,
    fetchFriends,
    fetchBlacklist,
    toggleBlacklist,
    fetchInteractRecords,
    fetchFriendLands,
    operate,
    fetchKnownFriendSettings,
    saveKnownFriendSettings,
    syncKnownFriendsFromVisitors,
    removeKnownFriendGid,
    batchAddKnownFriendGids,
    importFriendOpenIds,
    removeUnsyncedKnownFriendGids,
  }
})
