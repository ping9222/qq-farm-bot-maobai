import { useStorage } from '@vueuse/core'
import axios from 'axios'

const tokenRef = useStorage('admin_token', '')
const accountIdRef = useStorage('current_account_id', '')

export function normalizeApiErrorMessage(raw: unknown): string {
  const text = String(raw || '').trim()
  if (!text)
    return ''
  const codeMatch = text.match(/\bcode=\d+\b\s*(.*)$/)
  if (codeMatch?.[1] && codeMatch.index !== undefined && text.slice(0, codeMatch.index).includes('.'))
    return codeMatch[1].trim()
  return text
}

export function getApiErrorMessage(error: unknown, fallback = '请求失败'): string {
  const candidate = error as any
  const data = candidate?.response?.data
    || (candidate && typeof candidate === 'object' ? candidate : null)
  const raw = data?.errorMessage
    || data?.error
    || data?.message
    || candidate?.message
    || (typeof error === 'string' ? error : '')
  return normalizeApiErrorMessage(raw) || fallback
}

const api = axios.create({
  baseURL: '/',
  timeout: 10000,
})

api.interceptors.request.use((config) => {
  const token = tokenRef.value
  if (token) {
    config.headers['x-admin-token'] = token
  }
  const accountId = accountIdRef.value
  if (accountId && !config.headers['x-account-id']) {
    config.headers['x-account-id'] = accountId
  }
  return config
}, (error) => {
  return Promise.reject(error)
})

api.interceptors.response.use((response) => response, (error) => {
  if (error.response?.status === 401 && !window.location.pathname.includes('/login')) {
    tokenRef.value = ''
    window.location.href = '/login'
  }
  return Promise.reject(error)
})

export default api
