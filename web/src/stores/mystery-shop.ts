import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { captureAccountRequest, getSelectedAccountId, isAccountRequestCurrent } from './account-selection'

export interface MysteryShopOffer {
  active: boolean
  npcId: number
  itemId: number
  itemType: number
  itemName: string
  itemImage?: string
  itemCount: number
  currencyId: number
  currencyName: string
  price: number
  originalPrice: number
  discount: number
  purchased: boolean
  startTime: number
  endTime: number
}

export interface MysteryBuyResult {
  reward: { itemId: number, count: number }
  purchased: boolean
}

export const useMysteryShopStore = defineStore('mystery-shop', () => {
  const offer = ref<MysteryShopOffer | null>(null)
  const loading = ref(false)
  const buying = ref(false)
  const abandoning = ref(false)
  const autoBuyEnabled = ref(false)
  const autoBuyCurrencies = ref<number[]>([1001, 1002, 1005])
  const savingAutoBuy = ref(false)
  const error = ref('')
  const loaded = ref(false)
  let loadedAccountId = ''

  let requestId = 0
  let settingsRequestId = 0
  let saveRequestId = 0

  function getAccountId() {
    return getSelectedAccountId()
  }

  function isCurrentAccount(accountId: string) {
    return getAccountId() === String(accountId)
  }

  async function fetchMysteryShop(accountId?: string, force = false) {
    const targetId = String(accountId || getAccountId())
    if (!targetId)
      return
    if (!force && loaded.value && loadedAccountId === targetId)
      return
    const currentRequestId = ++requestId
    const scope = captureAccountRequest(targetId)
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.get('/api/shop/mystery', {
        headers: { 'x-account-id': targetId },
      })
      if (currentRequestId !== requestId || !isCurrentAccount(targetId) || !isAccountRequestCurrent(scope))
        return
      if (data.ok) {
        offer.value = data.data || null
        loaded.value = true
        loadedAccountId = targetId
      }
      else
        error.value = data.error || '获取神秘商人失败'
    }
    catch (e: any) {
      if (currentRequestId === requestId && isCurrentAccount(targetId) && isAccountRequestCurrent(scope))
        error.value = e?.response?.data?.error || e?.message || '获取神秘商人失败'
    }
    finally {
      if (currentRequestId === requestId)
        loading.value = false
    }
  }

  async function fetchAutoBuySetting(accountId?: string) {
    const targetId = String(accountId || getAccountId())
    if (!targetId)
      return
    const currentRequest = ++settingsRequestId
    const scope = captureAccountRequest(targetId)
    const { data } = await api.get('/api/settings', {
      headers: { 'x-account-id': targetId },
    })
    if (currentRequest === settingsRequestId && isCurrentAccount(targetId) && isAccountRequestCurrent(scope) && data?.ok) {
      autoBuyEnabled.value = !!data.data?.automation?.mystery_shop_auto_buy
      const saved = data.data?.automation?.mystery_shop_auto_buy_currencies
      autoBuyCurrencies.value = Array.isArray(saved)
        ? saved.map(Number).filter((id: number) => [1001, 1002, 1004, 1005].includes(id))
        : [1001, 1002, 1005]
    }
  }

  async function setAutoBuyConfig(enabled: boolean, currencies: number[], accountId?: string) {
    const targetId = String(accountId || getAccountId())
    if (!targetId)
      return
    const normalizedCurrencies = [...new Set(
      currencies.map(Number).filter(id => [1001, 1002, 1004, 1005].includes(id)),
    )]
    if (enabled && normalizedCurrencies.length === 0)
      throw new Error('自动购买至少需要选择一种货币')
    const currentRequest = ++saveRequestId
    const scope = captureAccountRequest(targetId)
    savingAutoBuy.value = true
    try {
      const { data } = await api.post('/api/automation', {
        mystery_shop_auto_buy: !!enabled,
        mystery_shop_auto_buy_currencies: normalizedCurrencies,
      }, {
        headers: { 'x-account-id': targetId },
      })
      if (!data?.ok)
        throw new Error(data?.error || '保存自动购买设置失败')
      if (currentRequest === saveRequestId && isCurrentAccount(targetId) && isAccountRequestCurrent(scope))
        autoBuyEnabled.value = !!enabled
      if (currentRequest === saveRequestId && isCurrentAccount(targetId) && isAccountRequestCurrent(scope))
        autoBuyCurrencies.value = normalizedCurrencies
    }
    finally {
      if (currentRequest === saveRequestId)
        savingAutoBuy.value = false
    }
  }

  function setAutoBuyEnabled(enabled: boolean, accountId?: string) {
    return setAutoBuyConfig(enabled, autoBuyCurrencies.value, accountId)
  }

  async function buyMysteryShopGoods(npcId: number): Promise<MysteryBuyResult> {
    if (buying.value)
      throw new Error('正在购买中')
    buying.value = true
    try {
      const { data } = await api.post('/api/shop/mystery/buy', { npcId })
      if (!data.ok)
        throw new Error(data.error || '购买失败')
      await fetchMysteryShop(undefined, true)
      return data.data as MysteryBuyResult
    }
    finally {
      buying.value = false
    }
  }

  async function abandonMysteryShop(): Promise<void> {
    if (abandoning.value)
      throw new Error('正在请离中')
    abandoning.value = true
    try {
      const { data } = await api.post('/api/shop/mystery/abandon', {})
      if (!data.ok)
        throw new Error(data.error || '请离失败')
      await fetchMysteryShop(undefined, true)
    }
    finally {
      abandoning.value = false
    }
  }

  function clearMysteryShop() {
    requestId++
    settingsRequestId++
    saveRequestId++
    offer.value = null
    loading.value = false
    buying.value = false
    abandoning.value = false
    autoBuyEnabled.value = false
    autoBuyCurrencies.value = [1001, 1002, 1005]
    savingAutoBuy.value = false
    error.value = ''
    loaded.value = false
    loadedAccountId = ''
  }

  return {
    offer,
    loading,
    buying,
    abandoning,
    autoBuyEnabled,
    autoBuyCurrencies,
    savingAutoBuy,
    error,
    loaded,
    fetchMysteryShop,
    fetchAutoBuySetting,
    setAutoBuyEnabled,
    setAutoBuyConfig,
    buyMysteryShopGoods,
    abandonMysteryShop,
    clearMysteryShop,
  }
})
