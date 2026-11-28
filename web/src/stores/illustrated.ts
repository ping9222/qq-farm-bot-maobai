import { ref } from 'vue'
import { defineStore } from 'pinia'
import api from '@/api'
import { captureAccountRequest, isAccountRequestCurrent } from './account-selection'

export const useIllustratedStore = defineStore('illustrated', () => {
  const items = ref<any[]>([])
  const tabItems = ref<{ crop: any[], mutant: any[] }>({ crop: [], mutant: [] })
  const summary = ref({ total: 0, unlocked: 0, locked: 0, canBuy: 0, illustratedExp: 0, illustratedLevel: 0, nextLevelExp: 0 })
  const tabSummary = ref<any>({ crop: {}, mutant: {} })
  const bookPanels = ref<any>({ crop: {}, mutant: {} })
  const userLevel = ref(0)
  const levelLists = ref<any>({})
  const mutationCatalog = ref<any | null>(null)
  const mutationCatalogLoading = ref(false)
  const mutationCatalogError = ref('')
  const collectionsSnapshot = ref<any | null>(null)
  const collectionsLoading = ref(false)
  const collectionsError = ref('')
  const collectionOperating = ref(false)
  const collectionOperationError = ref('')
  const collectionOperationUnconfirmed = ref(false)
  const loading = ref(false)
  const error = ref('')
  const buying = ref(false)
  let listRequestId = 0
  let mutationCatalogRequestId = 0
  let collectionsRequestId = 0
  let collectionOperationRequestId = 0

  async function fetchMutationCatalog() {
    const requestId = ++mutationCatalogRequestId
    mutationCatalogLoading.value = true
    mutationCatalogError.value = ''
    try {
      const { data } = await api.get('/api/collections/catalog')
      if (requestId !== mutationCatalogRequestId)
        return
      if (data.ok && data.data) {
        mutationCatalog.value = data.data
      }
      else {
        mutationCatalog.value = null
        mutationCatalogError.value = data.error || '获取变异宝典失败'
      }
    }
    catch (e: any) {
      if (requestId === mutationCatalogRequestId) {
        mutationCatalog.value = null
        mutationCatalogError.value = e.message || '网络错误'
      }
    }
    finally {
      if (requestId === mutationCatalogRequestId)
        mutationCatalogLoading.value = false
    }
  }

  async function fetchCollectionsSnapshot(accountId: string) {
    if (!accountId)
      return
    const requestId = ++collectionsRequestId
    const requestScope = captureAccountRequest(accountId)
    collectionsLoading.value = true
    collectionsError.value = ''
    try {
      const { data } = await api.get('/api/collections', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== collectionsRequestId || !isAccountRequestCurrent(requestScope))
        return
      if (data.ok && data.data) {
        collectionsSnapshot.value = data.data
      }
      else {
        collectionsSnapshot.value = null
        collectionsError.value = data.error || '获取藏品数据失败'
      }
    }
    catch (e: any) {
      if (requestId === collectionsRequestId && isAccountRequestCurrent(requestScope)) {
        collectionsSnapshot.value = null
        collectionsError.value = e.response?.data?.error || e.message || '网络错误'
      }
    }
    finally {
      if (requestId === collectionsRequestId)
        collectionsLoading.value = false
    }
  }

  function clearCollectionsSnapshot() {
    collectionsRequestId++
    collectionOperationRequestId++
    collectionsSnapshot.value = null
    collectionsLoading.value = false
    collectionsError.value = ''
    collectionOperating.value = false
    collectionOperationError.value = ''
    collectionOperationUnconfirmed.value = false
  }

  async function operateCollections(accountId: string, action: 'upgrade' | 'claim' | 'display', input: Record<string, any>) {
    if (!accountId || collectionOperating.value)
      return null
    const requestId = ++collectionOperationRequestId
    const requestScope = captureAccountRequest(accountId)
    collectionOperating.value = true
    collectionOperationError.value = ''
    collectionOperationUnconfirmed.value = false
    try {
      const { data } = await api.post('/api/collections/operate', { action, input }, {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== collectionOperationRequestId || !isAccountRequestCurrent(requestScope))
        return null
      if (!data.ok || !data.data) {
        collectionOperationError.value = data.error || '藏品操作失败'
        collectionOperationUnconfirmed.value = data.code === 'COLLECTION_RESULT_UNKNOWN'
        return null
      }
      if (data.data.snapshot)
        collectionsSnapshot.value = data.data.snapshot
      return data.data
    }
    catch (e: any) {
      if (requestId === collectionOperationRequestId && isAccountRequestCurrent(requestScope)) {
        collectionOperationError.value = e.response?.data?.error || e.message || '藏品操作失败'
        collectionOperationUnconfirmed.value = e.response?.data?.code === 'COLLECTION_RESULT_UNKNOWN' || !e.response
      }
      return null
    }
    finally {
      if (requestId === collectionOperationRequestId && isAccountRequestCurrent(requestScope))
        collectionOperating.value = false
    }
  }

  async function fetchIllustratedList(accountId: string, refresh = false) {
    if (!accountId) return
    const requestId = ++listRequestId
    const requestScope = captureAccountRequest(accountId)
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.get('/api/illustrated', {
        params: { refresh },
        headers: { 'x-account-id': accountId },
      })
      if (requestId === listRequestId && isAccountRequestCurrent(requestScope) && data.ok && data.data) {
        items.value = data.data?.items || []
        tabItems.value = data.data?.tabItems || { crop: [], mutant: [] }
        summary.value = data.data?.summary || { total: 0, unlocked: 0, locked: 0, canBuy: 0, illustratedExp: 0, illustratedLevel: 0, nextLevelExp: 0 }
        tabSummary.value = data.data?.tabSummary || { crop: {}, mutant: {} }
        bookPanels.value = data.data?.bookPanels || { crop: {}, mutant: {} }
        userLevel.value = data.data?.userLevel || 0
        levelLists.value = data.data?.levelLists || {}
      } else if (requestId === listRequestId && isAccountRequestCurrent(requestScope)) {
        // 获取失败时清除旧数据，避免显示上一账号的缓存
        items.value = []
        tabItems.value = { crop: [], mutant: [] }
        summary.value = { total: 0, unlocked: 0, locked: 0, canBuy: 0, illustratedExp: 0, illustratedLevel: 0, nextLevelExp: 0 }
        tabSummary.value = { crop: {}, mutant: {} }
        bookPanels.value = { crop: {}, mutant: {} }
        userLevel.value = 0
        levelLists.value = {}
        error.value = data.error || '获取图鉴列表失败'
      }
    } catch (e: any) {
      if (requestId === listRequestId && isAccountRequestCurrent(requestScope)) {
        items.value = []
        tabItems.value = { crop: [], mutant: [] }
        summary.value = { total: 0, unlocked: 0, locked: 0, canBuy: 0, illustratedExp: 0, illustratedLevel: 0, nextLevelExp: 0 }
        tabSummary.value = { crop: {}, mutant: {} }
        bookPanels.value = { crop: {}, mutant: {} }
        userLevel.value = 0
        levelLists.value = {}
        error.value = e.message || '网络错误'
      }
    } finally {
      if (requestId === listRequestId)
        loading.value = false
    }
  }

  async function buySeed(accountId: string, goodsId: number, price: number) {
    if (!accountId || !goodsId) return false
    buying.value = true
    try {
      const { data } = await api.post('/api/illustrated/buy', { goodsId, price }, {
        headers: { 'x-account-id': accountId },
      })
      return data.ok ? true : (error.value = data.error || '购买失败', false)
    } catch (e: any) {
      error.value = e.message || '网络错误'
      return false
    } finally {
      buying.value = false
    }
  }

  async function claimRewards(accountId: string) {
    if (!accountId) return false
    try {
      const { data } = await api.post('/api/illustrated/claim-rewards', {}, {
        headers: { 'x-account-id': accountId },
      })
      if (data.ok) return data.data
      error.value = data.error || '领取失败'
      return null
    } catch (e: any) {
      error.value = e.message || '网络错误'
      return null
    }
  }

  async function buyAllSeeds(accountId: string) {
    if (!accountId) return null
    buying.value = true
    try {
      const { data } = await api.post('/api/illustrated/buy-all', {}, {
        headers: { 'x-account-id': accountId },
      })
      return data.ok ? data.data : (error.value = data.error || '一键购买失败', null)
    } catch (e: any) {
      error.value = e.message || '网络错误'
      return null
    } finally {
      buying.value = false
    }
  }

  function filterByStatus(status: string) {
    if (status === 'all') return items.value
    if (status === 'unlocked') return items.value.filter((i: any) => i.unlocked)
    if (status === 'locked') return items.value.filter((i: any) => !i.unlocked)
    return items.value
  }

  function clearItems() {
    listRequestId++
    clearCollectionsSnapshot()
    loading.value = false
    items.value = []
    tabItems.value = { crop: [], mutant: [] }
    summary.value = { total: 0, unlocked: 0, locked: 0, canBuy: 0, illustratedExp: 0, illustratedLevel: 0, nextLevelExp: 0 }
    tabSummary.value = { crop: {}, mutant: {} }
    bookPanels.value = { crop: {}, mutant: {} }
    error.value = ''
  }

  return {
    items, tabItems, summary, tabSummary, bookPanels, userLevel, levelLists, loading, error, buying,
    mutationCatalog, mutationCatalogLoading, mutationCatalogError,
    collectionsSnapshot, collectionsLoading, collectionsError,
    collectionOperating, collectionOperationError, collectionOperationUnconfirmed,
    fetchIllustratedList, fetchMutationCatalog, fetchCollectionsSnapshot, clearCollectionsSnapshot,
    operateCollections,
    buySeed, buyAllSeeds, claimRewards, filterByStatus, clearItems,
  }
})
