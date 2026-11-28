import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { captureAccountRequest, getSelectedAccountId, isAccountRequestCurrent, type AccountRequestScope } from './account-selection'

export const useShopStore = defineStore('shop', () => {
  const goods = ref<any[]>([])
  const petGoods = ref<any[]>([])
  const decorationGoods = ref<any[]>([])
  const mallGoods = ref<any[]>([])
  const svipGoods = ref<any[]>([])
  const limitedGoods = ref<any[]>([])

  const loading = ref(false)
  const petLoading = ref(false)
  const decorationLoading = ref(false)
  const mallLoading = ref(false)
  const svipLoading = ref(false)
  const limitedLoading = ref(false)

  const error = ref('')
  const petError = ref('')
  const decorationError = ref('')
  const mallError = ref('')
  const svipError = ref('')
  const limitedError = ref('')

  const userGold = ref(0)
  const userGoldBean = ref(0)
  const userTicket = ref(0)
  const userDiamond = ref(0)
  const currencyLoaded = ref(false)
  const diamondLoaded = ref(false)
  // 每个账号独立维护商城/余额缓存；分类切换只读缓存，显式刷新才强制请求。
  const loaded = {
    balances: false,
    diamond: false,
    seed: false,
    pet: false,
    decoration: false,
    mall: false,
    svip: false,
    limited: false,
  }

  const requestIds = {
    balances: 0,
    diamond: 0,
    seed: 0,
    pet: 0,
    decoration: 0,
    mall: 0,
    svip: 0,
    limited: 0,
  }
  const requestScopes: Record<keyof typeof requestIds, AccountRequestScope | null> = {
    balances: null,
    diamond: null,
    seed: null,
    pet: null,
    decoration: null,
    mall: null,
    svip: null,
    limited: null,
  }

  function getAccountId() {
    return getSelectedAccountId()
  }

  function isCurrentRequest(type: keyof typeof requestIds, requestId: number, accountId: string) {
    const scope = requestScopes[type]
    return requestIds[type] === requestId && getAccountId() === accountId
      && !!scope && isAccountRequestCurrent(scope)
  }

  function clearBalances() {
    userGold.value = 0
    userGoldBean.value = 0
    userTicket.value = 0
    currencyLoaded.value = true
  }

  function clearShopData() {
    for (const type of Object.keys(requestIds) as Array<keyof typeof requestIds>)
      requestIds[type] += 1
    for (const type of Object.keys(requestScopes) as Array<keyof typeof requestScopes>)
      requestScopes[type] = null

    goods.value = []
    petGoods.value = []
    decorationGoods.value = []
    mallGoods.value = []
    svipGoods.value = []
    limitedGoods.value = []
    loading.value = false
    petLoading.value = false
    decorationLoading.value = false
    mallLoading.value = false
    svipLoading.value = false
    limitedLoading.value = false
    error.value = ''
    petError.value = ''
    decorationError.value = ''
    mallError.value = ''
    svipError.value = ''
    limitedError.value = ''
    userGold.value = 0
    userGoldBean.value = 0
    userTicket.value = 0
    userDiamond.value = 0
    currencyLoaded.value = true
    diamondLoaded.value = false
    for (const key of Object.keys(loaded) as Array<keyof typeof loaded>)
      loaded[key] = false
  }

  async function fetchBalances(force = false) {
    const accountId = getAccountId()
    if (!accountId)
      return
    if (!force && loaded.balances)
      return
    const requestId = ++requestIds.balances
    requestScopes.balances = captureAccountRequest(accountId)
    currencyLoaded.value = false
    try {
      const { data } = await api.get('/api/bag', { headers: { 'x-account-id': accountId } })
      if (!isCurrentRequest('balances', requestId, accountId))
        return
      if (!data.ok) {
        clearBalances()
        return
      }
      const items = Array.isArray(data.data?.items) ? data.data.items : []
      const balances = new Map<number, number>(items.map((item: any) => [Number(item.id) || 0, Number(item.count) || 0] as [number, number]))
      userGold.value = balances.get(1001) ?? balances.get(1) ?? userGold.value
      userTicket.value = balances.get(1002) ?? userTicket.value
      userGoldBean.value = balances.get(1005) ?? userGoldBean.value
      currencyLoaded.value = true
      loaded.balances = true
    }
    catch {
      clearBalances()
      // 状态栏仍可提供上一次同步的余额。
    }
  }

  async function fetchDiamondBalance(force = false) {
    const accountId = getAccountId()
    if (!accountId)
      return
    if (!force && (loaded.diamond || diamondLoaded.value))
      return
    const requestId = ++requestIds.diamond
    requestScopes.diamond = captureAccountRequest(accountId)
    diamondLoaded.value = false
    try {
      const { data } = await api.get('/api/shop/diamond', { headers: { 'x-account-id': accountId } })
      if (!isCurrentRequest('diamond', requestId, accountId))
        return
      if (!data.ok) {
        userDiamond.value = 0
        return
      }
      userDiamond.value = Math.max(0, Number(data.data?.balance) || 0)
      diamondLoaded.value = true
      loaded.diamond = true
    }
    catch {
      userDiamond.value = 0
      diamondLoaded.value = false
      // Keep the last synchronized balance when the account is temporarily unavailable.
    }
  }

  async function fetchShopGoods(force = false) {
    const accountId = getAccountId()
    if (!accountId)
      return
    if (!force && (loaded.seed || loading.value))
      return
    const requestId = ++requestIds.seed
    requestScopes.seed = captureAccountRequest(accountId)
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.get('/api/shop/seed', { headers: { 'x-account-id': accountId } })
      if (!isCurrentRequest('seed', requestId, accountId))
        return
      if (data.ok) {
        goods.value = data.data || []
        loaded.seed = true
      }
      else error.value = data.error || '获取商品失败'
    }
    catch (e: any) {
      if (isCurrentRequest('seed', requestId, accountId))
        error.value = e.message || '网络错误'
    }
    finally {
      if (isCurrentRequest('seed', requestId, accountId))
        loading.value = false
    }
  }

  async function fetchPetGoods(force = false) {
    const accountId = getAccountId()
    if (!accountId)
      return
    if (!force && (loaded.pet || petLoading.value))
      return
    const requestId = ++requestIds.pet
    requestScopes.pet = captureAccountRequest(accountId)
    petLoading.value = true
    petError.value = ''
    try {
      const { data } = await api.get('/api/shop/pet', { headers: { 'x-account-id': accountId } })
      if (!isCurrentRequest('pet', requestId, accountId))
        return
      if (data.ok) {
        petGoods.value = data.data || []
        loaded.pet = true
        if (Object.prototype.hasOwnProperty.call(data, 'userGold'))
          userGold.value = Number(data.userGold) || 0
        if (Object.prototype.hasOwnProperty.call(data, 'userGoldBean'))
          userGoldBean.value = Number(data.userGoldBean) || 0
      }
      else {
        mallGoods.value = []
        petError.value = data.error || '获取宠物商品失败'
      }
    }
    catch (e: any) {
      if (isCurrentRequest('pet', requestId, accountId))
        petError.value = e.message || '网络错误'
    }
    finally {
      if (isCurrentRequest('pet', requestId, accountId))
        petLoading.value = false
    }
  }

  async function fetchDecorationGoods(force = false) {
    const accountId = getAccountId()
    if (!accountId)
      return
    if (!force && (loaded.decoration || decorationLoading.value))
      return
    const requestId = ++requestIds.decoration
    requestScopes.decoration = captureAccountRequest(accountId)
    decorationLoading.value = true
    decorationError.value = ''
    try {
      const { data } = await api.get('/api/shop/decoration', { headers: { 'x-account-id': accountId } })
      if (!isCurrentRequest('decoration', requestId, accountId))
        return
      if (data.ok) {
        decorationGoods.value = data.data || []
        loaded.decoration = true
        if (Object.prototype.hasOwnProperty.call(data, 'userGoldBean'))
          userGoldBean.value = Number(data.userGoldBean) || 0
      }
      else {
        decorationError.value = data.error || '获取装扮商品失败'
      }
    }
    catch (e: any) {
      if (isCurrentRequest('decoration', requestId, accountId))
        decorationError.value = e.message || '网络错误'
    }
    finally {
      if (isCurrentRequest('decoration', requestId, accountId))
        decorationLoading.value = false
    }
  }

  async function fetchMallGoods(force = false) {
    const accountId = getAccountId()
    if (!accountId)
      return
    if (!force && (loaded.mall || mallLoading.value))
      return
    const requestId = ++requestIds.mall
    requestScopes.mall = captureAccountRequest(accountId)
    mallLoading.value = true
    mallError.value = ''
    try {
      const { data } = await api.get('/api/shop/mall', { headers: { 'x-account-id': accountId } })
      if (!isCurrentRequest('mall', requestId, accountId))
        return
      if (data.ok) {
        mallGoods.value = data.data || []
        loaded.mall = true
        if (Object.prototype.hasOwnProperty.call(data, 'userTicket'))
          userTicket.value = Number(data.userTicket) || 0
      }
      else {
        mallGoods.value = []
        mallError.value = data.error || '获取道具商城失败'
      }
    }
    catch (e: any) {
      if (isCurrentRequest('mall', requestId, accountId)) {
        mallGoods.value = []
        mallError.value = e.message || '网络错误'
      }
    }
    finally {
      if (isCurrentRequest('mall', requestId, accountId))
        mallLoading.value = false
    }
  }

  async function fetchSvipGoods(force = false) {
    const accountId = getAccountId()
    if (!accountId || (!force && (loaded.svip || svipLoading.value))) return
    const requestId = ++requestIds.svip
    requestScopes.svip = captureAccountRequest(accountId)
    svipLoading.value = true
    svipError.value = ''
    try {
      const { data } = await api.get('/api/shop/svip', { headers: { 'x-account-id': accountId } })
      if (!isCurrentRequest('svip', requestId, accountId)) return
      if (data.ok) {
        svipGoods.value = data.data || []
        loaded.svip = true
      } else {
        svipGoods.value = []
        svipError.value = data.error || '获取 SVIP 商城失败'
      }
    } catch (e: any) {
      if (isCurrentRequest('svip', requestId, accountId)) svipError.value = e.message || '网络错误'
    } finally {
      if (isCurrentRequest('svip', requestId, accountId)) svipLoading.value = false
    }
  }

  async function fetchLimitedGoods(force = false) {
    const accountId = getAccountId()
    if (!accountId)
      return
    if (!force && (loaded.limited || limitedLoading.value))
      return
    const requestId = ++requestIds.limited
    requestScopes.limited = captureAccountRequest(accountId)
    limitedLoading.value = true
    limitedError.value = ''
    try {
      const { data } = await api.get('/api/shop/limited', { headers: { 'x-account-id': accountId } })
      if (!isCurrentRequest('limited', requestId, accountId))
        return
      if (data.ok && Array.isArray(data.data)) {
        limitedGoods.value = data.data
        loaded.limited = true
      }
      else {
        limitedError.value = data.error || '获取限时商城失败'
      }
    }
    catch (e: any) {
      if (isCurrentRequest('limited', requestId, accountId))
        limitedError.value = e?.response?.data?.error || e.message || '网络错误'
    }
    finally {
      if (isCurrentRequest('limited', requestId, accountId))
        limitedLoading.value = false
    }
  }

  async function buyGoods(goodsId: string | number, num: number, price: number) {
    const accountId = getAccountId()
    if (!accountId)
      return { ok: false, error: '请先选择账号' }
    const { data } = await api.post('/api/shop/buy', { goodsId, num, price }, { headers: { 'x-account-id': accountId } })
    return data
  }

  async function buyMallGoods(goodsId: string | number, count: number, expectedPrice?: any, slotType = 0) {
    const accountId = getAccountId()
    if (!accountId)
      return { ok: false, error: '请先选择账号' }
    const { data } = await api.post('/api/shop/mall/buy', { goodsId, count, expectedPrice, slotType }, { headers: { 'x-account-id': accountId } })
    return data
  }

  return {
    goods,
    petGoods,
    decorationGoods,
    mallGoods,
    svipGoods,
    limitedGoods,
    loading,
    petLoading,
    decorationLoading,
    mallLoading,
    svipLoading,
    limitedLoading,
    error,
    petError,
    decorationError,
    mallError,
    svipError,
    limitedError,
    userGold,
    userGoldBean,
    userTicket,
    userDiamond,
    currencyLoaded,
    diamondLoaded,
    clearShopData,
    fetchShopGoods,
    fetchPetGoods,
    fetchDecorationGoods,
    fetchMallGoods,
    fetchSvipGoods,
    fetchLimitedGoods,
    fetchBalances,
    fetchDiamondBalance,
    buyGoods,
    buyMallGoods,
  }
})
