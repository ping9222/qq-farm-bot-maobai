import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { captureAccountRequest, isAccountRequestCurrent } from './account-selection'

export interface Land {
  id: number
  plantName?: string
  phaseName?: string
  seedImage?: string
  status: string
  matureInSec: number
  matureAtMs?: number
  needWater?: boolean
  needWeed?: boolean
  needBug?: boolean
  mutantConfigIds?: number[]
  phaseMutants?: Array<{
    configId: number
    mutantTime: number
    weatherId: number
    phase: number
    phaseName: string
    etaSec: number
    pending: boolean
  }>
  mutantEffects?: Array<Record<string, any>>
  mutants?: Array<Record<string, any>>
  [key: string]: any
}

export const useFarmStore = defineStore('farm', () => {
  const lands = ref<Land[]>([])
  const seeds = ref<any[]>([])
  const summary = ref<any>({})
  const loading = ref(false)
  let landsRequestId = 0
  let seedsRequestId = 0

  function clear() {
    landsRequestId++
    seedsRequestId++
    lands.value = []
    seeds.value = []
    summary.value = {}
    loading.value = false
  }

  async function fetchLands(accountId: string) {
    if (!accountId)
      return
    const requestId = ++landsRequestId
    const requestScope = captureAccountRequest(accountId)
    loading.value = true
    try {
      const { data } = await api.get('/api/lands', {
        headers: { 'x-account-id': accountId },
      })
      if (requestId === landsRequestId && isAccountRequestCurrent(requestScope) && data && data.ok) {
        lands.value = data.data.lands || []
        summary.value = data.data.summary || {}
      }
    }
    finally {
      if (requestId === landsRequestId)
        loading.value = false
    }
  }

  async function fetchSeeds(accountId: string) {
    if (!accountId)
      return
    const requestId = ++seedsRequestId
    const requestScope = captureAccountRequest(accountId)
    const { data } = await api.get('/api/seeds', {
      headers: { 'x-account-id': accountId },
    })
    if (requestId === seedsRequestId && isAccountRequestCurrent(requestScope) && data && data.ok)
      seeds.value = data.data || []
  }

  async function operate(accountId: string, opType: string) {
    if (!accountId)
      return
    const requestScope = captureAccountRequest(accountId)
    await api.post('/api/farm/operate', { opType }, {
      headers: { 'x-account-id': accountId },
    })
    if (isAccountRequestCurrent(requestScope))
      await fetchLands(accountId)
  }

  return { lands, summary, seeds, loading, clear, fetchLands, fetchSeeds, operate }
})
