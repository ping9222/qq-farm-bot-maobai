/* eslint-disable style/max-statements-per-line, ts/ban-ts-comment, unused-imports/no-unused-vars */
// @ts-nocheck
import type { Card, UserCard } from '@/stores/user'
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import api from '@/api'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

export function useAgentPanel() {
  const userStore = useUserStore()
  const toast = useToastStore()

  const router = useRouter()

  // 权限检查：仅 admin/agent/superadmin 可访问
  watch(() => userStore.userInfo, (info) => {
    if (info) {
      const role = info.role
      if (role !== 'admin' && role !== 'agent' && role !== 'superadmin') {
        router.replace({ name: 'dashboard' })
      }
    }
  }, { immediate: true })

  const activeTab = ref<'card' | 'user' | 'agent'>(
    (localStorage.getItem('agent-active-tab') as any) || 'card',
  )

  watch(activeTab, (newTab) => {
    localStorage.setItem('agent-active-tab', newTab)
    // 切 tab 立即拉最新数据，避免显示陈旧缓存
    switch (newTab) {
      case 'card':
        fetchCards()
        fetchCardClaimStatus()
        fetchPrices()
        break
      case 'user':
        fetchUsers()
        break
      case 'agent':
        // 代理表用 users 列表，fetchUsers 内会自动 fetchAllAgentStats
        fetchUsers()
        break
      case 'price':
        fetchPrices()
        break
      case 'log':
        fetchLoginLogs()
        break
      case 'system':
        loadSystemConfig()
        loadWxConfig()
        break
    }
  })

  const tabs = [
    { key: 'card', label: '创建卡密', icon: 'i-carbon-ticket', desc: '管理卡密创建与分发' },
    { key: 'user', label: '用户管理', icon: 'i-carbon-user-admin', desc: '管理用户账号与权限' },
    { key: 'agent', label: '代理管理', icon: 'i-carbon-user-role', desc: '管理代理账号与权限' },
    { key: 'price', label: '价格设置', icon: 'i-carbon-currency-dollar', desc: '设置卡密价格' },
  ] as const

  const visibleTabs = computed(() => {
    const isAdmin = userStore.userInfo?.role === 'admin'
    return tabs.filter((t) => {
      if (t.key === 'agent' || t.key === 'price')
        return isAdmin
      return t.key === 'card' || t.key === 'user'
    })
  })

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
    if (enabled === undefined)
      return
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
        // 先刷新卡密列表，再刷新当前用户信息（让余额徽章同步扣减）
        await fetchCards()
        if (typeof userStore.fetchUserInfo === 'function') {
          await userStore.fetchUserInfo()
        }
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
    if (codes.length === 0)
      return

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
    if (card.type === 'quota')
      return '额度卡'
    if (card.type === 'create_quota')
      return '创建额度卡'
    return '时间卡'
  }

  function getCardUnitLabel(card: Card) {
    if (card.type === 'quota')
      return '额度'
    if (card.type === 'create_quota')
      return '张'
    return '天'
  }

  function getCardValueLabel(card: Card) {
    if (card.type === 'quota')
      return `+${card.days}额度`
    if (card.type === 'create_quota')
      return `${card.days}张`
    if (card.days === -1)
      return '永久'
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
  const userSearch = ref('')
  const agentSearch = ref('')

  const agentUsers = computed(() => {
    const q = agentSearch.value.toLowerCase()
    return users.value.filter(u => u.role === 'agent' && (!q || u.username.toLowerCase().includes(q)))
  })
  const normalUsers = computed(() => {
    const q = userSearch.value.toLowerCase()
    return users.value.filter(u => u.role === 'user' && (!q || u.username.toLowerCase().includes(q)))
  })

  // 代理统计
  const agentStats = ref<Record<string, any>>({})
  const agentStatsLoading = ref(false)
  async function fetchAgentStats(username: string) {
    agentStatsLoading.value = true
    try {
      const res = await api.get(`/api/agent/stats/${username}`)
      if (res.data.ok) {
        agentStats.value = { ...agentStats.value, [username]: res.data.data }
      }
    }
    catch (_) {}
    finally {
      agentStatsLoading.value = false
    }
  }
  // 加载所有代理的统计
  async function fetchAllAgentStats() {
    for (const u of agentUsers.value) {
      if (u.role === 'agent')
        await fetchAgentStats(u.username)
    }
  }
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
        fetchAllAgentStats()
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
    if (!rechargeTarget.value)
      return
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
    }
    else if (role === 'user' && permissionUser.value?.role !== 'user') {
      permissionIsPermanent.value = false
    }
  })

  async function savePermission() {
    if (!permissionUser.value)
      return
    permissionSaving.value = true
    try {
      const updates: Record<string, any> = { role: permissionRole.value }
      // 设置为代理时自动配置：账号数量上限 10、卡密永久有效
      // 不再静默写入 cardCreateLimit（代理余额必须由 admin 通过「充值」按钮显式给）
      if (permissionRole.value === 'agent') {
        updates.accountLimit = 10
        updates.isPermanent = true
        updates.expiresAt = null
      }
      else if (permissionRole.value === 'user') {
        updates.accountLimit = permissionAccountLimit.value
        if (permissionIsPermanent.value) {
          updates.isPermanent = true
          updates.expiresAt = null
        }
        else {
          updates.isPermanent = false
          updates.expiresAt = permissionExpiresAt.value ? new Date(permissionExpiresAt.value).getTime() : null
        }
      }
      const res = await api.post(`/api/admin/users/${permissionUser.value.username}/edit`, updates)
      if (res.data.ok) {
        toast.success('权限已更新')
        showPermissionModal.value = false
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
        expiresAt: expiresAtValue,
        isPermanent: editForm.value.isPermanent,
      }
      // 仅编辑代理时才发 cardCreateLimit（避免给普通用户写无意义的 card_create_limit: 0）
      if (selectedUser.value?.role === 'agent') {
        updateData.cardCreateLimit = editForm.value.cardCreateLimit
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
    if (days === -1)
      return '永久'
    if (days <= 0)
      return '已过期'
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
    if (!errorType)
      return '-'
    const labels: Record<string, string> = {
      rate_limit: '速率限制',
      locked: '账户锁定',
      invalid_credentials: '凭证错误',
    }
    return labels[errorType] || errorType
  }

  function parseBrowser(userAgent: string): string {
    if (!userAgent || userAgent === 'unknown')
      return '未知'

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

  // ========== 价格设置 ==========
  const priceList = ref<{ days: number, price: number, label?: string }[]>([])
  const quotaPrice = ref(2)
  const priceSaving = ref(false)
  const priceMsg = ref('')
  const priceOk = ref(false)

  function addPriceItem() {
    priceList.value.push({ days: 0, price: 1, label: '' })
  }

  async function fetchPrices() {
    try {
      const res = await api.get('/api/admin/card-prices', { params: { _: Date.now() } })
      if (res.data.ok) {
        priceList.value = res.data.prices || []
        quotaPrice.value = res.data.quotaPrice || 2
      }
    }
    catch {}
  }

  async function savePrices() {
    priceSaving.value = true; priceMsg.value = ''
    try {
      const res = await api.post('/api/admin/card-prices', { prices: priceList.value, quotaPrice: quotaPrice.value })
      if (res.data.ok) { priceOk.value = true; priceMsg.value = '保存成功，立即生效' }
      else { priceOk.value = false; priceMsg.value = res.data.error || '保存失败' }
    }
    catch (e: any) { priceOk.value = false; priceMsg.value = e?.response?.data?.error || '保存失败' }
    finally { priceSaving.value = false }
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
        if (data.data.saved) {
          localSystemConfig.value = { ...data.data.saved }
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
    const isAdmin = userStore.userInfo?.role === 'admin'
    // 代理能调的：卡密列表、卡密领取开关、用户列表、价格表（创建卡密会用）
    // admin 专属的：登录日志（adminOnly 内置但前端按需才调） / 系统配置 / 微信配置 —— 代理调用会 403，须按需跳过
    fetchCards()
    fetchCardClaimStatus()
    fetchUsers()
    fetchPrices()
    if (isAdmin) {
      fetchLoginLogs()
      loadSystemConfig()
      loadWxConfig()
    }
  })

  return {
    userStore,
    toast,
    router,
    activeTab,
    tabs,
    visibleTabs,
    modalVisible,
    modalConfig,
    showAlert,
    cards,
    cardsLoading,
    showCreateModal,
    newCard,
    selectedCards,
    selectAll,
    searchQuery,
    filterStatus,
    cardTypeFilter,
    cardClaimEnabled,
    cardClaimLoading,
    unusedTimeCardsCount,
    filteredCards,
    fetchCards,
    fetchCardClaimStatus,
    toggleCardClaimStatus,
    createCard,
    toggleCardStatus,
    deleteCard,
    deleteSelectedCards,
    copyCode,
    copySelectedCards,
    formatDate,
    formatDateForFile,
    getCardTypeLabel,
    getCardUnitLabel,
    getCardValueLabel,
    exportCardsToFile,
    toggleSelectAll,
    toggleSelectCard,
    users,
    usersLoading,
    userSearch,
    agentSearch,
    agentUsers,
    normalUsers,
    agentStats,
    agentStatsLoading,
    fetchAgentStats,
    fetchAllAgentStats,
    showEditModal,
    showPermissionModal,
    permissionUser,
    permissionRole,
    permissionSaving,
    permissionAccountLimit,
    permissionExpiresAt,
    permissionIsPermanent,
    selectedUser,
    editForm,
    editLoading,
    currentUsername,
    fetchUsers,
    showRechargeModal,
    rechargeTarget,
    rechargeAmount,
    openRechargeModal,
    handleRecharge,
    toggleUserStatus,
    deleteUser,
    openPermissionModal,
    savePermission,
    openEditModal,
    formatDateTimeLocal,
    handleEdit,
    getDaysLabel,
    isExpired,
    loginLogs,
    loginLogsLoading,
    loginLogsTotal,
    showClearLogsConfirm,
    clearLogsLoading,
    fetchLoginLogs,
    openClearLogsConfirm,
    confirmClearLogs,
    formatLogTime,
    getEventLabel,
    getEventClass,
    getErrorTypeLabel,
    parseBrowser,
    priceList,
    quotaPrice,
    priceSaving,
    priceMsg,
    priceOk,
    addPriceItem,
    fetchPrices,
    savePrices,
    systemConfigSaving,
    systemConfigLoading,
    localSystemConfig,
    defaultSystemConfig,
    selectedClientVersion,
    wxConfigSaving,
    localWxConfig,
    platformOptions,
    osOptions,
    loadWxConfig,
    handleSaveWxConfig,
    handleResetWxConfig,
    loadSystemConfig,
    handleSaveSystemConfig,
    handleResetSystemConfig,
  }
}
