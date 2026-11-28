import type { Socket } from 'socket.io-client'
import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { io } from 'socket.io-client'
import { computed, ref, shallowRef } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

// Define interfaces for better type checking
interface DailyGift {
  key: string
  label: string
  enabled?: boolean
  doneToday: boolean
  lastAt?: number
  completedCount?: number
  totalCount?: number
  tasks?: any[]
}

interface DailyGiftsResponse {
  date: string
  growth: DailyGift
  gifts: DailyGift[]
}

export const useStatusStore = defineStore('status', () => {
  const status = shallowRef<any>(null)
  const logs = shallowRef<any[]>([])
  const accountLogs = shallowRef<any[]>([])
  const dailyGifts = ref<DailyGiftsResponse | null>(null)
  const statusAccountId = ref('')
  const loading = ref(false)
  const error = ref('')
  const realtimeConnected = ref(false)
  const realtimeLogsEnabled = ref(true)
  const currentRealtimeAccountId = ref('')
  const tokenRef = useStorage('admin_token', '')

  let socket: Socket | null = null
  let statusRequestId = 0
  let logsRequestId = 0
  let accountLogsRequestId = 0
  let dailyGiftsRequestId = 0
  let statusStateRevision = 0
  let realtimeSubscriptionStartedAt = 0
  let subscribedAccountId: string | null = null
  let realtimeToken = ''
  const statusRequests = new Map<string, { promise: Promise<void>, controller: AbortController }>()

  function getCurrentAccountId() {
    const accountStore = useAccountStore()
    return String(accountStore.currentAccountId || '')
  }

  function isCurrentAccount(accountId: string) {
    return !!accountId && getCurrentAccountId() === String(accountId)
  }

  const currentStatusReady = computed(() => {
    const currentId = getCurrentAccountId()
    return !!currentId && !!status.value && statusAccountId.value === currentId
  })

  function clearAccountScopedData() {
    for (const request of statusRequests.values()) request.controller.abort()
    statusRequests.clear()
    statusRequestId++
    logsRequestId++
    accountLogsRequestId++
    dailyGiftsRequestId++
    status.value = null
    statusStateRevision = 0
    statusAccountId.value = ''
    logs.value = []
    accountLogs.value = []
    dailyGifts.value = null
    realtimeSubscriptionStartedAt = 0
    loading.value = false
    error.value = ''
  }

  function normalizeStatusPayload(input: any) {
    return (input && typeof input === 'object') ? { ...input } : {}
  }

  function applyStatusPayload(input: any, accountId: string) {
    const next = normalizeStatusPayload(input)
    const nextRevision = Number(next?._state?.revision) || 0
    if (nextRevision > 0 && statusStateRevision > 0 && nextRevision < statusStateRevision)
      return false
    if (nextRevision > 0)
      statusStateRevision = nextRevision
    status.value = next
    statusAccountId.value = accountId
    error.value = ''
    return true
  }

  function normalizeLogEntry(input: any) {
    const entry = (input && typeof input === 'object') ? { ...input } : {}
    const ts = Number(entry.ts) || Date.parse(String(entry.time || '')) || Date.now()
    return {
      ...entry,
      ts,
      time: entry.time || new Date(ts).toISOString().replace('T', ' ').slice(0, 19),
    }
  }

  const LOG_LIMIT = 300
  const ACCOUNT_LOG_LIMIT = 300

  function entryTimestamp(input: any) {
    const value = Number(input?.ts)
    if (Number.isFinite(value) && value > 0)
      return value
    const parsed = Date.parse(String(input?.time || ''))
    return Number.isFinite(parsed) ? parsed : 0
  }

  function getLogKey(input: any) {
    const entry = normalizeLogEntry(input)
    if (entry.id !== undefined && entry.id !== null && String(entry.id))
      return `id:${String(entry.id)}`
    const accountId = String(entry.accountId || entry.account_id || '')
    const tag = String(entry.tag || '')
    const event = String(entry.meta?.event || entry.event || '')
    const msg = String(entry.msg || entry.message || '')
    return `${entry.ts}|${accountId}|${tag}|${event}|${msg}`
  }

  function mergeLogEntries(current: any[], incoming: any[]) {
    const merged = new Map<string, any>()
    for (const item of [...current, ...incoming]) {
      const entry = normalizeLogEntry(item)
      merged.set(getLogKey(entry), entry)
    }
    const recentByCategory = new Map<string, any[]>()
    const categoryOf = (entry: any) => {
      const moduleName = String(entry.meta?.module || entry.module || '')
      if (moduleName === 'ranch' || String(entry.tag || '') === '牧场') return 'ranch'
      if (moduleName === 'farm' || String(entry.tag || '') === '农场') return 'farm'
      return 'other'
    }
    const ordered = Array.from(merged.values()).sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0))
    for (const entry of ordered) {
      const category = categoryOf(entry)
      const entries = recentByCategory.get(category) || []
      entries.push(entry)
      if (entries.length > LOG_LIMIT / 3) entries.shift()
      recentByCategory.set(category, entries)
    }
    return Array.from(recentByCategory.values()).flat()
      .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0))
  }

  function replaceLogs(entries: any[]) {
    // A response started before clearing must not restore the removed entries.
    logsRequestId++
    logs.value = mergeLogEntries([], Array.isArray(entries) ? entries : [])
  }

  function normalizeAccountLogEntry(input: any) {
    const entry = (input && typeof input === 'object') ? { ...input } : {}
    const ts = Number(entry.ts) || Date.parse(String(entry.time || '')) || Date.now()
    return { ...entry, ts }
  }

  function mergeAccountLogEntries(current: any[], incoming: any[]) {
    const merged = new Map<string, any>()
    for (const item of [...current, ...incoming]) {
      const entry = normalizeAccountLogEntry(item)
      const key = `${entry.ts}|${String(entry.accountId || entry.id || '')}|${String(entry.action || '')}|${String(entry.msg || '')}|${String(entry.reason || '')}`
      merged.set(key, entry)
    }
    return Array.from(merged.values())
      .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0))
      .slice(-ACCOUNT_LOG_LIMIT)
  }

  function pushRealtimeLog(entry: any) {
    logs.value = mergeLogEntries(logs.value, [entry])
  }

  function pushRealtimeAccountLog(entry: any) {
    accountLogs.value = mergeAccountLogEntries(accountLogs.value, [entry])
  }

  function handleRealtimeStatus(payload: any) {
    const body = (payload && typeof payload === 'object') ? payload : {}
    const accountId = String(body.accountId || '')
    if (!accountId || accountId !== currentRealtimeAccountId.value || !isCurrentAccount(accountId))
      return
    if (body.status && typeof body.status === 'object') {
      applyStatusPayload(body.status, accountId)
    }
  }

  function handleRealtimeLog(payload: any) {
    if (!realtimeLogsEnabled.value)
      return
    const body = (payload && typeof payload === 'object') ? payload : {}
    const accountId = String(body.accountId || body.id || '')
    if (!accountId || accountId !== currentRealtimeAccountId.value || !isCurrentAccount(accountId))
      return
    if (entryTimestamp(body) < realtimeSubscriptionStartedAt)
      return
    pushRealtimeLog(payload)
  }

  function handleRealtimeAccountLog(payload: any) {
    const body = (payload && typeof payload === 'object') ? payload : {}
    const accountId = String(body.accountId || body.id || '')
    if (!accountId || accountId !== currentRealtimeAccountId.value || !isCurrentAccount(accountId))
      return
    if (entryTimestamp(body) < realtimeSubscriptionStartedAt)
      return
    pushRealtimeAccountLog(payload)
  }

  function handleRealtimeLogsSnapshot(payload: any) {
    const body = (payload && typeof payload === 'object') ? payload : {}
    const accountId = String(body.accountId || '')
    if (!accountId || accountId !== currentRealtimeAccountId.value || !isCurrentAccount(accountId))
      return
    const list = (Array.isArray(body.logs) ? body.logs : [])
      .filter((item: any) => entryTimestamp(item) >= realtimeSubscriptionStartedAt)
    // Realtime accepts new entries; HTTP loads retained history for this account.
    if (list.length > 0)
      logs.value = mergeLogEntries(logs.value, list)
  }

  function handleRealtimeAccountLogsSnapshot(payload: any) {
    const body = (payload && typeof payload === 'object') ? payload : {}
    const list = Array.isArray(body.logs) ? body.logs : []
    const accountId = currentRealtimeAccountId.value
    if (!accountId || !isCurrentAccount(accountId))
      return
    const scoped = list.filter((item: any) => String(item?.accountId || item?.id || '') === accountId
      && entryTimestamp(item) >= realtimeSubscriptionStartedAt)
    if (scoped.length > 0)
      accountLogs.value = mergeAccountLogEntries(accountLogs.value, scoped)
  }

  function ensureRealtimeSocket() {
    if (socket)
      return socket

    socket = io('/', {
      path: '/socket.io',
      autoConnect: false,
      transports: ['websocket', 'polling'],
      upgrade: true,
      timeout: 10000,
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      auth: {
        token: tokenRef.value,
      },
    })

    socket.on('connect', () => {
      realtimeConnected.value = true
      subscribeRealtime()
    })

    socket.on('disconnect', () => {
      realtimeConnected.value = false
      subscribedAccountId = null
    })

    socket.on('connect_error', (err) => {
      realtimeConnected.value = false
      console.error('[realtime] 连接失败:', err.message)
    })

    socket.on('status:update', handleRealtimeStatus)
    socket.on('log:new', handleRealtimeLog)
    socket.on('account-log:new', handleRealtimeAccountLog)
    socket.on('logs:snapshot', handleRealtimeLogsSnapshot)
    socket.on('account-logs:snapshot', handleRealtimeAccountLogsSnapshot)
    return socket
  }

  function subscribeRealtime() {
    const accountId = currentRealtimeAccountId.value || 'all'
    if (!socket?.connected || subscribedAccountId === accountId)
      return
    subscribedAccountId = accountId
    socket.emit('subscribe', { accountId })
  }

  function connectRealtime(accountId: string) {
    const nextAccountId = String(accountId || '').trim()
    if (nextAccountId !== currentRealtimeAccountId.value)
      clearAccountScopedData()
    currentRealtimeAccountId.value = nextAccountId
    if (!realtimeSubscriptionStartedAt)
      realtimeSubscriptionStartedAt = Date.now()
    if (!tokenRef.value)
      return

    const client = ensureRealtimeSocket()
    const tokenChanged = realtimeToken !== tokenRef.value
    realtimeToken = tokenRef.value
    client.auth = {
      token: tokenRef.value,
      accountId: currentRealtimeAccountId.value || 'all',
    }

    if (client.connected && tokenChanged)
      client.disconnect()
    if (client.connected) {
      subscribeRealtime()
      return
    }
    client.connect()
  }

  function disconnectRealtime() {
    if (!socket)
      return
    socket.off('connect')
    socket.off('disconnect')
    socket.off('connect_error')
    socket.off('status:update', handleRealtimeStatus)
    socket.off('log:new', handleRealtimeLog)
    socket.off('account-log:new', handleRealtimeAccountLog)
    socket.off('logs:snapshot', handleRealtimeLogsSnapshot)
    socket.off('account-logs:snapshot', handleRealtimeAccountLogsSnapshot)
    socket.disconnect()
    socket = null
    subscribedAccountId = null
    realtimeToken = ''
    realtimeConnected.value = false
  }

  async function fetchStatus(accountId: string) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    const pending = statusRequests.get(requestedId)
    if (pending)
      return pending.promise
    const controller = new AbortController()
    const requestId = ++statusRequestId
    loading.value = true
    const promise = (async () => {
      try {
        const { data } = await api.get('/api/status', {
          headers: { 'x-account-id': accountId },
          signal: controller.signal,
        })
        if (requestId !== statusRequestId || !isCurrentAccount(requestedId))
          return
        if (data.ok) {
          applyStatusPayload(data.data, requestedId)
        }
        else {
          error.value = data.error
        }
      }
      catch (e: any) {
        if (!controller.signal.aborted && requestId === statusRequestId && isCurrentAccount(requestedId))
          error.value = e.message
      }
      finally {
        if (requestId === statusRequestId)
          loading.value = false
      }
    })()
    statusRequests.set(requestedId, { promise, controller })
    await promise
    if (statusRequests.get(requestedId)?.promise === promise)
      statusRequests.delete(requestedId)
  }

  async function fetchLogs(accountId: string, options: any = {}) {
    if (!accountId && options.accountId !== 'all')
      return
    const requestedId = String(accountId || options.accountId || '')
    const requestId = ++logsRequestId
    const { mergeFiltered = false, ...filters } = options
    const params: any = { limit: 100, ...filters }
    const headers: any = {}
    if (accountId && accountId !== 'all') {
      headers['x-account-id'] = accountId
    }
    else {
      params.accountId = 'all'
    }

    try {
      const { data } = await api.get('/api/logs', { headers, params })
      if (requestId !== logsRequestId || (requestedId !== 'all' && !isCurrentAccount(requestedId)))
        return
      if (data.ok) {
        const list = Array.isArray(data.data) ? data.data : []
        const hasFilters = Object.values(filters).some(value => value !== undefined && value !== null && String(value) !== '')
        logs.value = hasFilters && !mergeFiltered ? mergeLogEntries([], list) : mergeLogEntries(logs.value, list)
        error.value = ''
      }
    }
    catch (e: any) {
      console.error(e)
    }
  }

  async function fetchDailyGifts(accountId: string) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    const requestId = ++dailyGiftsRequestId
    try {
      const { data } = await api.get('/api/daily-gifts', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== dailyGiftsRequestId || !isCurrentAccount(requestedId))
        return
      if (data.ok) {
        dailyGifts.value = data.data
      }
    }
    catch (e) {
      console.error('获取每日奖励失败', e)
    }
  }

  async function fetchAccountLogs(accountId = '', limit = 100) {
    const requestedId = String(accountId || '')
    if (!requestedId)
      return
    const requestId = ++accountLogsRequestId
    try {
      const res = await api.get(`/api/account-logs?limit=${Math.max(1, Number(limit) || 100)}`, {
        headers: { 'x-account-id': requestedId },
      })
      if (requestId !== accountLogsRequestId || !isCurrentAccount(requestedId))
        return
      if (Array.isArray(res.data)) {
        const scoped = res.data.filter((item: any) => String(item?.accountId || item?.id || '') === requestedId)
        accountLogs.value = mergeAccountLogEntries(accountLogs.value, scoped)
      }
    }
    catch (e) {
      console.error(e)
    }
  }

  function setRealtimeLogsEnabled(enabled: boolean) {
    realtimeLogsEnabled.value = !!enabled
  }

  function clearAllData() {
    clearAccountScopedData()
  }

  return {
    status,
    statusAccountId,
    currentStatusReady,
    logs,
    replaceLogs,
    accountLogs,
    dailyGifts,
    loading,
    error,
    realtimeConnected,
    realtimeLogsEnabled,
    clearAccountScopedData,
    fetchStatus,
    fetchLogs,
    fetchAccountLogs,
    fetchDailyGifts,
    setRealtimeLogsEnabled,
    connectRealtime,
    disconnectRealtime,
    clearAllData,
  }
})
