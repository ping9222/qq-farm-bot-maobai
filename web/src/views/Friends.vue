<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import CareerHarvestSteal from '@/components/CareerHarvestSteal.vue'
import LandCard from '@/components/LandCard.vue'
import PageHero from '@/components/PageHero.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { captureAccountRequest, isAccountRequestCurrent } from '@/stores/account-selection'

const props = defineProps<{ gameSpace?: 'farm' | 'ranch', navigationDisabled?: boolean }>()
const isRanch = computed(() => props.gameSpace === 'ranch')
const route = useRoute()
const router = useRouter()

const accountStore = useAccountStore()
const friendStore = useFriendStore()
const statusStore = useStatusStore()
const toast = useToastStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const {
  friends,
  loading,
  friendLands,
  friendLandsLoading,
  friendCareer,
  blacklist,
  knownFriendGids,
  knownFriendSettingsSaving,
} = storeToRefs(friendStore)
// 现有访客读取与解析仅适配农场，牧场页面不能展示该缓存。
const interactRecords = computed(() => isRanch.value ? [] : friendStore.interactRecords)
const interactLoading = computed(() => !isRanch.value && friendStore.interactLoading)
const interactError = computed(() => isRanch.value ? '' : friendStore.interactError)
const { status, loading: statusLoading } = storeToRefs(statusStore)

const isQqAccount = computed(() => {
  const acc = currentAccount.value
  if (!acc)
    return false
  const platform = String(acc.platform || 'qq').toLowerCase()
  return platform === 'qq'
})

const knownFriendGidCount = computed(() => knownFriendGids.value.length)
const knownFriendGidSet = computed(() => new Set(knownFriendGids.value.map(Number)))
const friendGidSet = computed(() => new Set(
  friends.value
    .filter(friend => friend?.profilePending !== true)
    .map(friend => Number(friend.gid)),
))
const blacklistGidSet = computed(() => new Set(blacklist.value.map(item => Number(item.gid))))

const filteredKnownFriendGids = computed(() => {
  const keyword = gidSearchKeyword.value.trim().toLowerCase()
  const list = knownFriendGids.value.map(gid => ({
    gid: Number(gid),
    synced: friendGidSet.value.has(Number(gid)),
  }))
  if (!keyword)
    return list
  return list.filter(item => String(item.gid).includes(keyword))
})

const syncedGidCount = computed(() => filteredKnownFriendGids.value.filter(item => item.synced).length)
const unsyncedGidCount = computed(() => filteredKnownFriendGids.value.filter(item => !item.synced).length)

async function handleRemoveGidFromList(gid: number) {
  if (!currentAccountId.value)
    return
  await friendStore.removeKnownFriendGid(currentAccountId.value, gid)
}

async function handleRemoveUnsyncedGids() {
  if (!currentAccountId.value)
    return
  const unsyncedGids = filteredKnownFriendGids.value.filter(item => !item.synced).map(item => item.gid)
  if (unsyncedGids.length === 0) {
    toast.info('没有需要删除的未同步 GID')
    return
  }
  const result = await friendStore.removeUnsyncedKnownFriendGids(currentAccountId.value, unsyncedGids)
  if (result.ok && result.removedCount > 0) {
    toast.success(`已删除 ${result.removedCount} 个未同步的 GID`)
  }
}

function openGidListModal() {
  gidSearchKeyword.value = ''
  showGidListModal.value = true
}

const TABS = [
  { key: 'friends', label: '好友列表', description: '查看与管理好友列表', icon: 'i-carbon-user-multiple' },
  { key: 'blacklist', label: '好友黑名单', description: '管理拉黑的好友', icon: 'i-carbon-list' },
  { key: 'visitors', label: '最近访客', description: '查看好友来农场访客', icon: 'i-carbon-user-activity' },
  { key: 'applications', label: '好友申请', description: '处理收到的好友申请', icon: 'i-carbon-add' },
] as const

type TabKey = typeof TABS[number]['key']

const activeTab = ref<TabKey>('friends')
const displayTabs = computed(() => TABS.map(tab => ({
  ...tab,
  description: isRanch.value && tab.key === 'visitors' ? '牧场访客记录' : tab.description,
})))
function selectTab(tab: TabKey) {
  if (props.navigationDisabled)
    return
  activeTab.value = tab
  if (isRanch.value)
    router.replace({ query: { ...route.query, tab: tab === 'friends' ? undefined : tab } })
}
watch(() => route.query.tab, (tab) => {
  if (isRanch.value)
    activeTab.value = TABS.find(item => item.key === tab)?.key || 'friends'
}, { immediate: true })

const showConfirm = ref(false)
const confirmMessage = ref('')
const confirmLoading = ref(false)
const pendingAction = ref<(() => Promise<any>) | null>(null)
const avatarErrorKeys = ref<Set<string>>(new Set())
const currentTimeMs = ref(Date.now())
const searchKeyword = ref('')
const syncingVisitors = ref(false)
const showBatchAddGidModal = ref(false)
const batchGidInput = ref('')
const showOpenIdImportModal = ref(false)
const openIdImportInput = ref('')
const showGidListModal = ref(false)
const gidSearchKeyword = ref('')

// 页面挂载、账号切换和连接恢复可能在同一时刻触发多个 loadData；
// 对同一账号复用进行中的请求，避免好友列表和运行日志重复刷新。
let loadingDataAccountId = ''
let loadingDataPromise: Promise<void> | null = null

const applications = ref<any[]>([])
const applicationsLoading = ref(false)
const applicationsError = ref('')
let applicationsRequestId = 0
let pageActive = true
onBeforeUnmount(() => { pageActive = false; applicationsRequestId++ })

async function fetchApplications() {
  const id = String(currentAccountId.value || '')
  if (!id) return
  const requestId = ++applicationsRequestId
  const scope = captureAccountRequest(id)
  const current = () => pageActive && requestId === applicationsRequestId && isAccountRequestCurrent(scope)
  applicationsLoading.value = true
  applicationsError.value = ''
  try {
    const { data } = await api.get('/api/friend/applications', { headers: { 'x-account-id': id } })
    if (!current()) return
    if (!data.ok)
      throw new Error(data.error || '读取好友申请失败')
    applications.value = (Array.isArray(data.data?.entries) ? data.data.entries : [])
      .map((e: any) => ({ ...e, nick: e.nick || e.name || '', avatar: e.avatar || e.avatar_url || '', processing: false }))
      .sort((a: any, b: any) => (b.level || 0) - (a.level || 0))
  }
  catch (error) {
    if (current()) applicationsError.value = getApiErrorMessage(error, '读取好友申请失败')
  }
  finally {
    if (current()) applicationsLoading.value = false
  }
}

async function handleApplication(app: any, action: 'agree' | 'reject') {
  const id = String(currentAccountId.value || '')
  if (app.processing || !id) return
  const scope = captureAccountRequest(id)
  const current = () => pageActive && isAccountRequestCurrent(scope)
  app.processing = true
  try {
    const url = action === 'agree' ? '/api/friend/agree-application' : '/api/friend/reject-application'
    const { data } = await api.post(url, { gid: app.gid }, { headers: { 'x-account-id': id } })
    if (!current()) return
    if (data.ok) {
      toast.success(action === 'agree' ? '已同意好友申请' : '已拒绝好友申请')
      applications.value = applications.value.filter(a => a.gid !== app.gid)
    } else {
      toast.error(data.error || '操作失败')
    }
  } catch (e: any) {
    if (current()) toast.error(e.message || '操作失败')
  } finally { app.processing = false }
}

const interactFilter = ref('all')
const interactFilters = [
  { key: 'all', label: '全部' },
  { key: 'steal', label: '偷菜' },
  { key: 'help', label: '帮忙' },
  { key: 'bad', label: '捣乱' },
]

function confirmAction(msg: string, action: () => Promise<any>) {
  confirmMessage.value = msg
  pendingAction.value = action
  showConfirm.value = true
}

async function onConfirm() {
  if (pendingAction.value) {
    try {
      confirmLoading.value = true
      await pendingAction.value()
    }
    catch (e: any) {
      toast.error(e?.message || '操作失败')
    }
    finally {
      confirmLoading.value = false
      pendingAction.value = null
      showConfirm.value = false
    }
  }
  else {
    showConfirm.value = false
  }
}

const expandedFriends = ref<Set<string>>(new Set())
const currentPage = ref(1)
const pageSize = 25

const sortedFriends = computed(() => {
  return [...friends.value].sort((a: any, b: any) => {
    const levelA = Number(a?.level || 0)
    const levelB = Number(b?.level || 0)
    return levelB - levelA
  })
})

const filteredFriends = computed(() => {
  const keyword = searchKeyword.value.trim().toLowerCase()
  let list = sortedFriends.value
  if (dogFilter.value === 'hasDog') list = list.filter(f => Number(f.dogId) === 90021)
  else if (dogFilter.value === 'noDog') list = list.filter(f => Number(f.dogId) !== 90021)
  if (!keyword) return list
  return list.filter((friend: any) => {
    const name = String(friend?.name || '').toLowerCase()
    const gid = String(friend?.gid || '')
    return name.includes(keyword) || gid.includes(keyword)
  })
})

const totalPages = computed(() => Math.ceil(filteredFriends.value.length / pageSize) || 1)

const paginatedFriends = computed(() => {
  const start = (currentPage.value - 1) * pageSize
  const end = start + pageSize
  return filteredFriends.value.slice(start, end)
})

function goToPage(page: number) {
  currentPage.value = Math.max(1, Math.min(page, totalPages.value))
}

watch(searchKeyword, () => {
  currentPage.value = 1
})

const filteredInteractRecords = computed(() => {
  if (interactFilter.value === 'all')
    return interactRecords.value

  const actionTypeMap: Record<string, number> = {
    steal: 1,
    help: 2,
    bad: 3,
  }
  const targetActionType = actionTypeMap[interactFilter.value] || 0
  return interactRecords.value.filter((record: any) => Number(record?.actionType) === targetActionType)
})

const visibleInteractRecords = computed(() => filteredInteractRecords.value.slice(0, 50))

async function loadData() {
  if (!currentAccountId.value || !currentAccount.value) return
  const accountId = currentAccountId.value
  if (loadingDataPromise && loadingDataAccountId === accountId)
    return loadingDataPromise

  loadingDataAccountId = accountId
  const request = (async () => {
    await statusStore.fetchStatus(accountId)
    if (!pageActive || String(accountId) !== String(currentAccountId.value))
      return
    // 不清空旧数据，等待新数据覆盖，避免闪烁
    avatarErrorKeys.value.clear()
    if (isRanch.value) {
      await Promise.all([
        friendStore.fetchBlacklist(accountId),
        isQqAccount.value ? friendStore.fetchKnownFriendSettings(accountId) : Promise.resolve(),
      ])
      if (activeTab.value === 'applications') await fetchApplications()
      return
    }
    await Promise.all([
      friendStore.fetchFriends(accountId),
      friendStore.fetchBlacklist(accountId),
      friendStore.fetchInteractRecords(accountId),
      isQqAccount.value ? friendStore.fetchKnownFriendSettings(accountId) : Promise.resolve(),
    ])
  })()
  loadingDataPromise = request
  try {
    await request
  }
  finally {
    if (loadingDataPromise === request) {
      loadingDataPromise = null
      loadingDataAccountId = ''
    }
  }
}

useIntervalFn(() => {
  currentTimeMs.value = Date.now()
}, 30_000)

useIntervalFn(() => {
  for (const gid in friendLands.value) {
    if (friendLands.value[gid]) {
      friendLands.value[gid] = friendLands.value[gid].map((l: any) =>
        l.matureInSec > 0 ? { ...l, matureInSec: l.matureInSec - 1 } : l,
      )
    }
  }
}, 1000)

onMounted(async () => {
  if (currentAccountId.value && !currentAccount.value) await accountStore.fetchAccounts()
  loadData()
})
watch([currentAccountId, () => isRanch.value ? currentAccount.value?.running : currentAccount.value], () => { expandedFriends.value.clear(); loadData() }, { immediate: true })
watch(currentAccountId, () => {
  applicationsRequestId++
  applications.value = []
  applicationsLoading.value = false
  applicationsError.value = ''
  showConfirm.value = false
  pendingAction.value = null
})
watch(() => status.value?.connection?.connected, (c) => { if (c) loadData() })
watch(activeTab, (tab) => {
  if (tab === 'applications') void fetchApplications()
})

async function handleRefreshFriends() {
  if (!currentAccountId.value) return
  toast.info('正在刷新好友列表...')
  try {
    await api.post('/api/friends/clear-cache', {}, { headers: { 'x-account-id': currentAccountId.value } })
  } catch { }
  try {
    await friendStore.fetchFriends(currentAccountId.value, true)
    toast.success(`已刷新 ${friends.value.length} 位好友 · 🐕${guardDogCount.value} · 黑名单${blacklist.value.length}`)
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '刷新失败')
  }
}

const checkingDogs = ref(false)
const dogFilter = ref('all')
const guardDogCount = computed(() => friends.value.filter(f => Number(f.dogId) === 90021).length)

const FRIEND_DOG_NAMES: Record<number, string> = {
  90001: '田园犬',
  90002: '牧羊犬',
  90003: '斑点狗',
  90011: '柯基',
  90021: '护主犬',
  90031: '比熊犬',
}

function getFriendDogLabel(friend: any) {
  switch (String(friend?.dogStatus || '')) {
    case 'banned': return '疑似封禁'
    case 'non_friend': return '非好友'
    case 'relation_error': return '关系异常'
    case 'error': return '检测失败'
  }
  const dogId = Number(friend?.dogId || 0)
  if (dogId === 90021)
    return '护主犬'
  if (dogId > 0)
    return FRIEND_DOG_NAMES[dogId] || String(friend?.dogName || `狗狗 ${dogId}`)
  return '无狗'
}

async function handleCheckDogs() {
  if (!currentAccountId.value || checkingDogs.value) return
  checkingDogs.value = true
  try {
    toast.info('正在批量检测护主犬...')
    const { data } = await api.post('/api/friend/dog-info', {}, { headers: { 'x-account-id': currentAccountId.value }, timeout: 600000 })
    if (data.ok) {
      const guardCount = (data.friends || []).filter((f: any) => f.hasDog).length
      toast.success(`检测完成：${data.friends?.length || 0} 位好友 · 🐕${guardCount} (失败${data.failCount || 0})`)
      // 犬只检测只更新状态，不用可能被中断的检测结果覆盖完整好友列表。
      // 没有护主犬、检测失败或尚未检测到的好友都必须继续显示。
      const dogInfoByGid = new Map<string, any>((Array.isArray(data.friends) ? data.friends : []).map((item: any) => [String(item.gid), item]))
      friends.value = friends.value.map((friend: any) => {
        const dog = dogInfoByGid.get(String(friend.gid))
        if (!dog) return friend
        return {
          ...friend,
          dogId: Number(dog.dogId) || 0,
          dogName: String(dog.dogName || ''),
          dogLevel: Number(dog.dogLevel) || 0,
          dogChecked: dog.dogChecked === true,
          dogStatus: String(dog.dogStatus || ''),
          accessStatus: String(dog.accessStatus || ''),
          dogErrorCode: Number(dog.errorCode) || 0,
        }
      })
      dogFilter.value = 'all'
    } else {
      toast.error(data.error || '检测失败')
    }
  } catch (e: any) {
    toast.error(e?.message || '检测失败')
  } finally { checkingDogs.value = false }
}

function toggleFriend(friendId: string) {
  if (expandedFriends.value.has(friendId)) {
    expandedFriends.value.delete(friendId)
  }
  else {
    expandedFriends.value.clear()
    expandedFriends.value.add(friendId)
    if (currentAccountId.value) {
      friendStore.fetchFriendLands(currentAccountId.value, friendId)
    }
  }
}

async function handleOp(friendId: string, type: string, e: Event) {
  e.stopPropagation()
  if (!currentAccountId.value)
    return

  const opNames: Record<string, string> = {
    steal: '偷取',
    farm: '一键务农',
    water: '浇水',
    weed: '除草',
    bug: '除虫',
    bad: '捣乱',
  }

  if (type === 'bad') {
    confirmAction('确定对好友执行捣乱操作吗?', async () => {
      toast.info('已在捣乱中，间隔较长，请稍后返回好友土地查看')
      friendStore.operate(currentAccountId.value!, friendId, type)
      return { ok: true }
    })
  }
  else {
    confirmAction(`确定对好友执行${opNames[type] || type}操作吗?`, async () => {
      const result = await friendStore.operate(currentAccountId.value!, friendId, type)
      if (result?.ok) {
        toast.success(result.message || `${opNames[type] || type}完成`)
      }
      else {
        toast.error(result?.message || `${opNames[type] || type}失败`)
      }
      return result
    })
  }
}

async function handleToggleBlacklist(friend: any, e: Event) {
  e.stopPropagation()
  if (!currentAccountId.value)
    return
  await friendStore.toggleBlacklist(currentAccountId.value, Number(friend.gid), {
    name: String(friend?.name || '').trim(),
    avatarUrl: String(friend?.avatarUrl || friend?.avatar_url || '').trim(),
    uin: String(friend?.uin || friend?.qq || '').trim(),
  })
}

function getFriendLevel(friend: any) {
  const level = Number.parseInt(String(friend?.level ?? ''), 10)
  if (!Number.isFinite(level) || level <= 0)
    return 0
  return level
}

function getFriendGold(friend: any) {
  const gold = Number.parseInt(String(friend?.gold ?? ''), 10)
  if (!Number.isFinite(gold) || gold < 0)
    return 0
  return gold
}

function formatFriendGold(value: unknown) {
  const gold = Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(gold) || gold < 0)
    return '0'
  return gold.toLocaleString('zh-CN')
}

function getFriendLastActiveEpoch(friend: any) {
  const value = friend?.lastActiveEpoch ?? friend?.last_active_time ?? friend?.lastActiveTime
  if (value === null || value === undefined || value === '')
    return 0

  const text = String(value).trim()
  const timestamp = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : Date.parse(text) / 1000
  if (!Number.isFinite(timestamp) || timestamp <= 0)
    return 0
  return Math.floor(timestamp > 1e12 ? timestamp / 1000 : timestamp)
}

function getFriendLastActiveLabel(friend: any) {
  const lastActiveEpoch = getFriendLastActiveEpoch(friend)
  if (!lastActiveEpoch)
    return '暂无在线记录'

  const idleSeconds = Math.max(0, Math.floor(currentTimeMs.value / 1000) - lastActiveEpoch)
  if (idleSeconds < 60)
    return '刚刚在线'
  if (idleSeconds < 3600)
    return `${Math.floor(idleSeconds / 60)}分钟前在线`
  if (idleSeconds < 86400)
    return `${Math.floor(idleSeconds / 3600)}小时前在线`
  return `${Math.floor(idleSeconds / 86400)}天前在线`
}

function getFriendLastActiveTitle(friend: any) {
  const lastActiveEpoch = getFriendLastActiveEpoch(friend)
  if (!lastActiveEpoch)
    return '游戏未提供最后活跃时间'
  return `最后活跃：${new Date(lastActiveEpoch * 1000).toLocaleString('zh-CN', { hour12: false })}`
}

function getFriendLastActiveTone(friend: any) {
  const lastActiveEpoch = getFriendLastActiveEpoch(friend)
  if (!lastActiveEpoch)
    return 'is-unknown'
  return Math.max(0, Math.floor(currentTimeMs.value / 1000) - lastActiveEpoch) < 5 * 60
    ? 'is-recent'
    : 'is-stale'
}

function getFriendOnlineStatus(friend: any) {
  const lastActiveEpoch = getFriendLastActiveEpoch(friend)
  if (lastActiveEpoch) {
    return Math.max(0, Math.floor(currentTimeMs.value / 1000) - lastActiveEpoch) <= 5 * 60
      ? 'online'
      : 'offline'
  }
  if (friend?.onlineStatus === 'online' || friend?.isOnline === true)
    return 'online'
  if (friend?.onlineStatus === 'offline' || friend?.isOnline === false)
    return 'offline'
  return 'unknown'
}

function getFriendOnlineLabel(friend: any) {
  const status = getFriendOnlineStatus(friend)
  if (status === 'online')
    return '在线'
  if (status === 'offline')
    return '离线'
  return '未确认'
}

function getFriendAvatar(friend: any) {
  const direct = String(friend?.avatarUrl || friend?.avatar_url || '').trim()
  if (direct)
    return direct
  const uin = String(friend?.uin || '').trim()
  if (uin)
    return `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=100`
  return ''
}

function getFriendAvatarKey(friend: any) {
  const key = String(friend?.gid || friend?.uin || '').trim()
  return key || String(friend?.name || '').trim()
}

function canShowFriendAvatar(friend: any) {
  const key = getFriendAvatarKey(friend)
  if (!key)
    return false
  return !!getFriendAvatar(friend) && !avatarErrorKeys.value.has(key)
}

function handleFriendAvatarError(friend: any) {
  const key = getFriendAvatarKey(friend)
  if (!key)
    return
  avatarErrorKeys.value.add(key)
}

async function handleRemoveFromBlacklist(gid: number) {
  if (!currentAccountId.value)
    return
  await friendStore.toggleBlacklist(currentAccountId.value, gid)
}

async function refreshInteractRecords() {
  if (!currentAccountId.value || isRanch.value)
    return
  await friendStore.fetchInteractRecords(currentAccountId.value)
}

function getInteractAvatar(record: any) {
  return String(record?.avatarUrl || '').trim()
}

function getInteractAvatarKey(record: any) {
  const key = String(record?.visitorGid || record?.key || record?.nick || '').trim()
  return key ? `interact:${key}` : ''
}

function canShowInteractAvatar(record: any) {
  const key = getInteractAvatarKey(record)
  if (!key)
    return false
  return !!getInteractAvatar(record) && !avatarErrorKeys.value.has(key)
}

function handleInteractAvatarError(record: any) {
  const key = getInteractAvatarKey(record)
  if (!key)
    return
  avatarErrorKeys.value.add(key)
}

function getInteractBadgeClass(actionType: number) {
  if (Number(actionType) === 1)
    return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
  if (Number(actionType) === 2)
    return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300'
  if (Number(actionType) === 3)
    return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
  return 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
}

function formatInteractTime(timestamp: number) {
  const ts = Number(timestamp) || 0
  if (!ts)
    return '--'

  const date = new Date(ts)
  const now = new Date()
  const diff = now.getTime() - date.getTime()
  const minute = 60 * 1000
  const hour = 60 * minute

  if (diff >= 0 && diff < minute)
    return '刚刚'
  if (diff >= minute && diff < hour)
    return `${Math.floor(diff / minute)} 分钟前`

  const sameDay = now.getFullYear() === date.getFullYear()
    && now.getMonth() === date.getMonth()
    && now.getDate() === date.getDate()

  if (sameDay) {
    return `今天 ${date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })}`
  }

  if (now.getFullYear() === date.getFullYear()) {
    return `${date.getMonth() + 1}-${date.getDate()} ${date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })}`
  }

  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

async function handleRemoveKnownFriendGid(friend: any, e: Event) {
  e.stopPropagation()
  if (!currentAccountId.value)
    return
  const gid = Number(friend?.gid) || 0
  const name = String(friend?.name || `GID ${gid}`).trim()
  confirmAction(
    `确定将 ${name} 移出同步列表吗？后续如果最近访客再次命中，这个 GID 仍可被自动同步回来。`,
    async () => {
      await friendStore.removeKnownFriendGid(currentAccountId.value!, gid)
      await refreshFriendsAfterKnownGidChange()
      toast.success(`已移出同步列表: ${name}`)
    },
  )
}

async function refreshFriendsAfterKnownGidChange() {
  if (!currentAccountId.value)
    return
  await friendStore.fetchFriends(currentAccountId.value, true)
}

async function handleSyncFriendsFromVisitors() {
  if (!currentAccountId.value || syncingVisitors.value)
    return
  syncingVisitors.value = true
  toast.info('正在从最近访客同步好友...')
  try {
    const result = await friendStore.syncKnownFriendsFromVisitors(currentAccountId.value)
    if (!result.ok) {
      toast.error(result.error || '访客同步失败')
      return
    }
    await refreshFriendsAfterKnownGidChange()
    if (result.addedCount > 0)
      toast.success(`已从 ${result.visitorCount} 位访客中添加 ${result.addedCount} 位好友`)
    else
      toast.success(`访客同步完成，${result.visitorCount} 位访客均已在好友列表中`)
  }
  finally {
    syncingVisitors.value = false
  }
}

function parseBatchGids(input: string): number[] {
  const text = String(input || '').trim()
  if (!text)
    return []
  const gids: number[] = []
  const parts = text.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
  for (const part of parts) {
    const num = Number.parseInt(part, 10)
    if (Number.isFinite(num) && num > 0 && !gids.includes(num)) {
      gids.push(num)
    }
  }
  return gids
}

async function handleBatchAddKnownFriendGids() {
  if (!currentAccountId.value)
    return
  const gids = parseBatchGids(batchGidInput.value)
  if (gids.length === 0) {
    toast.error('请输入有效的 GID 列表')
    return
  }
  const result = await friendStore.batchAddKnownFriendGids(currentAccountId.value, gids)
  if (result.ok) {
    batchGidInput.value = ''
    showBatchAddGidModal.value = false
    await refreshFriendsAfterKnownGidChange()
    const details = []
    if (result.profileSyncCount > 0)
      details.push(`已补齐 ${result.profileSyncCount} 位资料`)
    if (result.profileSyncPendingCount > 0)
      details.push(`${result.profileSyncPendingCount} 位资料待同步`)
    if (result.profileSyncUnmappedCount > 0)
      details.push(`${result.profileSyncUnmappedCount} 位尚无 open_id 映射`)
    toast.success(`已导入 ${result.addedCount} 位好友${details.length ? `，${details.join('，')}` : ''}`)
  }
}

async function handleImportFriendOpenIds() {
  if (!currentAccountId.value || !openIdImportInput.value.trim()) return
  const result = await friendStore.importFriendOpenIds(currentAccountId.value, openIdImportInput.value)
  if (!result.ok) {
    toast.error(result.error || '未识别到有效 open_id 数据')
    return
  }
  showOpenIdImportModal.value = false
  openIdImportInput.value = ''
  await refreshFriendsAfterKnownGidChange()
  toast.success(`已导入 ${result.importedCount || 0} 条好友资料（${result.format || 'open_id'}）`)
}
</script>

<template>
  <div class="friends-page ui-page p-4">
    <PageHero title="好友" :description="isRanch ? '牧场好友与互动管理' : '同步好友、护主犬状态与互动记录'" icon="i-carbon-user-multiple" />

    <div class="friends-shell">
    <aside class="f-tabs friends-nav" aria-label="好友功能">
      <button
        v-for="tab in displayTabs"
        :key="tab.key"
        :class="['f-tab', { sel: activeTab === tab.key }]"
        :disabled="navigationDisabled && activeTab !== tab.key"
        :aria-current="activeTab === tab.key ? 'page' : undefined"
        @click="selectTab(tab.key)"
      >
        <span class="friends-tab-icon"><i :class="tab.icon" /></span>
        <span class="friends-tab-copy"><strong>{{ tab.label }}</strong><small>{{ tab.description }}</small></span>
        <span v-if="tab.key === 'blacklist' && blacklist.length" class="f-badge">{{ blacklist.length }}</span>
      </button>
    </aside>
    <section class="friends-content">

    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
    <UiStatePanel v-else-if="isRanch ? activeTab === 'visitors' && interactLoading : loading || statusLoading || interactLoading" kind="loading" title="正在加载" description="正在同步好友与互动数据" />
    <UiStatePanel v-else-if="!status?.connection?.connected" kind="error" title="账号连接已断开" description="请检查网络连接或重新启动账号" />

    <template v-else>
      <div v-if="activeTab === 'friends'" class="friends-list-panel">
        <slot name="friend-list">
        <div v-if="currentAccountId && isQqAccount" class="friend-sync-card">
          <div class="friend-sync-main">
            <div class="friend-sync-copy">
              <div class="friend-sync-title">
                <div class="i-carbon-user-profile text-lg text-amber-500" />
                <h3>
                  QQ 好友自动同步
                </h3>
                <button
                  class="friend-sync-count"
                  @click="openGidListModal"
                >
                  {{ knownFriendGidCount }}
                </button>
              </div>
              <p class="friend-sync-desc">
                QQ 新好友接口依赖已知 GID。系统会自动从最近访客补充，进入好友农场明确失败时自动移除失效 GID。
              </p>
            </div>
            <div class="friend-sync-actions">
              <button
                class="sync-action sync-visitor"
                :disabled="syncingVisitors"
                @click="handleSyncFriendsFromVisitors"
              >
                <div v-if="syncingVisitors" class="i-svg-spinners-90-ring-with-bg mr-1 inline-block align-text-bottom" />
                从访客同步
              </button>
              <button
                class="sync-action sync-gid"
                @click="showBatchAddGidModal = true"
              >
                导入好友
              </button>
              <button
                class="sync-action sync-openid"
                @click="showOpenIdImportModal = true"
              >
                导入 open_id
              </button>
            </div>
          </div>
        </div>

        <div v-if="friends.length === 0" class="friend-empty rounded-lg bg-white p-8 text-center text-gray-500 shadow dark:bg-gray-800">
          暂无好友或数据加载失败
        </div>

        <template v-else>
          <div class="friends-list-summary">
            <input v-if="activeTab === 'friends'" v-model="searchKeyword" type="text" placeholder="搜索好友..." class="f-search">
            <span class="f-count text-sm text-gray-500">
              {{ activeTab === 'friends' ? `${filteredFriends.length}/${friends.length} 名好友` : activeTab === 'blacklist' ? `${blacklist.length} 人` : activeTab === 'applications' ? `${applications.length} 个申请` : `${filteredInteractRecords.length}/${interactRecords.length} 条记录` }}
            </span>
          </div>

          <div class="friend-filter-row">
            <button v-for="d in [{key:'all',label:'全部'},{key:'hasDog',label:'护主犬 '+guardDogCount},{key:'noDog',label:'无护主犬 '+(friends.length-guardDogCount)}]" :key="d.key" :class="['friend-filter-button', { active: dogFilter===d.key }]" @click="dogFilter=d.key">{{ d.label }}</button>
            <span class="friend-filter-note">{{ friends.length }} 位好友 · 护主犬 {{ guardDogCount }} · 黑名单 {{ blacklist.length }}</span>
          </div>

          <div class="friends-list-actions">
            <button
              class="friend-tool-button"
              :disabled="loading"
              @click="handleRefreshFriends"
            >
              <div v-if="loading" class="i-svg-spinners-90-ring-with-bg mr-1 inline-block align-text-bottom" />
              刷新列表
            </button>
            <button
              class="friend-tool-button dog-check-button"
              :disabled="checkingDogs || loading"
              @click="handleCheckDogs"
            >
              <div v-if="checkingDogs" class="i-svg-spinners-90-ring-with-bg mr-1 inline-block align-text-bottom" />
              检测护主犬
            </button>
          </div>

          <div
            v-for="friend in paginatedFriends"
            :key="friend.gid"
            class="friend-card"
            :class="{ blocked: blacklistGidSet.has(Number(friend.gid)) }"
            @click="toggleFriend(friend.gid)"
          >
            <img
              v-if="canShowFriendAvatar(friend)"
              :src="getFriendAvatar(friend)"
              class="friend-avatar"
              @error="handleFriendAvatarError(friend)"
            >
            <span v-else class="friend-avatar-placeholder">{{ (friend.name || '?')[0] }}</span>

            <div class="friend-info">
              <div class="friend-name">
                {{ friend.name }}
                <span class="friend-gid">#{{ friend.gid }}</span>
                <span
                  :class="['friend-presence-tag', `is-${getFriendOnlineStatus(friend)}`]"
                  title="根据最后活跃时间估算，5 分钟内显示在线"
                >
                  {{ getFriendOnlineLabel(friend) }}
                </span>
                <span v-if="friend.hasMonthCard === true" class="friend-month-card-tag">月卡</span>
                <span v-if="blacklistGidSet.has(Number(friend.gid))" class="friend-blocked-tag">已屏蔽</span>
              </div>
              <div class="friend-meta">
                <span v-if="getFriendLevel(friend)" class="tag">Lv.{{ getFriendLevel(friend) }}</span>
                <span v-if="getFriendGold(friend)" class="tag gold">{{ formatFriendGold(friend.gold) }} 金币</span>
                <span
                  class="friend-status-tag"
                  :class="getFriendLastActiveTone(friend)"
                  :title="getFriendLastActiveTitle(friend)"
                >
                  {{ getFriendLastActiveLabel(friend) }}
                </span>
                <span v-if="Number(friend.dogId) === 90021" class="tag dog">护主犬</span>
                <span v-else class="tag dog-neutral">{{ getFriendDogLabel(friend) }}</span>
                <span v-if="friend.profilePending" class="tag pending">资料待同步</span>
              </div>
            </div>

            <div class="friend-actions">
              <button class="fbtn steal" @click="handleOp(friend.gid, 'steal', $event)">偷取</button>
              <button class="fbtn farm" @click="handleOp(friend.gid, 'farm', $event)">一键务农</button>
              <button class="fbtn bad" @click="handleOp(friend.gid, 'bad', $event)">捣乱</button>
              <button
                class="fbtn shield"
                @click="handleToggleBlacklist(friend, $event)"
              >{{ blacklistGidSet.has(Number(friend.gid)) ? '移出黑名单' : '加入黑名单' }}</button>
                <button
                  v-if="isQqAccount && knownFriendGidSet.has(Number(friend.gid))"
                  class="fbtn sync-remove"
                  @click="handleRemoveKnownFriendGid(friend, $event)"
                >
                  移出同步列表
                </button>
            </div>

            <div v-if="expandedFriends.has(friend.gid)" class="expanded-lands">
              <div v-if="friendLandsLoading[friend.gid]" class="flex justify-center py-4">
                <div class="i-svg-spinners-90-ring-with-bg text-2xl text-blue-500" />
              </div>
              <div v-else>
                <CareerHarvestSteal :career="friendCareer[friend.gid]" class="col-span-full" />
                <div v-if="!friendLands[friend.gid] || friendLands[friend.gid]?.length === 0" class="py-4 text-center text-gray-500">
                  无土地数据
                </div>
                <div v-else class="grid grid-cols-3 gap-2 sm:gap-3 md:grid-cols-5 lg:grid-cols-8">
                  <LandCard
                    v-for="land in friendLands[friend.gid]"
                    :key="land.id"
                    :land="land"
                  />
                </div>
              </div>
            </div>
          </div>

          <!-- 分页控件 -->
          <div v-if="filteredFriends.length > pageSize" class="friend-pagination mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              class="border border-gray-200 rounded bg-white px-3 py-1.5 text-sm text-gray-600 transition dark:border-gray-600 dark:bg-gray-800 hover:bg-gray-50 dark:text-gray-300 disabled:opacity-50 dark:hover:bg-gray-700"
              :disabled="currentPage === 1"
              @click="goToPage(1)"
            >
              首页
            </button>
            <button
              class="border border-gray-200 rounded bg-white px-3 py-1.5 text-sm text-gray-600 transition dark:border-gray-600 dark:bg-gray-800 hover:bg-gray-50 dark:text-gray-300 disabled:opacity-50 dark:hover:bg-gray-700"
              :disabled="currentPage === 1"
              @click="goToPage(currentPage - 1)"
            >
              上一页
            </button>
            <div class="flex items-center gap-1">
              <template v-for="p in totalPages" :key="p">
                <button
                  v-if="p === 1 || p === totalPages || (p >= currentPage - 1 && p <= currentPage + 1)"
                  class="h-8 w-8 rounded text-sm transition"
                  :class="p === currentPage
                    ? 'text-white'
                    : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'"
                  :style="p === currentPage ? { backgroundColor: 'var(--c-accent)' } : {}"
                  @click="goToPage(p)"
                >
                  {{ p }}
                </button>
                <span
                  v-else-if="p === currentPage - 2 || p === currentPage + 2"
                  class="px-1 text-gray-400"
                >...</span>
              </template>
            </div>
            <button
              class="border border-gray-200 rounded bg-white px-3 py-1.5 text-sm text-gray-600 transition dark:border-gray-600 dark:bg-gray-800 hover:bg-gray-50 dark:text-gray-300 disabled:opacity-50 dark:hover:bg-gray-700"
              :disabled="currentPage === totalPages"
              @click="goToPage(currentPage + 1)"
            >
              下一页
            </button>
            <button
              class="border border-gray-200 rounded bg-white px-3 py-1.5 text-sm text-gray-600 transition dark:border-gray-600 dark:bg-gray-800 hover:bg-gray-50 dark:text-gray-300 disabled:opacity-50 dark:hover:bg-gray-700"
              :disabled="currentPage === totalPages"
              @click="goToPage(totalPages)"
            >
              末页
            </button>
            <span class="text-sm text-gray-500 dark:text-gray-400">
              共 {{ filteredFriends.length }} 位好友
            </span>
          </div>
        </template>
        </slot>
      </div>

      <div v-else-if="activeTab === 'blacklist'" class="blacklist-panel">
        <div class="blacklist-count">共 {{ blacklist.length }} 人</div>
        <div class="blacklist-notice">
          <p>
            {{ isRanch ? '加入黑名单的好友在自动偷取和帮忙时会被跳过，与农场共用黑名单。' : '加入黑名单的好友在自动偷菜和帮助时会被跳过。' }}
          </p>
        </div>

        <div v-if="blacklist.length === 0" class="rounded-lg bg-white p-8 text-center text-gray-500 shadow dark:bg-gray-800">
          <div class="i-carbon-list mx-auto mb-3 text-4xl text-gray-300" />
          暂无黑名单好友
        </div>

        <div v-else class="blacklist-list">
          <div
            v-for="item in blacklist"
            :key="item.gid"
            class="blacklist-card"
          >
            <div class="blacklist-person">
              <div class="blacklist-avatar">
                <img
                  v-if="canShowFriendAvatar(item)"
                  :src="getFriendAvatar(item)"
                  class="h-full w-full object-cover"
                  loading="lazy"
                  @error="handleFriendAvatarError(item)"
                >
                <span v-else class="blacklist-avatar-placeholder">{{ (item.name || '?')[0] }}</span>
              </div>
              <div class="blacklist-copy">
                <strong>{{ item.name || `GID:${item.gid}` }}</strong>
                <span>({{ item.gid }})</span>
              </div>
            </div>
            <button
              class="blacklist-remove"
              @click="handleRemoveFromBlacklist(item.gid)"
            >
              移出黑名单
            </button>
          </div>
        </div>
      </div>

      <div v-else-if="activeTab === 'visitors'" class="visitors-panel">
        <UiStatePanel v-if="isRanch" kind="empty" title="牧场访客尚未接入" description="尚未适配牧场访客读取，暂不展示记录。" compact />
        <template v-else>
        <div class="visitors-count">共 {{ filteredInteractRecords.length }}/{{ interactRecords.length }} 条记录</div>
        <div class="visitor-filters">
          <button
            v-for="item in interactFilters"
            :key="item.key"
            class="visitor-filter-button"
            :class="{ active: interactFilter === item.key }"
            @click="interactFilter = item.key"
          >
            {{ item.label }}
          </button>
          <button
            class="visitor-refresh-button"
            :disabled="interactLoading"
            @click="refreshInteractRecords"
          >
            {{ interactLoading ? '刷新中...' : '刷新' }}
          </button>
        </div>

        <div v-if="!!interactError" class="rounded-lg bg-red-50 px-4 py-6 text-center text-sm text-red-600 dark:bg-red-900/20 dark:text-red-300">
          {{ interactError }}
        </div>

        <div v-else-if="visibleInteractRecords.length === 0" class="rounded-lg bg-white p-8 text-center text-gray-500 shadow dark:bg-gray-800">
          <div class="i-carbon-user-activity mx-auto mb-3 text-4xl text-gray-300" />
          暂无访客记录
        </div>

        <div v-else class="visitor-list">
          <div
            v-for="record in visibleInteractRecords"
            :key="record.key"
            class="visitor-card"
          >
            <div class="visitor-avatar">
              <img
                v-if="canShowInteractAvatar(record)"
                :src="getInteractAvatar(record)"
                class="h-full w-full object-cover"
                loading="lazy"
                @error="handleInteractAvatarError(record)"
              >
              <div v-else class="i-carbon-user-avatar text-xl text-gray-400" />
            </div>
            <div class="visitor-copy">
              <div class="visitor-main-line">
                <strong>
                  {{ record.nick || `GID:${record.visitorGid}` }}
                </strong>
                <span
                  class="visitor-action-tag"
                  :class="getInteractBadgeClass(record.actionType)"
                >
                  {{ record.actionLabel }}
                </span>
                <span v-if="record.level" class="visitor-level">
                  Lv.{{ record.level }}
                </span>
                <span v-if="record.visitorGid" class="visitor-gid">
                  GID {{ record.visitorGid }}
                </span>
              </div>
              <div class="visitor-detail">
                {{ record.actionDetail || record.actionLabel }}
              </div>
            </div>
            <time class="visitor-time">
              {{ formatInteractTime(record.serverTimeMs) }}
            </time>
          </div>

          <div v-if="filteredInteractRecords.length > visibleInteractRecords.length" class="text-center text-xs text-gray-400">
            仅展示最近 {{ visibleInteractRecords.length }} 条
          </div>
        </div>
        </template>
      </div>
      <!-- 好友申请 -->
      <div v-else-if="activeTab === 'applications'" class="space-y-4">
        <div class="flex items-center justify-between">
          <div class="text-sm text-gray-500">申请列表 {{ applications.length }}/100</div>
          <button class="rounded-lg px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:opacity-90" style="background:var(--c-accent)" :disabled="applicationsLoading" @click="fetchApplications()">{{ applicationsLoading ? '加载中...' : '刷新' }}</button>
        </div>
        <div v-if="applicationsLoading && applications.length === 0" class="flex items-center justify-center py-12 text-sm text-gray-400">加载中...</div>
        <UiStatePanel v-else-if="applicationsError" kind="error" title="读取好友申请失败" :description="applicationsError" action-label="重新读取" compact @retry="fetchApplications" />
        <div v-else-if="applications.length === 0" class="flex flex-col items-center justify-center gap-4 py-12 text-gray-400">
          <div class="i-carbon-email text-4xl"></div>
          <div class="text-sm">暂无好友申请</div>
        </div>
        <div v-else class="space-y-3">
          <div v-for="app in applications" :key="app.gid" class="flex items-center gap-3 rounded-xl border border-gray-100 bg-white/50 px-4 py-3 shadow-sm dark:border-gray-700 dark:bg-gray-800/50">
            <img v-if="app.avatar" :src="app.avatar" class="h-10 w-10 flex-shrink-0 rounded-full object-cover" @error="(e:any) => (e.target as HTMLImageElement).style.display='none'" />
            <div class="flex-1 min-w-0">
              <div class="text-sm font-medium text-gray-800 dark:text-gray-200 truncate">{{ app.nick }}</div>
              <div class="flex gap-2 text-xs text-gray-400">
                <span v-if="app.gid">GID: {{ app.gid }}</span>
                <span v-if="app.level" class="text-sm font-bold text-purple-600 dark:text-purple-400">Lv.{{ app.level }}</span>
              </div>
            </div>
            <button class="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-green-500 disabled:opacity-50 min-w-[56px]" :disabled="app.processing" @click="handleApplication(app, 'agree')">同意</button>
            <button class="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-red-500 disabled:opacity-50 min-w-[56px]" :disabled="app.processing" @click="handleApplication(app, 'reject')">拒绝</button>
          </div>
        </div>
      </div>
    </template>

    <ConfirmModal
      :show="showConfirm"
      :loading="confirmLoading"
      title="确认操作"
      :message="confirmMessage"
      @confirm="onConfirm"
      @cancel="!confirmLoading && (showConfirm = false)"
    />

    <Teleport to="body">
      <div
        v-if="showBatchAddGidModal"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        @click.self="showBatchAddGidModal = false"
      >
        <div class="max-w-lg w-full rounded-lg bg-white p-6 shadow-xl dark:bg-gray-800">
          <h3 class="mb-4 text-lg text-gray-800 font-semibold dark:text-gray-100">
            导入好友
          </h3>
          <p class="mb-3 text-sm text-gray-500 dark:text-gray-400">
            支持一行一个或用逗号/空格分隔，自动去重
          </p>
          <textarea
            v-model="batchGidInput"
            rows="8"
            placeholder="每行一个 GID，或用逗号、空格分隔&#10;例如：&#10;12345678&#10;87654321&#10;或&#10;12345678, 87654321, 11111111"
            class="mb-4 w-full border border-gray-300 rounded-lg bg-white p-3 text-sm dark:border-gray-600 focus:border-blue-500 dark:bg-gray-700 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <div class="flex justify-end gap-3">
            <button
              class="border border-gray-300 rounded-lg bg-white px-4 py-2 text-sm text-gray-700 transition dark:border-gray-600 dark:bg-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-600"
              @click="showBatchAddGidModal = false"
            >
              取消
            </button>
            <button
              class="rounded-lg px-4 py-2 text-sm text-white transition disabled:opacity-50"
              :disabled="knownFriendSettingsSaving || !batchGidInput.trim()"
              :style="{ backgroundColor: 'var(--c-accent)' }"
              @click="handleBatchAddKnownFriendGids"
            >
              <div v-if="knownFriendSettingsSaving" class="i-svg-spinners-90-ring-with-bg mr-1 inline-block align-text-bottom" />
              确认导入
            </button>
          </div>
        </div>
      </div>

      <div
        v-if="showOpenIdImportModal"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        @click.self="showOpenIdImportModal = false"
      >
        <div class="max-w-2xl w-full rounded-lg bg-white p-6 shadow-xl dark:bg-gray-800">
          <div class="mb-4 flex items-center justify-between gap-3">
            <h3 class="text-lg text-gray-800 font-semibold dark:text-gray-100">
              导入 open_id
            </h3>
            <button
              class="rounded-lg p-2 text-gray-400 transition hover:bg-gray-100 dark:hover:bg-gray-700"
              @click="showOpenIdImportModal = false"
            >
              <div class="i-carbon-close text-xl" />
            </button>
          </div>
          <p class="mb-3 text-sm text-gray-500 dark:text-gray-400">
            支持粘贴 open_id 列表、JSON、完整 Base64 或可打印的 SyncAll 抓包文本，系统会自动识别。
          </p>
          <textarea
            v-model="openIdImportInput"
            rows="10"
            placeholder="粘贴 open_id 列表或 SyncAll 抓包内容"
            class="mb-4 w-full border border-gray-300 rounded-lg bg-white p-3 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <div class="flex justify-end gap-3">
            <button
              class="border border-gray-300 rounded-lg bg-white px-4 py-2 text-sm text-gray-700 transition dark:border-gray-600 dark:bg-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-600"
              @click="showOpenIdImportModal = false"
            >
              取消
            </button>
            <button
              class="rounded-lg px-4 py-2 text-sm text-white transition disabled:opacity-50"
              :disabled="knownFriendSettingsSaving || !openIdImportInput.trim()"
              :style="{ backgroundColor: 'var(--c-accent)' }"
              @click="handleImportFriendOpenIds"
            >
              <div v-if="knownFriendSettingsSaving" class="i-svg-spinners-90-ring-with-bg mr-1 inline-block align-text-bottom" />
              开始解析并导入
            </button>
          </div>
        </div>
      </div>

      <div
        v-if="showGidListModal"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        @click.self="showGidListModal = false"
      >
        <div class="max-h-[80vh] max-w-2xl w-full flex flex-col rounded-lg bg-white shadow-xl dark:bg-gray-800">
          <div class="flex shrink-0 items-center justify-between border-b border-gray-200 p-4 dark:border-gray-700">
            <div>
              <h3 class="text-lg text-gray-800 font-semibold dark:text-gray-100">
                已导入的 GID 列表
              </h3>
              <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
                共 {{ knownFriendGidCount }} 个 GID，
                <span class="text-yellow-600 dark:text-yellow-400">已同步 {{ syncedGidCount }} 个</span>，
                <span class="text-red-600 dark:text-red-400">未同步 {{ unsyncedGidCount }} 个</span>
              </p>
            </div>
            <button
              class="rounded-lg p-2 text-gray-400 transition hover:bg-gray-100 dark:hover:bg-gray-700"
              @click="showGidListModal = false"
            >
              <div class="i-carbon-close text-xl" />
            </button>
          </div>

          <div class="shrink-0 border-b border-gray-200 p-4 dark:border-gray-700">
            <div class="flex gap-2">
              <input
                v-model="gidSearchKeyword"
                type="text"
                placeholder="搜索 GID..."
                class="flex-1 border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm dark:border-gray-600 focus:border-blue-500 dark:bg-gray-700 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
              <button
                class="shrink-0 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-700 transition dark:bg-red-900/30 hover:bg-red-200 dark:text-red-400 disabled:opacity-50 dark:hover:bg-red-900/50"
                :disabled="knownFriendSettingsSaving || unsyncedGidCount === 0"
                @click="handleRemoveUnsyncedGids"
              >
                <div v-if="knownFriendSettingsSaving" class="i-svg-spinners-90-ring-with-bg mr-1 inline-block align-text-bottom" />
                删除未同步 ({{ unsyncedGidCount }})
              </button>
            </div>
          </div>

          <div class="flex-1 overflow-y-auto p-4">
            <div v-if="filteredKnownFriendGids.length === 0" class="py-8 text-center text-gray-500 dark:text-gray-400">
              暂无数据
            </div>
            <div v-else class="grid gap-2 lg:grid-cols-3 sm:grid-cols-2">
              <div
                v-for="item in filteredKnownFriendGids"
                :key="item.gid"
                class="flex items-center justify-between border rounded-lg p-2 transition"
                :class="[
                  item.synced
                    ? 'border-yellow-300 bg-yellow-50 dark:border-yellow-700/50 dark:bg-yellow-900/20'
                    : 'border-red-300 bg-red-50 dark:border-red-700/50 dark:bg-red-900/20',
                ]"
              >
                <div class="flex items-center gap-2">
                  <span
                    class="text-sm font-mono"
                    :class="item.synced ? 'text-yellow-700 dark:text-yellow-400' : 'text-red-700 dark:text-red-400'"
                  >
                    {{ item.gid }}
                  </span>
                  <span
                    v-if="item.synced"
                    class="rounded bg-yellow-200 px-1 py-0.5 text-xs text-yellow-700 dark:bg-yellow-800/50 dark:text-yellow-300"
                  >
                    已同步
                  </span>
                  <span
                    v-else
                    class="rounded bg-red-200 px-1 py-0.5 text-xs text-red-700 dark:bg-red-800/50 dark:text-red-300"
                  >
                    未同步
                  </span>
                </div>
                <button
                  class="rounded p-1 text-gray-400 transition hover:bg-gray-200 hover:text-red-500 dark:hover:bg-gray-700"
                  :disabled="knownFriendSettingsSaving"
                  @click="handleRemoveGidFromList(item.gid)"
                >
                  <div class="i-carbon-trash-can text-sm" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
    </section>
    </div>
  </div>
</template>

<style scoped>
/* 页面头部 */
.f-title { font-size: 20px; font-weight: 700; color: #1a1d2e; margin-bottom: 16px; }
.f-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; gap: 12px; flex-wrap: wrap; }
.f-search { width: 100%; max-width: 240px; height: 32px; padding: 0 9px; border: 1px solid #e8eaef; border-radius: 7px; font-size: 13px; line-height: 30px; outline: none; color: #1a1d2e; }
.f-search:focus { border-color: #4f46e5; }
.f-search::placeholder { color: #94a3b8; }
.f-count { font-size: 13px; color: #94a3b8; }

/* 标签栏 */
.f-tabs { display: flex; gap: 6px; margin-top: 16px; margin-bottom: 20px; flex-wrap: wrap; }
.f-tab {
  padding: 7px 12px;
  border: 1px solid #e8eaef;
  border-radius: 10px;
  background: #fff;
  color: #64748b;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
  display: flex; align-items: center; gap: 6px;
  white-space: nowrap;
  min-height: 34px;
}
.f-tab:hover { background: #f1f5f9; }
.f-tab.sel { background: #3b82f6; color: #fff; border-color: #3b82f6; font-weight: 600; }
.f-badge { background: #ef4444; color: #fff; font-size: 10px; padding: 1px 6px; border-radius: 10px; font-weight: 700; }

/* 好友卡片 */
.friend-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 18px;
  background: #fff;
  border: 1px solid #e8eaef;
  border-radius: 12px;
  cursor: pointer;
  transition: box-shadow 0.15s;
  flex-wrap: wrap;
}
.friend-card:hover { box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
.friend-card.blocked { opacity: 0.5; }

.friend-avatar {
  width: 44px; height: 44px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
}
.friend-avatar-placeholder {
  width: 44px; height: 44px;
  border-radius: 50%;
  background: #4f46e5;
  color: #fff;
  display: flex; align-items: center; justify-content: center;
  font-size: 18px; font-weight: 700;
  flex-shrink: 0;
}

.friend-info { flex: 1; min-width: 0; }
.friend-name {
  font-size: 13px; font-weight: 600; color: #1a1d2e;
  display: flex; align-items: center; gap: 6px;
  flex-wrap: wrap;
}
.friend-gid { font-size: 11px; color: #94a3b8; font-weight: 400; white-space: nowrap; }
.friend-blocked-tag { font-size: 10px; background: #f1f5f9; color: #64748b; padding: 2px 6px; border-radius: 4px; white-space: nowrap; }
.friend-meta { display: flex; gap: 8px; margin-top: 4px; flex-wrap: wrap; }
.tag { font-size: 11px; padding: 2px 8px; border-radius: 4px; background: #f1f5f9; color: #64748b; white-space: nowrap; }
.tag.gold { background: #fffbeb; color: #b45309; }
.tag.dog, .tag.dog-neutral { display: inline-flex; align-items: center; justify-content: center; min-width: 48px; text-align: center; box-sizing: border-box; }
.tag.dog { background: #fee2e2; color: #dc2626; }
.tag.dog-neutral { background: #f1f5f9; color: #64748b; }
.tag.pending { background: #fff7ed; color: #c2410c; }

:global(.dark) .tag.dog-neutral { background: #334155; color: #cbd5e1; }

.friend-actions { display: flex; gap: 6px; flex-shrink: 0; flex-wrap: wrap; }
.fbtn {
  padding: 8px 14px;
  border: none;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s;
  white-space: nowrap;
  min-height: 36px;
}
.fbtn:hover { opacity: 0.8; }
.fbtn:active { transform: scale(0.96); }
.fbtn.steal { background: #dbeafe; color: #2563eb; }
.fbtn.farm { background: #dcfce7; color: #15803d; }
.fbtn.water { background: #cffafe; color: #0891b2; }
.fbtn.weed { background: #dcfce7; color: #16a34a; }
.fbtn.bug { background: #fee2e2; color: #dc2626; }
.fbtn.bad { background: #fef3c7; color: #d97706; }
.fbtn.shield { background: #f3e8ff; color: #7c3aed; }

.expanded-lands {
  border-top: 1px solid #e5e7eb;
  padding: 12px 10px;
  background: #f8f9fb;
}
@media (min-width: 640px) {
  .expanded-lands { padding: 14px 18px; }
}
</style>

<style scoped>
.friends-page { padding: 0 !important; }
.friends-page :deep(.page-hero) { margin-bottom: 8px; }
.friends-content { min-width: 0; overflow: hidden; padding: 12px; border: 1px solid var(--c-border); border-radius: 8px; background: color-mix(in srgb, var(--c-surface) 94%, transparent); box-shadow: var(--shadow); }
.f-tabs { display: grid; margin: 0; padding: 10px; gap: 6px; }
.f-tab { display: grid; width: 100%; min-height: 50px; grid-template-columns: 32px minmax(0,1fr) auto; align-items: center; gap: 8px; padding: 7px 8px; color: var(--c-text-dim); border: 0; border-radius: 8px; background: transparent; text-align: left; white-space: normal; }
.f-tab:hover { background: color-mix(in srgb, var(--c-border) 30%, transparent); }
.f-tab.sel { color: #fff; border-color: #3b82f6; background: #3b82f6; box-shadow: none; }
.friends-tab-icon { display: grid; width: 32px; height: 32px; place-items: center; border-radius: 7px; background: color-mix(in srgb, var(--c-border) 35%, transparent); font-size: 16px; }
.f-tab.sel .friends-tab-icon { background: rgba(255,255,255,.16); }
.friends-tab-copy { display: grid; min-width: 0; gap: 2px; }
.friends-tab-copy strong,.friends-tab-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.friends-tab-copy strong { font-size: 13px; font-weight: 600; }.friends-tab-copy small { font-size: 10px; font-weight: 500; opacity: .72; }
@media (max-width:1023px){.friends-content{padding:12px}.f-tabs{display:flex;overflow-x:auto}.f-tab{min-width:104px;grid-template-columns:1fr;justify-items:center;text-align:center}.friends-tab-copy small{display:none}}
@media (max-width:767px) {
  .friends-nav { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 3px; overflow: hidden; padding: 8px 5px; }
  .f-tab {
    position: relative; width: 100%; min-width: 0; min-height: 56px; height: 56px;
    grid-template-columns: minmax(0, 1fr); grid-template-rows: 22px 24px;
    place-items: center; align-content: center; gap: 4px; padding: 5px 2px; text-align: center;
  }
  .friends-tab-icon { width: 24px; height: 24px; border-radius: 0; background: transparent; font-size: 19px; }
  .f-tab.sel .friends-tab-icon { background: transparent; }
  .friends-tab-copy { display: grid; width: 100%; height: 24px; align-items: start; justify-items: center; }
  .friends-tab-copy strong { width: 100%; overflow: visible; text-overflow: clip; white-space: normal; overflow-wrap: anywhere; font-size: 12px; line-height: 1.25; }
  .friends-tab-copy small { display: none; }
  .f-badge { position: absolute; top: 4px; right: 4px; margin: 0; padding: 0 5px; line-height: 17px; }
}

/* Reference-site list composition. Business controls remain unchanged. */
.friends-content {
  padding: 12px;
  overflow: visible;
}
.friends-list-panel,
.blacklist-panel,
.visitors-panel {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}
.friends-list-summary { display: grid; order: 1; justify-items: start; gap: 10px; }
.friends-list-summary .f-search { width: min(260px, 100%); max-width: none; }
.friends-list-summary .f-count,
.blacklist-count,
.visitors-count { color: var(--c-text-dim); font-size: 13px; }
.friend-filter-row { display: flex; order: 2; align-items: center; flex-wrap: wrap; gap: 6px; }
.friend-filter-button,
.visitor-filter-button,
.visitor-refresh-button {
  min-height: 28px;
  padding: 5px 12px;
  color: var(--c-text-dim);
  border: 0;
  border-radius: 7px;
  background: color-mix(in srgb, var(--c-border) 28%, transparent);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: color .16s ease, background .16s ease;
}
.friend-filter-button.active,
.visitor-filter-button.active { color: #fff; background: #3b82f6; font-weight: 700; }
.friend-filter-note { display: none; color: var(--c-text-dim); font-size: 11px; }

.friend-sync-card {
  order: 3;
  padding: 15px 16px;
  border: 1px solid color-mix(in srgb, #f59e0b 62%, var(--c-border));
  border-radius: 9px;
  background: color-mix(in srgb, #f59e0b 5%, var(--c-surface));
  box-shadow: 0 2px 7px rgba(15, 23, 42, .05);
}
.friend-sync-main { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; }
.friend-sync-copy { min-width: 0; }
.friend-sync-title { display: flex; align-items: center; gap: 8px; }
.friend-sync-title h3 { margin: 0; color: var(--c-text); font-size: 17px; font-weight: 750; }
.friend-sync-count {
  min-height: 22px;
  padding: 2px 7px;
  color: #d97706;
  border: 0;
  border-radius: 999px;
  background: rgba(245, 158, 11, .14);
  font: inherit;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}
.friend-sync-desc { max-width: 720px; margin: 5px 0 0; color: var(--c-text-dim); font-size: 12px; line-height: 1.55; }
.friend-sync-actions { display: flex; flex: 0 0 auto; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 7px; }
.sync-action {
  min-height: 32px;
  padding: 6px 11px;
  border: 0;
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.sync-action:disabled { cursor: not-allowed; opacity: .55; }
.sync-visitor { color: #16a34a; background: rgba(34, 197, 94, .14); }
.sync-gid { color: #2563eb; background: rgba(59, 130, 246, .15); }
.sync-openid { color: #7c3aed; background: rgba(139, 92, 246, .15); }

.friends-list-actions {
  display: flex;
  order: 4;
  min-height: 54px;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--c-border);
  border-radius: 9px;
  background: color-mix(in srgb, var(--c-surface) 96%, transparent);
}
.friend-tool-button {
  min-height: 34px;
  padding: 6px 12px;
  color: var(--c-text-soft);
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-surface-soft);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.friend-tool-button:disabled { cursor: not-allowed; opacity: .55; }
.dog-check-button { color: #d97706; border-color: color-mix(in srgb, #f59e0b 55%, var(--c-border)); }
.friend-empty { order: 5; }
.friend-card {
  display: grid;
  order: 5;
  min-height: 72px;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 11px 12px;
  border-color: var(--c-border);
  border-radius: 9px;
  background: var(--c-surface);
  box-shadow: 0 2px 7px rgba(15, 23, 42, .05);
}
.friend-card:hover { border-color: var(--c-border-strong); box-shadow: 0 5px 14px rgba(15, 23, 42, .1); }
.friend-avatar,
.friend-avatar-placeholder { width: 40px; height: 40px; }
.friend-name { color: var(--c-text); font-size: 13px; }
.friend-gid { color: var(--c-text-dim); }
.friend-status-tag,
.friend-presence-tag,
.friend-month-card-tag {
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 650;
  line-height: 1.4;
  white-space: nowrap;
}
.friend-status-tag.is-recent,
.friend-status-tag.is-stale { color: #15803d; background: rgba(34, 197, 94, .14); }
.friend-status-tag.is-unknown,
.friend-month-card-tag { color: #b45309; background: rgba(245, 158, 11, .15); }
.friend-presence-tag.is-online { color: #15803d; background: rgba(34, 197, 94, .14); }
.friend-presence-tag.is-offline { color: var(--c-text-dim); background: color-mix(in srgb, var(--c-border) 34%, transparent); }
.friend-presence-tag.is-unknown { color: #b45309; background: rgba(245, 158, 11, .15); }
:global(.dark) .friend-status-tag.is-recent,
:global(.dark) .friend-status-tag.is-stale { color: #6ee7b7; background: rgba(34, 197, 94, .16); }
:global(.dark) .friend-status-tag.is-unknown,
:global(.dark) .friend-month-card-tag { color: #f7c66a; background: rgba(245, 158, 11, .16); }
:global(.dark) .friend-presence-tag.is-online { color: #6ee7b7; background: rgba(34, 197, 94, .16); }
:global(.dark) .friend-presence-tag.is-offline { color: var(--c-text-dim); background: color-mix(in srgb, var(--c-border) 34%, transparent); }
:global(.dark) .friend-presence-tag.is-unknown { color: #f7c66a; background: rgba(245, 158, 11, .16); }
.friend-meta { gap: 6px; }
.friend-actions { display: flex; justify-content: flex-end; flex-wrap: nowrap; gap: 7px; }
.friend-actions .fbtn { min-height: 30px; padding: 5px 9px; border-radius: 6px; font-size: 12px; box-shadow: none; }
.friend-actions .sync-remove { color: #d97706; background: rgba(245, 158, 11, .15); }
.expanded-lands { grid-column: 1 / -1; width: 100%; }
.friend-pagination { order: 6; }

.blacklist-count,
.visitors-count { padding: 2px 1px 0; }
.blacklist-notice {
  padding: 15px 16px;
  color: var(--c-text-dim);
  border: 1px solid var(--c-border);
  border-radius: 9px;
  background: color-mix(in srgb, var(--c-surface) 96%, transparent);
  box-shadow: 0 2px 7px rgba(15, 23, 42, .04);
}
.blacklist-notice p { margin: 0; font-size: 13px; }
.blacklist-list,
.visitor-list { display: grid; gap: 10px; }
.blacklist-card {
  display: grid;
  min-height: 72px;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
  padding: 12px 16px;
  border: 1px solid var(--c-border);
  border-radius: 9px;
  background: var(--c-surface);
  box-shadow: 0 2px 7px rgba(15, 23, 42, .05);
}
.blacklist-person { display: flex; min-width: 0; align-items: center; gap: 12px; }
.blacklist-avatar,
.visitor-avatar {
  display: grid;
  width: 42px;
  height: 42px;
  flex: 0 0 42px;
  overflow: hidden;
  place-items: center;
  border: 1px solid var(--c-border);
  border-radius: 50%;
  background: var(--c-surface-soft);
}
.blacklist-avatar-placeholder {
  color: var(--c-text-dim);
  font-size: 16px;
  font-weight: 600;
  line-height: 1;
}
.blacklist-copy { display: flex; min-width: 0; align-items: baseline; flex-wrap: wrap; gap: 7px; }
.blacklist-copy strong { overflow: hidden; color: var(--c-text); font-size: 14px; text-overflow: ellipsis; white-space: nowrap; }
.blacklist-copy span { color: var(--c-text-dim); font-size: 12px; }
.blacklist-remove {
  min-height: 32px;
  padding: 6px 11px;
  color: #ef4444;
  border: 0;
  border-radius: 6px;
  background: rgba(239, 68, 68, .14);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.visitor-filters { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.visitor-refresh-button { border-radius: 6px; }
.visitor-card {
  display: grid;
  min-height: 82px;
  grid-template-columns: 46px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 13px 16px;
  border: 1px solid var(--c-border);
  border-radius: 9px;
  background: var(--c-surface);
  box-shadow: 0 2px 7px rgba(15, 23, 42, .05);
}
.visitor-copy { min-width: 0; }
.visitor-main-line { display: flex; min-width: 0; align-items: center; flex-wrap: wrap; gap: 7px; }
.visitor-main-line strong { max-width: 100%; overflow: hidden; color: var(--c-text); font-size: 14px; text-overflow: ellipsis; white-space: nowrap; }
.visitor-action-tag,
.visitor-level { padding: 2px 7px; border-radius: 5px; font-size: 10px; font-weight: 650; }
.visitor-level { color: var(--c-text-dim); background: color-mix(in srgb, var(--c-border) 28%, transparent); }
.visitor-gid,
.visitor-time { color: var(--c-text-dim); font-size: 11px; }
.visitor-detail { margin-top: 5px; color: var(--c-text-soft); font-size: 12px; }
.visitor-time { align-self: start; padding-top: 4px; white-space: nowrap; }

@media (max-width: 1180px) {
  .friends-content { padding: 20px; }
  .friend-sync-main { flex-direction: column; }
  .friend-sync-actions { width: 100%; justify-content: flex-start; }
  .friend-actions { flex-wrap: wrap; }
}

@media (max-width: 1023px) {
  .friends-nav { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); overflow: hidden; }
  .f-tab { min-width: 0; }
  .friends-content { padding: 12px; }
}

@media (max-width: 767px) {
  .friends-page :deep(.page-hero) { margin-bottom: 8px; }
  .friends-shell { gap: 12px; }
  .friends-content { padding: 10px; border-radius: 8px; }
  .friends-list-panel,
  .blacklist-panel,
  .visitors-panel { gap: 11px; }
  .friends-list-summary { gap: 8px; }
  .friends-list-summary .f-search { width: 100%; }
  .friend-filter-row { gap: 5px; }
  .friend-filter-button,
  .visitor-filter-button,
  .visitor-refresh-button { min-height: 27px; padding: 4px 9px; font-size: 11px; }
  .friend-sync-card { padding: 12px; }
  .friend-sync-title h3 { font-size: 15px; }
  .friend-sync-desc { font-size: 11px; }
  .friend-sync-actions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .sync-action { width: 100%; min-width: 0; padding: 6px 5px; font-size: 11px; }
  .friends-list-actions { min-height: 0; padding: 8px; }
  .friend-tool-button { flex: 1; min-width: 0; padding: 6px 7px; font-size: 11px; }
  .friend-card { min-height: 0; grid-template-columns: 40px minmax(0, 1fr); gap: 9px; padding: 11px; }
  .friend-avatar,
  .friend-avatar-placeholder { width: 40px; height: 40px; }
  .friend-name { font-size: 13px; }
  .friend-meta { gap: 4px; }
  .friend-meta .tag { padding: 2px 5px; font-size: 10px; }
  .friend-actions { display: grid; width: 100%; grid-column: 1 / -1; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 5px; }
  .friend-actions .fbtn { width: 100%; min-width: 0; grid-column: span 2; padding: 6px 3px; font-size: 11px; }
  .friend-actions .fbtn.shield,
  .friend-actions .fbtn.sync-remove { grid-column: span 3; }
  .expanded-lands { padding: 10px 0 0; }
  .blacklist-card { min-height: 64px; padding: 10px 11px; }
  .blacklist-avatar,
  .visitor-avatar { width: 38px; height: 38px; flex-basis: 38px; }
  .blacklist-copy strong { font-size: 13px; }
  .blacklist-copy span { font-size: 10px; }
  .blacklist-remove { padding: 6px 8px; font-size: 11px; }
  .visitor-card { min-height: 0; grid-template-columns: 40px minmax(0, 1fr); gap: 9px; padding: 11px; }
  .visitor-main-line strong { font-size: 13px; }
  .visitor-time { grid-column: 2; justify-self: start; padding-top: 0; }
}

@media (max-width: 420px) {
  .friends-content { padding: 10px; }
  .friends-nav { padding: 6px 4px; gap: 2px; }
  .f-tab { min-height: 54px; height: 54px; padding: 5px 2px; }
  .friends-tab-copy strong { font-size: 11px; }
  .blacklist-card { align-items: start; }
  .blacklist-person { align-items: flex-start; }
  .blacklist-copy { display: grid; gap: 2px; }
}
</style>
