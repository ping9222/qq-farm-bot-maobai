<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api from '@/api'
import PageHero from '@/components/PageHero.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const toast = useToastStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const statusStore = useStatusStore()
const { logs: runtimeLogs } = storeToRefs(statusStore)

interface DogSkill { skillId?: number; name: string; description: string; dailyLimit?: number; usedCount?: number; remainingCount?: number; triggerRate?: number }
interface DogSkin { id: number; name: string; image?: string; owned: boolean; equipped?: boolean; rarity?: number; desc?: string }
interface DogItem { id: number; name: string; customName?: string; custom_name?: string; level: number; owned: boolean; active?: boolean; activatable?: boolean; price?: number; desc?: string; rarity?: number; rarityLabel?: string; effectDesc?: string; obtainCondition?: string; skills?: DogSkill[]; skins?: DogSkin[]; equippedSkinId?: number }
interface FoodItem { id: number; count: number; name?: string; image?: string; duration?: number; durationDays?: number }
interface ProtectLog { time?: number; name?: string; result?: number; avatar?: string; duration?: number; timestamp?: number; gold?: number; status?: number }
interface DogSkillState { skillId: number; dailyTriggeredCount: number; dailyLimit: number; dailyRemaining: number; dogId: number }
interface PetScheduleSlot { time: string; dogId: number }
interface PetScheduleConfig { enabled: boolean; slots: PetScheduleSlot[] }

const loading = ref(false)
const dogs = ref<DogItem[]>([])
const deployedId = ref(0)
const foodSeconds = ref(0)
const protectSeconds = ref(0)
const maxProtectSeconds = ref(30 * 86400)
const remainingDuration = ref(0)
const pendingGiftCount = ref<number | null>(null)
const skillCatalog = ref<any>(null)
const foods = ref<FoodItem[]>([])
const skillStates = ref<DogSkillState[]>([])
const claimableGifts = ref<number | null>(null)
const foodBagCounts = ref<Record<number, number>>({})
const feedCounts = ref<Record<number, number>>({ 90004: 1, 90005: 1, 90006: 1 })
const protectLogs = ref<ProtectLog[]>([])
const loadingLogs = ref(false)
const claimGiftLoading = ref(false)
const autoClaimSkillGifts = ref(false)
const autoClaimSaving = ref(false)
const feedingId = ref<number | null>(null)
const deployLoading = ref<number | null>(null)
const renameEditing = ref(false)
const renameValue = ref('')
const renameLoading = ref(false)
const customDogNames = ref<Record<number, string>>({})
const skinPanelOpen = ref(false)
const skinLoadingId = ref<number | null>(null)
const selectedDogId = ref(0)
const protectLogPage = ref(1)
const PROTECT_LOG_PAGE_SIZE = 4
type DogSection = 'overview' | 'food' | 'logs' | 'rewards'
const activeSection = ref<DogSection>('overview')
const petSchedule = ref<PetScheduleConfig>({ enabled: false, slots: [] })
const petScheduleLoading = ref(false)
const petScheduleSaving = ref(false)
const petScheduleError = ref('')
let dogInfoRequestAccountId: string | null = null
let lastPetScheduleLogKey = ''
const dogSections: Array<{ key: DogSection, label: string, description: string, icon: string }> = [
  { key: 'overview', label: '狗狗总览', description: '查看与管理守护狗狗', icon: 'i-fas-dog' },
  { key: 'food', label: '狗粮管理', description: '查看库存并喂食', icon: 'i-carbon-inventory-management' },
  { key: 'logs', label: '守护日志', description: '查看防护日志记录', icon: 'i-carbon-list' },
  { key: 'rewards', label: '护主奖励', description: '领取护主犬技能奖励', icon: 'i-carbon-gift' },
]

const foodInfo: Record<number, { name: string; img: string; duration: number }> = {
  90004: { name: '普通狗粮', img: '/dogfood/90004_dog_food_1.png', duration: 1 },
  90005: { name: '中级狗粮', img: '/dogfood/90005_dog_food_3.png', duration: 3 },
  90006: { name: '高级狗粮', img: '/dogfood/90006_dog_food_5.png', duration: 5 },
}

const MAX_FOOD_SECONDS = 30 * 86400

const rarityNames: Record<number, string> = { 2: '稀有', 3: '珍品', 4: '天工' }
const rarityColors: Record<number, string> = {
  2: 'bg-blue-100 text-blue-700',
  3: 'bg-purple-100 text-purple-700',
  4: 'bg-amber-100 text-amber-700',
}
const nameColors: Record<number, string> = {
  2: 'text-blue-600',
  3: 'text-purple-600',
  4: 'text-amber-600',
}
const descColors: Record<number, string> = {
  0: 'text-gray-600',
  1: 'text-gray-600',
  2: 'text-blue-500/70',
  3: 'text-purple-500/70',
  4: 'text-amber-500/70',
}
function rarityLabel(r: number) { return rarityNames[r] || '' }

const dogicons: Record<number, string> = {
  90001: '/dogicons/90001.png',
  90002: '/dogicons/90002.png',
  90003: '/dogicons/90003.png',
  90011: '/dogicons/90011.png',
  90021: '/dogicons/90021.png',
  90031: '/dogicons/90031.png',
}

const dogNames: Record<number, string> = {
  90001: '田园犬', 90002: '牧羊犬', 90003: '斑点狗',
  90011: '柯基', 90021: '护主犬', 90031: '比熊犬',
}

const error = ref('')

function customDogNamesStorageKey(accountId = currentAccountId.value) {
  return accountId ? `farm:dog-custom-names:${String(accountId)}` : ''
}

function loadCustomDogNames(accountId = currentAccountId.value): Record<number, string> {
  if (typeof window === 'undefined') return {}
  const key = customDogNamesStorageKey(accountId)
  if (!key) return {}
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) || '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved)
      .map(([dogId, name]) => [Number(dogId), String(name || '').trim()])
      .filter(([dogId, name]) => Number(dogId) > 0 && Boolean(name)))
  } catch (_) {
    return {}
  }
}

function persistCustomDogNames() {
  if (typeof window === 'undefined') return
  const key = customDogNamesStorageKey()
  if (!key) return
  try { window.localStorage.setItem(key, JSON.stringify(customDogNames.value)) } catch (_) {}
}

function dogBaseName(dog: DogItem | null | undefined) {
  if (!dog) return ''
  return dogNames[dog.id] || String(dog.name || '').trim() || `ID:${dog.id}`
}

function dogCustomName(dog: DogItem | null | undefined) {
  if (!dog) return ''
  return String(dog.customName || customDogNames.value[dog.id] || '').trim()
}

function dogDisplayName(dog: DogItem | null | undefined) {
  const baseName = dogBaseName(dog)
  const customName = dogCustomName(dog)
  return customName && customName !== baseName ? `${baseName} -（${customName}）` : baseName
}

function formatFullTime(seconds: number) {
  if (!seconds) return '0天0时0分'
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return `${d}天${h}时${m}分`
}

const selectedDog = computed(() => {
  return dogs.value.find(dog => dog.id === selectedDogId.value)
    || dogs.value.find(dog => dog.id === deployedId.value)
    || dogs.value[0]
    || null
})

const selectedDogGrade = computed(() => {
  const dog = selectedDog.value
  if (!dog) return null
  const r = dog.rarity || 2
  return {
    label: rarityNames[r] || '',
    class: rarityColors[r] || '',
    nameClass: nameColors[r] || '',
    descClass: descColors[r] || '',
  }
})

const selectedDogSkinName = computed(() => {
  const dog = selectedDog.value
  if (!dog?.equippedSkinId) return ''
  return dog.skins?.find(skin => skin.id === dog.equippedSkinId)?.name || '装扮'
})

const ownedDogCount = computed(() => dogs.value.filter(dog => dog.owned).length)
const dogFoodStockCount = computed(() => Object.values(foodBagCounts.value).reduce((total, count) => total + Math.max(0, Number(count) || 0), 0))
const dogFoodStockSeconds = computed(() => Object.entries(foodBagCounts.value).reduce((total, [foodId, count]) => {
  const durationDays = foodInfo[Number(foodId)]?.duration || 0
  return total + Math.max(0, Number(count) || 0) * durationDays * 86400
}, 0))
function dogProbability(dog: DogItem | null) {
  const match = `${dog?.effectDesc || ''} ${dog?.desc || ''}`.match(/(\d+(?:\.\d+)?)%/)
  return match ? `${match[1]}%` : '--'
}

const selectedDogProbability = computed(() => dogProbability(selectedDog.value))

const protectLogTotalPages = computed(() => Math.max(1, Math.ceil(protectLogs.value.length / PROTECT_LOG_PAGE_SIZE)))
const pagedProtectLogs = computed(() => {
  const start = (protectLogPage.value - 1) * PROTECT_LOG_PAGE_SIZE
  return protectLogs.value.slice(start, start + PROTECT_LOG_PAGE_SIZE)
})

const tongQiSkillState = computed(() => skillStates.value.find(skill => skill.skillId === 2001) || null)

function formatTimeDate(ts: number): string {
  if (!ts) return ''
  return new Date(ts * 1000).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function dogStatusLabel(dog: DogItem) {
  if (!dog.owned) return '未激活'
  return deployedId.value === dog.id ? '守护中' : '已激活'
}

async function activateDog(dogId: number) {
  if (!currentAccountId.value) return
  deployLoading.value = dogId
  try {
    const { data } = await api.post('/api/dog/activate', { dogId }, { headers: { 'x-account-id': currentAccountId.value } })
    if (data.ok) { toast.success('宠物已激活'); await fetchDogInfo() }
    else toast.error(data.error || '激活失败')
  } catch (e: any) { toast.error(e.message || '激活失败') }
  finally { deployLoading.value = null }
}

function selectDog(dogId: number) {
  selectedDogId.value = dogId
}

function openSkinPanel(dogId: number) {
  selectedDogId.value = dogId
  skinPanelOpen.value = true
}

function startRename() {
  if (!selectedDog.value || !selectedDog.value.owned) return
  renameValue.value = dogCustomName(selectedDog.value)
  renameEditing.value = true
}

function cancelRename() {
  renameEditing.value = false
  renameValue.value = ''
}

async function submitRename() {
  if (!currentAccountId.value || !selectedDog.value || renameLoading.value) return
  const dogId = selectedDog.value.id
  const customName = renameValue.value.trim()
  if (!customName) { toast.error('宠物名称不能为空'); return }
  if (Array.from(customName).length > 12) { toast.error('宠物名称不能超过 12 个字符'); return }
  renameLoading.value = true
  try {
    const { data } = await api.post('/api/dog/rename', {
      dogId,
      customName,
    }, { headers: { 'x-account-id': currentAccountId.value } })
    if (data.ok) {
      customDogNames.value[dogId] = customName
      persistCustomDogNames()
      dogs.value = dogs.value.map(dog => dog.id === dogId ? { ...dog, customName } : dog)
      toast.success('宠物名称已更新')
      cancelRename()
      await fetchDogInfo()
    } else toast.error(data.error || '宠物改名失败')
  } catch (e: any) { toast.error(e?.response?.data?.error || e.message || '宠物改名失败') }
  finally { renameLoading.value = false }
}

async function equipSkin(skinId: number) {
  if (!currentAccountId.value || !selectedDog.value || skinLoadingId.value !== null) return
  const skin = selectedDog.value.skins?.find(item => item.id === skinId)
  if (skinId > 0 && !skin?.owned) {
    toast.error('该装扮尚未拥有')
    return
  }
  skinLoadingId.value = skinId
  try {
    const { data } = await api.post('/api/dog/equip-skin', {
      dogId: selectedDog.value.id,
      skinId,
    }, { headers: { 'x-account-id': currentAccountId.value } })
    if (data.ok) {
      toast.success(skinId > 0 ? '宠物装扮已换上' : '宠物装扮已卸下')
      await fetchDogInfo()
    } else toast.error(data.error || '宠物装扮操作失败')
  } catch (e: any) { toast.error(e?.response?.data?.error || e.message || '宠物装扮操作失败') }
  finally { skinLoadingId.value = null }
}

function setProtectLogPage(page: number) {
  protectLogPage.value = Math.max(1, Math.min(protectLogTotalPages.value, page))
}

function protectLogMessage(log: ProtectLog) {
  if (log.timestamp === 1 && log.duration === 1)
    return '宠物发动技能获得【同气连枝】× 1'
  const count = Math.max(0, Number(log.timestamp) || 0)
  const gold = Math.max(0, Number(log.duration) || 0)
  return `被护主犬咬了${count}次，拦截了${gold}金币`
}

// const resultNames: Record<number, string> = { 1: '击退', 2: '保护' }

async function fetchDogInfo() {
  const accountId = currentAccountId.value
  if (!accountId || currentAccount.value?.running !== true || dogInfoRequestAccountId === accountId) return
  dogInfoRequestAccountId = accountId
  loading.value = true; error.value = ''
  try {
    const { data } = await api.get('/api/dog/info', { headers: { 'x-account-id': accountId } })
    if (currentAccountId.value !== accountId) return
    if (data.ok && data.data) {
      const previousDeployedId = deployedId.value
      const nextDeployedId = Number(data.data.deployedId) || 0
      const incomingDogs = (Array.isArray(data.data.dogs) ? data.data.dogs : []) as DogItem[]
      let apiNamesChanged = false
      for (const dog of incomingDogs) {
        const apiCustomName = String(dog?.customName || dog?.custom_name || '').trim()
        if (apiCustomName && Number(dog?.id) > 0) {
          customDogNames.value[Number(dog.id)] = apiCustomName
          apiNamesChanged = true
        }
      }
      if (apiNamesChanged) persistCustomDogNames()
      dogs.value = incomingDogs.map(dog => ({
        ...dog,
        customName: String(dog?.customName || dog?.custom_name || customDogNames.value[Number(dog?.id)] || '').trim() || undefined,
      }))
      deployedId.value = nextDeployedId
      foodSeconds.value = data.data.foodSeconds || 0
      protectSeconds.value = data.data.protectSeconds || 0
      foods.value = data.data.foods || []
      maxProtectSeconds.value = Number(data.data.maxProtectSeconds || data.data.protectSeconds || maxProtectSeconds.value)
      remainingDuration.value = Number(data.data.remainingDuration || data.data.foodSeconds || 0)
      pendingGiftCount.value = data.data.pendingGiftCount == null ? null : Math.max(0, Number(data.data.pendingGiftCount) || 0)
      skillCatalog.value = data.data.skillCatalog || null
      skillStates.value = data.data.skillStates || []
      claimableGifts.value = data.data.claimableGifts === null || data.data.claimableGifts === undefined
        ? null
        : Math.max(0, Number(data.data.claimableGifts) || 0)
      if (previousDeployedId !== nextDeployedId && (selectedDogId.value === previousDeployedId || selectedDogId.value === 0)) {
        selectedDogId.value = nextDeployedId
      }
      if (!dogs.value.some(dog => dog.id === selectedDogId.value)) {
        selectedDogId.value = nextDeployedId
          || dogs.value.find(dog => dog.owned)?.id
          || dogs.value[0]?.id
          || 0
      }
      const counts: Record<number, number> = {}
      for (const food of foods.value)
        counts[food.id] = Math.max(0, Number(food.count) || 0)
      if (Object.keys(counts).length)
        foodBagCounts.value = counts
    } else { error.value = data.error || '获取失败' }
  } catch (e: any) { error.value = e.message || '网络错误' }
  finally {
    if (dogInfoRequestAccountId === accountId) {
      dogInfoRequestAccountId = null
      loading.value = false
    }
  }
}

watch(runtimeLogs, (entries) => {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || currentAccount.value?.running !== true) {
    return
  }
  const scheduleLog = entries.slice().reverse().find((entry: any) => {
    return String(entry?.accountId || entry?.id || '') === accountId
      && String(entry?.meta?.event || entry?.event || '') === 'pet_schedule'
      && String(entry?.meta?.result || entry?.result || '') === 'success'
  })
  if (!scheduleLog) {
    return
  }
  const key = `${accountId}|${scheduleLog.ts || ''}|${scheduleLog.msg || ''}`
  if (key === lastPetScheduleLogKey) {
    return
  }
  lastPetScheduleLogKey = key
  void fetchDogInfo()
})

function normalizePetSchedule(value: any): PetScheduleConfig {
  const source = Array.isArray(value?.slots) ? value.slots.slice(0, 48) : []
  const timeline = source.some((slot: any) => Object.prototype.hasOwnProperty.call(slot || {}, 'time'))
  const candidates: PetScheduleSlot[] = timeline
    ? source.filter((slot: any) => Object.prototype.hasOwnProperty.call(slot || {}, 'time')).map((slot: any) => ({
      time: String(slot?.time || '00:00'), dogId: Math.max(0, Number(slot?.dogId ?? slot?.dog_id) || 0),
    }))
    : source.flatMap((slot: any) => {
      const dogId = Math.max(0, Number(slot?.dogId ?? slot?.dog_id) || 0)
      if (!dogId) return []
      const start = String(slot?.start || '00:00'); const end = String(slot?.end || '00:00')
      return start === end ? [{ time: start, dogId }] : [{ time: start, dogId }, { time: end, dogId: 0 }]
    })
  const byTime = new Map<string, PetScheduleSlot>()
  for (const slot of candidates) {
    if (!byTime.has(slot.time) || slot.dogId > 0) byTime.set(slot.time, slot)
  }
  const slots = [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time)).slice(0, 48)
  return { enabled: value?.enabled === true, slots }
}

async function fetchPetSchedule() {
  if (!currentAccountId.value) return
  petScheduleLoading.value = true
  petScheduleError.value = ''
  try {
    const { data } = await api.get('/api/settings', { headers: { 'x-account-id': currentAccountId.value } })
    if (data?.ok) petSchedule.value = normalizePetSchedule(data.data?.petSchedule)
    else petScheduleError.value = data?.error || '读取宠物时间表失败'
  } catch (e: any) {
    petScheduleError.value = e?.response?.data?.error || e?.message || '读取宠物时间表失败'
  } finally {
    petScheduleLoading.value = false
  }
}

async function fetchAutoClaimSetting() {
  if (!currentAccountId.value) return
  try {
    const { data } = await api.get('/api/settings', { headers: { 'x-account-id': currentAccountId.value } })
    if (data?.ok)
      autoClaimSkillGifts.value = data.data?.automation?.auto_claim_skill_gifts === true
  } catch (_) {}
}

async function toggleAutoClaimSkillGifts(value: boolean | undefined) {
  if (!currentAccountId.value || autoClaimSaving.value) return
  const nextValue = value === true
  const previous = autoClaimSkillGifts.value
  autoClaimSkillGifts.value = nextValue
  autoClaimSaving.value = true
  try {
    const { data } = await api.post('/api/automation', { auto_claim_skill_gifts: nextValue }, { headers: { 'x-account-id': currentAccountId.value } })
    if (!data?.ok) throw new Error(data?.error || '保存失败')
    autoClaimSkillGifts.value = data.data?.automation?.auto_claim_skill_gifts === true
    toast.success(nextValue ? '已开启每日自动领取' : '已关闭每日自动领取')
  } catch (e: any) {
    autoClaimSkillGifts.value = previous
    toast.error(e?.response?.data?.error || e?.message || '保存自动领取设置失败')
  } finally {
    autoClaimSaving.value = false
  }
}

function addPetScheduleSlot() {
  const dogId = dogs.value.find(dog => dog.owned)?.id || 0
  petSchedule.value.slots.push({ time: '00:00', dogId })
}

function removePetScheduleSlot(index: number) {
  petSchedule.value.slots.splice(index, 1)
}

function clockMinutes(value: string) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return null
  const hour = Number(match[1]); const minute = Number(match[2])
  return hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? hour * 60 + minute : null
}

async function savePetSchedule() {
  if (!currentAccountId.value || petScheduleSaving.value) return
  const slots = petSchedule.value.slots.map(slot => ({ time: String(slot.time || '00:00'), dogId: Math.max(0, Number(slot.dogId) || 0) }))
    .sort((a, b) => a.time.localeCompare(b.time))
  if (slots.some(slot => clockMinutes(slot.time) === null)) {
    toast.error('请填写有效的时间和宠物')
    return
  }
  if (new Set(slots.map(slot => slot.time)).size !== slots.length) {
    toast.error('切换时间不能重复')
    return
  }
  petScheduleSaving.value = true
  try {
    const { data } = await api.post('/api/settings/save', { petSchedule: { enabled: petSchedule.value.enabled === true, slots } }, { headers: { 'x-account-id': currentAccountId.value } })
    if (!data?.ok) throw new Error(data?.error || '保存失败')
    petSchedule.value = normalizePetSchedule(data.data?.petSchedule || { enabled: petSchedule.value.enabled, slots })
    toast.success('宠物时间表已保存')
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '保存宠物时间表失败')
  } finally {
    petScheduleSaving.value = false
  }
}

async function deployDog(dogId: number) {
  if (!currentAccountId.value) return
  deployLoading.value = dogId
  try {
    const { data } = await api.post('/api/dog/deploy', { dogId }, { headers: { 'x-account-id': currentAccountId.value } })
    if (data.ok) {
      // 先更新本地快照，让顶部卡片和列表立即反映切换结果；后台再用权威接口校正。
      deployedId.value = dogId
      selectedDogId.value = dogId
      dogs.value = dogs.value.map(dog => ({ ...dog, active: dog.id === dogId }))
      toast.success('已派出')
      await fetchDogInfo()
    }
    else { toast.error(data.error || '放狗失败') }
  } catch (e: any) { toast.error(e.message || '放狗失败') }
  finally { deployLoading.value = null }
}

async function withdrawDog() {
  if (!currentAccountId.value) return
  deployLoading.value = -1
  try {
    const { data } = await api.post('/api/dog/withdraw', {}, { headers: { 'x-account-id': currentAccountId.value } })
    if (data.ok) {
      deployedId.value = 0
      dogs.value = dogs.value.map(dog => ({ ...dog, active: false }))
      toast.success('已召回')
    }
    else { toast.error(data.error || '召回失败') }
  } catch (e: any) { toast.error(e.message || '召回失败') }
  finally { deployLoading.value = null }
}

function getMaxFeedCount(foodId: number) {
  const stock = Math.max(0, Math.floor(Number(foodBagCounts.value[foodId]) || 0))
  const durationSeconds = (foodInfo[foodId]?.duration || 0) * 86400
  if (!durationSeconds) return 0
  const remainingSeconds = Math.max(0, MAX_FOOD_SECONDS - foodSeconds.value)
  return Math.max(0, Math.min(stock, Math.floor(remainingSeconds / durationSeconds)))
}

function getSelectedFeedCount(foodId: number) {
  const max = getMaxFeedCount(foodId)
  if (max < 1) return 0
  const selected = Math.floor(Number(feedCounts.value[foodId]) || 1)
  return Math.max(1, Math.min(max, selected))
}

function setFeedCount(foodId: number, value: number) {
  const max = getMaxFeedCount(foodId)
  feedCounts.value[foodId] = max < 1
    ? 1
    : Math.max(1, Math.min(max, Math.floor(Number(value) || 1)))
}

function adjustFeedCount(foodId: number, delta: number) {
  setFeedCount(foodId, getSelectedFeedCount(foodId) + delta)
}

function handleFeedCountChange(foodId: number, event: Event) {
  setFeedCount(foodId, (event.target as HTMLInputElement).valueAsNumber)
}

function getFeedButtonLabel(foodId: number) {
  if (feedingId.value === foodId) return '...'
  if ((foodBagCounts.value[foodId] || 0) < 1) return '无库存'
  if (getMaxFeedCount(foodId) < 1) return '已满'
  return '喂食'
}

async function feedDog(foodId: number) {
  if (!currentAccountId.value) return
  const count = getSelectedFeedCount(foodId)
  if (count < 1) {
    toast.error('当前库存不足或喂养时间已达到上限')
    return
  }
  feedingId.value = foodId
  try {
    const { data } = await api.post('/api/dog/feed', { foodId, count }, { headers: { 'x-account-id': currentAccountId.value } })
    if (data.ok) {
      const addedDays = count * (foodInfo[foodId]?.duration || 0)
      toast.success(`喂食成功：${foodInfo[foodId]?.name} ×${count}，增加 ${addedDays} 天`)
      await Promise.all([fetchDogInfo(), fetchFoodBagCounts()])
      setFeedCount(foodId, 1)
    }
    else { toast.error(data.error || '喂食失败，请先派出宠物') }
  } catch (e: any) { toast.error(e.message || '喂食失败') }
  finally { feedingId.value = null }
}


async function fetchFoodBagCounts() {
  if (!currentAccountId.value) return
  try {
    const { data } = await api.get('/api/bag', { headers: { 'x-account-id': currentAccountId.value } })
    if (data.ok && data.data?.items) {
      const counts: Record<number, number> = {}
      for (const item of data.data.items) {
        if (item.id === 90004 || item.id === 90005 || item.id === 90006) {
          counts[item.id] = item.count
        }
      }
      foodBagCounts.value = counts
    }
  } catch {}
}

async function fetchProtectLogs() {
  if (!currentAccountId.value) return
  loadingLogs.value = true
  try {
    const { data } = await api.get('/api/dog/protect-logs', { headers: { 'x-account-id': currentAccountId.value } })
    if (data.ok && data.data) {
      protectLogs.value = data.data.logs || []
      protectLogPage.value = 1
    }
  } catch {} finally { loadingLogs.value = false }
}

async function claimTongQiGifts() {
  if (!currentAccountId.value || claimGiftLoading.value)
    return
  claimGiftLoading.value = true
  try {
    const { data } = await api.post(
      '/api/dog/claim-gifts',
      {},
      { headers: { 'x-account-id': currentAccountId.value } },
    )
    if (data.ok) {
      toast.success('护主犬技能奖励领取完成')
      await Promise.all([fetchDogInfo(), fetchProtectLogs()])
    }
    else {
      toast.error(data.error || '同气连枝领取失败')
    }
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e.message || '同气连枝领取失败')
  }
  finally {
    claimGiftLoading.value = false
  }
}

watch([currentAccountId, () => currentAccount.value?.running], () => {
  lastPetScheduleLogKey = ''
  dogs.value = []
  deployedId.value = 0
  foods.value = []
  protectLogs.value = []
  skillStates.value = []
  claimableGifts.value = null
  autoClaimSkillGifts.value = false
  customDogNames.value = loadCustomDogNames(currentAccountId.value)
  petSchedule.value = { enabled: false, slots: [] }
  renameEditing.value = false
  skinPanelOpen.value = false
  error.value = ''
  if (currentAccountId.value && currentAccount.value?.running === true) {
    fetchDogInfo(); fetchProtectLogs(); fetchFoodBagCounts(); fetchPetSchedule(); fetchAutoClaimSetting()
  }
}, { immediate: true })

watch(activeSection, (section) => {
  if (section === 'rewards' && currentAccountId.value) fetchDogInfo()
})
</script>

<template>
  <div class="dogs-page ui-page h-full flex flex-col p-4 md:p-6">
    <PageHero title="狗狗" description="管理护主犬、喂食道具与守护记录" icon="i-fas-dog" />

    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
    <UiStatePanel v-else-if="loading && dogs.length === 0" kind="loading" title="正在加载" description="正在读取狗狗信息" />
    <UiStatePanel v-else-if="error" kind="error" title="狗狗数据加载失败" :description="error" action-label="重试" @retry="fetchDogInfo" />

    <div v-else class="dog-shell">
      <aside class="dog-nav" aria-label="狗狗功能导航">
        <button
          v-for="section in dogSections"
          :key="section.key"
          type="button"
          :class="{ active: activeSection === section.key }"
          @click="activeSection = section.key"
        >
          <i :class="section.icon" />
          <span>
            <strong>{{ section.label }}</strong>
            <small>{{ section.description }}</small>
          </span>
        </button>
      </aside>

      <main class="dog-content">

      <!-- 左侧主区域 -->
      <div v-if="activeSection === 'overview'" class="dog-section dog-overview">
        <section class="dog-overview-hero">
          <template v-if="selectedDog">
            <div class="dog-overview-avatar">
              <img v-if="dogicons[selectedDog.id]" :src="dogicons[selectedDog.id]" :alt="dogDisplayName(selectedDog)" />
              <i v-else class="i-fas-dog" />
            </div>
            <div class="dog-overview-copy">
              <div class="dog-overview-badges">
                <template v-if="renameEditing">
                  <input
                    v-model="renameValue"
                    class="dog-rename-input"
                    maxlength="12"
                    aria-label="宠物名称"
                    @keyup.enter="submitRename"
                    @keyup.esc="cancelRename"
                  />
                  <button class="dog-icon-button dog-icon-button--primary" type="button" title="保存名称" aria-label="保存名称" :disabled="renameLoading" @click="submitRename">
                    <i :class="renameLoading ? 'i-svg-spinners-ring-resize' : 'i-carbon-checkmark'" />
                  </button>
                  <button class="dog-icon-button" type="button" title="取消改名" aria-label="取消改名" :disabled="renameLoading" @click="cancelRename">
                    <i class="i-carbon-close" />
                  </button>
                </template>
                <template v-else>
                  <strong>{{ dogDisplayName(selectedDog) }}</strong>
                  <button v-if="selectedDog.owned" class="dog-icon-button" type="button" title="修改宠物名称" aria-label="修改宠物名称" @click="startRename">
                    <i class="i-carbon-edit" />
                  </button>
                </template>
                <span v-if="selectedDogGrade" class="dog-quality-badge" :class="selectedDogGrade.class">{{ selectedDogGrade.label }}</span>
                <span class="dog-state-badge" :class="{ guarding: deployedId === selectedDog.id, locked: !selectedDog.owned }">{{ dogStatusLabel(selectedDog) }}</span>
                <span v-if="selectedDog.id === 90021" class="dog-protect-badge">护主犬</span>
              </div>
              <p>{{ selectedDog.desc || '暂无宠物说明' }}</p>
              <div v-if="selectedDog.skills?.length" class="mt-2 space-y-1 text-xs text-gray-500 dark:text-gray-400">
                <div v-for="skill in selectedDog.skills" :key="`${selectedDog.id}-${skill.skillId || skill.name}`" class="flex flex-wrap items-center gap-1.5">
                  <span class="font-medium text-gray-700 dark:text-gray-300">{{ skill.name }}</span>
                  <span>{{ skill.description }}</span>
                  <span v-if="skill.dailyLimit" class="rounded bg-gray-100 px-1.5 py-0.5 dark:bg-gray-700">今日剩余 {{ skill.remainingCount ?? skill.dailyLimit }}</span>
                </div>
              </div>
              <div v-if="selectedDog.obtainCondition" class="mt-1 text-xs text-gray-400">获得方式：{{ selectedDog.obtainCondition }}</div>
              <div class="dog-overview-stats">
                <div>
                  <span>狗狗数量</span>
                  <strong>{{ dogs.length }}</strong>
                  <small>已激活 {{ ownedDogCount }} 只</small>
                </div>
                <div>
                  <span>守护概率</span>
                  <strong>{{ selectedDogProbability }}</strong>
                  <small>当前展示狗狗</small>
                </div>
                <div>
                  <span>狗粮剩余时间</span>
                  <strong>{{ formatFullTime(remainingDuration || foodSeconds) }}</strong>
                  <small>上限 {{ formatFullTime(maxProtectSeconds) }}</small>
                </div>
                <div>
                  <span>狗粮折合时间</span>
                  <strong>{{ formatFullTime(dogFoodStockSeconds) }}</strong>
                  <small>库存 {{ dogFoodStockCount }} 个</small>
                </div>
              </div>
            </div>
          </template>
          <div v-else class="dog-overview-empty">暂无狗狗数据</div>
        </section>

        <section v-if="selectedDog" class="dog-skin-panel" :class="{ collapsed: !skinPanelOpen }">
          <button class="dog-skin-panel-head" type="button" @click="skinPanelOpen = !skinPanelOpen">
            <span>
              <i class="i-carbon-color-palette" />
              <strong>自身装扮</strong>
              <small>{{ selectedDogSkinName ? `已装备：${selectedDogSkinName}` : '未装备装扮' }}</small>
            </span>
            <i :class="skinPanelOpen ? 'i-carbon-chevron-up' : 'i-carbon-chevron-down'" />
          </button>
          <div v-if="skinPanelOpen" class="dog-skin-panel-body">
            <div v-if="!selectedDog.skins?.length" class="dog-skin-empty">当前宠物暂无可用自身装扮</div>
            <div v-else class="dog-skin-grid">
              <article v-for="skin in selectedDog.skins" :key="skin.id" class="dog-skin-item" :class="{ equipped: skin.equipped, locked: !skin.owned }">
                <div class="dog-skin-image">
                  <img v-if="skin.image" :src="skin.image" :alt="skin.name" />
                  <i v-else class="i-carbon-image" />
                </div>
                <div class="dog-skin-copy">
                  <strong>{{ skin.name }}</strong>
                  <small>{{ skin.owned ? (skin.equipped ? '正在使用' : '已拥有') : '未拥有' }}</small>
                </div>
                <button v-if="skin.owned" type="button" :disabled="skinLoadingId !== null" @click="equipSkin(skin.equipped ? 0 : skin.id)">
                  <i :class="skinLoadingId === (skin.equipped ? 0 : skin.id) ? 'i-svg-spinners-ring-resize' : (skin.equipped ? 'i-carbon-close' : 'i-carbon-checkmark-outline')" />
                  {{ skin.equipped ? '卸下' : '装备' }}
                </button>
              </article>
            </div>
          </div>
        </section>

        <section class="dog-card dog-schedule-panel">
          <header class="dog-schedule-heading">
            <div>
              <h3>按时间切换宠物</h3>
              <p>每天按游戏时间（UTC+8）自动切换；当天首个时间点前保持当前宠物</p>
            </div>
            <div class="dog-schedule-tools">
              <label class="dog-schedule-toggle" title="启用宠物时间段切换">
                <input v-model="petSchedule.enabled" type="checkbox" :disabled="petScheduleSaving" />
                <span>启用</span>
              </label>
              <button type="button" class="dog-schedule-add" :disabled="petScheduleSaving || petSchedule.slots.length >= 48" @click="addPetScheduleSlot"><i class="i-carbon-add" />添加时间点</button>
            </div>
          </header>
          <div v-if="petScheduleLoading" class="dog-panel-state">正在读取时间表...</div>
          <div v-else class="dog-schedule-body">
            <div v-if="petSchedule.slots.length === 0" class="dog-schedule-empty">还没有切换时间，点击“添加时间点”开始设置</div>
            <div v-for="(slot, index) in petSchedule.slots" :key="index" class="dog-schedule-row">
              <input v-model="slot.time" type="time" aria-label="切换时间" />
              <select v-model.number="slot.dogId" aria-label="使用的宠物">
                <option :value="0">不自动切换</option>
                <option v-for="dog in dogs.filter(item => item.owned)" :key="dog.id" :value="dog.id">{{ dogDisplayName(dog) }}</option>
              </select>
              <button type="button" class="dog-schedule-remove" title="删除时间段" aria-label="删除时间段" @click="removePetScheduleSlot(index)">
                <i class="i-carbon-trash-can" />
              </button>
            </div>
            <p v-if="petScheduleError" class="dog-schedule-error">{{ petScheduleError }}</p>
            <footer class="dog-schedule-actions">
              <button type="button" class="dog-schedule-save" :disabled="petScheduleSaving" @click="savePetSchedule">
                <i :class="petScheduleSaving ? 'i-svg-spinners-ring-resize' : 'i-carbon-save'" />{{ petScheduleSaving ? '保存中...' : '保存时间表' }}
              </button>
            </footer>
          </div>
        </section>

        <section class="dog-list-panel">
          <header>
            <h3>狗狗列表</h3>
            <p>图中狗狗可单击选择或切换查看</p>
          </header>
          <div v-if="loading" class="dog-panel-state">加载中...</div>
          <div v-else-if="dogs.length === 0" class="dog-panel-state">暂无数据</div>
          <div v-else class="dog-list-grid">
            <article
              v-for="dog in dogs"
              :key="dog.id"
              class="dog-list-card"
              :class="{ selected: selectedDog?.id === dog.id, guarding: deployedId === dog.id, locked: !dog.owned }"
              @click="selectDog(dog.id)"
            >
              <div class="dog-list-card-head">
                <span class="dog-list-avatar">
                  <img v-if="dogicons[dog.id]" :src="dogicons[dog.id]" :alt="dogDisplayName(dog)" />
                  <i v-else class="i-fas-dog" />
                </span>
                <div class="dog-list-card-name">
                  <div>
                    <strong>{{ dogDisplayName(dog) }}</strong>
                    <span :class="{ guarding: deployedId === dog.id, locked: !dog.owned }">{{ dogStatusLabel(dog) }}</span>
                  </div>
                  <small v-if="dog.id === 90021"><i class="i-carbon-security" />拥有护主技能</small>
                </div>
              </div>
              <p v-if="dog.desc" class="dog-list-description">{{ dog.desc }}</p>
              <div class="dog-list-card-foot">
                <dl>
                  <div><dt>状态</dt><dd>{{ dogStatusLabel(dog) }}</dd></div>
                  <div><dt>概率</dt><dd>{{ dogProbability(dog) }}</dd></div>
                  <div><dt>品质</dt><dd>{{ rarityLabel(dog.rarity || 0) || '普通' }}</dd></div>
                </dl>
                <button
                  v-if="!dog.owned && dog.activatable"
                  type="button"
                  :disabled="deployLoading !== null"
                  @click.stop="activateDog(dog.id)"
                >
                  {{ deployLoading === dog.id ? '处理中...' : '激活' }}
                </button>
                <button
                  v-if="dog.owned && deployedId !== dog.id"
                  type="button"
                  :disabled="deployLoading !== null"
                  @click.stop="deployDog(dog.id)"
                >
                  {{ deployLoading === dog.id ? '处理中...' : '上阵' }}
                </button>
                <button
                  v-else-if="dog.owned && deployedId === dog.id"
                  type="button"
                  class="withdraw"
                  :disabled="deployLoading !== null"
                  @click.stop="withdrawDog"
                >
                  {{ deployLoading === -1 ? '处理中...' : '收起' }}
                </button>
                <button
                  v-if="dog.owned && dog.skins?.length"
                  type="button"
                  class="dog-skin-shortcut"
                  :title="selectedDog?.id === dog.id && skinPanelOpen ? '收起自身装扮' : '打开自身装扮'"
                  @click.stop="openSkinPanel(dog.id)"
                >
                  <i class="i-carbon-color-palette" />
                  装扮
                </button>
              </div>
            </article>
          </div>
        </section>

      </div>

      <!-- 右侧面板 -->
      <div v-else-if="activeSection === 'food'" class="dog-section">

        <!-- 狗粮道具 -->
        <div class="dog-card dog-card-static">
          <div class="px-6 py-4">
            <h3 class="flex items-center gap-2 font-semibold text-gray-800 dark:text-gray-200">
              狗粮道具
            </h3>
          </div>
          <div class="p-5 space-y-3">
            <div v-for="info in [90004, 90005, 90006]" :key="info" class="dog-food-row flex items-center gap-4 rounded-xl px-4 py-3">
              <img :src="foodInfo[info]?.img" class="h-10 w-10 flex-shrink-0 rounded-lg object-contain" />
              <div class="min-w-0 flex-1">
                <div class="text-sm font-medium text-gray-700 dark:text-gray-300">{{ foodInfo[info]?.name }}</div>
                <div class="text-xs text-gray-400 dark:text-gray-500">
                  数量 <span class="font-medium text-gray-600 dark:text-gray-400">{{ foodBagCounts[info] ?? 0 }}</span>
                  · {{ foodInfo[info]?.duration }}天
                </div>
              </div>
              <div class="dog-food-actions">
                <div class="dog-food-stepper" :class="{ disabled: !deployedId || getMaxFeedCount(info) < 1 }">
                  <button
                    type="button"
                    title="减少数量"
                    :disabled="!deployedId || feedingId !== null || getSelectedFeedCount(info) <= 1"
                    @click="adjustFeedCount(info, -1)"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    inputmode="numeric"
                    aria-label="喂养数量"
                    :value="getSelectedFeedCount(info)"
                    :min="getMaxFeedCount(info) > 0 ? 1 : 0"
                    :max="getMaxFeedCount(info)"
                    :disabled="!deployedId || feedingId !== null || getMaxFeedCount(info) < 1"
                    @change="handleFeedCountChange(info, $event)"
                  >
                  <button
                    type="button"
                    title="增加数量"
                    :disabled="!deployedId || feedingId !== null || getSelectedFeedCount(info) >= getMaxFeedCount(info)"
                    @click="adjustFeedCount(info, 1)"
                  >
                    +
                  </button>
                </div>
                <button
                  class="dog-food-submit"
                  :disabled="feedingId !== null || !deployedId || getMaxFeedCount(info) < 1"
                  @click="feedDog(info)"
                >
                  {{ getFeedButtonLabel(info) }}
                </button>
              </div>
            </div>

          </div>
        </div>
      </div>



        <!-- 守护记录 -->
      <div v-else-if="activeSection === 'logs'" class="dog-section">
        <section class="dog-log-panel">
          <header>
            <h3>防护日志</h3>
            <button type="button" :disabled="loadingLogs" @click="fetchProtectLogs">
              <i class="i-carbon-renew" :class="{ 'refresh-spinning': loadingLogs }" />
              刷新
            </button>
          </header>
          <div v-if="loadingLogs" class="dog-panel-state">加载中...</div>
          <div v-else-if="protectLogs.length === 0" class="dog-panel-state">暂无记录</div>
          <div v-else class="dog-log-list">
            <article v-for="(log, idx) in pagedProtectLogs" :key="`${protectLogPage}-${idx}`">
              <span class="dog-log-avatar">
                <img v-if="log.avatar" :src="log.avatar" :alt="log.name || '好友'" @error="(e: any) => (e.target as HTMLImageElement).style.display = 'none'" />
                <span v-else>{{ (log.name || '?')[0] }}</span>
              </span>
              <div class="dog-log-copy">
                <strong>{{ log.name || '未知好友' }}</strong>
                <p>{{ protectLogMessage(log) }}</p>
                <time>{{ formatTimeDate(log.gold || 0) }}</time>
              </div>
              <em :class="{ gift: log.timestamp === 1 && log.duration === 1 }">{{ log.timestamp === 1 && log.duration === 1 ? '获得礼包' : '守护成功' }}</em>
            </article>
          </div>
          <footer v-if="protectLogs.length">
            <span>共 {{ protectLogs.length }} 条</span>
            <div>
              <button type="button" :disabled="protectLogPage <= 1" @click="setProtectLogPage(protectLogPage - 1)">上一页</button>
              <span>{{ protectLogPage }} / {{ protectLogTotalPages }}</span>
              <button type="button" :disabled="protectLogPage >= protectLogTotalPages" @click="setProtectLogPage(protectLogPage + 1)">下一页</button>
            </div>
          </footer>
        </section>
      </div>

      <div v-else class="dog-section dog-reward-section">
        <div class="dog-card dog-card-static dog-reward-panel">
          <div class="dog-reward-heading">
            <h3 class="dog-reward-title">护主犬技能奖励</h3>
            <div class="dog-reward-heading-tools">
              <BaseSwitch
                :model-value="autoClaimSkillGifts"
                label="每日自动领取"
                :disabled="autoClaimSaving || !currentAccountId"
                title="每天 23:00-23:30 检查一次，每天最多领取一次"
                @update:model-value="toggleAutoClaimSkillGifts"
              />
              <BaseButton
                size="sm"
                class="activity-refresh-button"
                title="刷新技能状态"
                aria-label="刷新技能状态"
                :disabled="loading || !currentAccountId"
                @click="fetchDogInfo"
              >
                <span class="refresh-icon" :class="{ 'refresh-spinning': loading }"><i class="i-carbon-renew" /></span>
              </BaseButton>
            </div>
          </div>

          <div class="dog-reward-status">
            <span class="dog-reward-avatar">
              <img :src="dogicons[90021]" alt="护主犬" />
            </span>
            <span class="dog-reward-copy">
              <span class="dog-reward-name-row">
                <strong>护主犬</strong>
                <em :class="{ inactive: deployedId !== 90021 }">
                  {{ deployedId === 90021 ? '守护中' : '未派出' }}
                </em>
              </span>
              <small>{{ deployedId === 90021 ? '正在看护中 · 可领取已获得的技能奖励' : '派出护主犬后可持续获得技能奖励' }}</small>
            </span>
          </div>

          <div class="dog-reward-metrics">
            <div class="dog-reward-metric">
              <span>今日触发</span>
              <strong>{{ tongQiSkillState ? `${tongQiSkillState.dailyTriggeredCount} / ${tongQiSkillState.dailyLimit}` : '--' }}</strong>
            </div>
            <div class="dog-reward-metric dog-reward-metric--claimable">
              <span>当前可领取</span>
              <strong>{{ claimableGifts ?? '--' }}</strong>
            </div>
          </div>

          <button
            class="dog-reward-claim"
            data-testid="claim-dog-skill-rewards"
            type="button"
            :disabled="claimGiftLoading || !currentAccountId"
            @click="claimTongQiGifts"
          >
            <i :class="claimGiftLoading ? 'i-svg-spinners-ring-resize' : 'i-carbon-gift'" />
            {{ claimGiftLoading ? '领取中...' : '领取技能奖励' }}
          </button>
        </div>
      </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.dog-card {
  position: relative;
  border: 1px solid rgba(229,231,235,0.7);
  border-radius: 16px;
  background: var(--c-surface);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03), 0 4px 12px rgba(15, 23, 42, 0.04);
  color: var(--theme-text);
}
.dark .dog-card {
  border-color: var(--c-border);
}
.dog-card-static:hover {
  transform: none !important;
  box-shadow: 0 1px 2px rgba(0,0,0,0.02), 0 4px 12px rgba(0,0,0,0.03) !important;
}
.dog-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 20px rgba(0,0,0,0.04), 0 0 0 1px rgba(0,0,0,0.02);
}
.dog-schedule-panel { margin: 14px 0; overflow: hidden; }
.dog-schedule-heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 16px; border-bottom: 1px solid var(--c-border); }
.dog-schedule-heading h3 { margin: 0; color: var(--theme-text); font-size: 15px; font-weight: 800; }
.dog-schedule-heading p { margin: 3px 0 0; color: var(--c-text-dim); font-size: 12px; }
.dog-schedule-tools { display: inline-flex; align-items: center; gap: 10px; }
.dog-schedule-toggle { display: inline-flex; align-items: center; gap: 6px; color: var(--theme-text); font-size: 12px; font-weight: 700; white-space: nowrap; }
.dog-schedule-toggle input { position: relative; width: 38px; height: 22px; margin: 0; appearance: none; border: 0; border-radius: 999px; background: #cbd5e1; cursor: pointer; transition: background .18s ease; }
.dog-schedule-toggle input::after { position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(15, 23, 42, .25); content: ''; transition: transform .18s ease; }
.dog-schedule-toggle input:checked { background: #3b82f6; }
.dog-schedule-toggle input:checked::after { transform: translateX(16px); }
.dog-schedule-toggle input:disabled { cursor: wait; opacity: .6; }
.dog-schedule-body { padding: 12px 16px 14px; }
.dog-schedule-empty { padding: 4px 0 10px; color: var(--c-text-dim); font-size: 12px; }
.dog-schedule-row { display: grid; grid-template-columns: 120px minmax(150px, 1fr) 32px; align-items: center; gap: 8px; margin-bottom: 8px; color: var(--c-text-dim); font-size: 12px; }
.dog-schedule-row input, .dog-schedule-row select { min-width: 0; height: 34px; padding: 0 9px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); color: var(--theme-text); font-size: 12px; }
.dog-schedule-remove { display: inline-flex; width: 32px; height: 32px; align-items: center; justify-content: center; border: 1px solid var(--c-border); border-radius: 8px; background: transparent; color: var(--c-text-dim); cursor: pointer; }
.dog-schedule-remove:hover { border-color: #f87171; color: #dc2626; }
.dog-schedule-error { margin: 8px 0; color: #dc2626; font-size: 12px; }
.dog-schedule-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.dog-schedule-actions button { display: inline-flex; min-height: 32px; align-items: center; gap: 5px; padding: 0 10px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); color: var(--theme-text); font-size: 12px; font-weight: 700; cursor: pointer; }
.dog-schedule-actions button:hover:not(:disabled) { border-color: var(--theme-primary); color: var(--theme-primary); }
.dog-schedule-actions .dog-schedule-save { border-color: var(--theme-primary); background: var(--theme-primary); color: #fff; }
.dog-schedule-actions button:disabled { cursor: wait; opacity: .6; }
@media (max-width: 640px) {
  .dog-schedule-heading { align-items: flex-start; flex-direction: column; }
  .dog-schedule-tools { width: 100%; justify-content: space-between; }
  .dog-schedule-row { grid-template-columns: minmax(100px, 1fr) minmax(130px, 2fr) 32px; }
}
.dog-shell {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  align-items: start;
  gap: 24px;
  margin-top: 20px;
}
.dog-nav {
  position: sticky;
  top: 16px;
  padding: 8px;
  border: 1px solid var(--c-border);
  border-radius: 16px;
  background: var(--c-surface);
}
.dog-nav button {
  display: grid;
  width: 100%;
  min-height: 62px;
  grid-template-columns: 34px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  color: var(--c-text-dim);
  border: 0;
  border-radius: 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.dog-nav button + button { margin-top: 4px; }
.dog-nav button:hover { background: var(--ui-page-muted); }
.dog-nav button.active {
  color: #fff;
  background: #3b82f6;
}
.dog-nav i { font-size: 18px; }
.dog-nav strong,
.dog-nav small { display: block; }
.dog-nav strong { font-size: 14px; }
.dog-nav small {
  margin-top: 2px;
  overflow: hidden;
  font-size: 11px;
  opacity: .75;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dog-content { min-width: 0; }
.dog-section {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 20px;
}
.dog-overview {
  gap: 16px;
  padding: 16px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: var(--c-surface);
  box-shadow: 0 2px 8px rgba(15, 23, 42, .08);
}
.dog-overview-hero,
.dog-list-panel,
.dog-log-panel {
  border: 1px solid var(--c-border);
  background: var(--c-surface);
}
.dog-overview-hero {
  display: flex;
  min-width: 0;
  align-items: flex-start;
  gap: 16px;
  padding: 24px 16px;
  border-radius: 16px;
  box-shadow: 0 6px 18px rgba(15, 23, 42, .08);
}
.dog-overview-avatar {
  display: flex;
  width: 96px;
  height: 96px;
  flex: 0 0 96px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 4px 12px rgba(15, 23, 42, .12);
}
.dog-overview-avatar img { width: 80px; height: 80px; object-fit: contain; }
.dog-overview-avatar i { color: #94a3b8; font-size: 44px; }
.dog-overview-copy { min-width: 0; flex: 1; }
.dog-overview-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.dog-overview-badges > strong {
  color: var(--theme-text);
  font-size: 20px;
  line-height: 1.35;
}
.dog-icon-button {
  display: inline-flex;
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: var(--ui-page-muted);
  color: var(--c-text-dim);
  cursor: pointer;
  transition: color .18s ease, border-color .18s ease, background .18s ease;
}
.dog-icon-button:hover:not(:disabled) { border-color: var(--theme-primary); color: var(--theme-primary); }
.dog-icon-button--primary { color: #fff; border-color: var(--theme-primary); background: var(--theme-primary); }
.dog-icon-button--primary:hover:not(:disabled) { color: #fff; background: color-mix(in srgb, var(--theme-primary) 88%, #000); }
.dog-icon-button:disabled { cursor: wait; opacity: .6; }
.dog-rename-input {
  width: min(180px, 100%);
  min-width: 0;
  padding: 4px 8px;
  border: 1px solid var(--theme-primary);
  border-radius: 8px;
  outline: none;
  background: var(--c-surface);
  color: var(--theme-text);
  font-size: 18px;
  font-weight: 800;
}
.dog-quality-badge,
.dog-state-badge,
.dog-protect-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.35;
}
.dog-state-badge { color: #1d4ed8; background: #dbeafe; }
.dog-state-badge.guarding { color: #15803d; background: #dcfce7; }
.dog-state-badge.locked { color: #64748b; background: #e2e8f0; }
.dog-protect-badge { color: #dc2626; background: #fee2e2; }
.dog-overview-copy > p {
  margin: 0 0 8px;
  color: var(--c-text-dim);
  font-size: 12px;
  line-height: 1.65;
}
.dog-overview-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.dog-overview-stats > div {
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: var(--ui-page-muted);
  text-align: center;
}
.dog-overview-stats span,
.dog-overview-stats strong,
.dog-overview-stats small { display: block; }
.dog-overview-stats span { color: var(--c-text-dim); font-size: 12px; }
.dog-overview-stats strong {
  margin-top: 1px;
  overflow-wrap: anywhere;
  color: var(--theme-text);
  font-size: 18px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
}
.dog-overview-stats small { color: #94a3b8; font-size: 11px; }
.dog-overview-empty,
.dog-panel-state {
  display: flex;
  min-height: 128px;
  align-items: center;
  justify-content: center;
  color: var(--c-text-dim);
  font-size: 13px;
}
.dog-skin-panel {
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: 12px;
  background: var(--c-surface);
}
.dog-skin-panel-head {
  display: flex;
  width: 100%;
  min-height: 54px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border: 0;
  background: transparent;
  color: var(--theme-text);
  text-align: left;
  cursor: pointer;
}
.dog-skin-panel-head:hover { background: var(--ui-page-muted); }
.dog-skin-panel-head > span { display: flex; min-width: 0; align-items: center; gap: 8px; }
.dog-skin-panel-head > span > i { color: var(--theme-primary); font-size: 18px; }
.dog-skin-panel-head strong { font-size: 14px; }
.dog-skin-panel-head small { overflow: hidden; color: var(--c-text-dim); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.dog-skin-panel-head > i { flex: 0 0 auto; color: var(--c-text-dim); }
.dog-skin-panel-body { padding: 0 14px 14px; border-top: 1px solid var(--c-border); }
.dog-skin-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; padding-top: 12px; }
.dog-skin-item {
  display: grid;
  min-width: 0;
  grid-template-columns: 48px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 9px;
  border: 1px solid var(--c-border);
  border-radius: 10px;
  background: var(--ui-page-muted);
}
.dog-skin-item.equipped { border-color: #86efac; background: #f0fdf4; }
.dog-skin-item.locked { opacity: .62; }
.dog-skin-image {
  display: flex;
  width: 48px;
  height: 48px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 9px;
  background: var(--c-surface);
}
.dog-skin-image img { width: 42px; height: 42px; object-fit: contain; }
.dog-skin-image i { color: var(--c-text-dim); font-size: 20px; }
.dog-skin-copy { min-width: 0; }
.dog-skin-copy strong, .dog-skin-copy small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dog-skin-copy strong { color: var(--theme-text); font-size: 13px; }
.dog-skin-copy small { margin-top: 3px; color: var(--c-text-dim); font-size: 11px; }
.dog-skin-item.equipped .dog-skin-copy small { color: #15803d; }
.dog-skin-item > button,
.dog-skin-shortcut {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 1px solid var(--c-border);
  border-radius: 7px;
  background: var(--c-surface);
  color: var(--c-text-dim);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.dog-skin-item > button { min-width: 54px; padding: 6px 8px; }
.dog-skin-item > button:hover:not(:disabled), .dog-skin-shortcut:hover { border-color: var(--theme-primary); color: var(--theme-primary); }
.dog-skin-item > button:disabled { cursor: wait; opacity: .55; }
.dog-skin-empty { padding: 18px 4px 4px; color: var(--c-text-dim); font-size: 12px; }
.dog-list-panel {
  overflow: hidden;
  border-radius: 16px;
  box-shadow: 0 2px 8px rgba(15, 23, 42, .06);
}
.dog-list-panel > header {
  padding: 12px 16px;
  border-bottom: 1px solid var(--c-border);
}
.dog-list-panel h3,
.dog-list-panel p { margin: 0; }
.dog-list-panel h3 { color: var(--theme-text); font-size: 16px; font-weight: 800; }
.dog-list-panel > header p { margin-top: 2px; color: var(--c-text-dim); font-size: 12px; }
.dog-list-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding: 16px;
}
.dog-list-card {
  position: relative;
  min-width: 0;
  overflow: hidden;
  padding: 16px;
  border: 1px solid var(--c-border);
  border-radius: 12px;
  background: var(--c-surface);
  cursor: pointer;
  transition: border-color .18s ease, box-shadow .18s ease, background .18s ease;
}
.dog-list-card:hover { border-color: #cbd5e1; box-shadow: 0 7px 18px rgba(15, 23, 42, .09); }
.dog-list-card.selected { border-color: color-mix(in srgb, var(--theme-primary) 55%, var(--c-border)); }
.dog-list-card.guarding {
  border-color: #86efac;
  background: linear-gradient(135deg, #f0fdf4, #ecfdf5);
  box-shadow: 0 4px 12px rgba(22, 163, 74, .1);
}
.dog-list-card.locked { background: var(--ui-page-muted); opacity: .72; }
.dog-list-card-head { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.dog-list-avatar {
  display: flex;
  width: 56px;
  height: 56px;
  flex: 0 0 56px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 5px rgba(15, 23, 42, .1);
}
.dog-list-avatar img { width: 48px; height: 48px; object-fit: contain; }
.dog-list-avatar i { color: #94a3b8; font-size: 24px; }
.dog-list-card-name { min-width: 0; flex: 1; }
.dog-list-card-name > div { display: flex; align-items: center; gap: 8px; }
.dog-list-card-name strong {
  min-width: 0;
  overflow: hidden;
  color: var(--theme-text);
  font-size: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dog-list-card-name > div > span {
  flex: 0 0 auto;
  margin-left: auto;
  padding: 2px 7px;
  border-radius: 999px;
  color: #1d4ed8;
  background: #dbeafe;
  font-size: 11px;
  font-weight: 700;
}
.dog-list-card-name > div > span.guarding { color: #15803d; background: #dcfce7; }
.dog-list-card-name > div > span.locked { color: #64748b; background: #e2e8f0; }
.dog-list-card-name small {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  color: #dc2626;
  background: #fff1f2;
  font-size: 11px;
  font-weight: 600;
}
.dog-list-card-name small i { width: 12px; height: 12px; }
.dog-list-description {
  display: -webkit-box;
  min-height: 44px;
  margin: 0 0 12px;
  overflow: hidden;
  color: var(--c-text-dim);
  font-size: 13px;
  line-height: 1.65;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.dog-list-card-foot {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--c-border);
}
.dog-list-card-foot dl { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 0; }
.dog-list-card-foot dl > div { min-width: 0; }
.dog-list-card-foot dt { color: var(--c-text-dim); font-size: 12px; }
.dog-list-card-foot dd { margin: 4px 0 0; color: var(--theme-text); font-size: 13px; font-weight: 700; }
.dog-list-card-foot > button {
  flex: 0 0 auto;
  padding: 8px 14px;
  border: 0;
  border-radius: 8px;
  background: var(--theme-primary);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: filter .18s ease, transform .18s ease;
}
.dog-list-card-foot > button.withdraw { background: linear-gradient(90deg, #fb923c, #f59e0b); }
.dog-list-card-foot > button:hover:not(:disabled) { filter: brightness(1.08); transform: scale(1.03); }
.dog-list-card-foot > button:disabled { cursor: wait; opacity: .5; }
.dog-skin-shortcut { flex: 0 0 auto; padding: 8px 10px; }
.dog-log-panel {
  padding: 16px;
  border-radius: 8px;
  box-shadow: 0 2px 8px rgba(15, 23, 42, .08);
}
.dog-log-panel > header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dog-log-panel > header h3 { margin: 0; color: var(--theme-text); font-size: 18px; font-weight: 800; }
.dog-log-panel > header button,
.dog-log-panel > footer button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: var(--c-surface);
  color: var(--c-text-dim);
  font-size: 12px;
  cursor: pointer;
  transition: background .18s ease, color .18s ease;
}
.dog-log-panel > header button { min-height: 30px; padding: 6px 12px; }
.dog-log-panel > header button i { width: 14px; height: 14px; }
.dog-log-panel > header button:hover:not(:disabled),
.dog-log-panel > footer button:hover:not(:disabled) { color: var(--theme-primary); background: var(--ui-page-muted); }
.dog-log-panel button:disabled { cursor: not-allowed; opacity: .5; }
.dog-log-list { margin-top: 16px; }
.dog-log-list article {
  display: flex;
  min-width: 0;
  align-items: flex-start;
  gap: 12px;
  padding: 12px;
  border-radius: 8px;
  transition: background .18s ease;
}
.dog-log-list article:hover { background: var(--ui-page-muted); }
.dog-log-avatar {
  display: flex;
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-page-muted);
  color: var(--c-text-dim);
  font-size: 12px;
}
.dog-log-avatar img { width: 100%; height: 100%; object-fit: cover; }
.dog-log-copy { min-width: 0; flex: 1; }
.dog-log-copy strong,
.dog-log-copy p,
.dog-log-copy time { display: block; }
.dog-log-copy strong { overflow-wrap: anywhere; color: var(--theme-text); font-size: 13px; font-weight: 600; }
.dog-log-copy p { margin: 2px 0 0; color: var(--c-text-dim); font-size: 12px; line-height: 1.45; }
.dog-log-copy time { margin-top: 2px; color: #94a3b8; font-size: 12px; }
.dog-log-list article > em {
  flex: 0 0 auto;
  padding: 2px 8px;
  border-radius: 999px;
  background: #f0fdf4;
  color: #16a34a;
  font-size: 12px;
  font-style: normal;
  font-weight: 700;
  white-space: nowrap;
}
.dog-log-list article > em.gift { color: #7c3aed; background: #f3e8ff; }
.dog-log-panel > footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 16px;
}
.dog-log-panel > footer > span { color: #94a3b8; font-size: 12px; }
.dog-log-panel > footer > div { display: flex; align-items: center; gap: 4px; }
.dog-log-panel > footer button { min-height: 26px; padding: 4px 12px; }
.dog-log-panel > footer div > span { padding: 0 8px; color: var(--c-text-dim); font-size: 12px; white-space: nowrap; }
.dark .dog-overview-avatar,
.dark .dog-list-avatar { background: #334155; }
.dark .dog-list-card.guarding {
  border-color: rgba(34, 197, 94, .45);
  background: linear-gradient(135deg, rgba(20, 83, 45, .28), rgba(6, 78, 59, .24));
}
.dark .dog-state-badge { color: #93c5fd; background: rgba(30, 64, 175, .35); }
.dark .dog-state-badge.guarding { color: #86efac; background: rgba(22, 101, 52, .35); }
.dark .dog-protect-badge,
.dark .dog-list-card-name small { color: #fca5a5; background: rgba(127, 29, 29, .28); }
.dark .dog-skin-item.equipped { border-color: rgba(74, 222, 128, .45); background: rgba(20, 83, 45, .28); }
.dog-tile {
  color: var(--theme-text);
  border-color: var(--c-border);
  background: var(--c-surface);
}
.dog-tile.is-locked { background: var(--ui-page-muted); }
.dog-food-row {
  border: 1px solid var(--c-border);
  background: var(--ui-page-muted);
}
.dog-food-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
}
.dog-food-stepper {
  display: grid;
  height: 32px;
  grid-template-columns: 28px 38px 28px;
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: var(--c-surface);
}
.dog-food-stepper button,
.dog-food-stepper input {
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--theme-text);
  text-align: center;
}
.dog-food-stepper button {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #64748b;
  font-size: 17px;
  cursor: pointer;
}
.dog-food-stepper button:hover:not(:disabled) { background: var(--ui-page-muted); }
.dog-food-stepper input {
  border-right: 1px solid var(--c-border);
  border-left: 1px solid var(--c-border);
  font-size: 12px;
  font-weight: 600;
  outline: none;
  appearance: textfield;
}
.dog-food-stepper input::-webkit-inner-spin-button,
.dog-food-stepper input::-webkit-outer-spin-button { margin: 0; appearance: none; }
.dog-food-stepper.disabled,
.dog-food-stepper button:disabled,
.dog-food-stepper input:disabled { cursor: not-allowed; opacity: .5; }
.dog-food-submit {
  min-width: 54px;
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: #f97316;
  box-shadow: 0 1px 2px rgba(249, 115, 22, .2);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background .18s ease, opacity .18s ease;
}
.dog-food-submit:hover:not(:disabled) { background: #fb923c; }
.dog-food-submit:disabled { cursor: not-allowed; opacity: .45; }
.dog-reward-panel {
  min-height: 376px;
  padding: 20px 16px;
}
.dog-reward-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--theme-text);
}
.dog-reward-heading {
  display: flex;
  min-height: 32px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}
.dog-reward-heading-tools {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.activity-refresh-button {
  width: 30px;
  height: 30px;
  padding: 0;
  flex: 0 0 30px;
  color: #475569;
  border: 1px solid #d9dee7;
  border-radius: 7px;
  background: #fff;
  box-shadow: none;
}
.activity-refresh-button:hover:not(:disabled) {
  color: #2563eb;
  border-color: #b8c5d8;
  background: #f8fafc;
}
.activity-refresh-button:disabled {
  opacity: 1;
  cursor: wait;
}
.refresh-icon {
  display: grid;
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
  place-items: center;
}
.refresh-icon i {
  width: 14px;
  height: 14px;
}
.refresh-spinning {
  animation: dog-reward-refresh-spin .65s linear infinite;
}
@keyframes dog-reward-refresh-spin {
  to { transform: rotate(360deg); }
}
.dog-reward-status {
  display: flex;
  min-height: 80px;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  border: 1px solid rgba(251, 113, 133, 0.08);
  border-radius: 12px;
  background: #fff1f3;
}
.dog-reward-avatar {
  display: inline-flex;
  width: 50px;
  height: 50px;
  flex: 0 0 50px;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(251, 113, 133, 0.13);
  border-radius: 10px;
  background: #fff;
}
.dog-reward-avatar img {
  width: 40px;
  height: 40px;
  object-fit: contain;
}
.dog-reward-copy,
.dog-reward-name-row {
  display: flex;
  align-items: center;
}
.dog-reward-copy {
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
}
.dog-reward-name-row { gap: 8px; }
.dog-reward-name-row strong {
  font-size: 15px;
  color: var(--theme-text);
}
.dog-reward-name-row em {
  padding: 2px 7px;
  border-radius: 6px;
  background: #dcfce7;
  color: #16a34a;
  font-size: 11px;
  font-style: normal;
  font-weight: 600;
}
.dog-reward-name-row em.inactive {
  background: #e5e7eb;
  color: #6b7280;
}
.dog-reward-copy small {
  margin-top: 4px;
  color: var(--c-text-dim);
  font-size: 12px;
}
.dog-reward-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-top: 12px;
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: 10px;
  background: var(--ui-page-muted);
}
.dog-reward-metric {
  display: flex;
  min-height: 76px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 4px;
  padding: 12px 8px;
  border-right: 1px solid var(--c-border);
}
.dog-reward-metric:last-child { border-right: 0; }
.dog-reward-metric span { color: var(--c-text-dim); font-size: 12px; font-weight: 600; }
.dog-reward-metric strong { color: #3b82f6; font-size: 22px; font-weight: 800; font-variant-numeric: tabular-nums; }
.dog-reward-metric--remaining strong { color: #16a34a; }
.dog-reward-metric--claimable strong { color: #d97706; }
.dog-reward-claim {
  display: flex;
  width: 100%;
  min-height: 46px;
  align-items: center;
  justify-content: center;
  gap: 7px;
  margin-top: 12px;
  border: 0;
  border-radius: 10px;
  background: linear-gradient(90deg, #ff6b6b 0%, #ee63a6 100%);
  box-shadow: 0 4px 10px rgba(238, 99, 166, 0.2);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: filter .18s ease, transform .18s ease, box-shadow .18s ease;
}
.dog-reward-claim:hover:not(:disabled) {
  filter: brightness(1.04);
  box-shadow: 0 6px 14px rgba(238, 99, 166, 0.25);
}
.dog-reward-claim:active:not(:disabled) { transform: translateY(1px); }
.dog-reward-claim:disabled {
  cursor: not-allowed;
  opacity: .55;
}
.dog-reward-claim i { font-size: 17px; }
.dark .dog-reward-status {
  border-color: rgba(251, 113, 133, 0.15);
  background: rgba(136, 19, 55, 0.18);
}
.dark .dog-reward-avatar {
  border-color: rgba(251, 113, 133, 0.18);
  background: rgba(255, 255, 255, 0.08);
}
.dark .dog-reward-name-row em.inactive {
  background: rgba(107, 114, 128, 0.25);
  color: #d1d5db;
}
@media (max-width: 767px) {
  .dog-shell { display: block; margin-top: 16px; }
  .dog-nav {
    position: static;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 3px;
    margin-bottom: 16px;
    overflow: hidden;
    padding: 8px 5px;
  }
  .dog-nav button {
    width: 100%; min-width: 0; min-height: 78px; height: 78px;
    grid-template-columns: minmax(0, 1fr); grid-template-rows: 24px 30px;
    place-items: center; align-content: center; gap: 5px; padding: 7px 2px; text-align: center;
  }
  .dog-nav button + button { margin-top: 0; }
  .dog-nav i { width: 24px; height: 24px; font-size: 19px; }
  .dog-nav button > span { display: grid; width: 100%; height: 30px; align-items: start; justify-items: center; }
  .dog-nav strong { width: 100%; overflow-wrap: anywhere; font-size: 12px; line-height: 1.25; }
  .dog-nav small { display: none; }
  .dog-overview { padding: 16px; }
  .dog-overview-hero { align-items: center; flex-direction: column; }
  .dog-overview-copy { width: 100%; }
  .dog-overview-badges { justify-content: center; }
  .dog-overview-copy > p { text-align: center; }
  .dog-overview-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dog-overview-stats strong { font-size: 16px; }
  .dog-skin-grid { grid-template-columns: 1fr; }
  .dog-skin-item { grid-template-columns: 44px minmax(0, 1fr) auto; }
  .dog-skin-image { width: 44px; height: 44px; }
  .dog-skin-image img { width: 38px; height: 38px; }
  .dog-list-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dog-list-card { padding: 12px; }
  .dog-list-card-head { gap: 8px; margin-bottom: 8px; }
  .dog-list-avatar { width: 40px; height: 40px; flex-basis: 40px; border-radius: 8px; }
  .dog-list-avatar img { width: 34px; height: 34px; }
  .dog-list-card-name strong { font-size: 14px; }
  .dog-list-card-name > div { gap: 4px; }
  .dog-list-card-name > div > span { padding: 2px 5px; font-size: 10px; }
  .dog-list-card-name small { padding: 2px 5px; font-size: 10px; }
  .dog-list-description { display: none; }
  .dog-list-card-foot { gap: 6px; padding-top: 8px; }
  .dog-list-card-foot dl { gap: 4px 10px; }
  .dog-list-card-foot dl > div { display: flex; align-items: center; gap: 3px; }
  .dog-list-card-foot dt,
  .dog-list-card-foot dd { font-size: 11px; }
  .dog-list-card-foot dd { margin: 0; }
  .dog-list-card-foot > button { padding: 6px 10px; font-size: 11px; }
  .dog-skin-shortcut { padding: 6px 8px; }
  .dog-log-panel { padding: 14px; }
  .dog-log-list article { gap: 9px; padding: 10px 6px; }
  .dog-log-list article > em { padding: 2px 6px; font-size: 11px; }
  .dog-log-panel > footer { flex-wrap: wrap; }
  .dog-log-panel > footer button { padding: 4px 9px; }
  .dog-reward-panel { min-height: 310px; padding: 18px 14px; }
  .dog-reward-status { padding: 12px; }
  .dog-reward-metric { min-height: 68px; padding: 10px 6px; }
  .dog-reward-metric strong { font-size: 19px; }
  .dog-food-row { gap: 8px; padding: 10px; }
  .dog-food-stepper { grid-template-columns: 24px 32px 24px; }
  .dog-food-submit { min-width: 48px; padding: 0 7px; }
}
</style>
