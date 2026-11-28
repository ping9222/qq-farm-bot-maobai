<script setup lang="ts">
// @ts-nocheck
import type { Card, UserCard } from '@/stores/user'
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import NapcatConfigPanel from '@/components/NapcatConfigPanel.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

const userStore = useUserStore()
const toast = useToastStore()

const storedAdminTab = localStorage.getItem('admin-active-tab')
const activeTab = ref<'feature' | 'system' | 'card' | 'user' | 'agent' | 'log' | 'napcat'>(
  storedAdminTab === 'feature' || storedAdminTab === 'system' || storedAdminTab === 'card' || storedAdminTab === 'user' || storedAdminTab === 'agent' || storedAdminTab === 'log' || storedAdminTab === 'napcat'
    ? storedAdminTab
    : 'feature',
)

watch(activeTab, (newTab) => {
  localStorage.setItem('admin-active-tab', newTab)
})

const tabs = [
  { key: 'feature', label: '功能开关', icon: 'i-carbon-toggle-on', desc: '管理限时活动功能' },
  { key: 'system', label: '系统配置', icon: 'i-carbon-settings', desc: '管理客户端连接配置' },
  { key: 'card', label: '创建卡密', icon: 'i-carbon-ticket', desc: '管理卡密创建与分发' },
  { key: 'user', label: '普通用户', icon: 'i-carbon-user-admin', desc: '管理用户账号与权限' },
  { key: 'agent', label: '管理代理', icon: 'i-carbon-collaborate', desc: '管理代理账号与额度' },
  { key: 'log', label: '登录日志', icon: 'i-carbon-document', desc: '查看系统登录记录' },
  { key: 'napcat', label: 'QQ 扫码', icon: 'i-carbon-qr-code', desc: '配置 NapCat 网关与扫码服务' },
] as const

const visibleTabs = computed(() => tabs)

const featureFlags = ref({ qingniangEnabled: false })
const featureFlagsLoading = ref(false)

async function loadFeatureFlags() {
  featureFlagsLoading.value = true
  try {
    const { data } = await api.get('/api/admin/feature-flags')
    if (data?.ok && data.data)
      featureFlags.value = { ...featureFlags.value, ...data.data }
  }
  catch (error: any) {
    toast.error(error?.response?.data?.error || error?.message || '获取功能开关失败')
  }
  finally {
    featureFlagsLoading.value = false
  }
}

async function toggleQingniangFeature(enabled: boolean | undefined) {
  if (enabled === undefined || featureFlagsLoading.value)
    return
  const previous = featureFlags.value.qingniangEnabled
  featureFlags.value.qingniangEnabled = enabled
  featureFlagsLoading.value = true
  try {
    const { data } = await api.post('/api/admin/feature-flags', { qingniangEnabled: enabled })
    if (!data?.ok)
      throw new Error(data?.error || '保存失败')
    featureFlags.value = { ...featureFlags.value, ...data.data }
    toast.success(enabled ? '青酿换万金已开启' : '青酿换万金已关闭并隐藏')
  }
  catch (error: any) {
    featureFlags.value.qingniangEnabled = previous
    toast.error(error?.response?.data?.error || error?.message || '保存功能开关失败')
  }
  finally {
    featureFlagsLoading.value = false
  }
}

const modalVisible = ref(false)
const modalConfig = ref({
  title: '',
  message: '',
  type: 'primary' as 'primary' | 'danger',
  isAlert: true,
})

function showAlert(message: string, type: 'primary' | 'danger' = 'primary') {
  modalConfig.value = {
    title: type === 'danger' ? '错误' : '提示',
    message,
    type,
    isAlert: true,
  }
  modalVisible.value = true
}

// ========== 卡密管理 ==========
const cards = ref<Card[]>([])
const cardsLoading = ref(false)
const showCreateModal = ref(false)
const cardPrices = ref<{ days: number, price: number, label?: string }[]>([])

const quotaPrice = ref(2)

async function fetchCardPrices() {
  try {
    const r = await api.get('/api/admin/card-prices', { params: { _: Date.now() } })
    if (r.data.ok) { cardPrices.value = r.data.prices || []; quotaPrice.value = r.data.quotaPrice || 2 }
  } catch {}
}

watch(showCreateModal, (v) => { if (v) fetchCardPrices() })

const newCard = ref({
  description: '',
  days: 1,
  count: 1,
  type: 'time' as 'time' | 'quota',
})

const selectedCards = ref<Set<string>>(new Set())
const selectAll = ref(false)

const searchQuery = ref('')
const filterStatus = ref<'all' | 'used' | 'unused' | 'enabled' | 'disabled'>('all')
const cardTypeFilter = ref<'all' | 'time' | 'quota' | 'create_quota'>('all')

// 卡密领取功能
const cardClaimEnabled = ref(false)
const cardClaimLoading = ref(false)

const unusedTimeCardsCount = computed(() => {
  return cards.value.filter(c => c.type === 'time' && !c.usedBy && c.enabled).length
})

const filteredCards = computed(() => {
  let result = cards.value

  if (searchQuery.value) {
    const query = searchQuery.value.toLowerCase()
    result = result.filter(card =>
      card.code.toLowerCase().includes(query)
      || card.description.toLowerCase().includes(query)
      || (card.usedBy && card.usedBy.toLowerCase().includes(query)),
    )
  }

  switch (filterStatus.value) {
    case 'used':
      result = result.filter(card => card.usedBy)
      break
    case 'unused':
      result = result.filter(card => !card.usedBy)
      break
    case 'enabled':
      result = result.filter(card => card.enabled)
      break
    case 'disabled':
      result = result.filter(card => !card.enabled)
      break
  }

  if (cardTypeFilter.value !== 'all') {
    result = result.filter(card => card.type === cardTypeFilter.value)
  }

  return result
})

async function fetchCards() {
  cardsLoading.value = true
  try {
    const result = await userStore.getAllCards()
    if (result.ok) {
      cards.value = result.data
    }
    else {
      toast.error(result.error || '获取卡密列表失败')
    }
  }
  catch (e: any) {
    toast.error(e.message || '获取卡密列表失败')
  }
  finally {
    cardsLoading.value = false
  }
}

async function fetchCardClaimStatus() {
  cardClaimLoading.value = true
  try {
    const res = await api.get('/api/card-claim/status')
    if (res.data.ok) {
      cardClaimEnabled.value = res.data.enabled
    }
  }
  catch (e: any) {
    console.error('获取卡密领取状态失败:', e)
  }
  finally {
    cardClaimLoading.value = false
  }
}

async function toggleCardClaimStatus(enabled: boolean | undefined) {
  if (enabled === undefined) return
  cardClaimLoading.value = true
  try {
    const res = await api.post('/api/admin/card-claim/status', { enabled })
    if (res.data.ok) {
      cardClaimEnabled.value = res.data.enabled
      toast.success(enabled ? '卡密领取功能已开启' : '卡密领取功能已关闭')
    }
  }
  catch (e: any) {
    toast.error(e.message || '操作失败')
    cardClaimEnabled.value = !enabled
  }
  finally {
    cardClaimLoading.value = false
  }
}

async function createCard() {
  if (!newCard.value.description) {
    toast.warning('请输入卡密描述')
    return
  }

  const count = Math.min(Math.max(Number.parseInt(String(newCard.value.count), 10) || 1, 1), 100)

  try {
    const result = await userStore.createCard(
      newCard.value.description,
      newCard.value.days,
      count > 1 ? count : undefined,
      newCard.value.type,
    )
    if (result.ok) {
      // 下载必须在 await 之前，否则浏览器会拦截非用户手势触发的下载
      const savedDesc = newCard.value.description
      const cards = result.batch ? result.data : [result.data]
      const text = cards.map((c: any) => `${c.code}\t${c.description}`).join('\n')
      const blob = new Blob([text], { type: 'text/plain' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${cards[0]?.code || savedDesc}_${Date.now()}.txt`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
      toast.success(result.batch ? `成功创建 ${result.count} 个卡密` : '卡密创建成功')
      showCreateModal.value = false
      newCard.value = { description: '', days: 1, count: 1, type: 'time' }
      await fetchCards()
    }
    else {
      toast.error(result.error || '创建卡密失败')
    }
  }
  catch (e: any) {
    toast.error(e.message || '创建卡密失败')
  }
}

async function toggleCardStatus(card: Card) {
  try {
    const result = await userStore.updateCard(card.code, { enabled: !card.enabled })
    if (result.ok) {
      toast.success(card.enabled ? '卡密已禁用' : '卡密已启用')
      await fetchCards()
    }
    else {
      toast.error(result.error || '操作失败')
    }
  }
  catch (e: any) {
    toast.error(e.message || '操作失败')
  }
}

async function deleteCard(card: Card) {
  if (!confirm(`确定要删除卡密 ${card.code} 吗？`))
    return

  try {
    const result = await userStore.deleteCard(card.code)
    if (result.ok) {
      toast.success('卡密删除成功')
      await fetchCards()
    }
    else {
      toast.error(result.error || '删除卡密失败')
    }
  }
  catch (e: any) {
    toast.error(e.message || '删除卡密失败')
  }
}

async function deleteSelectedCards() {
  const selectedCodes = Array.from(selectedCards.value)
  if (selectedCodes.length === 0) {
    toast.warning('请先选择要删除的卡密')
    return
  }

  if (!confirm(`确定要删除选中的 ${selectedCodes.length} 个卡密吗？此操作不可恢复！`))
    return

  try {
    const result = await userStore.deleteCardsBatch(selectedCodes)
    if (result.ok) {
      toast.success(`成功删除 ${result.deletedCount} 个卡密`)
      if (result.notFoundCount > 0) {
        toast.warning(`${result.notFoundCount} 个卡密未找到`)
      }
      selectedCards.value.clear()
      selectAll.value = false
      await fetchCards()
    }
    else {
      toast.error(result.error || '批量删除卡密失败')
    }
  }
  catch (e: any) {
    toast.error(e.message || '批量删除卡密失败')
  }
}

async function copyCode(code: string) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(code)
      toast.success('卡密已复制到剪贴板')
    }
    else {
      const textArea = document.createElement('textarea')
      textArea.value = code
      textArea.style.position = 'fixed'
      textArea.style.opacity = '0'
      document.body.appendChild(textArea)
      textArea.select()
      document.execCommand('copy')
      toast.success('卡密已复制到剪贴板')
      document.body.removeChild(textArea)
    }
  }
  catch (e) {
    toast.error('复制失败，请手动复制')
    console.error('复制失败:', e)
  }
}

async function copySelectedCards() {
  const codes = Array.from(selectedCards.value)
  if (codes.length === 0) return
  
  try {
    const text = codes.join('\n')
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text)
      toast.success(`已复制 ${codes.length} 个卡密到剪贴板`)
    }
    else {
      const textArea = document.createElement('textarea')
      textArea.value = text
      textArea.style.position = 'fixed'
      textArea.style.opacity = '0'
      document.body.appendChild(textArea)
      textArea.select()
      document.execCommand('copy')
      toast.success(`已复制 ${codes.length} 个卡密到剪贴板`)
      document.body.removeChild(textArea)
    }
  }
  catch (e) {
    toast.error('复制失败，请手动复制')
    console.error('复制失败:', e)
  }
}

function formatDate(timestamp: number | null) {
  if (!timestamp)
    return '-'
  return new Date(timestamp).toLocaleString('zh-CN')
}

function formatDateForFile(timestamp: number) {
  const date = new Date(timestamp)
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}_${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}`
}

function getCardTypeLabel(card: Card) {
  if (card.type === 'quota') return '额度卡'
  if (card.type === 'create_quota') return '创建额度卡'
  return '时间卡'
}

function getCardUnitLabel(card: Card) {
  if (card.type === 'quota') return '额度'
  if (card.type === 'create_quota') return '张'
  return '天'
}

function getCardValueLabel(card: Card) {
  if (card.type === 'quota') return `+${card.days}额度`
  if (card.type === 'create_quota') return `${card.days}张`
  if (card.days === -1) return '永久'
  return `${card.days}天`
}

function exportCardsToFile(cardsToExport: Card[], filename?: string) {
  if (!cardsToExport || cardsToExport.length === 0) {
    toast.warning('没有可导出的卡密')
    return
  }

  const content = cardsToExport.map(card =>
    `卡密: ${card.code}\n描述: ${card.description}\n时长: ${getCardTypeLabel(card)}\n状态: ${card.enabled ? '启用' : '禁用'}\n${card.usedBy ? `使用者: ${card.usedBy}\n使用时间: ${formatDate(card.usedAt)}` : '未使用'}\n创建时间: ${formatDate(card.createdAt)}\n${'='.repeat(40)}`,
  ).join('\n\n')

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  window.open(url, '_blank')
  setTimeout(() => URL.revokeObjectURL(url), 60000)

  toast.success(`已导出 ${cardsToExport.length} 个卡密到文件`)
}

function toggleSelectAll() {
  if (selectAll.value) {
    filteredCards.value.forEach(card => selectedCards.value.add(card.code))
  }
  else {
    filteredCards.value.forEach(card => selectedCards.value.delete(card.code))
  }
}

function toggleSelectCard(code: string) {
  if (selectedCards.value.has(code)) {
    selectedCards.value.delete(code)
    selectAll.value = false
  }
  else {
    selectedCards.value.add(code)
    if (filteredCards.value.every(card => selectedCards.value.has(card.code))) {
      selectAll.value = true
    }
  }
}

// ========== 用户管理 ==========
interface UserInfo {
  username: string
  role: string
  card: UserCard | null
  accountLimit: number
}

interface EditForm {
  newUsername: string
  password: string
  accountLimit: number
  cardCreateLimit: number
  expiresAt: string
  isPermanent: boolean
}

const users = ref<UserInfo[]>([])
const usersLoading = ref(false)
const agentUsers = computed(() => users.value.filter(u => u.role === 'agent'))
const normalUsers = computed(() => users.value.filter(u => u.role !== 'agent'))
const showEditModal = ref(false)
const showPermissionModal = ref(false)
const permissionUser = ref<UserInfo | null>(null)
const permissionRole = ref('user')
const permissionSaving = ref(false)
const permissionAccountLimit = ref(2)
const permissionExpiresAt = ref('')
const permissionIsPermanent = ref(false)
const selectedUser = ref<UserInfo | null>(null)
const editForm = ref<EditForm>({
  newUsername: '',
  password: '',
  accountLimit: 2,
  expiresAt: '',
  isPermanent: false,
})
const editLoading = ref(false)

const currentUsername = computed(() => userStore.username)

async function fetchUsers() {
  usersLoading.value = true
  try {
    const result = await userStore.getAllUsers()
    if (result.ok) {
      users.value = result.data
    }
    else {
      toast.error(result.error || '获取用户列表失败')
    }
  }
  catch (e: any) {
    toast.error(e.message || '获取用户列表失败')
  }
  finally {
    usersLoading.value = false
  }
}

// ========== 代理充值弹窗 ==========
const showRechargeModal = ref(false)
const rechargeTarget = ref<UserInfo | null>(null)
const rechargeAmount = ref(0)

function openRechargeModal(user: UserInfo) {
  rechargeTarget.value = user
  rechargeAmount.value = 0
  showRechargeModal.value = true
}

async function handleRecharge() {
  if (!rechargeTarget.value) return
  if (!rechargeAmount.value || rechargeAmount.value <= 0) {
    toast.warning('请输入有效的充值数量')
    return
  }

  try {
    const currentLimit = (rechargeTarget.value as any).cardCreateLimit ?? 0
    const newLimit = currentLimit + rechargeAmount.value

    const res = await api.post(`/api/admin/users/${rechargeTarget.value.username}/edit`, {
      cardCreateLimit: newLimit,
    })

    if (res.data.ok) {
      toast.success(`已为 ${rechargeTarget.value.username} 充值 ${rechargeAmount.value} 金额（当前: ${currentLimit} → ${newLimit}）`)
      showRechargeModal.value = false
      await fetchUsers()
    }
    else {
      toast.error(res.data.error || '充值失败')
    }
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '充值失败')
  }
}

async function toggleUserStatus(user: UserInfo) {
  try {
    const updates: Partial<UserCard> = { enabled: !user.card?.enabled }
    const result = await userStore.updateUser(user.username, updates)
    if (result.ok) {
      toast.success(user.card?.enabled ? '用户已封禁' : '用户已解封')
      await fetchUsers()
    }
    else {
      toast.error(result.error || '操作失败')
    }
  }
  catch (e: any) {
    toast.error(e.message || '操作失败')
  }
}

async function deleteUser(user: UserInfo) {
  if (!confirm(`确定要删除用户 ${user.username} 吗？此操作不可恢复！`))
    return

  try {
    const result = await userStore.deleteUser(user.username)
    if (result.ok) {
      toast.success('用户删除成功')
      await fetchUsers()
    }
    else {
      toast.error(result.error || '删除用户失败')
    }
  }
  catch (e: any) {
    // 拦截器已显示具体错误，这里只兜底
    const backendMsg = e.response?.data?.error || e.response?.data?.message
    if (!backendMsg) {
      toast.error(e.message || '删除用户失败')
    }
  }
}

function openPermissionModal(user: UserInfo) {
  permissionUser.value = user
  permissionRole.value = user.role || 'user'
  permissionAccountLimit.value = 2
  permissionIsPermanent.value = user.card?.days === -1 || !user.card?.expiresAt
  permissionExpiresAt.value = user.card?.expiresAt ? formatDateTimeLocal(user.card.expiresAt) : ''
  showPermissionModal.value = true
}

watch(permissionRole, (role) => {
  if (role === 'agent') {
    permissionIsPermanent.value = true
  } else if (role === 'user' && permissionUser.value?.role !== 'user') {
    permissionIsPermanent.value = false
  }
})

async function savePermission() {
  if (!permissionUser.value) return
  permissionSaving.value = true
  try {
    const updates: Record<string, any> = { role: permissionRole.value }
    // 设置为代理时自动配置：账号数量上限 10、卡密永久有效
    // 代理余额（cardCreateLimit）必须由 admin 通过「充值」按钮显式给，这里不写
    if (permissionRole.value === 'agent') {
      updates.accountLimit = 10
      updates.isPermanent = true
      updates.expiresAt = null
    } else if (permissionRole.value === 'user') {
      updates.accountLimit = permissionAccountLimit.value
      if (permissionIsPermanent.value) {
        updates.isPermanent = true
        updates.expiresAt = null
      } else {
        updates.isPermanent = false
        updates.expiresAt = permissionExpiresAt.value ? new Date(permissionExpiresAt.value).getTime() : null
      }
    }
    const res = await api.post(`/api/admin/users/${permissionUser.value.username}/edit`, updates)
    if (res.data.ok) {
      toast.success('权限已更新')
      showPermissionModal.value = false
      await fetchUsers()
    } else {
      toast.error(res.data.error || '更新失败')
    }
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '更新失败')
  } finally {
    permissionSaving.value = false
  }
}

function openEditModal(user: UserInfo) {
  selectedUser.value = user
  editForm.value = {
    newUsername: user.username,
    password: '',
    accountLimit: user.accountLimit || 2,
    cardCreateLimit: (user as any).cardCreateLimit ?? 0,
    expiresAt: user.card?.expiresAt ? formatDateTimeLocal(user.card.expiresAt) : '',
    isPermanent: user.card?.days === -1,
  }
  showEditModal.value = true
}

function formatDateTimeLocal(timestamp: number): string {
  const date = new Date(timestamp)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${year}-${month}-${day}T${hours}:${minutes}`
}

async function handleEdit() {
  if (!selectedUser.value)
    return

  editLoading.value = true
  try {
    const expiresAtValue = editForm.value.isPermanent
      ? null
      : (editForm.value.expiresAt ? new Date(editForm.value.expiresAt).getTime() : null)

    const updateData: Record<string, any> = {
      accountLimit: editForm.value.accountLimit,
      cardCreateLimit: editForm.value.cardCreateLimit,
      expiresAt: expiresAtValue,
      isPermanent: editForm.value.isPermanent,
    }

    if (editForm.value.newUsername && editForm.value.newUsername !== selectedUser.value.username) {
      updateData.newUsername = editForm.value.newUsername
    }

    if (editForm.value.password) {
      updateData.password = editForm.value.password
    }

    const res = await api.post(`/api/admin/users/${selectedUser.value.username}/edit`, updateData)

    if (res.data.ok) {
      toast.success('用户信息已更新')
      showEditModal.value = false
      await fetchUsers()
    }
    else {
      toast.error(res.data.error || '更新失败')
    }
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '更新失败')
  }
  finally {
    editLoading.value = false
  }
}

function getDaysLabel(days: number) {
  if (days === -1) return '永久'
  if (days <= 0) return '已过期'
  return `${days}天`
}

function isExpired(card: UserCard | null) {
  if (!card?.expiresAt)
    return false
  return Date.now() > card.expiresAt
}

// ========== 登录日志 ==========
interface LoginLog {
  time: number
  event: 'login_success' | 'login_failed' | string
  username: string | null
  errorType: string | null
  ip: string | null
  userAgent: string | null
}

const loginLogs = ref<LoginLog[]>([])
const loginLogsLoading = ref(false)
const loginLogsTotal = ref(0)
const showClearLogsConfirm = ref(false)
const clearLogsLoading = ref(false)

async function fetchLoginLogs() {
  loginLogsLoading.value = true
  try {
    const result = await userStore.getLoginLogs(100, 0)
    if (result.ok) {
      loginLogs.value = result.data.logs
      loginLogsTotal.value = result.data.total
    }
    else {
      toast.error(result.error || '获取登录日志失败')
    }
  }
  catch (e: any) {
    toast.error(e.message || '获取登录日志失败')
  }
  finally {
    loginLogsLoading.value = false
  }
}

function openClearLogsConfirm() {
  if (loginLogsTotal.value === 0) {
    toast.warning('暂无日志可清空')
    return
  }
  showClearLogsConfirm.value = true
}

async function confirmClearLogs() {
  clearLogsLoading.value = true
  try {
    const result = await userStore.clearLoginLogs()
    if (result.ok) {
      toast.success('日志已清空')
      loginLogs.value = []
      loginLogsTotal.value = 0
      showClearLogsConfirm.value = false
    }
    else {
      toast.error(result.error || '清空失败')
    }
  }
  catch (e: any) {
    toast.error(e.message || '清空失败')
  }
  finally {
    clearLogsLoading.value = false
  }
}

function formatLogTime(timestamp: number): string {
  const date = new Date(timestamp)
  return date.toLocaleString('zh-CN')
}

function getEventLabel(event: string): string {
  return event === 'login_success' ? '登录成功' : '登录失败'
}

function getEventClass(event: string): string {
  return event === 'login_success' 
    ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200' 
    : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
}

function getErrorTypeLabel(errorType: string | null): string {
  if (!errorType) return '-'
  const labels: Record<string, string> = {
    'rate_limit': '速率限制',
    'locked': '账户锁定',
    'invalid_credentials': '凭证错误',
  }
  return labels[errorType] || errorType
}

function parseBrowser(userAgent: string): string {
  if (!userAgent || userAgent === 'unknown') return '未知'
  
  if (userAgent.includes('Edg/')) {
    const match = userAgent.match(/Edg\/([\d.]+)/)
    return `Edge ${match ? match[1] : ''}`
  }
  if (userAgent.includes('Chrome/')) {
    const match = userAgent.match(/Chrome\/([\d.]+)/)
    return `Chrome ${match ? match[1] : ''}`
  }
  if (userAgent.includes('Firefox/')) {
    const match = userAgent.match(/Firefox\/([\d.]+)/)
    return `Firefox ${match ? match[1] : ''}`
  }
  if (userAgent.includes('Safari/') && !userAgent.includes('Chrome')) {
    const match = userAgent.match(/Version\/([\d.]+)/)
    return `Safari ${match ? match[1] : ''}`
  }
  if (userAgent.includes('MSIE') || userAgent.includes('Trident/')) {
    return 'IE'
  }
  
  return '其他'
}

// ========== 系统配置 ==========
const systemConfigSaving = ref(false)
const systemConfigLoading = ref(false)

const localSystemConfig = ref({
  serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
  clientVersion: '1.16.0.5_20261028',
  clientVersionUpdatedAt: 1792637519008,
  wxClientVersion: '1.16.0.5_20261028',
  wxClientVersionUpdatedAt: 1792639106589,
  platform: 'qq',
  os: 'Android',
})

const defaultSystemConfig = ref({
  serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
  clientVersion: '1.16.0.5_20261028',
  clientVersionUpdatedAt: 1792637519008,
  wxClientVersion: '1.16.0.5_20261028',
  wxClientVersionUpdatedAt: 1792639106589,
  platform: 'qq',
  os: 'Android',
})

const selectedClientVersion = computed({
  get: () => localSystemConfig.value.platform === 'wx' ? localSystemConfig.value.wxClientVersion : localSystemConfig.value.clientVersion,
  set: (value: string) => {
    if (localSystemConfig.value.platform === 'wx') localSystemConfig.value.wxClientVersion = value
    else localSystemConfig.value.clientVersion = value
  },
})

const wxConfigSaving = ref(false)

const localWxConfig = ref({
  enabled: true,
  apiBase: 'http://154.222.18.134:8061/api',
  apiKey: '',
  proxyApiUrl: 'http://154.222.18.134:8061/api',
  appId: 'wx5306c5978fdb76e4',
  autoAddAccount: true,
  userIsolation: true,
  useNewApi: true,
})

const platformOptions = [
  { label: 'QQ', value: 'qq' },
  { label: '微信', value: 'wx' },
]

const osOptions = [
  { label: 'iOS', value: 'iOS' },
  { label: 'Android', value: 'Android' },
]

async function loadWxConfig() {
  try {
    const { data } = await api.get('/api/admin/wx-config')
    if (data?.ok && data.data) {
      localWxConfig.value = { ...data.data }
    }
  }
  catch (e: any) {
    console.error('加载微信配置失败:', e)
  }
}

async function handleSaveWxConfig() {
  wxConfigSaving.value = true
  try {
    const { data } = await api.post('/api/admin/wx-config', localWxConfig.value)
    if (data?.ok) {
      showAlert('微信配置已保存，全局应用生效', 'primary')
    }
    else {
      showAlert(data?.error || '保存失败', 'danger')
    }
  }
  catch (e: any) {
    showAlert(`保存失败: ${e.message || '未知错误'}`, 'danger')
  }
  finally {
    wxConfigSaving.value = false
  }
}

async function handleResetWxConfig() {
  localWxConfig.value = {
    enabled: true,
    apiBase: 'http://154.222.18.134:8061/api',
    apiKey: '',
    proxyApiUrl: 'http://154.222.18.134:8061/api',
    appId: 'wx5306c5978fdb76e4',
    autoAddAccount: true,
    userIsolation: true,
    useNewApi: true,
  }
  showAlert('微信配置已重置为默认值', 'primary')
}

async function loadSystemConfig() {
  systemConfigLoading.value = true
  try {
    const { data } = await api.get('/api/admin/system-config')
    if (data?.ok) {
      const effectiveConfig = data.data.saved || data.data.current || data.data.default
      if (effectiveConfig) {
        localSystemConfig.value = { ...effectiveConfig }
      }
      if (data.data.default) {
        defaultSystemConfig.value = { ...data.data.default }
      }
    }
  }
  catch (e: any) {
    console.error('加载系统配置失败:', e)
  }
  finally {
    systemConfigLoading.value = false
  }
}

async function handleSaveSystemConfig() {
  systemConfigSaving.value = true
  try {
    const { data } = await api.post('/api/admin/system-config', localSystemConfig.value)
    if (data?.ok) {
      showAlert('连接配置已保存；在线账号保持当前连接，新参数在下次登录时生效', 'primary')
    }
    else {
      showAlert(data?.error || '保存失败', 'danger')
    }
  }
  catch (e: any) {
    showAlert(`保存失败: ${e.message || '未知错误'}`, 'danger')
  }
  finally {
    systemConfigSaving.value = false
  }
}

async function handleResetSystemConfig() {
  systemConfigSaving.value = true
  try {
    const { data } = await api.post('/api/admin/system-config/reset')
    if (data?.ok) {
      localSystemConfig.value = { ...data.data.saved }
      showAlert('连接配置已重置；在线账号保持当前连接，新参数在下次登录时生效', 'primary')
    }
    else {
      showAlert(data?.error || '重置失败', 'danger')
    }
  }
  catch (e: any) {
    showAlert(`重置失败: ${e.message || '未知错误'}`, 'danger')
  }
  finally {
    systemConfigSaving.value = false
  }
}

onMounted(() => {
  loadFeatureFlags()
  fetchCards()
  fetchUsers()
  fetchLoginLogs()
  loadSystemConfig()
  loadWxConfig()
  fetchCardClaimStatus()
})
</script>

<template>
  <div class="admin-panel h-full flex flex-col p-4">
    <h2 class="mb-4 flex items-center gap-2 text-2xl font-bold">
      <div class="i-fas-user-shield" />
      后台
    </h2>

    <div class="flex flex-1 flex-col gap-4 lg:flex-row lg:overflow-hidden">
      <!-- Sidebar -->
      <aside class="w-full shrink-0 lg:w-56">
        <div class="sidebar-frame border border-gray-200/80 rounded-2xl bg-white/90 p-2.5 shadow-md backdrop-blur-sm dark:border-gray-700/80 dark:bg-gray-800/90">
          <nav class="relative flex flex-row gap-1 overflow-x-auto lg:flex-col lg:gap-1.5">
            <button
              v-for="tab in visibleTabs"
              :key="tab.key"
              class="sidebar-nav-item group relative flex flex-1 flex-col items-center gap-2 rounded-xl px-3 py-3 text-center transition-all duration-300 ease-out lg:flex-row lg:gap-3.5 lg:px-4 lg:py-3.5 lg:text-left"
              :class="activeTab === tab.key
                ? 'active text-white shadow-lg'
                : 'text-gray-500 hover:bg-gray-100/60 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-700/60 dark:hover:text-gray-200'"
              :style="activeTab === tab.key ? { backgroundColor: 'var(--theme-primary)' } : {}"
              @click="activeTab = tab.key"
            >
              <div
                class="sidebar-icon flex shrink-0 items-center justify-center rounded-lg text-lg transition-all duration-300 lg:h-9 lg:w-9 lg:text-base"
                :class="activeTab === tab.key
                  ? 'bg-white/25 shadow-inner'
                  : 'bg-gray-100 text-gray-500 group-hover:bg-gray-200 group-hover:scale-110 dark:bg-gray-700 dark:text-gray-400 dark:group-hover:bg-gray-600'"
              >
                <div :class="tab.icon" class="sidebar-icon-inner" />
              </div>
              <div class="min-w-0 flex flex-col">
                <span class="text-xs font-semibold leading-tight lg:text-sm">{{ tab.label }}</span>
                <span
                  class="hidden text-[10px] leading-tight opacity-70 lg:block"
                  :class="activeTab === tab.key ? 'text-white/70' : 'text-gray-400 dark:text-gray-500'"
                >{{ tab.desc }}</span>
              </div>
              <div
                v-if="activeTab === tab.key"
                class="absolute right-2 top-1/2 h-5 w-1 rounded-full bg-white/40 -translate-y-1/2"
              />
            </button>
          </nav>
        </div>
      </aside>

      <!-- Content -->
      <div class="min-w-0 flex-1 overflow-y-auto border border-gray-200 rounded-lg bg-white p-4 shadow dark:border-gray-700 dark:bg-gray-800">
        <!-- 功能开关 -->
        <div v-if="activeTab === 'feature'" class="space-y-4">
          <div>
            <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">功能开关</h3>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">限时活动结束后可关闭，需要时重新开启即可。</p>
          </div>

          <div class="flex items-center justify-between gap-4 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
            <div class="flex min-w-0 items-center gap-3">
              <span class="h-10 w-10 flex shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-300">
                <i class="i-carbon-cafe text-xl" />
              </span>
              <div class="min-w-0">
                <h4 class="text-sm text-gray-900 font-semibold dark:text-gray-100">青酿换万金</h4>
                <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">关闭后隐藏活动标签，并停止自动领取种子和所有青酿操作。</p>
              </div>
            </div>
            <BaseSwitch
              :model-value="featureFlags.qingniangEnabled"
              :disabled="featureFlagsLoading"
              label=""
              @update:model-value="toggleQingniangFeature"
            />
          </div>
        </div>

        <!-- 卡密管理 -->
        <div v-else-if="activeTab === 'card'" class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-lg text-gray-800 font-semibold dark:text-gray-200">
              卡密管理
            </h3>
            <div class="flex gap-2">
              <BaseButton variant="secondary" size="sm" @click="fetchCards">
                刷新
              </BaseButton>
              <BaseButton variant="primary" size="sm" @click="showCreateModal = true">
                创建卡密
              </BaseButton>
            </div>
          </div>

          <!-- 卡密领取功能开关 -->
          <div class="flex items-center justify-between rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
            <div>
              <h4 class="text-sm text-gray-900 font-medium dark:text-white">
                卡密领取功能
              </h4>
              <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                开启后，用户注册时可免费领取一张时间卡密
              </p>
            </div>
            <div class="flex items-center gap-3">
              <span class="text-xs text-gray-500">
                库存: <span class="font-medium" :class="unusedTimeCardsCount > 0 ? 'text-green-600' : 'text-red-600'">{{ unusedTimeCardsCount }}</span> 张
              </span>
              <BaseSwitch
                v-model="cardClaimEnabled"
                :disabled="cardClaimLoading"
                @update:model-value="toggleCardClaimStatus"
              />
            </div>
          </div>

          <div class="flex gap-2">
            <button
              class="rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
              :class="cardTypeFilter === 'all'
                ? 'text-white'
                : 'bg-white text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'"
              :style="cardTypeFilter === 'all' ? { backgroundColor: 'var(--theme-primary)' } : {}"
              @click="cardTypeFilter = 'all'"
            >
              全部
            </button>
            <button
              class="rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
              :class="cardTypeFilter === 'time'
                ? 'text-white'
                : 'bg-white text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'"
              :style="cardTypeFilter === 'time' ? { backgroundColor: 'var(--theme-primary)' } : {}"
              @click="cardTypeFilter = 'time'"
            >
              时间卡密
            </button>
            <button
              class="rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
              :class="cardTypeFilter === 'quota'
                ? 'text-white'
                : 'bg-white text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'"
              :style="cardTypeFilter === 'quota' ? { backgroundColor: 'var(--theme-primary)' } : {}"
              @click="cardTypeFilter = 'quota'"
            >
              配额卡密
            </button>
          </div>

          <div class="flex items-center gap-2 rounded-lg bg-white px-2 py-1.5 shadow dark:bg-gray-800">
            <input
              v-model="searchQuery"
              placeholder="搜索卡密、描述或使用者..."
              class="h-8 w-64 border border-gray-300 rounded-lg bg-white px-3 text-sm text-gray-900 outline-none transition-all dark:border-gray-600 focus:border-green-500 dark:bg-gray-700 dark:text-white focus:ring-2 focus:ring-green-500/20"
            >
            <select
              v-model="filterStatus"
              class="h-8 border border-gray-300 rounded-lg bg-white px-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
            >
              <option value="all">
                全部状态
              </option>
              <option value="unused">
                未使用
              </option>
              <option value="used">
                已使用
              </option>
              <option value="enabled">
                已启用
              </option>
              <option value="disabled">
                已禁用
              </option>
            </select>
          </div>

          <div v-if="selectedCards.size > 0" class="flex items-center gap-3 rounded-lg p-3" style="background-color: rgba(var(--theme-primary-rgb, 59, 130, 246), 0.1);">
            <span style="color: var(--theme-primary);">
              已选择 {{ selectedCards.size }} 个卡密
            </span>
            <BaseButton variant="secondary" size="sm" @click="copySelectedCards">
              一键复制
            </BaseButton>
            <BaseButton v-if="userStore.userInfo?.role === 'admin'  || userStore.userInfo?.role === 'agent'" variant="danger" size="sm" @click="deleteSelectedCards">
              批量删除
            </BaseButton>
            <button
              class="ml-auto text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700"
              @click="selectedCards.clear(); selectAll = false"
            >
              清除选择
            </button>
          </div>

          <div v-if="cardsLoading" class="py-8 text-center text-gray-500">
            <div i-svg-spinners-90-ring-with-bg class="mb-2 inline-block text-2xl" />
            <div>加载中...</div>
          </div>

          <div v-else class="overflow-hidden rounded-lg bg-white shadow dark:bg-gray-800">
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead class="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th class="px-3 py-2 text-left">
                      <input
                        v-model="selectAll"
                        type="checkbox"
                        class="border-gray-300 rounded"
                        @change="toggleSelectAll"
                      >
                    </th>
                    <th class="px-4 py-2 text-left text-xs text-gray-500 font-medium dark:text-gray-300">
                      卡密
                    </th>
                    <th class="px-4 py-2 text-left text-xs text-gray-500 font-medium dark:text-gray-300">
                      描述
                    </th>
                    <th class="px-4 py-2 text-left text-xs text-gray-500 font-medium dark:text-gray-300">
                      类型
                    </th>
                    <th class="px-4 py-2 text-left text-xs text-gray-500 font-medium dark:text-gray-300">
                      数值
                    </th>
                    <th class="px-4 py-2 text-left text-xs text-gray-500 font-medium dark:text-gray-300">
                      状态
                    </th>
                    <th class="px-4 py-2 text-left text-xs text-gray-500 font-medium dark:text-gray-300">
                      创建者
                    </th>
                    <th class="px-4 py-2 text-left text-xs text-gray-500 font-medium dark:text-gray-300">
                      使用者
                    </th>
                    <th class="px-4 py-2 text-left text-xs text-gray-500 font-medium dark:text-gray-300">
                      生成时间
                    </th>
                    <th class="px-4 py-2 text-left text-xs text-gray-500 font-medium dark:text-gray-300">
                      使用时间
                    </th>
                    <th class="px-4 py-2 text-right text-xs text-gray-500 font-medium dark:text-gray-300">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
                  <tr v-for="card in filteredCards" :key="card.code" class="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                    <td class="px-3 py-2">
                      <input
                        :checked="selectedCards.has(card.code)"
                        type="checkbox"
                        class="border-gray-300 rounded"
                        @change="toggleSelectCard(card.code)"
                      >
                    </td>
                    <td class="whitespace-nowrap px-4 py-2">
                      <code
                        class="rounded px-2 py-0.5 text-xs font-medium"
                        :class="card.type === 'quota' ? 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200' : card.type === 'create_quota' ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' : 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'"
                      >{{ card.code }}</code>
                    </td>
                    <td class="whitespace-nowrap px-4 py-2 text-sm text-gray-900 dark:text-white">
                      {{ card.description }}
                    </td>
                    <td class="whitespace-nowrap px-4 py-2">
                      <span
                        class="inline-flex rounded-full px-2 py-0.5 text-xs font-medium"
                        :class="card.type === 'quota' ? 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200' : card.type === 'create_quota' ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' : 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'"
                      >
                        {{ getCardTypeLabel(card) }}
                      </span>
                    </td>
                    <td class="whitespace-nowrap px-4 py-2 text-sm text-gray-900 dark:text-white">
                      {{ getCardValueLabel(card) }}
                    </td>
                    <td class="whitespace-nowrap px-4 py-2">
                      <span
                        class="inline-flex rounded-full px-2 py-0.5 text-xs"
                        :class="card.enabled ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200' : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'"
                      >
                        {{ card.enabled ? '启用' : '禁用' }}
                      </span>
                    </td>
                    <td class="whitespace-nowrap px-4 py-2 text-sm text-gray-500 dark:text-gray-400">
                      {{ card.createdBy || '-' }}
                    </td>
                    <td class="whitespace-nowrap px-4 py-2 text-sm text-gray-500 dark:text-gray-400">
                      {{ card.usedBy || '-' }}
                    </td>
                    <td class="whitespace-nowrap px-4 py-2 text-sm text-gray-500 dark:text-gray-400">
                      {{ card.createdAt ? new Date(card.createdAt).toLocaleString() : '-' }}
                    </td>
                    <td class="whitespace-nowrap px-4 py-2 text-sm text-gray-500 dark:text-gray-400">
                      {{ card.usedAt ? new Date(card.usedAt).toLocaleString() : '-' }}
                    </td>
                    <td class="whitespace-nowrap px-4 py-2 text-right text-sm">
                      <button class="mr-2 hover:opacity-80" style="color: var(--theme-primary);" @click="copyCode(card.code)">
                        复制
                      </button>
                      <button v-if="userStore.userInfo?.role === 'admin'  || userStore.userInfo?.role === 'agent'" class="mr-2 hover:opacity-80" style="color: var(--theme-primary);" @click="toggleCardStatus(card)">
                        {{ card.enabled ? '禁用' : '启用' }}
                      </button>
                      <button v-if="userStore.userInfo?.role === 'admin'  || userStore.userInfo?.role === 'agent'" class="text-red-600 dark:text-red-400 hover:text-red-900" @click="deleteCard(card)">
                        删除
                      </button>
                    </td>
                  </tr>
                  <tr v-if="filteredCards.length === 0">
                    <td colspan="10" class="px-4 py-4 text-center text-gray-500 dark:text-gray-400">
                      暂无卡密
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div
            v-if="showCreateModal"
            class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50"
            @click.self="showCreateModal = false"
          >
            <div class="max-w-md w-full rounded-lg bg-white p-5 dark:bg-gray-800" @click.stop>
              <h2 class="mb-4 text-lg text-gray-900 font-bold dark:text-white">
                创建卡密
              </h2>
              <div class="space-y-3">
                <div>
                  <label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">
                    描述
                  </label>
                  <BaseInput
                    v-model="newCard.description"
                    placeholder="例如：月卡-2024"
                  />
                </div>
                <div>
                  <label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">
                    卡密类型
                  </label>
                  <div class="flex gap-4">
                    <label class="flex cursor-pointer items-center gap-2">
                      <input
                        v-model="newCard.type"
                        type="radio"
                        value="time"
                        class="text-blue-600 focus:ring-blue-500"
                      >
                      <span class="text-sm font-medium text-blue-700 dark:text-blue-400">时间卡（增加使用时长）</span>
                    </label>
                    <label class="flex cursor-pointer items-center gap-2">
                      <input
                        v-model="newCard.type"
                        type="radio"
                        value="quota"
                        class="text-orange-600 focus:ring-orange-500"
                      >
                      <span class="text-sm font-medium text-orange-700 dark:text-orange-400">额度卡（增加账号额度）</span>
                    </label>

                  </div>
                </div>
                <div>
                  <label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">
                    {{ newCard.type === 'time' ? '时长' : '额度数量' }}
                  </label>
                  <select
                    v-if="newCard.type === 'time'"
                    v-model="newCard.days"
                    class="w-full border border-gray-200 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option v-for="p in cardPrices" :key="p.days" :value="p.days">{{ p.label || (p.days === -1 ? '永久' : p.days + '天') }}（{{ p.price }}元）</option>
                  </select>
                  <BaseInput
                    v-else
                    v-model.number="newCard.days"
                    type="number"
                    min="1"
                    placeholder="可添加的账号数量"
                  />
                  <p v-if="newCard.type === 'quota'" class="mt-1 text-xs text-orange-600 dark:text-orange-400">
                    {{ quotaPrice }}元/额度
                  </p>
                  <p v-if="newCard.type !== 'time' && newCard.type !== 'quota'" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    用户使用后可增加的账号额度数量
                  </p>
                </div>
                <div>
                  <label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">
                    数量
                  </label>
                  <BaseInput
                    v-model.number="newCard.count"
                    type="number"
                    min="1"
                    max="100"
                    placeholder="数量"
                  />
                  <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    批量创建数量（1-100），批量创建后会自动导出文件
                  </p>
                  <p v-if="newCard.type === 'time'" class="mt-1 text-xs text-green-600 dark:text-green-400">
                    合计：{{ (cardPrices.find(p => p.days === newCard.days)?.price || 0) * (Number(newCard.count) || 1) }} 元
                  </p>
                  <p v-if="newCard.type === 'quota'" class="mt-1 text-xs text-green-600 dark:text-green-400">
                    合计：{{ quotaPrice * (Number(newCard.days) || 1) * (Number(newCard.count) || 1) }} 元（{{ quotaPrice }}元/额度）
                  </p>
                </div>
              </div>
              <div class="mt-5 flex justify-end space-x-3">
                <BaseButton variant="secondary" size="sm" @click="showCreateModal = false">
                  取消
                </BaseButton>
                <BaseButton variant="primary" size="sm" @click="createCard">
                  创建
                </BaseButton>
              </div>
            </div>
          </div>
        </div>

        <!-- 用户管理 -->
        <div v-else-if="activeTab === 'user'" class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">
              用户管理
            </h3>
            <BaseButton variant="primary" size="sm" @click="fetchUsers">
              刷新
            </BaseButton>
          </div>

          <div v-if="usersLoading" class="py-8 text-center text-gray-500">
            <div i-svg-spinners-90-ring-with-bg class="mb-2 inline-block text-2xl" />
            <div>加载中...</div>
          </div>

          <div v-else class="overflow-hidden border border-gray-200 rounded-lg dark:border-gray-700">
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead class="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      用户名
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      角色
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      额度
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      时长
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      过期时间
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      状态
                    </th>
                    <th class="px-3 py-2 text-right text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody class="bg-white divide-y divide-gray-200 dark:bg-gray-800 dark:divide-gray-700">
                  <tr v-for="user in normalUsers" :key="user.username">
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 font-medium dark:text-white">
                      {{ user.username }}
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">
                      <span
                        class="inline-flex rounded-full px-2 text-xs font-semibold leading-5"
                        :class="user.role === 'admin' ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' : user.role === 'agent' ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200' : 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200'"
                      >
                        {{ user.role === 'agent' ? '代理' : '用户' }}
                      </span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">
                      <span
                        class="inline-flex rounded-full px-2 text-xs font-semibold leading-5"
                        :class="user.role === 'admin' ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' : 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200'"
                      >
                        {{ user.role === 'admin' ? '无限制' : `${user.accountLimit || 2}个` }}
                      </span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">
                      {{ user.card ? getDaysLabel(user.card.days) : '无' }}
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm" :class="isExpired(user.card) ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-white'">
                      {{ formatDate(user.card?.expiresAt || null) }}
                    </td>
                    <td class="whitespace-nowrap px-3 py-2">
                      <span
                        v-if="user.card"
                        class="inline-flex rounded-full px-2 text-xs font-semibold leading-5"
                        :class="user.card.enabled === false ? 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200' : (isExpired(user.card) ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200' : 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200')"
                      >
                        {{ user.card.enabled === false ? '封禁' : (isExpired(user.card) ? '已过期' : '正常') }}
                      </span>
                      <span v-else class="text-gray-500 dark:text-gray-400">-</span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-right text-sm font-medium">
                      <button
                        v-if="userStore.userInfo?.role === 'admin' "
                        class="mr-3 text-blue-600 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300"
                        @click="openEditModal(user)"
                      >
                        编辑
                      </button>
                      <button
                        v-if="userStore.userInfo?.role === 'admin' "
                        class="mr-3 text-green-600 dark:text-green-400 hover:text-green-900 dark:hover:text-green-300"
                        @click="openPermissionModal(user)"
                      >
                        权限
                      </button>
                      <button
                        v-if="user.card && (userStore.userInfo?.role === 'admin' )"
                        class="mr-3 text-yellow-600 dark:text-yellow-400 hover:text-yellow-900 dark:hover:text-yellow-300"
                        @click="toggleUserStatus(user)"
                      >
                        {{ user.card.enabled === false ? '解封' : '封禁' }}
                      </button>
                      <button
                        v-if="user.username !== currentUsername && (userStore.userInfo?.role === 'admin' )"
                        class="text-red-600 dark:text-red-400 hover:text-red-900 dark:hover:text-red-300"
                        @click="deleteUser(user)"
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                  <tr v-if="normalUsers.length === 0">
                    <td colspan="8" class="px-3 py-4 text-center text-gray-500 dark:text-gray-400">
                      暂无用户
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

        </div>

        <!-- 管理代理 -->
        <div v-else-if="activeTab === 'agent'" class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">管理代理</h3>
            <BaseButton variant="primary" size="sm" @click="fetchUsers">刷新</BaseButton>
          </div>
          <div v-if="usersLoading" class="py-8 text-center text-gray-500">
            <div i-svg-spinners-90-ring-with-bg class="mb-2 inline-block text-2xl" /><div>加载中...</div>
          </div>
          <div v-else class="overflow-hidden border border-gray-200 rounded-lg dark:border-gray-700">
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead class="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">用户名</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">角色</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">额度</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">金额</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">已创建</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">状态</th>
                    <th class="px-3 py-2 text-right text-xs text-gray-500 font-medium uppercase dark:text-gray-300">操作</th>
                  </tr>
                </thead>
                <tbody class="bg-white divide-y divide-gray-200 dark:bg-gray-800 dark:divide-gray-700">
                  <tr v-for="u in agentUsers" :key="u.username">
                    <td class="whitespace-nowrap px-3 py-2 text-sm font-medium text-gray-900 dark:text-white">{{ u.username }}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">
                      <span
                        class="inline-flex rounded-full px-2 text-xs font-semibold leading-5"
                        :class="u.role === 'admin' ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' : u.role === 'agent' ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200' : 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200'"
                      >
                        {{ u.role === 'admin' ? '管理员' : u.role === 'agent' ? '代理' : '用户' }}
                      </span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">{{ u.accountLimit }}个</td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">{{ u.cardCreateLimit || 0 }}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">{{ u.cardCreateUsed || 0 }}</td>
                    <td class="whitespace-nowrap px-3 py-2">
                      <span v-if="u.card" class="inline-flex rounded-full px-2 text-xs font-semibold leading-5"
                        :class="u.card.enabled === false ? 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200' : 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'">
                        {{ u.card.enabled === false ? '封禁' : '正常' }}
                      </span>
                      <span v-else class="text-gray-500 dark:text-gray-400">-</span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-right text-sm font-medium">
                      <button v-if="userStore.userInfo?.role === 'admin' " class="mr-3 text-emerald-600 dark:text-emerald-400 hover:text-emerald-900 dark:hover:text-emerald-300" @click="openRechargeModal(u)">充值</button>
                      <button v-if="userStore.userInfo?.role === 'admin' " class="mr-3 text-blue-600 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300" @click="openEditModal(u)">编辑</button>
                      <button v-if="userStore.userInfo?.role === 'admin' " class="mr-3 text-green-600 dark:text-green-400 hover:text-green-900 dark:hover:text-green-300" @click="openPermissionModal(u)">权限</button>
                      <button v-if="u.card && (userStore.userInfo?.role === 'admin' )" class="mr-3 text-yellow-600 dark:text-yellow-400 hover:text-yellow-900 dark:hover:text-yellow-300" @click="toggleUserStatus(u)">{{ u.card.enabled === false ? '解封' : '封禁' }}</button>
                      <button v-if="u.username !== currentUsername && (userStore.userInfo?.role === 'admin' )" class="text-red-600 dark:text-red-400 hover:text-red-900 dark:hover:text-red-300" @click="deleteUser(u)">删除</button>
                    </td>
                  </tr>
                  <tr v-if="agentUsers.length === 0"><td colspan="7" class="px-3 py-4 text-center text-gray-500 dark:text-gray-400">暂无代理</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- 充值弹窗 -->
          <div v-if="showRechargeModal" class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50" @click.self="showRechargeModal = false">
            <div class="max-w-md w-full rounded-lg bg-white p-5 dark:bg-gray-800" @click.stop>
              <h2 class="mb-4 text-lg text-gray-900 font-bold dark:text-white">充值金额账户：{{ rechargeTarget?.username }}</h2>
              <div class="space-y-4">
                <div>
                  <label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">充值金额</label>
                  <BaseInput v-model.number="rechargeAmount" type="number" min="1" placeholder="输入充值金额" />
                  <p v-if="rechargeAmount > 0" class="mt-1 text-xs text-green-600 dark:text-green-400">
                    充值后额度：{{ ((rechargeTarget as any)?.cardCreateLimit ?? 0) + rechargeAmount }}
                  </p>
                </div>
              </div>
              <div class="mt-5 flex justify-end space-x-3">
                <BaseButton variant="secondary" size="sm" @click="showRechargeModal = false">取消</BaseButton>
                <BaseButton variant="primary" size="sm" @click="handleRecharge">确认充值</BaseButton>
              </div>
            </div>
          </div>
        </div>

        <!-- 编辑弹窗 -->
        <div v-if="showEditModal" class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50" @click.self="showEditModal = false">
          <div class="max-w-md w-full rounded-lg bg-white p-5 dark:bg-gray-800" @click.stop>
            <h2 class="mb-4 text-lg text-gray-900 font-bold dark:text-white">编辑用户：{{ selectedUser?.username }}</h2>
            <div class="space-y-3">
              <div><label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">用户名</label><BaseInput v-model="editForm.newUsername" placeholder="输入新用户名（留空则不修改）" /><p class="mt-1 text-xs text-gray-500 dark:text-gray-400">用户名只能包含字母、数字和下划线，长度3-32位</p></div>
              <div><label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">新密码</label><BaseInput v-model="editForm.password" type="password" placeholder="输入新密码（留空则不修改）" /><p class="mt-1 text-xs text-gray-500 dark:text-gray-400">密码长度至少6位，需包含大写字母、小写字母、数字、特殊符号中的至少两种</p></div>
              <div><label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">账号额度</label><BaseInput v-model.number="editForm.accountLimit" type="number" min="1" placeholder="可添加的账号数量" /><p class="mt-1 text-xs text-gray-500 dark:text-gray-400">用户最多可添加的农场账号数量</p></div>
              <div v-if="selectedUser?.role === 'agent'"><label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">金额</label><BaseInput v-model.number="editForm.cardCreateLimit" type="number" min="0" placeholder="可创建的卡密总数" /><p class="mt-1 text-xs text-gray-500 dark:text-gray-400">代理可创建卡密的总数上限，0 则无法创建，通过创建额度卡密增加</p></div>
              <div><label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">过期时间</label><div class="flex items-center gap-3"><input v-model="editForm.isPermanent" type="checkbox" class="border-gray-300 rounded text-blue-600 focus:ring-blue-500"><span class="text-sm text-gray-600 dark:text-gray-400">永久有效</span></div><input v-if="!editForm.isPermanent" v-model="editForm.expiresAt" type="datetime-local" class="mt-2 w-full border border-gray-200 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 focus:border-blue-500 dark:bg-gray-700 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500"></div>
            </div>
            <div class="mt-5 flex justify-end space-x-3">
              <BaseButton variant="secondary" size="sm" @click="showEditModal = false">取消</BaseButton>
              <BaseButton variant="primary" size="sm" :disabled="editLoading" @click="handleEdit">{{ editLoading ? '保存中...' : '保存' }}</BaseButton>
            </div>
          </div>
        </div>

        <!-- 权限弹窗 -->
        <div v-if="showPermissionModal" class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50" @click.self="showPermissionModal = false">
          <div class="max-w-sm w-full rounded-lg bg-white p-5 dark:bg-gray-800" @click.stop>
            <h2 class="mb-4 text-lg text-gray-900 font-bold dark:text-white">权限设置：{{ permissionUser?.username }}</h2>
            <div class="space-y-3">
              <div><label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">角色</label><select v-model="permissionRole" class="w-full border border-gray-200 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"><option value="user">普通用户</option><option value="agent">代理</option></select></div>
              <div v-if="permissionRole === 'user'"><label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">账号额度</label><BaseInput v-model.number="permissionAccountLimit" type="number" min="1" placeholder="可添加的账号数量" /></div>
              <div v-if="permissionRole === 'user'"><label class="mb-1 block text-sm text-gray-700 font-medium dark:text-gray-300">到期时间</label><div class="flex items-center gap-3 mb-2"><input v-model="permissionIsPermanent" type="checkbox" class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"><span class="text-sm text-gray-600 dark:text-gray-400">永久有效</span></div><input v-if="!permissionIsPermanent" v-model="permissionExpiresAt" type="datetime-local" class="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white"></div>
            </div>
            <div class="mt-5 flex justify-end space-x-3">
              <BaseButton variant="secondary" size="sm" @click="showPermissionModal = false">取消</BaseButton>
              <BaseButton variant="primary" size="sm" :disabled="permissionSaving" @click="savePermission">{{ permissionSaving ? '保存中...' : '保存' }}</BaseButton>
            </div>
          </div>
        </div>

        <!-- 登录日志 -->
        <div v-else-if="activeTab === 'log'" class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">
              登录日志
            </h3>
            <div class="flex items-center gap-2">
              <BaseButton
                variant="danger"
                size="sm"
                @click="openClearLogsConfirm"
              >
                清空日志
              </BaseButton>
              <BaseButton
                variant="primary"
                size="sm"
                :loading="loginLogsLoading"
                @click="fetchLoginLogs"
              >
                刷新
              </BaseButton>
            </div>
          </div>

          <div class="overflow-hidden rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead class="bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      时间
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      事件
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      用户名
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      错误类型
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      IP地址
                    </th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">
                      浏览器
                    </th>
                  </tr>
                </thead>
                <tbody class="bg-white divide-y divide-gray-200 dark:bg-gray-800 dark:divide-gray-700">
                  <tr v-if="loginLogsLoading">
                    <td colspan="6" class="px-3 py-8 text-center text-gray-500 dark:text-gray-400">
                      加载中...
                    </td>
                  </tr>
                  <tr v-else-if="loginLogs.length === 0">
                    <td colspan="6" class="px-3 py-8 text-center text-gray-500 dark:text-gray-400">
                      暂无登录日志
                    </td>
                  </tr>
                  <tr v-for="(log, idx) in loginLogs" :key="`${log.time}-${idx}`">
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">
                      {{ formatLogTime(log.time) }}
                    </td>
                    <td class="whitespace-nowrap px-3 py-2">
                      <span
                        class="inline-flex rounded-full px-2 text-xs font-semibold leading-5"
                        :class="getEventClass(log.event)"
                      >
                        {{ getEventLabel(log.event) }}
                      </span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 font-medium dark:text-white">
                      {{ log.username }}
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">
                      {{ getErrorTypeLabel(log.errorType) }}
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-600 font-mono dark:text-gray-300">
                      {{ log.ip }}
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-600 dark:text-gray-300">
                      {{ parseBrowser(log.userAgent) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="loginLogsTotal > 0" class="border-t border-gray-200 px-4 py-3 text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400">
              共 {{ loginLogsTotal }} 条记录
            </div>
          </div>

          <!-- 清空日志确认弹窗 -->
          <div
            v-if="showClearLogsConfirm"
            class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50"
            @click.self="showClearLogsConfirm = false"
          >
            <div class="max-w-md w-full rounded-lg bg-white p-5 dark:bg-gray-800" @click.stop>
              <h2 class="mb-4 text-lg text-gray-900 font-bold dark:text-white">
                确认清空日志
              </h2>
              <p class="mb-4 text-gray-600 dark:text-gray-300">
                确定要清空所有登录日志吗？此操作不可恢复。
              </p>
              <p class="mb-4 text-sm text-gray-500 dark:text-gray-400">
                当前共有 {{ loginLogsTotal }} 条记录
              </p>
              <div class="flex justify-end space-x-3">
                <BaseButton variant="secondary" size="sm" @click="showClearLogsConfirm = false">
                  取消
                </BaseButton>
                <BaseButton
                  variant="danger"
                  size="sm"
                  :loading="clearLogsLoading"
                  @click="confirmClearLogs"
                >
                  确认清空
                </BaseButton>
              </div>
            </div>
          </div>
        </div>

        <!-- 系统配置 -->
        <NapcatConfigPanel v-else-if="activeTab === 'napcat'" />

        <!-- 系统配置 -->
        <div v-else-if="activeTab === 'system'" class="space-y-4">
          <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">
            系统配置
          </h3>

          <div class="space-y-4">
            <div class="border border-gray-200 rounded-lg bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
              <h4 class="mb-3 flex items-center gap-2 text-base text-gray-900 font-bold dark:text-gray-100">
                <div class="i-carbon-settings" />
                系统配置
              </h4>

              <div class="grid grid-cols-2 gap-3 text-sm">
                <BaseInput
                  v-model="localSystemConfig.serverUrl"
                  label="服务器地址"
                  type="text"
                  placeholder="wss://..."
                  class="col-span-2"
                />
                <BaseInput
                  v-model="selectedClientVersion"
                  label="客户端版本（QQ / 微信独立）"
                  type="text"
                  placeholder="1.16.0.5_20261028"
                  class="col-span-2"
                />
                <p class="col-span-2 text-xs text-gray-500 dark:text-gray-400">保存连接配置不会重启在线账号，新参数在下次登录时生效。</p>
                <div class="flex flex-col gap-1.5">
                  <label class="text-sm text-gray-700 font-medium dark:text-gray-300">平台</label>
                  <div class="flex gap-2">
                    <button
                      v-for="option in platformOptions"
                      :key="option.value"
                      class="rounded-lg px-3 py-1.5 text-sm transition-all"
                      :class="localSystemConfig.platform === option.value
                        ? 'text-white shadow-sm'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'"
                      :style="localSystemConfig.platform === option.value ? { backgroundColor: 'var(--theme-primary)' } : {}"
                      @click="localSystemConfig.platform = option.value"
                    >
                      {{ option.label }}
                    </button>
                  </div>
                </div>
                <div class="flex flex-col gap-1.5">
                  <label class="text-sm text-gray-700 font-medium dark:text-gray-300">系统</label>
                  <div class="flex gap-2">
                    <button
                      v-for="option in osOptions"
                      :key="option.value"
                      class="rounded-lg px-3 py-1.5 text-sm transition-all"
                      :class="localSystemConfig.os === option.value
                        ? 'text-white shadow-sm'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'"
                      :style="localSystemConfig.os === option.value ? { backgroundColor: 'var(--theme-primary)' } : {}"
                      @click="localSystemConfig.os = option.value"
                    >
                      {{ option.label }}
                    </button>
                  </div>
                </div>
              </div>

              <div class="mt-3 flex justify-end gap-2">
                <BaseButton
                  variant="secondary"
                  size="sm"
                  :loading="systemConfigSaving"
                  @click="handleResetSystemConfig"
                >
                  重置
                </BaseButton>
                <BaseButton
                  variant="primary"
                  size="sm"
                  :loading="systemConfigSaving"
                  @click="handleSaveSystemConfig"
                >
                  保存
                </BaseButton>
              </div>
            </div>

            <div class="border border-gray-200 rounded-lg bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
              <h4 class="mb-3 flex items-center gap-2 text-base text-gray-900 font-bold dark:text-gray-100">
                <div class="i-carbon-logo-wechat" />
                微信配置
              </h4>

              <div class="mb-3 rounded p-2 text-xs" style="background-color: rgba(var(--theme-primary-rgb, 59, 130, 246), 0.1); color: var(--theme-primary);">
                <div>• 启用微信登录：关闭后普通用户无法使用微信扫码登录</div>
                <div>• 自动添加账号：扫码成功后自动添加账号，关闭则只返回Code</div>
                <div>• 用户隔离：开启后普通用户只能看到自己的账号</div>
              </div>

              <div class="grid grid-cols-2 gap-3 text-sm">
                <div class="col-span-2">
                  <BaseSwitch
                    v-model="localWxConfig.enabled"
                    label="启用微信登录"
                  />
                </div>
                <BaseInput
                  v-model="localWxConfig.apiBase"
                  label="API地址"
                  type="text"
                  placeholder="http://154.222.18.134:8061/api"
                  class="col-span-2"
                />
                <BaseInput
                  v-model="localWxConfig.apiKey"
                  label="API密钥"
                  type="text"
                  placeholder="可选，用于代理模式"
                  class="col-span-2"
                />
                <BaseInput
                  v-model="localWxConfig.proxyApiUrl"
                  label="代理API地址"
                  type="text"
                  placeholder="http://154.222.18.134:8061/api"
                  class="col-span-2"
                />
                <BaseSwitch
                  v-model="localWxConfig.autoAddAccount"
                  label="自动添加账号"
                />
                <BaseSwitch
                  v-model="localWxConfig.userIsolation"
                  label="用户隔离"
                />
                <div class="col-span-2 flex items-center gap-2 rounded border p-2 text-xs" :class="localWxConfig.useNewApi ? 'border-green-300 bg-green-50 dark:border-green-700 dark:bg-green-900/20' : 'border-gray-200 dark:border-gray-600'">
                  <BaseSwitch
                    v-model="localWxConfig.useNewApi"
                    label="启用 YYB 扫码"
                  />
                  <span class="text-gray-500">开启后使用内置 YYB Go 扫码登录</span>
                </div>
              </div>

              <div class="mt-3 flex justify-end gap-2">
                <BaseButton
                  variant="secondary"
                  size="sm"
                  :loading="wxConfigSaving"
                  @click="handleResetWxConfig"
                >
                  重置
                </BaseButton>
                <BaseButton
                  variant="primary"
                  size="sm"
                  :loading="wxConfigSaving"
                  @click="handleSaveWxConfig"
                >
                  保存
                </BaseButton>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <ConfirmModal
      :show="modalVisible"
      :title="modalConfig.title"
      :message="modalConfig.message"
      :type="modalConfig.type"
      :is-alert="modalConfig.isAlert"
      confirm-text="知道了"
      @confirm="modalVisible = false"
      @cancel="modalVisible = false"
    />
  </div>
</template>

<style scoped lang="postcss">
</style>
