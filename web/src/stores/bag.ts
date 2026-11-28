import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api from '@/api'
import { captureAccountRequest, isAccountRequestCurrent } from './account-selection'

export const useBagStore = defineStore('bag', () => {
  const allItems = ref<any[]>([])
  const originalItems = ref<any[]>([])
  const loading = ref(false)
  let bagRequestId = 0

  function clearBag() {
    bagRequestId++
    allItems.value = []
    originalItems.value = []
    loading.value = false
  }

  const items = computed(() => {
    const hiddenIds = new Set([1, 1001, 1002, 1101, 1011, 1012, 3001, 3002])
    return allItems.value.filter((it: any) => !hiddenIds.has(Number(it.id || 0)))
  })

  const dashboardItems = computed(() => {
    const targetIds = new Set([1011, 1012, 3001, 3002])
    return allItems.value.filter((it: any) => targetIds.has(Number(it.id || 0)))
  })

  async function fetchBag(accountId: string) {
    if (!accountId)
      return
    const requestId = ++bagRequestId
    const requestScope = captureAccountRequest(accountId)
    loading.value = true
    try {
      const res = await api.get('/api/bag', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId !== bagRequestId || !isAccountRequestCurrent(requestScope))
        return
      if (res.data.ok && res.data.data) {
        allItems.value = Array.isArray(res.data.data.items) ? res.data.data.items : []
        originalItems.value = Array.isArray(res.data.data.originalItems) ? res.data.data.originalItems : []
      }
      else if (res.data && res.data.ok === false && res.data.error) {
        allItems.value = []
        originalItems.value = []
      }
    }
    catch (e) {
      if (requestId === bagRequestId && isAccountRequestCurrent(requestScope)) {
        allItems.value = []
        originalItems.value = []
      }
      console.error(e)
    }
    finally {
      if (requestId === bagRequestId)
        loading.value = false
    }
  }

  async function useItem(accountId: string, itemId: number, count = 1) {
    const res = await api.post('/api/bag/use', { itemId, count }, {
      headers: { 'x-account-id': accountId },
    })
    return res.data
  }

  async function sellItems(accountId: string, items: Array<{ id: number, count: number, uid?: number }>) {
    const res = await api.post('/api/bag/sell', { items }, {
      headers: { 'x-account-id': accountId },
    })
    return res.data
  }

  async function lockItems(accountId: string, uids: number[]) {
    const res = await api.post('/api/bag/lock', { uids }, {
      headers: { 'x-account-id': accountId },
    })
    return res.data
  }

  async function unlockItems(accountId: string, uids: number[]) {
    const res = await api.post('/api/bag/unlock', { uids }, {
      headers: { 'x-account-id': accountId },
    })
    return res.data
  }

  return { items, allItems, originalItems, dashboardItems, loading, fetchBag, clearBag, useItem, sellItems, lockItems, unlockItems }
})
