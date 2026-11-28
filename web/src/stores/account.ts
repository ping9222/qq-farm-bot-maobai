import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api from '@/api'
import { useStatusStore } from '@/stores/status'
import { useFriendStore } from '@/stores/friend'
import { useBagStore } from '@/stores/bag'
import { useFarmStore } from '@/stores/farm'
import { setAccountSelection } from '@/stores/account-selection'
import { useIllustratedStore } from '@/stores/illustrated'
import { usePlantBlacklistStore } from '@/stores/plant-blacklist'
import { useSeasonActivityStore } from '@/stores/season-activity'
import { useZongxiangCompetitionStore } from '@/stores/zongxiang-competition'
import { useShopStore } from '@/stores/shop'
import { useMysteryShopStore } from '@/stores/mystery-shop'
import { useSettingStore } from '@/stores/setting'

export interface Account {
  id: string
  name: string
  nick?: string
  uin?: number | string
  qq?: number | string
  avatar?: string
  platform?: string
  running?: boolean
  wxid?: string
}

export interface RefreshWxCodesResult {
  total: number
  success: number
  failed: number
  skipped: number
  results: Array<{ accountId: string, name: string, ok: boolean, error: string }>
}

export interface AccountLog {
  time: string
  action: string
  msg: string
  reason?: string
}

export function getPlatformLabel(p?: string) {
  if (p === 'qq')
    return 'QQ'
  if (p === 'wx')
    return '微信'
  return ''
}

export function getPlatformClass(p?: string) {
  if (p === 'qq')
    return 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400'
  if (p === 'wx')
    return 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400'
  return ''
}

export const useAccountStore = defineStore('account', () => {
  const accounts = ref<Account[]>([])
  const currentAccountId = useStorage('current_account_id', '')
  setAccountSelection(currentAccountId.value)
  const loading = ref(false)
  const reordering = ref(false)
  const logs = ref<AccountLog[]>([])
  let accountsRequestInFlight: Promise<void> | null = null
  let accountsRevision = 0

  const currentAccount = computed(() =>
    accounts.value.find(a => String(a.id) === currentAccountId.value),
  )

  async function fetchAccounts() {
    if (reordering.value)
      return
    // 设置页会定时刷新账号状态。合并重叠请求，避免慢请求返回顺序
    // 交错造成列表短暂清空，表现为窄屏页面闪烁。
    if (accountsRequestInFlight)
      return accountsRequestInFlight

    const revision = accountsRevision
    loading.value = true
    accountsRequestInFlight = (async () => {
      try {
        // api interceptor adds x-admin-token
        const res = await api.get('/api/accounts')
        if (revision !== accountsRevision)
          return
        if (res.data.ok && res.data.data && Array.isArray(res.data.data.accounts)) {
          accounts.value = res.data.data.accounts

          // Auto-select first account if none selected or selected not found
          if (accounts.value.length > 0) {
            const found = accounts.value.find(a => String(a.id) === currentAccountId.value)
            if (!found && accounts.value[0]) {
              currentAccountId.value = String(accounts.value[0].id)
              setAccountSelection(currentAccountId.value)
            }
          }
          else {
            currentAccountId.value = ''
            setAccountSelection('')
          }
        }
      }
      catch (e) {
        // 轮询期间的瞬时网络错误不能清空已有账号，否则页面会闪成
        // “暂无账号”。保留上一份成功快照，下一轮继续刷新。
        console.error('获取账号失败', e)
      }
      finally {
        if (revision === accountsRevision) {
          loading.value = false
          accountsRequestInFlight = null
        }
      }
    })()
    return accountsRequestInFlight
  }

  async function reorderAccounts(accountIds: string[]) {
    if (reordering.value)
      throw new Error('正在保存账号顺序，请稍候')

    reordering.value = true
    // 排序前发出的轮询结果不能覆盖新顺序，也不能阻塞保存后的状态刷新。
    accountsRevision++
    accountsRequestInFlight = null
    loading.value = false
    try {
      const res = await api.post('/api/accounts/reorder', { accountIds })
      if (!res.data.ok || !Array.isArray(res.data.data?.accountIds))
        throw new Error(res.data.error || '保存账号顺序失败')
      const order = new Map<string, number>(res.data.data.accountIds.map((id: string, index: number) => [String(id), index]))
      accounts.value = [...accounts.value].sort((a, b) =>
        (order.get(String(a.id)) ?? Infinity) - (order.get(String(b.id)) ?? Infinity),
      )
    }
    finally {
      accountsRevision++
      reordering.value = false
      void fetchAccounts()
    }
  }

  function selectAccount(id: string) {
    if (currentAccountId.value !== id) {
      setAccountSelection(id)
      useStatusStore().disconnectRealtime()
      useStatusStore().clearAllData()
      // 清空各 store 的账号相关数据
      useFriendStore().clearAll()
      useBagStore().clearBag()
      useFarmStore().clear()
      useIllustratedStore().clearItems()
      usePlantBlacklistStore().clear()
      useSeasonActivityStore().clear()
      useZongxiangCompetitionStore().clear()
      useShopStore().clearShopData()
      useMysteryShopStore().clearMysteryShop()
      useSettingStore().clear()
    }
    currentAccountId.value = id
  }

  function setCurrentAccount(acc: Account) {
    selectAccount(acc.id)
  }

  async function startAccount(id: string) {
    await api.post(`/api/accounts/${id}/start`)
    await fetchAccounts()
  }

  async function stopAccount(id: string) {
    await api.post(`/api/accounts/${id}/stop`)
    await fetchAccounts()
  }

  async function deleteAccount(id: string) {
    await api.delete(`/api/accounts/${id}`)
    if (currentAccountId.value === id) {
      currentAccountId.value = ''
      setAccountSelection('')
    }
    await fetchAccounts()
  }

  async function refreshAllWxCodes(): Promise<RefreshWxCodesResult> {
    const res = await api.post('/api/accounts/refresh-wx-codes')
    const data = res.data?.data as RefreshWxCodesResult | undefined
    if (!data)
      throw new Error(res.data?.error || '刷新微信 Code 失败')
    await fetchAccounts()
    return data
  }

  async function fetchLogs() {
    try {
      const res = await api.get('/api/account-logs?limit=100')
      if (Array.isArray(res.data)) {
        logs.value = res.data
      }
    }
    catch (e) {
      console.error('获取账号日志失败', e)
    }
  }

  let addingLock = false

  async function addAccount(payload: any) {
    if (addingLock) return
    addingLock = true
    try {
      await api.post('/api/accounts', payload)
      await fetchAccounts()
    }
    catch (e) {
      console.error('添加账号失败', e)
      throw e
    } finally {
      addingLock = false
    }
  }

  async function updateAccount(id: string, payload: any) {
    try {
      // core uses POST /api/accounts for both add and update (if id is present)
      await api.post('/api/accounts', { ...payload, id })
      await fetchAccounts()
    }
    catch (e) {
      console.error('更新账号失败', e)
      throw e
    }
  }

  return {
    accounts,
    currentAccountId,
    currentAccount,
    loading,
    reordering,
    logs,
    fetchAccounts,
    reorderAccounts,
    selectAccount,
    startAccount,
    stopAccount,
    deleteAccount,
    refreshAllWxCodes,
    fetchLogs,
    addAccount,
    updateAccount,
    setCurrentAccount,
  }
})
