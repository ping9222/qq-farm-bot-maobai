import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { captureAccountRequest, getSelectedAccountId, isAccountRequestCurrent } from './account-selection'

export interface PlantBlacklistItem {
  seedId: number
  name: string
}

export const usePlantBlacklistStore = defineStore('plant-blacklist', () => {
  const blacklist = ref<number[]>([])
  const loading = ref(false)
  let requestId = 0

  function clear() {
    requestId++
    blacklist.value = []
    loading.value = false
  }

  async function fetchBlacklist() {
    const accountId = getSelectedAccountId()
    if (!accountId)
      return
    const currentRequest = ++requestId
    const scope = captureAccountRequest(accountId)
    loading.value = true
    try {
      const res = await api.get('/api/plant-blacklist', {
        headers: { 'x-account-id': accountId },
      })
      if (currentRequest === requestId && isAccountRequestCurrent(scope) && res.data.ok) {
        blacklist.value = res.data.data || []
      }
    }
    catch { /* ignore */ }
    finally {
      if (currentRequest === requestId)
        loading.value = false
    }
  }

  async function addToBlacklist(seedId: number) {
    const accountId = getSelectedAccountId()
    if (!accountId)
      return
    const scope = captureAccountRequest(accountId)
    const res = await api.post('/api/plant-blacklist', { seedId }, {
      headers: { 'x-account-id': accountId },
    })
    if (isAccountRequestCurrent(scope) && res.data.ok) {
      blacklist.value = res.data.data || []
    }
  }

  async function removeFromBlacklist(seedId: number) {
    const accountId = getSelectedAccountId()
    if (!accountId)
      return
    const scope = captureAccountRequest(accountId)
    const res = await api.delete(`/api/plant-blacklist/${seedId}`, {
      headers: { 'x-account-id': accountId },
    })
    if (isAccountRequestCurrent(scope) && res.data.ok) {
      blacklist.value = res.data.data || []
    }
  }

  async function toggleBlacklist(seedId: number) {
    if (blacklist.value.includes(seedId)) {
      await removeFromBlacklist(seedId)
    }
    else {
      await addToBlacklist(seedId)
    }
  }

  function isBlacklisted(seedId: number) {
    return blacklist.value.includes(seedId)
  }

  async function addAllToBlacklist(seedIds: number[]) {
    const accountId = getSelectedAccountId()
    if (!accountId)
      return
    const scope = captureAccountRequest(accountId)
    const res = await api.post('/api/plant-blacklist/batch', { seedIds }, {
      headers: { 'x-account-id': accountId },
    })
    if (isAccountRequestCurrent(scope) && res.data.ok) {
      blacklist.value = res.data.data || []
    }
  }

  async function removeAllFromBlacklist(seedIds: number[]) {
    const accountId = getSelectedAccountId()
    if (!accountId)
      return
    const scope = captureAccountRequest(accountId)
    const res = await api.post('/api/plant-blacklist/batch-remove', { seedIds }, {
      headers: { 'x-account-id': accountId },
    })
    if (isAccountRequestCurrent(scope) && res.data.ok) {
      blacklist.value = res.data.data || []
    }
  }

  async function clearBlacklist() {
    const accountId = getSelectedAccountId()
    if (!accountId)
      return
    const scope = captureAccountRequest(accountId)
    const res = await api.delete('/api/plant-blacklist', {
      headers: { 'x-account-id': accountId },
    })
    if (isAccountRequestCurrent(scope) && res.data.ok) {
      blacklist.value = []
    }
  }

  return {
    blacklist,
    loading,
    clear,
    fetchBlacklist,
    addToBlacklist,
    removeFromBlacklist,
    toggleBlacklist,
    isBlacklisted,
    addAllToBlacklist,
    removeAllFromBlacklist,
    clearBlacklist,
  }
})
