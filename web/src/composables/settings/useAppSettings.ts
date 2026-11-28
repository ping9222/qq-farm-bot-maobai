/* eslint-disable style/max-statements-per-line, ts/no-use-before-define */
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch, watchEffect } from 'vue'
import { useRouter } from 'vue-router'
import api from '@/api'
import { getPlatformClass, getPlatformLabel, useAccountStore } from '@/stores/account'
import { useFarmStore } from '@/stores/farm'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'
import { assignedToOtherLand, normalizeSeedAssignments } from './bagSeedAssignments'

export function useAppSettings(options: { sharedOnly?: boolean, initialTab?: 'account' | 'user' } = {}) {
  const router = useRouter()
  const accountStore = useAccountStore()
  const userStore = useUserStore()
  const settingStore = useSettingStore()
  const farmStore = useFarmStore()
  const toast = useToastStore()
  const entertainmentFriends = ref<any[]>([])
  const entertainmentFriendsLoading = ref(false)
  const scheduledBadFriendSearch = ref('')
  const scheduledBadExecuting = ref(false)

  async function executeScheduledBadNow() {
    const accountId = currentAccountId.value
    const friendGid = Number(localStrategySettings.value.scheduledBad?.friendGid) || 0
    if (!accountId) {
      toast.error('请先选择账号')
      return
    }
    if (!friendGid) {
      toast.info('请先选择要捣乱的好友')
      return
    }
    if (scheduledBadExecuting.value)
      return

    scheduledBadExecuting.value = true
    toast.info('正在执行捣乱，请稍候...')
    try {
      const res = await api.post(`/api/friend/${friendGid}/op`, { opType: 'bad' }, {
        headers: { 'x-account-id': accountId },
      })
      const result = res.data?.data || res.data || {}
      if (res.data?.ok === false || result?.ok === false) {
        toast.error(result?.message || res.data?.error || '捣乱执行失败')
        return
      }
      toast.success(result?.message || '捣乱执行完成')
    }
    catch (e: any) {
      toast.error(e?.response?.data?.error || e?.message || '捣乱执行失败')
    }
    finally {
      scheduledBadExecuting.value = false
    }
  }

  function filteredFriendOptions(keyword: string, selectedGid: number) {
    const query = keyword.trim().toLocaleLowerCase()
    return entertainmentFriends.value
      .filter((friend) => {
        if (Number(friend?.gid) <= 0)
          return false
        if (Number(friend.gid) === Number(selectedGid))
          return true
        if (!query)
          return true
        return String(friend.name || '').toLocaleLowerCase().includes(query)
          || String(friend.gid).includes(query)
      })
      .map(friend => ({
        label: `${friend.name || '未命名好友'}（GID: ${friend.gid}）`,
        value: Number(friend.gid),
      }))
  }

  async function loadEntertainmentFriends(forceSync = false) {
    if (!currentAccountId.value)
      return
    entertainmentFriendsLoading.value = true
    try {
      const res = await api.get('/api/friends', {
        headers: { 'x-account-id': currentAccountId.value },
        params: forceSync ? { forceSync: 'true' } : {},
      })
      entertainmentFriends.value = res.data?.ok && Array.isArray(res.data.data) ? res.data.data : []
    }
    catch {
      entertainmentFriends.value = []
    }
    finally {
      entertainmentFriendsLoading.value = false
    }
  }

  function selectScheduledBadFriend(value: string | number) {
    const gid = Number(value) || 0
    const friend = entertainmentFriends.value.find(item => Number(item?.gid) === gid)
    localStrategySettings.value.scheduledBad.friendGid = gid
    localStrategySettings.value.scheduledBad.friendName = friend?.name || ''
  }

  const storedActiveTab = options.sharedOnly ? options.initialTab : localStorage.getItem('settings-active-tab')
  const activeTab = ref<'account' | 'strategy' | 'automation' | 'user' | 'agent'>(
    (storedActiveTab === 'account' || storedActiveTab === 'strategy' || storedActiveTab === 'automation' || storedActiveTab === 'user' || storedActiveTab === 'agent')
      ? storedActiveTab
      : 'account',
  )

  watch(activeTab, (newTab) => {
    if (!options.sharedOnly)
      localStorage.setItem('settings-active-tab', newTab)
  })

  const tabs = [
    { key: 'account', label: '账号管理', description: '添加、删除与管理农场账号', icon: 'i-carbon-user-settings' },
    { key: 'strategy', label: '策略设置', description: '配置自动化操作的策略参数', icon: 'i-fas-cogs' },
    { key: 'automation', label: '自动控制', description: '控制任务启停与调度', icon: 'i-carbon-toggle-on' },
    { key: 'user', label: '用户管理', description: '管理账户、通知与安全设置', icon: 'i-carbon-user' },
  ]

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

  // ==================== 账号管理 ====================
  const { accounts, loading: accountsLoading, currentAccountId, currentAccount } = storeToRefs(accountStore)

  const showModal = ref(false)
  const showDeleteConfirm = ref(false)
  const deleteLoading = ref(false)
  const editingAccount = ref<any>(null)
  const accountToDelete = ref<any>(null)
  const showClearStoppedConfirm = ref(false)
  const clearStoppedLoading = ref(false)
  const refreshWxCodesLoading = ref(false)

  const isAccountOpsDisabled = computed(() => !userStore.isAdmin && userStore.isExpired)
  const quotaLimit = computed(() => {
    const limit = userStore.accountLimit
    if (limit === undefined || limit === null)
      return 3
    return limit
  })
  const isOverQuota = computed(() => {
    if (userStore.isAdmin)
      return false
    const limit = quotaLimit.value
    if (limit === -1)
      return false
    return accounts.value.length >= limit
  })
  const isAddAccountDisabled = computed(() => isAccountOpsDisabled.value || isOverQuota.value)
  const addAccountDisabledReason = computed(() => {
    if (isAccountOpsDisabled.value)
      return '账号已到期，无法添加账号'
    if (isOverQuota.value)
      return '已超过配额，无法添加账号'
    return ''
  })

  const stoppedAccounts = computed(() => accounts.value.filter((acc: any) => !acc.running))
  const stoppedAccountsCount = computed(() => stoppedAccounts.value.length)

  async function refreshAllWxCodes() {
    refreshWxCodesLoading.value = true
    try {
      const result = await accountStore.refreshAllWxCodes()
      const failedText = result.failed > 0 ? `，失败 ${result.failed} 个` : ''
      const skippedText = result.skipped > 0 ? `，跳过 ${result.skipped} 个无 wxid 账号` : ''
      showAlert(`微信 Code 刷新完成：成功 ${result.success}/${result.total}${failedText}${skippedText}`, result.failed > 0 ? 'danger' : 'primary')
    }
    catch (error: any) {
      showAlert(error?.response?.data?.error || error?.message || '刷新全部微信 Code 失败', 'danger')
    }
    finally {
      refreshWxCodesLoading.value = false
    }
  }

  onMounted(async () => {
    await accountStore.fetchAccounts()
    if (!options.sharedOnly)
      await loadStrategyPresets()
    if (!currentAccountId.value && accounts.value.length > 0 && accounts.value[0]) {
      accountStore.selectAccount(String(accounts.value[0].id))
    }
    if (currentAccountId.value) {
      await settingStore.fetchSettings(currentAccountId.value)
      if (!options.sharedOnly) {
        syncLocalStrategySettings()
        syncLocalAutomationSettings()
        await farmStore.fetchSeeds(currentAccountId.value)
        await loadEntertainmentFriends()
      }
    }
  })

  useIntervalFn(() => {
    accountStore.fetchAccounts()
  }, 3000)

  function openSettings(account: any) {
    accountStore.selectAccount(account.id)
    router.push('/settings')
  }

  async function openAddModal() {
    editingAccount.value = null
    showModal.value = true
  }

  function openEditModal(account: any) {
    editingAccount.value = { ...account }
    showModal.value = true
  }

  async function handleDelete(account: any) {
    accountToDelete.value = account
    showDeleteConfirm.value = true
  }

  async function confirmDelete() {
    if (accountToDelete.value) {
      try {
        deleteLoading.value = true
        await accountStore.deleteAccount(accountToDelete.value.id)
        accountToDelete.value = null
        showDeleteConfirm.value = false
      }
      finally {
        deleteLoading.value = false
      }
    }
  }

  async function toggleAccount(account: any) {
    if (account.running) {
      await accountStore.stopAccount(account.id)
    }
    else {
      await accountStore.startAccount(account.id)
    }
  }

  function handleSaved() {
    accountStore.fetchAccounts()
  }

  function selectAccount(account: any) {
    if (!account || !account.id)
      return
    accountStore.selectAccount(String(account.id))
  }

  function openClearStoppedConfirm() {
    if (stoppedAccountsCount.value === 0) {
      showAlert('没有已停止的账号需要清理', 'primary')
      return
    }
    showClearStoppedConfirm.value = true
  }

  async function confirmClearStopped() {
    clearStoppedLoading.value = true
    try {
      const stoppedIds = stoppedAccounts.value.map((acc: any) => acc.id)
      let deletedCount = 0
      for (const id of stoppedIds) {
        try {
          await accountStore.deleteAccount(id)
          deletedCount++
        }
        catch (e) {
          console.error(`删除账号 ${id} 失败:`, e)
        }
      }
      showClearStoppedConfirm.value = false
      showAlert(`成功清理 ${deletedCount} 个已停止的账号`, 'primary')
      await accountStore.fetchAccounts()
    }
    finally {
      clearStoppedLoading.value = false
    }
  }

  // ==================== 策略设置 ====================
  const { settings, loading: settingsLoading } = storeToRefs(settingStore)
  const { seeds } = storeToRefs(farmStore)

  const strategySaving = ref(false)
  const strategyPresets = ref<any[]>([])
  const presetsLoading = ref(false)
  const presetSaving = ref(false)

  const currentAccountName = computed(() => {
    const acc = accounts.value.find((a: any) => a.id === currentAccountId.value)
    return acc ? (acc.nick || acc.name || acc.id) : null
  })

  function getPresetConfig() {
    return JSON.parse(JSON.stringify({
      strategy: localStrategySettings.value,
      automation: localAutomationSettings.value,
    }))
  }

  async function loadStrategyPresets() {
    presetsLoading.value = true
    try {
      const res = await api.get('/api/settings/presets')
      strategyPresets.value = Array.isArray(res.data?.data) ? res.data.data : []
    }
    catch {
      strategyPresets.value = []
    }
    finally {
      presetsLoading.value = false
    }
  }

  async function saveStrategyPreset(name: string) {
    const trimmed = String(name || '').trim()
    if (!trimmed) {
      showAlert('请输入预设名称', 'danger')
      return false
    }
    presetSaving.value = true
    try {
      const res = await api.post('/api/settings/presets', { name: trimmed, config: getPresetConfig() })
      if (!res.data?.ok) {
        showAlert(res.data?.error || '保存预设失败', 'danger')
        return false
      }
      strategyPresets.value = Array.isArray(res.data.data) ? res.data.data : strategyPresets.value
      showAlert(`预设“${trimmed}”已保存`, 'primary')
      return true
    }
    catch (e: any) {
      showAlert(e?.response?.data?.error || e?.message || '保存预设失败', 'danger')
      return false
    }
    finally {
      presetSaving.value = false
    }
  }

  function applyStrategyPreset(preset: any) {
    const config = preset?.config || {}
    if (config.strategy && typeof config.strategy === 'object') {
      const strategyConfig = { ...config.strategy }
      if (strategyConfig.plantingStrategy === 'land_type') {
        strategyConfig.plantingStrategy = 'bag_priority'
        if (!Array.isArray(strategyConfig.bagPriorityLandTypes)) {
          const seedConfig = strategyConfig.landTypeSeedConfig || {}
          const landTypeKeys = ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal']
          strategyConfig.bagPriorityLandTypes = landTypeKeys.filter((key) => {
            const legacyKey = key === 'purple-gold' ? 'purple' : key
            return Number(seedConfig[key] ?? seedConfig[legacyKey]) > 0
          })
        }
        if (!strategyConfig.bagSeedFallbackStrategy) {
          strategyConfig.bagSeedFallbackStrategy = strategyConfig.landTypeFallbackStrategy === 'bag_priority'
            ? 'level'
            : strategyConfig.landTypeFallbackStrategy
        }
      }
      delete strategyConfig.landTypeFallbackStrategy
      delete strategyConfig.landTypeSeedConfig
      localStrategySettings.value = JSON.parse(JSON.stringify({ ...localStrategySettings.value, ...strategyConfig }))
    }
    if (config.automation && typeof config.automation === 'object') {
      localAutomationSettings.value = JSON.parse(JSON.stringify({
        ...localAutomationSettings.value,
        ...config.automation,
        automation: { ...localAutomationSettings.value.automation, ...(config.automation.automation || {}) },
      }))
    }
    showAlert(`已导入预设“${preset.name}”，请点击保存应用`, 'primary')
  }

  async function deleteStrategyPreset(id: string) {
    try {
      const res = await api.delete(`/api/settings/presets/${encodeURIComponent(id)}`)
      if (res.data?.ok)
        strategyPresets.value = Array.isArray(res.data.data) ? res.data.data : []
    }
    catch (e) {
      console.error('删除预设失败', e)
    }
  }

  const localStrategySettings = ref({
    plantingStrategy: 'bag_priority',
    bagPriorityLandTypes: ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal'] as string[],
    instantHarvest: { enabled: false, leadMs: 1000, retryCount: 3, retryIntervalMs: 600 },
    preferredSeedId: 0,
    bagSeedPriority: [] as number[],
    bagSeedSeparateByLand: false,
    bagSeedPriorityByLand: {} as Record<string, number[]>,
    bagSeedFallbackStrategy: 'level',
    operationDelayEnabled: false,
    plantDelayMs: 100,
    fertilizeDelayMs: 100,
    harvestDelayMs: 100,
    stealDelayMs: 100,
    intervals: { farmMin: 2, farmMax: 5, helpMin: 1, helpMax: 2, stealMin: 2, stealMax: 5 },
    friendQuietHours: { enabled: false, start: '01:00', end: '07:30' },
    fastFarming: { enabled: false, mode: 'fast', periods: [] as Array<{ id: string, start: string, end: string }>, friendDelayMinMs: 0, friendDelayMaxMs: 0, idleScanMinSec: 1, idleScanMaxSec: 1 },
    idleEntertainment: { enabled: false, returnBeforeMinutes: 1, stayHomeAfterHarvestMinutes: 3 },
    scheduledBad: { enabled: false, friendGid: 0, friendName: '', start: '03:00', end: '03:00', retrySeconds: 10 },
    friendAutomationSchedule: {
      steal: { enabled: false, start: '00:00', end: '00:00' },
      help: { enabled: false, start: '00:00', end: '00:00' },
    },
  })

  const fastFarmingModeOptions = [
    { label: '极速务农', value: 'fast' },
    { label: '沉浸式务农', value: 'immersive' },
  ]

  const scheduledBadFriendOptions = computed(() => filteredFriendOptions(
    scheduledBadFriendSearch.value,
    Number(localStrategySettings.value.scheduledBad?.friendGid) || 0,
  ))

  function addFastFarmingPeriod() {
    localStrategySettings.value.fastFarming.periods.push({ id: `period-${Date.now()}`, start: '00:00', end: '00:00' })
  }

  function removeFastFarmingPeriod(index: number) {
    localStrategySettings.value.fastFarming.periods.splice(index, 1)
  }

  const plantingStrategyOptions = [
    { label: '优先种植种子', value: 'preferred' },
    { label: '最高等级作物', value: 'level' },
    { label: '最大经验/时', value: 'max_exp' },
    { label: '最大普通肥经验/时', value: 'max_fert_exp' },
    { label: '最大净利润/时', value: 'max_profit' },
    { label: '最大普通肥净利润/时', value: 'max_fert_profit' },
    { label: '背包种子优先', value: 'bag_priority' },
  ]

  const landTypeOptions = [
    { label: '蓝晶土地', value: 'blue-crystal' },
    { label: '紫土地', value: 'purple-gold' },
    { label: '金土地', value: 'gold' },
    { label: '黑土地', value: 'black' },
    { label: '红土地', value: 'red' },
    { label: '普通土地', value: 'normal' },
  ] as const

  const BAG_FALLBACK_STRATEGY_OPTIONS = [
    { label: '最高等级作物', value: 'level' },
    { label: '最大经验/时', value: 'max_exp' },
    { label: '最大普通肥经验/时', value: 'max_fert_exp' },
    { label: '最大净利润/时', value: 'max_profit' },
    { label: '最大普通肥净利润/时', value: 'max_fert_profit' },
    { label: '优先种植种子', value: 'preferred' },
  ]

  interface BagSeedItem {
    seedId: number
    name: string
    count: number
    requiredLevel: number
    plantSize: number
    image?: string
  }

  const bagSeeds = ref<BagSeedItem[]>([])
  const bagSeedsLoading = ref(false)
  const bagSeedsError = ref<string | null>(null)
  const draggingBagSeedId = ref<number | null>(null)
  const activeBagLandType = ref('')
  const selectedBagLandTypes = computed(() => landTypeOptions.filter(land => localStrategySettings.value.bagPriorityLandTypes.includes(land.value)))
  const activeBagPriority = computed({
    get: () => localStrategySettings.value.bagSeedSeparateByLand
      ? localStrategySettings.value.bagSeedPriorityByLand[activeBagLandType.value] || []
      : localStrategySettings.value.bagSeedPriority || [],
    set: (priority: number[]) => {
      if (localStrategySettings.value.bagSeedSeparateByLand) {
        if (!selectedBagLandTypes.value.some(land => land.value === activeBagLandType.value)) return
        localStrategySettings.value.bagSeedPriorityByLand[activeBagLandType.value] = priority.filter(seedId => !assignedToOtherLand(localStrategySettings.value.bagSeedPriorityByLand, activeBagLandType.value, seedId))
      }
      else {
        localStrategySettings.value.bagSeedPriority = priority
      }
    },
  })
  const availableBagPriority = computed(() => activeBagPriority.value.filter(seedId =>
    bagSeeds.value.some(seed => seed.seedId === seedId && seed.count > 0),
  ))
  const bagAssignmentOverview = computed(() => selectedBagLandTypes.value.map(land => {
    const selected = new Set(localStrategySettings.value.bagSeedPriorityByLand[land.value] || [])
    const seeds = bagSeeds.value.filter(seed => seed.count > 0 && selected.has(seed.seedId))
      .sort((a, b) => (localStrategySettings.value.bagSeedPriorityByLand[land.value] || []).indexOf(a.seedId)
        - (localStrategySettings.value.bagSeedPriorityByLand[land.value] || []).indexOf(b.seedId))
    return { ...land, seedIds: seeds.map(seed => seed.seedId), names: seeds.map(seed => seed.name).join(' → ') }
  }))
  const activeBagLandLabel = computed(() => selectedBagLandTypes.value.find(land => land.value === activeBagLandType.value)?.label || '')

  watch(() => [localStrategySettings.value.bagPriorityLandTypes, localStrategySettings.value.bagSeedPriorityByLand], () => {
    const normalized = normalizeSeedAssignments(localStrategySettings.value.bagSeedPriorityByLand, selectedBagLandTypes.value.map(land => land.value))
    if (JSON.stringify(normalized) !== JSON.stringify(localStrategySettings.value.bagSeedPriorityByLand))
      localStrategySettings.value.bagSeedPriorityByLand = normalized
    if (!selectedBagLandTypes.value.some(land => land.value === activeBagLandType.value))
      activeBagLandType.value = selectedBagLandTypes.value[0]?.value || ''
  }, { deep: true, immediate: true })

  watch(() => [activeBagLandType.value, localStrategySettings.value.bagSeedSeparateByLand, currentAccountId.value], () => {
    draggingBagSeedId.value = null
  })

  function toggleBagLandType(landType: string, checked: boolean) {
    const selected = localStrategySettings.value.bagPriorityLandTypes
    localStrategySettings.value.bagPriorityLandTypes = checked ? [...new Set([...selected, landType])] : selected.filter(key => key !== landType)
    if (!checked) {
      const hadSeeds = (localStrategySettings.value.bagSeedPriorityByLand[landType] || []).length > 0
      delete localStrategySettings.value.bagSeedPriorityByLand[landType]
      if (hadSeeds) toast.info('已停用该土地，原分配种子已释放')
    }
  }

  const sortedBagSeeds = computed(() => {
    const priority = activeBagPriority.value
    const prioritySet = new Set(priority.map(Number))
    const indexMap = new Map<number, number>()
    priority.forEach((seedId, index) => indexMap.set(Number(seedId), index))

    const seeds = bagSeeds.value.filter(seed => seed.count > 0)
    return seeds.filter(seed => !localStrategySettings.value.bagSeedSeparateByLand || !assignedToOtherLand(localStrategySettings.value.bagSeedPriorityByLand, activeBagLandType.value, seed.seedId)).sort((a, b) => {
      const aIn = prioritySet.has(a.seedId)
      const bIn = prioritySet.has(b.seedId)
      if (aIn && !bIn)
        return -1
      if (!aIn && bIn)
        return 1
      if (aIn && bIn) {
        const aIdx = indexMap.get(a.seedId) ?? 99
        const bIdx = indexMap.get(b.seedId) ?? 99
        return aIdx - bIdx
      }
      return 0
    })
  })

  const bagSeedSections = computed(() => localStrategySettings.value.bagSeedSeparateByLand
    ? [
        { title: '已选种子 · 按顺序种植', seeds: sortedBagSeeds.value.filter(seed => isInPriority(seed.seedId)) },
        { title: '可添加的种子', seeds: sortedBagSeeds.value.filter(seed => !isInPriority(seed.seedId)) },
      ]
    : [{ title: '', seeds: sortedBagSeeds.value }])

  function getBagSeedRank(seedId: number) {
    return availableBagPriority.value.indexOf(seedId) + 1
  }

  async function fetchBagSeeds() {
    if (!currentAccountId.value)
      return
    bagSeedsLoading.value = true
    bagSeedsError.value = null
    try {
      const res = await api.get('/api/bag/seeds', {
        headers: { 'x-account-id': currentAccountId.value },
      })
      if (res.data.ok) {
        bagSeeds.value = (res.data.data || [])
      }
    }
    catch (e: any) {
      bagSeedsError.value = e.message || '加载失败'
    }
    finally {
      bagSeedsLoading.value = false
    }
  }

  function resetBagSeedPriority() {
    activeBagPriority.value = []
  }

  function getPriorityLastIndex() {
    return availableBagPriority.value.length - 1
  }

  function isInPriority(seedId: number) {
    return activeBagPriority.value.some(id => String(id) === String(seedId))
  }

  function addToPriority(seedId: number) {
    const list = [...activeBagPriority.value]
    if (!list.some(id => String(id) === String(seedId))) {
      list.push(Number(seedId))
      activeBagPriority.value = list
    }
  }

  function removeBagSeed(seedId: number) {
    const list = [...activeBagPriority.value]
    const idx = list.findIndex(id => String(id) === String(seedId))
    if (idx >= 0) {
      list.splice(idx, 1)
      activeBagPriority.value = list
    }
  }

  function moveBagSeed(seedId: number, direction: -1 | 1) {
    const visibleIndex = availableBagPriority.value.indexOf(seedId)
    const targetSeedId = availableBagPriority.value[visibleIndex + direction]
    if (visibleIndex < 0 || targetSeedId === undefined)
      return
    const nextOrder = [...activeBagPriority.value]
    const index = nextOrder.indexOf(seedId)
    const targetIndex = nextOrder.indexOf(targetSeedId)

    const temp = nextOrder[index]!
    nextOrder[index] = nextOrder[targetIndex]!
    nextOrder[targetIndex] = temp
    activeBagPriority.value = nextOrder
  }

  function startBagSeedDrag(seedId: number, event: DragEvent) {
    draggingBagSeedId.value = seedId
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', String(seedId))
    }
  }

  function dragOverBagSeed(_seedId: number, event: DragEvent) {
    if (draggingBagSeedId.value === null)
      return
    event.preventDefault()
    if (event.dataTransfer)
      event.dataTransfer.dropEffect = 'move'
  }

  function dropBagSeed(seedId: number, event: DragEvent) {
    event.preventDefault()
    const sourceSeedId = draggingBagSeedId.value
    if (!sourceSeedId || sourceSeedId === seedId) {
      draggingBagSeedId.value = null
      return
    }

    const nextOrder = [...activeBagPriority.value]
    const sourceIndex = nextOrder.indexOf(sourceSeedId)
    const targetIndex = nextOrder.indexOf(seedId)

    if (sourceIndex < 0 && targetIndex < 0) {
      nextOrder.push(sourceSeedId)
    }
    else if (sourceIndex < 0) {
      nextOrder.splice(targetIndex, 0, sourceSeedId)
    }
    else if (targetIndex < 0) {
      // 目标不在列表中，不做处理
    }
    else {
      const temp = nextOrder[sourceIndex]
      nextOrder.splice(sourceIndex, 1)
      const newTargetIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex
      nextOrder.splice(newTargetIndex, 0, temp!)
    }

    activeBagPriority.value = nextOrder
    draggingBagSeedId.value = null
  }

  watchEffect(() => {
    if (localStrategySettings.value.plantingStrategy === 'bag_priority' && currentAccountId.value) {
      fetchBagSeeds()
    }
  })

  const preferredSeedOptions = computed(() => {
    const options: { label: string, value: number, disabled?: boolean }[] = [{ label: '自动选择', value: 0, disabled: false }]
    if (seeds.value) {
      options.push(...seeds.value.map(seed => ({
        label: `${seed.requiredLevel}级 ${seed.name} (${seed.fromBag && !seed.goodsId ? `背包${seed.bagCount}颗` : `${seed.price}金`})`,
        value: seed.seedId,
        disabled: seed.locked || seed.soldOut || Number(seed.plantSize || 1) !== 1,
      })))
    }
    return options
  })

  const analyticsSortByMap: Record<string, string> = {
    max_exp: 'exp',
    max_fert_exp: 'fert',
    max_profit: 'profit',
    max_fert_profit: 'fert_profit',
  }

  const strategyPreviewLabel = ref<string | null>(null)

  watchEffect(async () => {
    let strategy = localStrategySettings.value.plantingStrategy
    if (strategy === 'preferred') {
      strategyPreviewLabel.value = null
      return
    }
    if (strategy === 'bag_priority') {
      strategy = localStrategySettings.value.bagSeedFallbackStrategy || 'level'
      if (strategy === 'preferred') {
        const preferredId = localStrategySettings.value.preferredSeedId
        if (preferredId > 0 && seeds.value) {
          const seed = seeds.value.find(s => s.seedId === preferredId)
          if (seed) {
            strategyPreviewLabel.value = `${seed.requiredLevel}级 ${seed.name}`
          }
          else {
            strategyPreviewLabel.value = '未选择优先种子'
          }
        }
        else {
          strategyPreviewLabel.value = '未选择优先种子'
        }
        return
      }
    }
    if (!seeds.value || seeds.value.length === 0) {
      strategyPreviewLabel.value = null
      return
    }
    const available = seeds.value.filter(s => !s.locked && !s.soldOut)
    if (available.length === 0) {
      strategyPreviewLabel.value = '暂无可用种子'
      return
    }
    if (strategy === 'level') {
      const best = [...available].sort((a, b) => b.requiredLevel - a.requiredLevel)[0]
      strategyPreviewLabel.value = best ? `${best.requiredLevel}级 ${best.name}` : null
      return
    }
    const sortBy = analyticsSortByMap[strategy]
    if (sortBy) {
      try {
        const res = await api.get(`/api/analytics?sort=${sortBy}`, {
          headers: { 'x-account-id': currentAccountId.value },
        })
        const rankings: any[] = res.data.ok ? (res.data.data || []) : []
        const availableIds = new Set(available.map(s => s.seedId))
        const match = rankings.find(r => availableIds.has(Number(r.seedId)))
        if (match) {
          const seed = available.find(s => s.seedId === Number(match.seedId))
          strategyPreviewLabel.value = seed ? `${seed.requiredLevel}级 ${seed.name}` : null
        }
        else {
          strategyPreviewLabel.value = '暂无匹配种子'
        }
      }
      catch {
        strategyPreviewLabel.value = null
      }
    }
  })

  function syncLocalStrategySettings() {
    if (settings.value) {
      localStrategySettings.value = JSON.parse(JSON.stringify({
        plantingStrategy: settings.value.plantingStrategy,
        bagPriorityLandTypes: settings.value.bagPriorityLandTypes ?? ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal'],
        instantHarvest: settings.value.instantHarvest ?? { enabled: false, leadMs: 1000, retryCount: 3, retryIntervalMs: 600 },
        preferredSeedId: settings.value.preferredSeedId,
        bagSeedPriority: settings.value.bagSeedPriority ?? [],
        bagSeedSeparateByLand: settings.value.bagSeedSeparateByLand === true,
        bagSeedPriorityByLand: settings.value.bagSeedPriorityByLand ?? {},
        bagSeedFallbackStrategy: settings.value.bagSeedFallbackStrategy ?? 'level',
        operationDelayEnabled: settings.value.operationDelayEnabled === true,
        plantDelayMs: settings.value.plantDelayMs ?? 100,
        fertilizeDelayMs: settings.value.fertilizeDelayMs ?? 100,
        harvestDelayMs: settings.value.harvestDelayMs ?? 100,
        stealDelayMs: settings.value.stealDelayMs ?? 100,
        intervals: settings.value.intervals,
        friendQuietHours: settings.value.friendQuietHours ?? { enabled: false, start: '01:00', end: '07:30' },
        fastFarming: settings.value.fastFarming
          ? { ...settings.value.fastFarming, mode: settings.value.fastFarming.mode || 'fast' }
          : { enabled: false, mode: 'fast', periods: [], friendDelayMinMs: 0, friendDelayMaxMs: 0, idleScanMinSec: 1, idleScanMaxSec: 1 },
        idleEntertainment: settings.value.idleEntertainment ?? { enabled: false, returnBeforeMinutes: 1, stayHomeAfterHarvestMinutes: 3 },
        scheduledBad: settings.value.scheduledBad ?? { enabled: false, friendGid: 0, friendName: '', start: '03:00', end: '03:00', retrySeconds: 10 },
        friendAutomationSchedule: settings.value.friendAutomationSchedule ?? {
          steal: { enabled: false, start: '00:00', end: '00:00' },
          help: { enabled: false, start: '00:00', end: '00:00' },
        },
      }))
    }
  }

  async function loadStrategyData() {
    if (currentAccountId.value) {
      await settingStore.fetchSettings(currentAccountId.value)
      syncLocalStrategySettings()
      await farmStore.fetchSeeds(currentAccountId.value)
    }
  }

  async function saveStrategySettings() {
    if (!currentAccountId.value)
      return
    strategySaving.value = true
    try {
      const fullSettings = {
        ...settings.value,
        ...localStrategySettings.value,
        automation: localAutomationSettings.value.automation,
      }
      const res = await settingStore.saveSettings(currentAccountId.value, fullSettings)
      if (res.ok) {
        showAlert('策略设置已保存', 'primary')
      }
      else {
        showAlert(`保存失败: ${res.error}`, 'danger')
      }
    }
    finally {
      strategySaving.value = false
    }
  }

  watch(currentAccountId, async () => {
    if (currentAccountId.value) {
      if (options.sharedOnly) {
        await settingStore.fetchSettings(currentAccountId.value)
      }
      else {
        await loadStrategyData()
        syncLocalAutomationSettings()
        await loadEntertainmentFriends()
      }
    }
  })

  // ==================== 自动控制 ====================
  const automationSaving = ref(false)

  const defaultFertilizerLandTypes = ['purple', 'gold', 'black', 'red', 'normal']
  const allFertilizerLandTypes = [...defaultFertilizerLandTypes, 'blue-crystal']

  const fertilizerLandTypeOptions = [
    { label: '蓝晶土地', value: 'blue-crystal' },
    { label: '紫土地', value: 'purple' },
    { label: '金土地', value: 'gold' },
    { label: '黑土地', value: 'black' },
    { label: '红土地', value: 'red' },
    { label: '普通土地', value: 'normal' },
  ]

  function normalizeFertilizerLandTypes(input: unknown) {
    const source = Array.isArray(input) ? input : defaultFertilizerLandTypes
    const normalized: string[] = []
    for (const item of source) {
      const value = String(item || '').trim().toLowerCase()
      if (!allFertilizerLandTypes.includes(value))
        continue
      if (normalized.includes(value))
        continue
      normalized.push(value)
    }
    return normalized
  }

  const localAutomationSettings = ref({
    automation: {
      farm: true,
      task: true,
      sell: true,
      friend: true,
      farm_push: true,
      land_upgrade: true,
      friend_steal: true,
      friend_steal_gold: false,
      friend_help: true,
      friend_bad: false,
      friend_help_exp_limit: true,
      auto_claim_skill_gifts: false,
      fertilizer_gift: false,
      fertilizer_buy_organic: false,
      fertilizer_buy_normal: false,
      fertilizer: 'none',
      skip_own_weed_bug: true,
      fertilizer_multi_season: true,
      fertilizer_land_types: [...defaultFertilizerLandTypes],
      fertilizer_phase: 'seed',
      fertilizer_smart_seconds: 300,
      auto_radish: false,
      radish_daily_limit: 100,
      auto_accept_friend: false,
      accept_friend_min_level: 1,
    },
    fertilizerBuyOrganicCount: 10,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 10,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 30,
  })

  const fertilizerOptions = [
    { label: '普通 + 有机', value: 'both' },
    { label: '普通 + 快成熟有机', value: 'smart' },
    { label: '仅普通化肥', value: 'normal' },
    { label: '仅有机化肥', value: 'organic' },
    { label: '仅快成熟有机', value: 'smart_organic' },
    { label: '仅快成熟无机', value: 'smart_normal' },
    { label: '不施肥', value: 'none' },
  ]

  const fertilizerPhaseOptions = [
    { label: '种子阶段（立即施肥）', value: 'seed' },
    { label: '发芽阶段', value: 'germination' },
    { label: '小叶阶段', value: 'small_leaves' },
    { label: '大叶阶段', value: 'large_leaves' },
    { label: '开花阶段', value: 'blooming' },
  ]

  function syncLocalAutomationSettings() {
    if (settings.value) {
      if (!settings.value.automation) {
        localAutomationSettings.value.automation = {
          farm: true,
          task: true,
          sell: true,
          friend: true,
          farm_push: true,
          land_upgrade: true,
          friend_steal: true,
          friend_steal_gold: false,
          friend_help: true,
          friend_bad: false,
          friend_help_exp_limit: true,
          auto_claim_skill_gifts: false,
          fertilizer_gift: false,
          fertilizer_buy_organic: false,
          fertilizer_buy_normal: false,
          fertilizer: 'none',
          skip_own_weed_bug: true,
          fertilizer_multi_season: true,
          fertilizer_land_types: [...defaultFertilizerLandTypes],
          fertilizer_phase: 'seed',
          fertilizer_smart_seconds: 300,
          auto_radish: false,
          radish_daily_limit: 100,
          auto_accept_friend: false,
          accept_friend_min_level: 1,
        }
      }
      else {
        const defaults = {
          farm: true,
          task: true,
          sell: true,
          friend: true,
          farm_push: true,
          land_upgrade: true,
          friend_steal: true,
          friend_steal_gold: false,
          friend_help: true,
          friend_bad: false,
          friend_help_exp_limit: true,
          auto_claim_skill_gifts: false,
          fertilizer_gift: false,
          fertilizer_buy_organic: false,
          fertilizer_buy_normal: false,
          fertilizer: 'none',
          skip_own_weed_bug: true,
          fertilizer_multi_season: true,
          fertilizer_land_types: [...defaultFertilizerLandTypes],
          fertilizer_phase: 'seed',
          fertilizer_smart_seconds: 300,
          auto_radish: false,
          radish_daily_limit: 100,
          auto_accept_friend: false,
          accept_friend_min_level: 1,
        }
        localAutomationSettings.value.automation = {
          ...defaults,
          ...settings.value.automation,
        }
      }
      localAutomationSettings.value.automation.fertilizer_land_types = normalizeFertilizerLandTypes(localAutomationSettings.value.automation.fertilizer_land_types)
      if (!localAutomationSettings.value.automation.fertilizer_phase) {
        localAutomationSettings.value.automation.fertilizer_phase = 'seed'
      }
      if (localAutomationSettings.value.automation.fertilizer_smart_seconds === undefined) {
        localAutomationSettings.value.automation.fertilizer_smart_seconds = 300
      }
      localAutomationSettings.value.fertilizerBuyOrganicCount = settings.value.fertilizerBuyOrganicCount ?? 10
      localAutomationSettings.value.fertilizerBuyOrganicThresholdHours = settings.value.fertilizerBuyOrganicThresholdHours ?? 10
      localAutomationSettings.value.fertilizerBuyNormalCount = settings.value.fertilizerBuyNormalCount ?? 10
      localAutomationSettings.value.fertilizerBuyNormalThresholdHours = settings.value.fertilizerBuyNormalThresholdHours ?? 10
      localAutomationSettings.value.fertilizerBuyCheckIntervalMinutes = settings.value.fertilizerBuyCheckIntervalMinutes ?? 30
    }
  }

  async function saveAutomationSettings() {
    if (!currentAccountId.value || automationSaving.value)
      return
    automationSaving.value = true
    try {
      const fullSettings = {
        ...settings.value,
        automation: localAutomationSettings.value.automation,
        fastFarming: localStrategySettings.value.fastFarming,
        idleEntertainment: localStrategySettings.value.idleEntertainment,
        scheduledBad: localStrategySettings.value.scheduledBad,
        friendAutomationSchedule: localStrategySettings.value.friendAutomationSchedule,
        fertilizerBuyOrganicCount: localAutomationSettings.value.fertilizerBuyOrganicCount,
        fertilizerBuyOrganicThresholdHours: localAutomationSettings.value.fertilizerBuyOrganicThresholdHours,
        fertilizerBuyNormalCount: localAutomationSettings.value.fertilizerBuyNormalCount,
        fertilizerBuyNormalThresholdHours: localAutomationSettings.value.fertilizerBuyNormalThresholdHours,
        fertilizerBuyCheckIntervalMinutes: localAutomationSettings.value.fertilizerBuyCheckIntervalMinutes,
      }
      const res = await settingStore.saveSettings(currentAccountId.value, fullSettings)
      if (res.ok) {
        showAlert('自动控制设置已保存', 'primary')
      }
      else {
        showAlert(`保存失败: ${res.error}`, 'danger')
      }
    }
    finally {
      automationSaving.value = false
    }
  }

  // ==================== 用户管理 ====================
  const passwordSaving = ref(false)

  const passwordForm = ref({
    old: '',
    new: '',
    confirm: '',
  })

  async function handleChangePassword() {
    if (!passwordForm.value.old || !passwordForm.value.new) {
      showAlert('请填写完整', 'danger')
      return
    }
    if (passwordForm.value.new !== passwordForm.value.confirm) {
      showAlert('两次密码输入不一致', 'danger')
      return
    }
    if (passwordForm.value.new.length < 4) {
      showAlert('密码长度至少4位', 'danger')
      return
    }

    passwordSaving.value = true
    try {
      const res = await userStore.changePassword(passwordForm.value.old, passwordForm.value.new)

      if (res.ok) {
        showAlert('密码修改成功，请重新登录', 'primary')
        passwordForm.value = { old: '', new: '', confirm: '' }
        setTimeout(() => {
          userStore.logout()
          window.location.href = '/login'
        }, 1500)
      }
      else {
        showAlert(`修改失败: ${res.error || '未知错误'}`, 'danger')
      }
    }
    finally {
      passwordSaving.value = false
    }
  }

  const offlineSaving = ref(false)
  const offlineTesting = ref(false)
  const offlineChannelOptions = [
    { label: 'SMTP 邮件', value: 'smtp' },
  ]
  const localOffline = ref({ ...settings.value.offlineReminder })

  watch(() => settings.value.offlineReminder, (config) => {
    if (config)
      localOffline.value = JSON.parse(JSON.stringify(config))
  }, { immediate: true, deep: true })

  async function handleSaveOffline() {
    offlineSaving.value = true
    try {
      const res = await settingStore.saveOfflineConfig(localOffline.value)
      showAlert(res.ok ? '下线通知设置已保存' : `保存失败: ${res.error || '未知错误'}`, res.ok ? 'primary' : 'danger')
    }
    finally {
      offlineSaving.value = false
    }
  }

  async function handleTestOffline() {
    offlineTesting.value = true
    try {
      const { data } = await api.post('/api/settings/offline-reminder/test', localOffline.value)
      showAlert(data?.ok ? '测试通知发送成功' : (data?.error || '测试通知发送失败'), data?.ok ? 'primary' : 'danger')
    }
    catch (error: any) {
      showAlert(error?.response?.data?.error || error?.message || '测试通知发送失败', 'danger')
    }
    finally {
      offlineTesting.value = false
    }
  }

  // ==================== 微信 Code 自动刷新 ====================
  const wxRefreshSaving = ref(false)
  const localWxRefresh = ref({ enabled: false, offlineRefreshDelaySec: 10, retryMaxCount: 3, retryIntervalSec: 60 })
  const qqRefreshSaving = ref(false)
  const localQqRefresh = ref({ enabled: false, offlineRefreshDelaySec: 10, retryMaxCount: 3, retryIntervalSec: 60 })

  const isWxAccount = computed(() => {
    const acc = currentAccount.value
    if (!acc)
      return false
    return String(acc.platform || 'qq').toLowerCase() === 'wx'
  })

  function syncWxRefreshConfig() {
    if (wxRefreshSaved)
      return
    const cfg = settingStore.wxRefreshConfig
    if (cfg && cfg.enabled !== undefined) {
      localWxRefresh.value = {
        enabled: !!cfg.enabled,
        offlineRefreshDelaySec: Math.max(10, Number(cfg.offlineRefreshDelaySec) || 10),
        retryMaxCount: 3,
        retryIntervalSec: 60,
      }
    }
  }

  let wxRefreshSaved = false

  async function handleSaveWxRefresh() {
    if (!currentAccountId.value) {
      showAlert('请先选择一个账号', 'danger')
      return false
    }
    let saved = false
    wxRefreshSaving.value = true
    try {
      wxRefreshSaved = true
      const res = await settingStore.saveWxRefreshConfig(currentAccountId.value, {
        enabled: !!localWxRefresh.value.enabled,
        offlineRefreshDelaySec: Math.max(10, Number(localWxRefresh.value.offlineRefreshDelaySec) || 10),
        retryMaxCount: 3,
        retryIntervalSec: 60,
      })
      if (res.ok)
        showAlert('微信刷新配置已保存', 'primary')
      else showAlert(`保存失败: ${res.error || '未知错误'}`, 'danger')
      saved = res.ok
    }
    finally { wxRefreshSaving.value = false; wxRefreshSaved = false }
    return saved
  }

  watch(() => settingStore.wxRefreshConfig, syncWxRefreshConfig, { deep: true })

  function syncQqRefreshConfig() {
    if (qqRefreshSaved)
      return
    const cfg = settingStore.qqRefreshConfig
    if (cfg && cfg.enabled !== undefined) {
      localQqRefresh.value = {
        enabled: !!cfg.enabled,
        offlineRefreshDelaySec: Math.min(1800, Math.max(10, Number(cfg.offlineRefreshDelaySec) || 10)),
        retryMaxCount: 3,
        retryIntervalSec: 60,
      }
    }
  }

  let qqRefreshSaved = false

  async function handleSaveQqRefresh() {
    if (!currentAccountId.value) {
      showAlert('请先选择一个账号', 'danger')
      return false
    }
    let saved = false
    qqRefreshSaving.value = true
    try {
      qqRefreshSaved = true
      const res = await settingStore.saveQqRefreshConfig(currentAccountId.value, {
        enabled: !!localQqRefresh.value.enabled,
        offlineRefreshDelaySec: Math.min(1800, Math.max(10, Number(localQqRefresh.value.offlineRefreshDelaySec) || 10)),
        retryMaxCount: 3,
        retryIntervalSec: 60,
      })
      if (res.ok)
        showAlert('QQ 重连配置已保存', 'primary')
      else showAlert(`保存失败: ${res.error || '未知错误'}`, 'danger')
      saved = res.ok
    }
    finally { qqRefreshSaving.value = false; qqRefreshSaved = false }
    return saved
  }

  watch(() => settingStore.qqRefreshConfig, syncQqRefreshConfig, { deep: true })

  // Load only the reconnect settings for the selected platform and account.
  watch([currentAccountId, isWxAccount], ([id, isWx]) => {
    if (!id)
      return
    if (isWx)
      settingStore.fetchWxRefreshConfig(String(id))
    else
      settingStore.fetchQqRefreshConfig(String(id))
  }, { immediate: true })

  return {
    router,
    accountStore,
    userStore,
    settingStore,
    farmStore,
    toast,
    entertainmentFriends,
    entertainmentFriendsLoading,
    scheduledBadFriendSearch,
    scheduledBadExecuting,
    executeScheduledBadNow,
    filteredFriendOptions,
    loadEntertainmentFriends,
    selectScheduledBadFriend,
    activeTab,
    tabs,
    modalVisible,
    modalConfig,
    showAlert,
    accounts,
    accountsLoading,
    currentAccountId,
    currentAccount,
    showModal,
    showDeleteConfirm,
    deleteLoading,
    editingAccount,
    accountToDelete,
    showClearStoppedConfirm,
    clearStoppedLoading,
    refreshWxCodesLoading,
    isAccountOpsDisabled,
    quotaLimit,
    isOverQuota,
    isAddAccountDisabled,
    addAccountDisabledReason,
    stoppedAccounts,
    stoppedAccountsCount,
    refreshAllWxCodes,
    openSettings,
    openAddModal,
    openEditModal,
    handleDelete,
    confirmDelete,
    toggleAccount,
    handleSaved,
    selectAccount,
    openClearStoppedConfirm,
    confirmClearStopped,
    settings,
    settingsLoading,
    seeds,
    strategySaving,
    strategyPresets,
    presetsLoading,
    presetSaving,
    loadStrategyPresets,
    saveStrategyPreset,
    applyStrategyPreset,
    deleteStrategyPreset,
    currentAccountName,
    localStrategySettings,
    fastFarmingModeOptions,
    scheduledBadFriendOptions,
    addFastFarmingPeriod,
    removeFastFarmingPeriod,
    plantingStrategyOptions,
    landTypeOptions,
    BAG_FALLBACK_STRATEGY_OPTIONS,
    bagSeeds,
    bagSeedsLoading,
    bagSeedsError,
    draggingBagSeedId,
    sortedBagSeeds,
    activeBagLandType,
    activeBagLandLabel,
    activeBagPriority,
    selectedBagLandTypes,
    bagAssignmentOverview,
    bagSeedSections,
    getBagSeedRank,
    toggleBagLandType,
    fetchBagSeeds,
    resetBagSeedPriority,
    getPriorityLastIndex,
    isInPriority,
    addToPriority,
    removeBagSeed,
    moveBagSeed,
    startBagSeedDrag,
    dragOverBagSeed,
    dropBagSeed,
    preferredSeedOptions,
    analyticsSortByMap,
    strategyPreviewLabel,
    syncLocalStrategySettings,
    loadStrategyData,
    saveStrategySettings,
    automationSaving,
    allFertilizerLandTypes,
    fertilizerLandTypeOptions,
    normalizeFertilizerLandTypes,
    localAutomationSettings,
    fertilizerOptions,
    fertilizerPhaseOptions,
    syncLocalAutomationSettings,
    saveAutomationSettings,
    passwordSaving,
    passwordForm,
    handleChangePassword,
    offlineSaving,
    offlineTesting,
    offlineChannelOptions,
    localOffline,
    handleSaveOffline,
    handleTestOffline,
    wxRefreshSaving,
    localWxRefresh,
    qqRefreshSaving,
    localQqRefresh,
    isWxAccount,
    syncWxRefreshConfig,
    wxRefreshSaved,
    handleSaveWxRefresh,
    syncQqRefreshConfig,
    qqRefreshSaved,
    handleSaveQqRefresh,
    getPlatformClass,
    getPlatformLabel,
  }
}
