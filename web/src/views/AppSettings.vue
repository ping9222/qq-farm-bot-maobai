<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getApiErrorMessage } from '@/api'
import AccountModal from '@/components/AccountModal.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageHero from '@/components/PageHero.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAppSettings } from '@/composables/settings/useAppSettings'

const props = defineProps<{ embedded?: boolean, section?: 'account' | 'user' }>()

const {
  accountStore, settingStore, toast,
  userStore, entertainmentFriendsLoading,
  scheduledBadFriendSearch, scheduledBadExecuting, executeScheduledBadNow, loadEntertainmentFriends, selectScheduledBadFriend, activeTab, tabs,
  modalVisible, modalConfig, accounts, accountsLoading, currentAccountId, showModal,
  showDeleteConfirm, deleteLoading, editingAccount, accountToDelete, showClearStoppedConfirm, clearStoppedLoading, isAccountOpsDisabled,
  isAddAccountDisabled, addAccountDisabledReason, stoppedAccountsCount,
  openAddModal, openEditModal, handleDelete, confirmDelete, toggleAccount, handleSaved, selectAccount, openClearStoppedConfirm,
  confirmClearStopped, settingsLoading, strategySaving, currentAccountName, localStrategySettings, fastFarmingModeOptions, scheduledBadFriendOptions,
  addFastFarmingPeriod, removeFastFarmingPeriod, plantingStrategyOptions, landTypeOptions,
  BAG_FALLBACK_STRATEGY_OPTIONS, bagSeeds, bagSeedsLoading, bagSeedsError,
  resetBagSeedPriority, getPriorityLastIndex, isInPriority, addToPriority, removeBagSeed, moveBagSeed,
  activeBagLandType, activeBagLandLabel, activeBagPriority, selectedBagLandTypes, bagAssignmentOverview, bagSeedSections, getBagSeedRank, toggleBagLandType,
  startBagSeedDrag, dragOverBagSeed, dropBagSeed, preferredSeedOptions, strategyPreviewLabel,
  saveStrategySettings, automationSaving, fertilizerLandTypeOptions, localAutomationSettings, fertilizerOptions, fertilizerPhaseOptions,
  saveAutomationSettings, passwordSaving, passwordForm, handleChangePassword, offlineSaving, offlineTesting, offlineChannelOptions, localOffline,
  handleSaveOffline, handleTestOffline, wxRefreshSaving, localWxRefresh, qqRefreshSaving, localQqRefresh, isWxAccount, handleSaveWxRefresh, handleSaveQqRefresh,
  strategyPresets, presetsLoading, presetSaving, loadStrategyPresets, saveStrategyPreset, applyStrategyPreset, deleteStrategyPreset,
  getPlatformClass, getPlatformLabel,
} = useAppSettings({ sharedOnly: props.embedded, initialTab: props.section })

watch(() => props.section, (section) => {
  if (props.embedded && section)
    activeTab.value = section
}, { immediate: true })

const presetModalOpen = ref(false)
const presetModalMode = ref<'save' | 'import'>('save')
const presetName = ref('')
const accountSearch = ref('')
const accountSortMode = ref(false)
const bagSeedImageErrors = ref(new Set<number>())
const quotaModalVisible = ref(false)
const reconnectModalVisible = ref(false)

const activeReconnectConfig = computed(() => isWxAccount.value ? localWxRefresh.value : localQqRefresh.value)
const activeReconnectSaving = computed(() => isWxAccount.value ? wxRefreshSaving.value : qqRefreshSaving.value)
const reconnectPlatformLabel = computed(() => isWxAccount.value ? '微信' : 'QQ')

function markBagSeedImageError(seedId: number) {
  const next = new Set(bagSeedImageErrors.value)
  next.add(Number(seedId))
  bagSeedImageErrors.value = next
}
const filteredAccounts = computed(() => {
  const query = accountSearch.value.trim().toLocaleLowerCase()
  if (!query) return accounts.value
  return accounts.value.filter((acc: any) => {
    const values = [acc.nick, acc.name, acc.id, acc.gid, acc.qq, acc.uin, acc.wxid, acc.platform]
    return values.some(value => String(value ?? '').toLocaleLowerCase().includes(query))
  })
})

function toggleAccountSort() {
  accountSearch.value = ''
  accountSortMode.value = !accountSortMode.value
}

async function moveAccount(from: number, to: number) {
  if (accountStore.reordering || from === to || to < 0 || to >= accounts.value.length)
    return
  const ids = accounts.value.map(account => String(account.id))
  const [id] = ids.splice(from, 1)
  if (!id)
    return
  ids.splice(to, 0, id)
  try {
    await accountStore.reorderAccounts(ids)
  }
  catch (error) {
    toast.error(getApiErrorMessage(error, '保存账号顺序失败'))
  }
}

const runningAccountCount = computed(() =>
  accounts.value.filter((acc: any) => Boolean(acc.running)).length,
)

const stoppedAccountCount = computed(() =>
  accounts.value.filter((acc: any) => !acc.running).length,
)

const quotaTotalLabel = computed(() =>
  userStore.accountLimit === -1 ? '∞' : String(Math.max(Number(userStore.accountLimit ?? 0), 0)),
)

const quotaRemainingLabel = computed(() => {
  if (userStore.accountLimit === -1)
    return '∞'
  return String(Math.max(Number(userStore.accountLimit ?? 0) - accounts.value.length, 0))
})

const quotaUsagePercent = computed(() => {
  if (userStore.accountLimit === -1)
    return 0
  const limit = Number(userStore.accountLimit ?? 0)
  if (limit <= 0)
    return accounts.value.length > 0 ? 100 : 0
  return Math.min(Math.round((accounts.value.length / limit) * 100), 100)
})

function showAccountQuota() {
  quotaModalVisible.value = true
}

function closeAccountQuota() {
  quotaModalVisible.value = false
}

async function openReconnectModal() {
  if (!currentAccountId.value) {
    toast.info('请先选择一个账号')
    return
  }
  if (isWxAccount.value)
    await settingStore.fetchWxRefreshConfig(String(currentAccountId.value))
  else
    await settingStore.fetchQqRefreshConfig(String(currentAccountId.value))
  reconnectModalVisible.value = true
}

function closeReconnectModal() {
  if (!activeReconnectSaving.value)
    reconnectModalVisible.value = false
}

async function saveReconnectAndClose() {
  const saved = isWxAccount.value ? await handleSaveWxRefresh() : await handleSaveQqRefresh()
  if (saved && !activeReconnectSaving.value)
    reconnectModalVisible.value = false
}

function openPresetModal(mode: 'save' | 'import') {
  presetModalMode.value = mode
  presetName.value = ''
  presetModalOpen.value = true
  if (mode === 'import') loadStrategyPresets()
}

function closePresetModal() {
  if (!presetSaving.value) presetModalOpen.value = false
}

async function confirmSavePreset() {
  if (await saveStrategyPreset(presetName.value)) presetModalOpen.value = false
}

function importPreset(preset: any) {
  applyStrategyPreset(preset)
  presetModalOpen.value = false
}
</script>

<template>
  <div class="settings-page ui-page" :class="{ 'settings-embedded': embedded }">
    <PageHero v-if="!embedded" title="设置" description="账号、自动化、通知与运行参数" icon="i-carbon-settings" />

    <div class="settings-shell">
      <aside v-if="!embedded" class="settings-nav" aria-label="设置功能">
          <button
            v-for="tab in tabs"
            :key="tab.key"
            class="settings-tab"
            :class="{ sel: activeTab === tab.key }"
            @click="activeTab = tab.key as any"
          >
            <span class="settings-tab-icon"><i :class="tab.icon" /></span>
            <span class="settings-tab-copy"><strong>{{ tab.label }}</strong><small>{{ tab.description }}</small></span>
            <span class="settings-tab-mark" />
          </button>
      </aside>

      <section class="settings-content">
      <div class="settings-content-inner">
        <!-- 账号管理 -->
        <div v-if="activeTab === 'account'" class="space-y-4">
          <div class="account-management-header">
            <div class="account-heading-group">
            <h3 class="account-title text-lg text-gray-900 font-bold dark:text-gray-100">
              账号管理
            </h3>
            <div class="account-summary" aria-label="account summary">
              <span class="account-summary-status">
                <span class="account-status-dot running" />
                运行 {{ runningAccountCount }}
              </span>
            </div>
            </div>
            <div class="account-actions flex flex-wrap gap-2">
              <BaseButton
                variant="secondary"
                size="sm"
                :disabled="(!accountSortMode && accounts.length < 2) || accountStore.reordering"
                :aria-pressed="accountSortMode"
                @click="toggleAccountSort"
              >
                <i :class="accountSortMode ? 'i-carbon-checkmark' : 'i-carbon-sort-ascending'" />
                {{ accountSortMode ? '完成' : '排序' }}
              </BaseButton>
              <BaseButton
                variant="secondary"
                size="sm"
                title="查看账号额度"
                @click="showAccountQuota"
              >
                <div class="i-carbon-view mr-2" />
                额度概览
              </BaseButton>
              <BaseButton
                variant="secondary"
                size="sm"
                :disabled="!currentAccountId || activeReconnectSaving"
                :title="`${reconnectPlatformLabel}离线后自动重连`"
                @click="openReconnectModal"
              >
                <div class="i-carbon-renew mr-2" />
                {{ reconnectPlatformLabel }}重连
              </BaseButton>
              <BaseButton
                v-if="userStore.isAdmin"
                variant="secondary"
                size="sm"
                :disabled="stoppedAccountsCount === 0"
                @click="openClearStoppedConfirm"
              >
                <div class="i-carbon-trash-can mr-2" />
                <span class="hidden sm:inline">一键清理</span>
                <span class="sm:hidden">清理</span>
                ({{ stoppedAccountsCount }})
              </BaseButton>
              <BaseButton
                variant="primary"
                size="sm"
                :disabled="isAddAccountDisabled"
                :title="addAccountDisabledReason"
                @click="openAddModal"
              >
                <div class="i-carbon-add mr-2" />
                添加账号
              </BaseButton>
            </div>
          </div>

          <div class="account-search">
            <BaseInput
              v-model="accountSearch"
              :disabled="accountSortMode"
              clearable
              autocomplete="off"
              name="account-search"
              spellcheck="false"
              placeholder="搜索备注或归属用户名..."
            />
          </div>

          <UiStatePanel v-if="accountsLoading && accounts.length === 0" kind="loading" title="正在加载" description="正在读取账号列表" compact />
          <UiStatePanel v-else-if="accounts.length === 0" kind="empty" title="暂无账号" description="添加账号后即可开始使用" compact action-label="立即添加" :action-disabled="isAddAccountDisabled" :action-title="addAccountDisabledReason" @action="openAddModal" />
          <UiStatePanel v-else-if="filteredAccounts.length === 0" kind="empty" title="没有匹配的账号" description="请调整搜索关键词后重试" icon="i-carbon-search" compact action-label="清除搜索" @action="accountSearch = ''" />

          <div v-else class="account-card-list" :aria-busy="accountStore.reordering">
            <div
              v-for="(acc, index) in filteredAccounts"
              :key="acc.id"
              class="account-card cursor-pointer border rounded-lg bg-white p-3 shadow transition-all duration-200 dark:bg-gray-800 sm:p-4"
              :class="String(currentAccountId) === String(acc.id)
                ? 'ring-2'
                : 'border-transparent'"
              :style="String(currentAccountId) === String(acc.id)
                ? { borderColor: 'var(--c-accent)', backgroundColor: 'var(--c-accent-dim)' }
                : {}"
              @click="!accountSortMode && selectAccount(acc)"
            >
              <div class="account-card-top flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div class="account-card-identity flex min-w-0 flex-1 items-center gap-3">
                  <div class="h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700 sm:h-12 sm:w-12">
                    <img v-if="(acc).avatar" :src="(acc).avatar" class="h-full w-full object-cover">
                    <span v-else class="text-lg font-bold" style="color:#4f46e5">{{ ((acc.nick || acc.name || acc.id || '?') as string)[0] }}</span>
                  </div>
                  <div class="min-w-0 flex-1">
                    <h4 class="truncate text-base font-bold sm:text-lg">
                      {{ acc.nick || acc.name || acc.id }}
                    </h4>
                    <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span
                        v-if="acc.platform"
                        class="rounded px-1.5 py-0.5 text-[10px] font-medium leading-tight"
                        :class="getPlatformClass(acc.platform)"
                      >
                        {{ getPlatformLabel(acc.platform) }}
                      </span>
                      <span class="truncate text-xs text-gray-500 sm:text-sm">
                        {{ (acc as any).platform === 'wx' ? ((acc as any).gid || (acc as any).wxid || '未绑定') : ((acc as any).qq || (acc as any).uin || (acc as any).gid || '未绑定') }}
                      </span>
                    </div>
                  </div>
                </div>
                <div class="account-card-status">
                  <span class="account-card-state" :class="acc.running ? 'running' : 'stopped'">
                    <span class="account-status-dot" :class="acc.running ? 'running' : 'stopped'" />
                    {{ acc.running ? '运行中' : '已停止' }}
                  </span>
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    class="account-start-button"
                    :class="acc.running ? 'running' : 'stopped'"
                    :disabled="!acc.running && isAccountOpsDisabled"
                    :title="!acc.running && isAccountOpsDisabled ? '账号已到期，无法启动账号' : ''"
                    @click.stop="toggleAccount(acc)"
                  >
                    <i :class="acc.running ? 'i-carbon-stop-filled' : 'i-carbon-play-filled-alt'" />
                    <span>{{ acc.running ? '停止' : '启动' }}</span>
                  </BaseButton>
                </div>
              </div>

              <div class="account-card-footer mt-3 flex items-center justify-between border-t border-gray-100 pt-3 dark:border-gray-700 sm:mt-4 sm:pt-4">
                <template v-if="accountSortMode">
                  <span class="account-sort-position">第 {{ index + 1 }} 位</span>
                  <div class="account-sort-controls" @click.stop>
                    <button type="button" class="account-sort-button" title="置顶" aria-label="置顶" :disabled="index === 0 || accountStore.reordering" @click="moveAccount(index, 0)">
                      <i class="i-carbon-upload" />
                    </button>
                    <button type="button" class="account-sort-button" title="上移" aria-label="上移" :disabled="index === 0 || accountStore.reordering" @click="moveAccount(index, index - 1)">
                      <i class="i-carbon-arrow-up" />
                    </button>
                    <button type="button" class="account-sort-button" title="下移" aria-label="下移" :disabled="index === accounts.length - 1 || accountStore.reordering" @click="moveAccount(index, index + 1)">
                      <i class="i-carbon-arrow-down" />
                    </button>
                  </div>
                </template>
                <div v-else class="account-card-actions">
                  <BaseButton
                    variant="ghost"
                    class="account-edit-button"
                    title="编辑"
                    @click.stop="openEditModal(acc)"
                  >
                    <i class="i-carbon-edit" />
                    <span>编辑</span>
                  </BaseButton>
                  <BaseButton
                    variant="ghost"
                    class="account-delete-button"
                    title="删除"
                    @click.stop="handleDelete(acc)"
                  >
                    <i class="i-carbon-trash-can" />
                    <span>删除</span>
                  </BaseButton>
                </div>
              </div>
            </div>
          </div>

          <div
            v-if="quotaModalVisible"
            class="quota-modal-backdrop"
            role="presentation"
            @click.self="closeAccountQuota"
          >
            <section class="quota-modal" role="dialog" aria-modal="true" aria-labelledby="quota-modal-title">
              <header class="quota-modal-header">
                <div class="quota-modal-heading">
                  <span class="quota-modal-icon"><i class="i-carbon-view" /></span>
                  <div>
                    <h3 id="quota-modal-title">额度使用情况</h3>
                    <p>查看账号在本机节点的分布</p>
                  </div>
                </div>
                <button type="button" class="quota-modal-close" aria-label="关闭额度概览" @click="closeAccountQuota">
                  <i class="i-carbon-close" />
                </button>
              </header>

              <div class="quota-usage-panel">
                <div class="quota-usage-heading">
                  <span>额度使用率</span>
                  <strong>{{ userStore.accountLimit === -1 ? '不限' : `${quotaUsagePercent}%` }}</strong>
                </div>
                <div class="quota-progress-track">
                  <span
                    class="quota-progress-fill"
                    :class="{ danger: quotaUsagePercent >= 100 }"
                    :style="{ width: `${quotaUsagePercent}%` }"
                  />
                </div>
                <div class="quota-metrics">
                  <div>
                    <strong>{{ quotaTotalLabel }}</strong>
                    <span>总额度</span>
                  </div>
                  <div>
                    <strong>{{ accounts.length }}</strong>
                    <span>已使用</span>
                  </div>
                  <div>
                    <strong class="quota-remaining">{{ quotaRemainingLabel }}</strong>
                    <span>剩余</span>
                  </div>
                </div>
                <div class="quota-status-legend">
                  <span><i class="quota-status-dot running" />运行中 {{ runningAccountCount }}</span>
                  <span><i class="quota-status-dot stopped" />已停止 {{ stoppedAccountCount }}</span>
                </div>
              </div>

              <div class="quota-account-group">
                <div class="quota-account-group-header">
                  <span class="quota-group-icon"><i class="i-carbon-network-3" /></span>
                  <strong>本机节点</strong>
                  <span>{{ accounts.length }} 个账号</span>
                </div>
                <div v-if="accounts.length === 0" class="quota-account-empty">暂无账号</div>
                <div v-for="acc in accounts" :key="`quota-${acc.id}`" class="quota-account-row">
                  <span class="quota-account-name">
                    <i class="quota-status-dot" :class="acc.running ? 'running' : 'stopped'" />
                    {{ acc.nick || acc.name || acc.id }}
                  </span>
                  <span class="quota-account-state" :class="acc.running ? 'running' : 'stopped'">
                    {{ acc.running ? '运行中' : '已停止' }}
                  </span>
                </div>
              </div>
            </section>
          </div>

          <div
            v-if="reconnectModalVisible"
            class="wx-refresh-modal-backdrop"
            role="presentation"
            @click.self="closeReconnectModal"
          >
            <section class="wx-refresh-modal" role="dialog" aria-modal="true" aria-labelledby="reconnect-modal-title">
              <header class="wx-refresh-modal-header">
                <div>
                  <h3 id="reconnect-modal-title">{{ reconnectPlatformLabel }}离线后自动重连</h3>
                  <p>{{ isWxAccount ? '仅控制当前选中账号离线后自动获取 Code 并尝试重登。' : '仅控制当前选中账号；NapCat 同时处理 2 个 QQ 重连任务，其余按顺序排队。' }}</p>
                </div>
                <button type="button" class="wx-refresh-modal-close" aria-label="关闭" @click="closeReconnectModal">
                  <i class="i-carbon-close" />
                </button>
              </header>

              <div class="wx-refresh-modal-body">
                <div class="wx-refresh-toggle-row">
                  <div>
                    <strong>启用{{ reconnectPlatformLabel }}离线后自动重连</strong>
                    <p>{{ isWxAccount ? '账号离线后自动获取新的 Code，并尝试重新登录。' : '账号离线后自动获取新的 Code，并按队列尝试重新登录。' }}</p>
                  </div>
                  <BaseSwitch v-model="activeReconnectConfig.enabled" :disabled="activeReconnectSaving" />
                </div>

                <div class="wx-refresh-delay-field">
                  <div>
                    <strong>离线后重连延迟（秒）</strong>
                    <p>建议至少设置 10 秒，避免短暂网络波动触发重连。</p>
                  </div>
                  <div class="wx-refresh-stepper">
                    <button type="button" aria-label="减少延迟" :disabled="activeReconnectSaving" @click="activeReconnectConfig.offlineRefreshDelaySec = Math.max(10, Number(activeReconnectConfig.offlineRefreshDelaySec || 10) - 1)">
                      <i class="i-carbon-subtract" />
                    </button>
                    <input v-model.number="activeReconnectConfig.offlineRefreshDelaySec" type="number" min="10" max="1800" :disabled="activeReconnectSaving" aria-label="离线后重连延迟（秒）">
                    <button type="button" aria-label="增加延迟" :disabled="activeReconnectSaving" @click="activeReconnectConfig.offlineRefreshDelaySec = Math.min(1800, Number(activeReconnectConfig.offlineRefreshDelaySec || 10) + 1)">
                      <i class="i-carbon-add" />
                    </button>
                  </div>
                </div>
              </div>

              <footer class="wx-refresh-modal-footer">
                <BaseButton variant="secondary" :disabled="activeReconnectSaving" @click="closeReconnectModal">取消</BaseButton>
                <BaseButton variant="primary" :loading="activeReconnectSaving" @click="saveReconnectAndClose">保存</BaseButton>
              </footer>
            </section>
          </div>

          <AccountModal
            :show="showModal"
            :edit-data="editingAccount"
            @close="showModal = false"
            @saved="handleSaved"
          />

          <ConfirmModal
            :show="showDeleteConfirm"
            :loading="deleteLoading"
            title="删除账号"
            :message="accountToDelete ? `确定要删除账号 ${accountToDelete.name || accountToDelete.id} 吗?` : ''"
            confirm-text="删除"
            type="danger"
            @close="!deleteLoading && (showDeleteConfirm = false)"
            @cancel="!deleteLoading && (showDeleteConfirm = false)"
            @confirm="confirmDelete"
          />

          <ConfirmModal
            :show="showClearStoppedConfirm"
            :loading="clearStoppedLoading"
            title="一键清理已停止账号"
            :message="`确定要清理 ${stoppedAccountsCount} 个已停止的账号吗？此操作不可恢复！`"
            confirm-text="确认清理"
            type="danger"
            @close="!clearStoppedLoading && (showClearStoppedConfirm = false)"
            @cancel="!clearStoppedLoading && (showClearStoppedConfirm = false)"
            @confirm="confirmClearStopped"
          />
        </div>

        <!-- 策略设置 -->
        <div v-else-if="activeTab === 'strategy'" class="space-y-4">
          <div class="flex items-center justify-between gap-3">
            <h3 class="flex items-center gap-2 text-lg text-gray-900 font-bold dark:text-gray-100">
              <div class="i-fas-cog text-lg" />
              策略设置
              <span v-if="currentAccountName" class="ml-2 text-sm text-gray-500 font-normal dark:text-gray-400">
                ({{ currentAccountName }})
              </span>
            </h3>
            <div class="preset-actions">
              <BaseButton variant="secondary" size="sm" @click="openPresetModal('save')">
                <i class="i-carbon-download mr-1" />导出
              </BaseButton>
              <BaseButton variant="secondary" size="sm" @click="openPresetModal('import')">
                <i class="i-carbon-upload mr-1" />导入
              </BaseButton>
            </div>
          </div>

          <UiStatePanel v-if="settingsLoading" kind="loading" title="正在加载" description="正在读取当前账号策略" compact />
          <UiStatePanel v-else-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再设置" compact />

          <div v-else class="space-y-4">
            <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
              <BaseSelect
                v-model="localStrategySettings.plantingStrategy"
                label="种植策略"
                :options="plantingStrategyOptions"
              />
              <BaseSelect
                v-if="localStrategySettings.plantingStrategy === 'preferred'"
                v-model="localStrategySettings.preferredSeedId"
                label="优先种植种子"
                :options="preferredSeedOptions"
              />
              <BaseSelect
                v-else-if="localStrategySettings.plantingStrategy === 'bag_priority' && localStrategySettings.bagSeedFallbackStrategy === 'preferred'"
                v-model="localStrategySettings.preferredSeedId"
                label="优先种植种子"
                :options="preferredSeedOptions"
              />
              <div v-else class="flex flex-col gap-1.5">
                <label class="text-sm text-gray-700 font-medium dark:text-gray-300">
                  {{ localStrategySettings.plantingStrategy === 'bag_priority' ? '第二优先策略预览' : '策略选种预览' }}
                </label>
                <div
                  class="w-full flex items-center justify-between border border-gray-200 rounded-lg bg-gray-50 px-3 py-2 text-gray-500 dark:border-gray-600 dark:bg-gray-800/50 dark:text-gray-400"
                >
                  <span class="truncate">{{ strategyPreviewLabel ?? '加载中...' }}</span>
                  <div class="i-carbon-chevron-down shrink-0 text-lg text-gray-400" />
                </div>
              </div>
            </div>

            <div v-if="localStrategySettings.plantingStrategy === 'bag_priority'" class="space-y-3">
              <BaseSelect
                v-model="localStrategySettings.bagSeedFallbackStrategy"
                label="第二优先策略"
                :options="BAG_FALLBACK_STRATEGY_OPTIONS"
              />
              <div class="fertilizer-scope">
                <div class="bag-land-scope-header flex flex-wrap items-center gap-4">
                  <div class="fertilizer-scope-title">背包种植优先土地</div>
                  <BaseSwitch v-model="localStrategySettings.bagSeedSeparateByLand" label="按土地分别设置种子" />
                </div>
                <div class="fertilizer-scope-options">
                  <label
                    v-for="landType in landTypeOptions"
                    :key="landType.value"
                    class="fertilizer-scope-option"
                  >
                    <input
                      :checked="localStrategySettings.bagPriorityLandTypes.includes(landType.value)"
                      :value="landType.value"
                      type="checkbox"
                      class="fertilizer-scope-checkbox"
                      @change="toggleBagLandType(landType.value, ($event.target as HTMLInputElement).checked)"
                    >
                    <span>{{ landType.label }}</span>
                  </label>
                </div>
                <p class="fertilizer-scope-note">
                  {{ localStrategySettings.bagSeedSeparateByLand ? '每种土地独立设置顺序，同一种子只能分配给一种土地；取消勾选会释放该土地的种子。' : '勾选土地共用下方背包种子顺序。' }}未勾选或无法识别的土地沿用第二优先策略。四格种子只用于同类型、四块全空闲且已勾选的土地。
                </p>
              </div>
              <div class="border border-amber-200 rounded-lg bg-amber-50/70 p-3 space-y-3 dark:border-amber-800/50 dark:bg-amber-900/20">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div class="text-sm text-amber-900 font-semibold dark:text-amber-200">
                      背包种子优先顺序
                    </div>
                    <p class="mt-1 text-[13px] text-gray-700 leading-relaxed dark:text-gray-300">
                      按下方顺序消耗背包种子；未设置或种子不足时，按「第二优先策略」补种。
                    </p>
                  </div>
                  <button
                    class="whitespace-nowrap rounded border border-amber-300 bg-white px-3 py-1.5 text-[13px] text-amber-700 font-medium transition hover:bg-amber-50 dark:border-amber-700 dark:bg-gray-700 dark:text-amber-400 dark:hover:bg-gray-600"
                    @click="resetBagSeedPriority"
                    :disabled="localStrategySettings.bagSeedSeparateByLand && !activeBagLandType"
                  >
                    {{ localStrategySettings.bagSeedSeparateByLand ? '清空当前土地' : '重置顺序' }}
                  </button>
                </div>
                <template v-if="localStrategySettings.bagSeedSeparateByLand">
                  <div class="bag-land-tabs" aria-label="选择配置土地">
                    <button v-for="land in bagAssignmentOverview" :key="land.value" type="button" :aria-pressed="activeBagLandType === land.value" :class="['bag-land-tab', { 'bag-land-tab--active': activeBagLandType === land.value }]" @click="activeBagLandType = land.value">
                      {{ land.label }} · {{ land.seedIds.length ? `已选${land.seedIds.length}种` : '未设置' }}
                    </button>
                  </div>
                  <div v-if="activeBagLandType" class="text-sm leading-relaxed">
                    <strong>{{ activeBagLandLabel }}的种植顺序</strong>
                    <p v-if="!activeBagPriority.length" class="mt-1 text-amber-700 dark:text-amber-300">当前土地未设置种子，将使用第二优先策略。</p>
                    <p class="mt-1 text-gray-500">已分配给其他土地的种子不在此显示。</p>
                  </div>
                  <details v-if="selectedBagLandTypes.length" class="bag-assignment-overview">
                    <summary>种子分配概览</summary>
                    <div v-for="land in bagAssignmentOverview" :key="land.value" class="mt-2">
                      <button type="button" class="text-blue-600 font-medium" @click="activeBagLandType = land.value">{{ land.label }}</button>：{{ land.names || '未设置（使用第二优先策略）' }}
                    </div>
                  </details>
                </template>
                <div v-if="localStrategySettings.bagSeedSeparateByLand && !activeBagLandType" class="py-4 text-center text-sm">
                  请先勾选需要配置的土地。
                </div>
                <div v-else-if="bagSeedsLoading" class="py-4 text-center text-sm text-amber-700 dark:text-amber-300">
                  加载中...
                </div>
                <div v-else-if="bagSeedsError" class="py-4 text-center text-sm text-red-600 dark:text-red-400">
                  {{ bagSeedsError }}
                </div>
                <div v-else-if="bagSeeds.length === 0" class="py-4 text-center text-sm text-amber-700 dark:text-amber-300">
                  背包中暂无可用种子
                </div>
                <div v-else class="space-y-4" :class="{ 'bag-seeds-separated': localStrategySettings.bagSeedSeparateByLand }">
                  <section v-for="section in bagSeedSections" :key="section.title">
                    <h4 v-if="section.title" class="mb-2 text-sm font-semibold">{{ section.title }}</h4>
                    <p v-if="!section.seeds.length" class="py-2 text-sm text-gray-500">{{ section.title.startsWith('已选') ? '尚未选择种子' : '暂无可添加种子，可在其他土地移除后重新分配。' }}</p>
                    <div class="bag-seed-grid">
                  <div
                    v-for="seed in section.seeds"
                    :key="seed.seedId"
                    :class="[
                      'bag-seed-card',
                      isInPriority(seed.seedId)
                        ? 'bag-seed-card--priority'
                        : 'bag-seed-card--available'
                    ]"
                    :draggable="isInPriority(seed.seedId) ? 'true' : 'false'"
                    @dragstart="isInPriority(seed.seedId) && startBagSeedDrag(seed.seedId, $event)"
                    @dragover.prevent="isInPriority(seed.seedId) && dragOverBagSeed(seed.seedId, $event)"
                    @drop="isInPriority(seed.seedId) && dropBagSeed(seed.seedId, $event)"
                  >
                    <div class="bag-seed-leading">
                      <img
                        v-if="seed.image && !bagSeedImageErrors.has(seed.seedId)"
                        class="bag-seed-image"
                        :src="seed.image"
                        :alt="seed.name"
                        loading="lazy"
                        @error="markBagSeedImageError(seed.seedId)"
                      >
                      <span v-else class="bag-seed-image-fallback">种</span>
                      <span v-if="isInPriority(seed.seedId)" class="bag-seed-rank">{{ getBagSeedRank(seed.seedId) }}</span>
                      <button v-else class="bag-seed-add" title="加入优先" @click.stop="addToPriority(seed.seedId)">+</button>
                    </div>
                    <div class="bag-seed-copy">
                      <div class="bag-seed-name">
                        {{ seed.name }}
                      </div>
                      <div class="bag-seed-meta">
                        数量: {{ seed.count }} | 等级: {{ seed.requiredLevel }} | 尺寸: {{ seed.plantSize }}x{{ seed.plantSize }}
                      </div>
                    </div>
                    <div v-if="isInPriority(seed.seedId)" class="bag-seed-actions" @mousedown.stop @pointerdown.stop>
                      <button class="w-8 h-8 sm:w-auto sm:h-auto rounded flex items-center justify-center text-gray-400 transition hover:bg-red-100 hover:text-red-500 dark:hover:bg-red-900/30" title="移除" @click.stop="removeBagSeed(seed.seedId)">
                        <span class="text-base sm:text-sm font-bold">✕</span>
                      </button>
                      <button class="w-8 h-8 sm:w-auto sm:h-auto rounded flex items-center justify-center text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700" :disabled="getBagSeedRank(seed.seedId) === 1" title="上移" @click.stop="moveBagSeed(seed.seedId, -1)">
                        <span class="text-base sm:text-sm font-bold">▲</span>
                      </button>
                      <button class="w-8 h-8 sm:w-auto sm:h-auto rounded flex items-center justify-center text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700" :disabled="getBagSeedRank(seed.seedId) - 1 === getPriorityLastIndex()" title="下移" @click.stop="moveBagSeed(seed.seedId, 1)">
                        <span class="text-base sm:text-sm font-bold">▼</span>
                      </button>
                    </div>
                  </div>
                    </div>
                  </section>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
              <BaseInput
                v-model.number="localStrategySettings.intervals.farmMin"
                label="农场巡查最小 (秒)"
                type="number"
                min="1"
              />
              <BaseInput
                v-model.number="localStrategySettings.intervals.farmMax"
                label="农场巡查最大 (秒)"
                type="number"
                min="1"
              />
            </div>

            <div class="grid grid-cols-2 gap-3 md:grid-cols-2">
              <BaseInput
                v-model.number="localStrategySettings.intervals.helpMin"
                label="帮助巡查最小 (秒)"
                type="number"
                min="1"
              />
              <BaseInput
                v-model.number="localStrategySettings.intervals.helpMax"
                label="帮助巡查最大 (秒)"
                type="number"
                min="1"
              />
            </div>

            <div class="grid grid-cols-2 gap-3 md:grid-cols-2">
              <BaseInput
                v-model.number="localStrategySettings.intervals.stealMin"
                label="偷菜巡查最小 (秒)"
                type="number"
                min="1"
              />
              <BaseInput
                v-model.number="localStrategySettings.intervals.stealMax"
                label="偷菜巡查最大 (秒)"
                type="number"
                min="1"
              />
            </div>

            <div class="border-t pt-3 space-y-3 dark:border-gray-700">
              <div class="flex flex-wrap items-center gap-3">
                <BaseSwitch
                  v-model="localStrategySettings.operationDelayEnabled"
                  label="种植施肥收获偷菜延迟"
                />
                <span class="text-xs text-gray-500 dark:text-gray-400">
                  开启后，种植、施肥、收获和偷菜操作之间会插入指定延迟
                </span>
              </div>
              <div v-if="localStrategySettings.operationDelayEnabled" class="grid grid-cols-1 gap-3 md:grid-cols-2">
                <BaseInput v-model.number="localStrategySettings.plantDelayMs" label="种植操作延迟 (毫秒)" type="number" min="0" max="5000" />
                <BaseInput v-model.number="localStrategySettings.fertilizeDelayMs" label="施肥操作延迟 (毫秒)" type="number" min="0" max="5000" />
                <BaseInput v-model.number="localStrategySettings.harvestDelayMs" label="收获操作延迟 (毫秒)" type="number" min="0" max="5000" />
                <BaseInput v-model.number="localStrategySettings.stealDelayMs" label="偷菜操作延迟 (毫秒)" type="number" min="0" max="5000" />
              </div>
            </div>

            <div class="border-t border-gray-200 pt-3 dark:border-gray-700">
              <div class="flex flex-wrap items-center gap-3">
                <BaseSwitch
                  v-model="localStrategySettings.instantHarvest.enabled"
                  label="秒收获"
                />
                <span class="text-xs text-gray-500 dark:text-gray-400">
                  开启后，作物距离成熟N毫秒时提前收获，并补收漏收的作物
                </span>
              </div>
              <div v-if="localStrategySettings.instantHarvest.enabled" class="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                <BaseInput v-model.number="localStrategySettings.instantHarvest.leadMs" label="提前量（毫秒）" type="number" min="0" max="5000" />
                <BaseInput v-model.number="localStrategySettings.instantHarvest.retryCount" label="补收次数" type="number" min="0" max="5" />
                <BaseInput v-model.number="localStrategySettings.instantHarvest.retryIntervalMs" label="补收间隔（毫秒）" type="number" min="300" max="3000" />
              </div>
              <p v-if="localStrategySettings.instantHarvest.enabled" class="mt-2 border border-dashed border-blue-200 rounded bg-blue-50/60 px-3 py-2 text-xs text-blue-700 dark:border-blue-800/60 dark:bg-blue-900/20 dark:text-blue-300">
                推荐：提前量 1000ms，补收 3 次，间隔 600ms（补收次数最高 5 次）
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-4 border-t pt-3 dark:border-gray-700">
              <BaseSwitch
                v-model="localStrategySettings.friendQuietHours.enabled"
                label="启用静默时段"
              />
              <div class="flex items-center gap-2">
                <input
                  v-model="localStrategySettings.friendQuietHours.start"
                  type="time"
                  class="w-20 border border-gray-200 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                  :disabled="!localStrategySettings.friendQuietHours.enabled"
                >
                <span class="text-xs text-gray-500">-</span>
                <input
                  v-model="localStrategySettings.friendQuietHours.end"
                  type="time"
                  class="w-20 border border-gray-200 rounded bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                  :disabled="!localStrategySettings.friendQuietHours.enabled"
                >
              </div>
            </div>

            <div class="flex justify-end gap-2 border-t pt-3 dark:border-gray-700">
              <BaseButton
                variant="primary"
                size="sm"
                :loading="strategySaving"
                @click="saveStrategySettings"
              >
                保存策略设置
              </BaseButton>
            </div>
          </div>
        </div>

        <!-- 自动控制 -->
        <div v-else-if="activeTab === 'automation'" class="space-y-4">
          <div class="flex items-center justify-between gap-3">
            <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">
              自动控制
              <span v-if="currentAccountName" class="ml-2 text-sm text-gray-500 font-normal dark:text-gray-400">
                ({{ currentAccountName }})
              </span>
            </h3>
            <div class="preset-actions">
              <BaseButton variant="secondary" size="sm" @click="openPresetModal('save')">
                <i class="i-carbon-download mr-1" />导出
              </BaseButton>
              <BaseButton variant="secondary" size="sm" @click="openPresetModal('import')">
                <i class="i-carbon-upload mr-1" />导入
              </BaseButton>
            </div>
          </div>

          <UiStatePanel v-if="settingsLoading" kind="loading" title="正在加载" description="正在读取当前账号自动控制设置" compact />
          <UiStatePanel v-else-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再设置" compact />

          <div v-else class="space-y-4">
            <div class="grid grid-cols-2 gap-3 md:grid-cols-3">
              <BaseSwitch v-model="localAutomationSettings.automation.farm" label="自动种植收获" />
              <BaseSwitch v-model="localAutomationSettings.automation.task" label="自动做任务" />
              <BaseSwitch v-model="localAutomationSettings.automation.sell" label="自动卖果实" />
              <BaseSwitch v-model="localAutomationSettings.automation.friend" label="自动好友互动" />
              <BaseSwitch v-model="localStrategySettings.idleEntertainment.enabled" label="随机好友挂机" />
              <BaseSwitch v-model="localStrategySettings.scheduledBad.enabled" label="指定好友捣乱" />
              <BaseSwitch v-model="localAutomationSettings.automation.farm_push" label="推送触发巡田" />
              <BaseSwitch v-model="localAutomationSettings.automation.land_upgrade" label="自动升级土地" />
              <BaseSwitch v-model="localAutomationSettings.automation.fertilizer_gift" label="自动填充化肥" />
            <BaseSwitch v-model="localAutomationSettings.automation.skip_own_weed_bug" label="不除自己草虫" />
            <!-- 自动同意好友（仅微信） -->
            <div v-if="isWxAccount">
              <div class="flex items-center gap-2 flex-wrap">
                <BaseSwitch v-model="(localAutomationSettings.automation as any).auto_accept_friend" label="自动同意好友" />
                <span v-show="(localAutomationSettings.automation as any).auto_accept_friend" class="text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">最低等级</span>
                <BaseInput v-show="(localAutomationSettings.automation as any).auto_accept_friend" v-model.number="(localAutomationSettings.automation as any).accept_friend_min_level" type="number" min="0" max="200" class="!w-20" />
              </div>
              <p class="mt-1 text-xs text-gray-400 dark:text-gray-500">等级过滤：仅同意>=设置等级的好友申请，0=不限</p>
            </div>
          </div>

          <div v-if="localAutomationSettings.automation.fertilizer_buy_organic || localAutomationSettings.automation.fertilizer_buy_normal" class="space-y-3 rounded bg-green-50 p-3 text-sm dark:bg-green-900/20">
            <div v-if="localAutomationSettings.automation.fertilizer_buy_organic" class="space-y-2">
              <div class="font-medium text-green-700 dark:text-green-400">有机化肥设置</div>
              <div class="flex flex-wrap gap-4">
                <BaseInput
                  v-model.number="localAutomationSettings.fertilizerBuyOrganicCount"
                  label="购买数量"
                  type="number"
                  min="1"
                  max="10000"
                />
                <BaseInput
                  v-model.number="localAutomationSettings.fertilizerBuyOrganicThresholdHours"
                  label="触发阈值 (小时)"
                  type="number"
                  min="1"
                  max="990"
                />
              </div>
            </div>
            <div v-if="localAutomationSettings.automation.fertilizer_buy_normal" class="space-y-2">
              <div class="font-medium text-green-700 dark:text-green-400">无机化肥设置</div>
              <div class="flex flex-wrap gap-4">
                <BaseInput
                  v-model.number="localAutomationSettings.fertilizerBuyNormalCount"
                  label="购买数量"
                  type="number"
                  min="1"
                  max="10000"
                />
                <BaseInput
                  v-model.number="localAutomationSettings.fertilizerBuyNormalThresholdHours"
                  label="触发阈值 (小时)"
                  type="number"
                  min="1"
                  max="990"
                />
              </div>
            </div>
            <div class="flex flex-wrap gap-4">
              <BaseInput
                v-model.number="localAutomationSettings.fertilizerBuyCheckIntervalMinutes"
                label="检测间隔 (分钟)"
                type="number"
                min="1"
                max="1440"
              />
            </div>
            <p class="text-xs text-gray-500 dark:text-gray-400">
              系统会按照设定的检测间隔定时检测化肥容器剩余量，当低于触发阈值时自动购买。保存设置后会立即检测一次。同时开启两种化肥购买时，优先购买有机化肥。
            </p>
          </div>

          <div v-if="localAutomationSettings.automation.friend" class="flex flex-wrap gap-4 rounded bg-blue-50 p-3 text-sm dark:bg-blue-900/20">
              <BaseSwitch v-model="localAutomationSettings.automation.friend_steal" label="自动偷菜" />
              <BaseSwitch v-model="localAutomationSettings.automation.friend_steal_gold" label="偷黄金变异" />
              <BaseSwitch v-model="localAutomationSettings.automation.friend_help" label="自动一键务农" />
              <BaseSwitch v-model="localAutomationSettings.automation.friend_help_exp_limit" label="只帮护主犬好友" />
            </div>

            <div v-if="localStrategySettings.scheduledBad.enabled" class="scheduled-bad-panel">
              <div class="scheduled-bad-title-row">
                <div class="scheduled-bad-title-main">
                  <div class="scheduled-bad-title">定时捣乱</div>
                  <BaseButton
                    size="sm"
                    variant="primary"
                    :loading="scheduledBadExecuting"
                    :disabled="!localStrategySettings.scheduledBad.friendGid"
                    @click="executeScheduledBadNow"
                  >
                    <i v-if="!scheduledBadExecuting" class="i-carbon-play-filled-alt" />
                    立即执行
                  </BaseButton>
                </div>
                <BaseButton size="sm" variant="secondary" :loading="entertainmentFriendsLoading" @click="loadEntertainmentFriends(true)">
                  <i v-if="!entertainmentFriendsLoading" class="i-carbon-renew" />
                  刷新好友列表
                </BaseButton>
              </div>
              <div class="scheduled-bad-fields">
                <BaseInput
                  v-model="scheduledBadFriendSearch"
                  label="搜索好友"
                  placeholder="输入好友名称或GID"
                  clearable
                />
                <BaseSelect
                  v-model="localStrategySettings.scheduledBad.friendGid"
                  label="唯一指定好友"
                  :options="scheduledBadFriendOptions"
                  :disabled="entertainmentFriendsLoading"
                  placeholder="请选择一位好友"
                  @change="selectScheduledBadFriend"
                />
                <div class="scheduled-bad-time-range" role="group" aria-label="捣乱时间段">
                  <BaseInput v-model="localStrategySettings.scheduledBad.start" type="time" label="开始" />
                  <span class="scheduled-bad-time-separator" aria-hidden="true">-</span>
                  <BaseInput v-model="localStrategySettings.scheduledBad.end" type="time" label="结束" />
                </div>
              </div>
            </div>

            <div class="automation-timing-stack">
              <div v-if="localAutomationSettings.automation.friend" class="friend-schedule-list">
                <div class="friend-schedule-row">
                  <BaseSwitch v-model="localStrategySettings.friendAutomationSchedule.steal.enabled" label="自动偷菜运行时间" />
                  <div v-if="localStrategySettings.friendAutomationSchedule.steal.enabled" class="friend-schedule-time-range" role="group" aria-label="自动偷菜运行时间段">
                    <BaseInput v-model="localStrategySettings.friendAutomationSchedule.steal.start" type="time" title="开始时间" />
                    <span class="friend-schedule-time-separator" aria-hidden="true">-</span>
                    <BaseInput v-model="localStrategySettings.friendAutomationSchedule.steal.end" type="time" title="结束时间" />
                  </div>
                </div>
                <div class="friend-schedule-row">
                  <BaseSwitch v-model="localStrategySettings.friendAutomationSchedule.help.enabled" label="自动一键务农运行时间" />
                  <div v-if="localStrategySettings.friendAutomationSchedule.help.enabled" class="friend-schedule-time-range" role="group" aria-label="自动一键务农运行时间段">
                    <BaseInput v-model="localStrategySettings.friendAutomationSchedule.help.start" type="time" title="开始时间" />
                    <span class="friend-schedule-time-separator" aria-hidden="true">-</span>
                    <BaseInput v-model="localStrategySettings.friendAutomationSchedule.help.end" type="time" title="结束时间" />
                  </div>
                </div>
              </div>

              <div class="fast-farming-section">
                <div class="fast-farming-header">
                  <BaseSwitch
                    v-model="localStrategySettings.fastFarming.enabled"
                    aria-label="极速务农"
                    title="开启或关闭极速务农"
                  />
                  <BaseSelect
                    v-model="localStrategySettings.fastFarming.mode"
                    class="fast-farming-mode-select"
                    :options="fastFarmingModeOptions"
                  />
                  <BaseButton v-if="localStrategySettings.fastFarming.enabled" class="fast-farming-add-button" size="sm" variant="secondary" @click="addFastFarmingPeriod">
                    <i class="i-carbon-add" />
                    添加时间段
                  </BaseButton>
                </div>
                <div v-if="localStrategySettings.fastFarming.enabled && localStrategySettings.fastFarming.periods.length" class="fast-farming-periods">
                  <div v-for="(period, index) in localStrategySettings.fastFarming.periods" :key="period.id" class="fast-farming-period">
                    <input v-model="period.start" type="time" class="fast-farming-time-input" title="开始时间">
                    <span class="fast-farming-time-separator" aria-hidden="true">-</span>
                    <input v-model="period.end" type="time" class="fast-farming-time-input" title="结束时间">
                    <BaseButton size="sm" variant="danger" @click="removeFastFarmingPeriod(index)">删除</BaseButton>
                  </div>
                </div>
              </div>
            </div>

            <div class="space-y-3">
              <div class="fertilizer-scope">
                <div class="fertilizer-scope-title">
                  施肥范围
                </div>
                <div class="fertilizer-scope-options">
                  <label
                    v-for="option in fertilizerLandTypeOptions"
                    :key="option.value"
                    class="fertilizer-scope-option"
                  >
                    <input
                      v-model="localAutomationSettings.automation.fertilizer_land_types"
                      :value="option.value"
                      type="checkbox"
                      class="fertilizer-scope-checkbox"
                    >
                    <span>{{ option.label }}</span>
                  </label>
                </div>
                <p class="fertilizer-scope-note">
                  施肥前会优先按土地类型过滤，仅对命中范围的地块执行施肥策略。
                </p>
              </div>

              <div class="fertilizer-strategy-row">
                <BaseSelect
                  v-model="localAutomationSettings.automation.fertilizer"
                  label="施肥策略"
                  :options="fertilizerOptions"
                />
                <BaseSelect
                  v-model="localAutomationSettings.automation.fertilizer_phase"
                  label="施肥阶段"
                  :options="fertilizerPhaseOptions"
                />
              </div>

              <div class="flex items-center gap-4">
                <BaseSwitch
                  v-model="localAutomationSettings.automation.fertilizer_multi_season"
                  label="多季补肥"
                />
              </div>

              <div v-if="['smart', 'smart_organic', 'smart_normal'].includes(localAutomationSettings.automation.fertilizer)" class="flex flex-wrap gap-4 rounded p-3 text-sm">
                <BaseInput
                  v-model.number="localAutomationSettings.automation.fertilizer_smart_seconds"
                  label="快成熟判定秒数"
                  type="number"
                  min="30"
                  max="3600"
                  class="w-40"
                />
                <span class="flex items-end pb-2 text-xs text-gray-500 dark:text-gray-400">
                  距离成熟时间 ≤ 此秒数时才施肥（默认300秒=5分钟）
                </span>
              </div>
            </div>

            <div class="flex justify-end gap-2 border-t pt-3 dark:border-gray-700">
              <BaseButton
                variant="primary"
                size="sm"
                :loading="automationSaving"
                @click="saveAutomationSettings"
              >
                保存自动控制
              </BaseButton>
            </div>
          </div>
        </div>

        <!-- 用户管理 -->
        <div v-else-if="activeTab === 'user'" class="space-y-4">
          <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">
            用户管理
          </h3>

          <div class="space-y-4">
            <div class="border border-gray-200 rounded-lg bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
              <h4 class="mb-3 flex items-center gap-2 text-base text-gray-900 font-bold dark:text-gray-100">
                <div class="i-carbon-password" />
                修改用户密码
              </h4>

              <div class="space-y-3">
                <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <BaseInput
                    v-model="passwordForm.old"
                    label="当前密码"
                    type="password"
                    placeholder="当前用户密码"
                  />
                  <BaseInput
                    v-model="passwordForm.new"
                    label="新密码"
                    type="password"
                    placeholder="至少 4 位"
                  />
                  <BaseInput
                    v-model="passwordForm.confirm"
                    label="确认新密码"
                    type="password"
                    placeholder="再次输入新密码"
                  />
                </div>

                <div class="flex items-center justify-end pt-1">
                  <BaseButton
                    variant="primary"
                    size="sm"
                    :loading="passwordSaving"
                    @click="handleChangePassword"
                  >
                    修改用户密码
                  </BaseButton>
                </div>
              </div>
            </div>

            <div class="border border-gray-200 rounded-lg bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
              <h4 class="mb-3 flex items-center gap-2 text-base text-gray-900 font-bold dark:text-gray-100">
                <div class="i-carbon-notification" />
                下线通知
              </h4>
              <div class="space-y-3">
                <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <BaseSelect v-model="localOffline.channel" label="通知渠道" :options="offlineChannelOptions" />
                  <BaseInput v-model.number="localOffline.offlineDeleteSec" label="离线删除账号（秒，0 为不删除）" type="number" min="0" />
                </div>

                <template v-if="localOffline.channel === 'smtp'">
                  <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <BaseInput v-model="localOffline.smtpHost" label="SMTP 服务器" placeholder="例如 smtp.qq.com" />
                    <BaseInput v-model.number="localOffline.smtpPort" label="SMTP 端口" type="number" min="1" max="65535" />
                    <BaseInput v-model="localOffline.smtpUser" label="发件邮箱" />
                    <BaseInput v-model="localOffline.smtpPass" label="SMTP 授权码" type="password" />
                    <BaseInput v-model="localOffline.senderName" label="发件人名称" />
                    <BaseInput v-model="localOffline.recipientEmail" label="收件邮箱" />
                  </div>
                  <BaseInput v-model="localOffline.emailContent" label="邮件内容" placeholder="账号掉线提醒" />
                  <BaseInput v-model="localOffline.title" label="邮件标题" />
                </template>

                <template v-else>
                  <BaseInput v-if="localOffline.channel === 'webhook'" v-model="localOffline.endpoint" label="Webhook 地址" />
                  <BaseInput v-else v-model="localOffline.token" label="推送 Token" />
                  <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <BaseInput v-model="localOffline.title" label="通知标题" />
                    <BaseInput v-model="localOffline.msg" label="通知内容" />
                  </div>
                </template>

                <div class="flex justify-end gap-2 border-t pt-3 dark:border-gray-700">
                  <BaseButton variant="secondary" size="sm" :loading="offlineTesting" :disabled="offlineSaving" @click="handleTestOffline">
                    测试通知
                  </BaseButton>
                  <BaseButton variant="primary" size="sm" :loading="offlineSaving" :disabled="offlineTesting" @click="handleSaveOffline">
                    保存下线通知
                  </BaseButton>
                </div>
              </div>
            </div>

            <!-- 微信 Code 自动刷新 -->
            <div v-if="false" class="card">
              <h4 class="card-label">📱 微信 Code 自动刷新</h4>
              <p class="text-xs text-gray-500 mb-3">启用后，当账号离线或 code 失效时，系统将自动通过微信接口刷新 code。</p>

              <div v-if="currentAccountId && !isWxAccount" class="text-sm text-amber-600 bg-amber-50 rounded p-3 mb-3">
                ⚠ 当前为 QQ 账号，此功能仅限微信账号使用
              </div>

              <template v-if="currentAccountId && isWxAccount">
                <div class="space-y-3">
                  <div class="flex items-center justify-between">
                    <span class="text-sm font-medium">启用自动刷新</span>
                    <BaseSwitch v-model="localWxRefresh.enabled" />
                  </div>

                  <template v-if="localWxRefresh.enabled">
                    <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <BaseInput v-model.number="localWxRefresh.offlineRefreshDelaySec" label="离线后刷新延迟 (秒)" type="number" min="5" max="1800" />
                      <BaseInput v-model.number="localWxRefresh.retryMaxCount" label="失败重试次数" type="number" min="0" max="50" />
                      <BaseInput v-model.number="localWxRefresh.retryIntervalSec" label="重试间隔 (秒)" type="number" min="5" max="1800" />
                    </div>

                    <div class="text-xs text-gray-500 bg-gray-50 rounded p-3">
                      启用：{{ localWxRefresh.enabled ? '是' : '否' }}；离线延迟：{{ localWxRefresh.offlineRefreshDelaySec }} 秒；重试：{{ localWxRefresh.retryMaxCount }} 次 / {{ localWxRefresh.retryIntervalSec }} 秒
                    </div>
                  </template>

                  <div class="flex justify-end pt-2 border-t">
                    <BaseButton variant="primary" size="sm" :loading="wxRefreshSaving" @click="handleSaveWxRefresh">
                      保存微信刷新配置
                    </BaseButton>
                  </div>
                </div>
              </template>
              <div v-else class="text-sm text-gray-400">请先在「账号管理」中选择一个账号后再配置。</div>
            </div>

          </div>
        </div>
      </div>
      </section>
    </div>

    <div v-if="presetModalOpen" class="preset-modal-backdrop" @click.self="closePresetModal">
      <div class="preset-modal" role="dialog" aria-modal="true" :aria-label="presetModalMode === 'save' ? '导出配置预设' : '导入配置预设'">
        <div class="preset-modal-header">
          <h3>{{ presetModalMode === 'save' ? '导出配置预设' : '导入配置预设' }}</h3>
          <button type="button" aria-label="关闭" title="关闭" @click="closePresetModal"><i class="i-carbon-close" /></button>
        </div>

        <template v-if="presetModalMode === 'save'">
          <p class="preset-modal-note">保存当前策略设置和自动控制的完整配置。</p>
          <BaseInput v-model="presetName" label="预设名称" placeholder="例如：极速务农" @keyup.enter="confirmSavePreset" />
          <div class="preset-modal-footer">
            <BaseButton variant="secondary" :disabled="presetSaving" @click="closePresetModal">取消</BaseButton>
            <BaseButton variant="primary" :loading="presetSaving" @click="confirmSavePreset">保存</BaseButton>
          </div>
        </template>

        <template v-else>
          <div v-if="presetsLoading" class="preset-modal-empty">加载中...</div>
          <div v-else-if="strategyPresets.length === 0" class="preset-modal-empty">暂无配置预设</div>
          <div v-else class="preset-list">
            <div v-for="preset in strategyPresets" :key="preset.id" class="preset-item">
              <div class="preset-item-copy">
                <strong>{{ preset.name }}</strong>
                <small>{{ new Date(preset.updatedAt || preset.createdAt).toLocaleString('zh-CN') }}</small>
              </div>
              <div class="preset-item-actions">
                <BaseButton variant="primary" size="sm" @click="importPreset(preset)">导入</BaseButton>
                <button type="button" class="preset-delete" title="删除预设" aria-label="删除预设" @click="deleteStrategyPreset(preset.id)"><i class="i-carbon-trash-can" /></button>
              </div>
            </div>
          </div>
          <div class="preset-modal-footer">
            <BaseButton variant="secondary" @click="closePresetModal">关闭</BaseButton>
          </div>
        </template>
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

<style scoped>
.settings-page {
  min-height: 100%;
  padding-bottom: 16px;
}
.settings-page :deep(.page-hero) { margin-bottom: 8px; }

.settings-content { min-width: 0; overflow: visible; border: 1px solid var(--c-border); border-radius: 8px; background: color-mix(in srgb, var(--c-surface) 94%, transparent); box-shadow: var(--shadow); }
.settings-content-inner { min-width: 0; padding: 12px; }
.settings-embedded { min-height: 0; padding-bottom: 0; }
.settings-embedded .settings-shell { display: block; }
.settings-embedded .settings-content { border: 0; border-radius: 0; background: transparent; box-shadow: none; }
.settings-embedded .settings-content-inner { padding: 0; }

.napcat-config-panel {
  display: grid;
  gap: 16px;
}
.napcat-config-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
}
.napcat-config-header h3 { margin: 0; }
.napcat-config-header p {
  max-width: 680px;
  margin: 5px 0 0;
  color: var(--c-text-dim);
  font-size: 12px;
  line-height: 1.55;
}
.napcat-config-header :deep(.switch) {
  min-height: 32px;
  flex: 0 0 auto;
}
.napcat-config-header :deep(.switch-label) {
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
}
.napcat-overview {
  display: grid;
  grid-template-columns: minmax(150px, 1.7fr) repeat(3, minmax(90px, 1fr));
  gap: 8px;
}
.napcat-summary-item {
  display: grid;
  min-width: 0;
  min-height: 66px;
  align-content: center;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--c-border);
  border-radius: 10px;
  background: var(--c-surface);
}
.napcat-summary-item span {
  color: var(--c-text-dim);
  font-size: 11px;
}
.napcat-summary-item strong {
  overflow: hidden;
  color: var(--c-text);
  font-size: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.napcat-summary-item strong.is-healthy { color: #059669; }
.napcat-summary-item strong.is-unhealthy { color: #dc2626; }
.napcat-node-list {
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: 10px;
  background: var(--c-surface);
}
.napcat-node-row {
  display: flex;
  min-height: 46px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 13px;
  color: var(--c-text);
  font-size: 13px;
}
.napcat-node-row + .napcat-node-row { border-top: 1px solid var(--c-border); }
.napcat-node-row > strong { color: #047857; font-size: 13px; }
.napcat-node-name {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
  font-weight: 600;
}
.napcat-node-dot {
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 50%;
  background: #ef4444;
  box-shadow: 0 0 0 3px rgba(239, 68, 68, .1);
}
.napcat-node-dot.online {
  background: #10b981;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, .12);
}
.napcat-config-fields {
  display: grid;
  max-width: 820px;
  gap: 12px;
}
.napcat-config-fields :deep(.field-label) {
  color: var(--c-text);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
}
.napcat-status-message {
  margin: -3px 0 0;
  padding: 9px 11px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-border) 16%, transparent);
  color: var(--c-text-dim);
  font-size: 12px;
  line-height: 1.5;
}
.napcat-status-message.success {
  border-color: rgba(16, 185, 129, .26);
  background: rgba(16, 185, 129, .08);
  color: #047857;
}
.napcat-status-message.error {
  border-color: rgba(239, 68, 68, .26);
  background: rgba(239, 68, 68, .07);
  color: #dc2626;
}
.napcat-actions {
  display: grid;
  max-width: 820px;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--c-border);
}
.napcat-actions :deep(.btn) { width: 100%; }

.account-management-header {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.account-heading-group {
  display: flex;
  min-width: 0;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 10px;
}
.account-title { margin: 0; }
.account-summary {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 0;
  color: var(--c-text-dim);
  font-size: 13px;
  font-weight: 600;
}
.account-summary-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #059669;
  white-space: nowrap;
}
.account-actions {
  min-width: 0;
  flex: 0 0 auto;
  justify-content: flex-end;
}
.account-actions :deep(.btn) {
  min-height: 32px;
  padding: 6px 10px;
  border-radius: 7px;
  font-size: 11px;
}
.account-actions :deep(.btn) i,
.account-actions :deep(.btn) > div {
  width: 14px;
  height: 14px;
  margin: 0;
}
.account-search :deep(.field) { gap: 0; }
.account-search :deep(.field-input) {
  height: 32px;
  min-height: 32px;
  padding: 1px 11px;
  border-radius: 8px;
  font-size: 14px;
  line-height: 30px;
}
.account-card-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 1100px) {
  .account-card-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 640px) {
  .account-card-list { grid-template-columns: 1fr; }
}
.account-card {
  min-width: 0;
  border-color: var(--c-border) !important;
  background: var(--c-surface) !important;
  box-shadow: 0 2px 8px rgba(15, 23, 42, .04) !important;
}
.account-card:hover {
  border-color: color-mix(in srgb, var(--c-accent) 45%, var(--c-border)) !important;
  box-shadow: 0 6px 16px rgba(15, 23, 42, .08) !important;
}
.account-card-top {
  display: grid !important;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 14px;
}
.account-card-identity { min-width: 0; }
.account-card-status {
  display: flex;
  min-width: 88px;
  align-items: flex-end;
  flex-direction: column;
  gap: 8px;
}
.account-card-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--c-text-dim);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}
.account-card-state.running { color: #059669; }
.account-status-dot {
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 50%;
  background: #cbd5e1;
}
.account-status-dot.running {
  background: #10b981;
  animation: account-status-pulse 1.8s ease-in-out infinite;
}
.account-status-dot.stopped { background: #cbd5e1; }
.account-start-button {
  min-width: 68px;
  min-height: 26px;
  padding: 3px 9px !important;
  border-radius: 999px !important;
  box-shadow: none !important;
  font-size: 10px !important;
  transition: transform .16s ease, background-color .16s ease, border-color .16s ease, color .16s ease, box-shadow .16s ease;
}
.account-start-button :deep(i) { width: 12px; height: 12px; margin: 0; font-size: 12px; }
.account-start-button.stopped {
  border: 1px solid #a7f3d0 !important;
  background: #ecfdf5 !important;
  color: #059669 !important;
}
.account-start-button.running {
  border: 1px solid #fecaca !important;
  background: #fef2f2 !important;
  color: #dc2626 !important;
}
.account-start-button:not(:disabled):hover { transform: translateY(-1px); box-shadow: 0 4px 10px rgba(15, 23, 42, .08) !important; }
.account-start-button:not(:disabled):active { transform: scale(.96); }
.account-start-button.stopped:not(:disabled):hover { background: #d1fae5 !important; border-color: #6ee7b7 !important; }
.account-start-button.running:not(:disabled):hover { background: #fee2e2 !important; border-color: #fca5a5 !important; }
.dark .account-start-button.stopped { border-color: #065f46 !important; background: rgba(6, 95, 70, .22) !important; color: #6ee7b7 !important; }
.dark .account-start-button.running { border-color: #991b1b !important; background: rgba(127, 29, 29, .22) !important; color: #fca5a5 !important; }
.account-card-footer {
  min-height: 34px;
  margin-top: 12px !important;
  padding-top: 10px !important;
  border-color: var(--c-border) !important;
}
.account-card-actions {
  display: flex;
  width: 100%;
  justify-content: flex-end;
  gap: 8px;
}
.account-sort-position {
  color: var(--c-text-dim);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.account-sort-controls { display: flex; gap: 6px; }
.account-sort-button {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-accent-dim);
  color: var(--c-accent);
  cursor: pointer;
}
.account-sort-button i { width: 14px; height: 14px; }
.account-sort-button:not(:disabled):hover { border-color: var(--c-accent); }
.account-sort-button:focus-visible { outline: 2px solid var(--c-accent); outline-offset: 2px; }
.account-sort-button:disabled { opacity: .35; cursor: not-allowed; }
.account-card-actions :deep(.btn) {
  min-height: 26px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 10px;
  box-shadow: none;
  transition: transform .16s ease, background-color .16s ease, border-color .16s ease, color .16s ease, box-shadow .16s ease;
}
.account-card-actions :deep(.btn) i { width: 12px; height: 12px; margin: 0; font-size: 12px; }
.account-edit-button {
  border: 1px solid #a7f3d0 !important;
  background: #ecfdf5 !important;
  color: #059669 !important;
}
.account-delete-button {
  border: 1px solid #fecaca !important;
  background: #fff1f2 !important;
  color: #e11d48 !important;
}
.account-card-actions :deep(.btn):not(:disabled):hover { transform: translateY(-1px); box-shadow: 0 4px 10px rgba(15, 23, 42, .08); }
.account-card-actions :deep(.btn):not(:disabled):active { transform: scale(.96); }
.account-edit-button:not(:disabled):hover { background: #d1fae5 !important; border-color: #6ee7b7 !important; }
.account-delete-button:not(:disabled):hover { background: #ffe4e6 !important; border-color: #fda4af !important; }
.dark .account-edit-button { border-color: #065f46 !important; background: rgba(6, 95, 70, .22) !important; color: #6ee7b7 !important; }
.dark .account-delete-button { border-color: #9f1239 !important; background: rgba(159, 18, 57, .2) !important; color: #fda4af !important; }
.dark .account-edit-button:not(:disabled):hover { background: rgba(6, 95, 70, .38) !important; }
.dark .account-delete-button:not(:disabled):hover { background: rgba(159, 18, 57, .34) !important; }
@keyframes account-status-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, .34); }
  50% { box-shadow: 0 0 0 4px rgba(16, 185, 129, 0); }
}
.account-empty-state {
  display: grid;
  min-height: 160px;
  place-items: center;
  align-content: center;
  gap: 4px;
  border: 1px dashed var(--c-border);
  border-radius: 10px;
  color: var(--c-text-dim);
  font-size: 13px;
}

.wx-refresh-modal-backdrop {
  position: fixed;
  z-index: 75;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgba(15, 23, 42, .46);
}
.wx-refresh-modal {
  width: min(100%, 500px);
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: 14px;
  background: var(--c-surface);
  color: var(--c-text);
  box-shadow: 0 24px 70px rgba(15, 23, 42, .24);
}
.wx-refresh-modal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 20px 16px;
  border-bottom: 1px solid var(--c-border);
}
.wx-refresh-modal-header h3 { margin: 0; color: var(--c-text); font-size: 16px; font-weight: 750; line-height: 1.25; }
.wx-refresh-modal-header p { margin: 5px 0 0; color: var(--c-text-dim); font-size: 11px; line-height: 1.5; }
.wx-refresh-modal-close {
  display: grid;
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--c-text-dim);
  cursor: pointer;
  font-size: 17px;
}
.wx-refresh-modal-close:hover { background: var(--c-surface-soft); color: var(--c-text); }
.wx-refresh-modal-body { display: grid; gap: 14px; padding: 18px 20px; }
.wx-refresh-toggle-row,
.wx-refresh-delay-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.wx-refresh-toggle-row strong,
.wx-refresh-delay-field strong { color: var(--c-text); font-size: 13px; font-weight: 650; }
.wx-refresh-toggle-row p,
.wx-refresh-delay-field p { margin: 4px 0 0; color: var(--c-text-dim); font-size: 11px; line-height: 1.45; }
.wx-refresh-delay-field { padding-top: 14px; border-top: 1px solid var(--c-border); }
.wx-refresh-stepper {
  display: inline-flex;
  width: 142px;
  height: 34px;
  flex: 0 0 142px;
  align-items: stretch;
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: var(--c-surface-soft);
}
.wx-refresh-stepper button {
  display: grid;
  width: 34px;
  flex: 0 0 34px;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--c-text-soft);
  cursor: pointer;
}
.wx-refresh-stepper button:hover { background: color-mix(in srgb, var(--c-border) 45%, transparent); color: var(--c-text); }
.wx-refresh-stepper button:disabled { cursor: not-allowed; opacity: .55; }
.wx-refresh-stepper input {
  min-width: 0;
  flex: 1 1 auto;
  border: 0;
  border-right: 1px solid var(--c-border);
  border-left: 1px solid var(--c-border);
  outline: 0;
  background: transparent;
  color: var(--c-text);
  font: 600 12px var(--font);
  text-align: center;
}
.wx-refresh-stepper input::-webkit-outer-spin-button,
.wx-refresh-stepper input::-webkit-inner-spin-button { margin: 0; appearance: none; }
.wx-refresh-stepper input:disabled { cursor: not-allowed; opacity: .65; }
.wx-refresh-modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 14px 20px 18px;
  border-top: 1px solid var(--c-border);
}

.quota-modal-backdrop {
  position: fixed;
  z-index: 70;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgba(15, 23, 42, .46);
}
.quota-modal {
  width: min(100%, 520px);
  max-height: min(720px, calc(100vh - 36px));
  overflow: auto;
  padding: 20px;
  border: 1px solid var(--c-border);
  border-radius: 16px;
  background: var(--c-surface);
  color: var(--c-text);
  box-shadow: 0 24px 70px rgba(15, 23, 42, .24);
}
.quota-modal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}
.quota-modal-heading {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 11px;
}
.quota-modal-icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  place-items: center;
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-accent) 10%, var(--c-surface));
  color: var(--c-accent);
  font-size: 20px;
}
.quota-modal-heading h3 {
  margin: 0;
  color: var(--c-text);
  font-size: 16px;
  font-weight: 750;
  line-height: 1.25;
}
.quota-modal-heading p {
  margin: 4px 0 0;
  color: var(--c-text-dim);
  font-size: 11px;
  line-height: 1.4;
}
.quota-modal-close {
  display: grid;
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--c-text-dim);
  cursor: pointer;
  font-size: 17px;
}
.quota-modal-close:hover { background: var(--c-surface-soft); color: var(--c-text); }
.quota-usage-panel {
  padding: 16px;
  border-radius: 13px;
  background: color-mix(in srgb, var(--c-accent) 8%, var(--c-surface-soft));
}
.quota-usage-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--c-text-soft);
  font-size: 11px;
}
.quota-usage-heading strong { color: var(--c-text-soft); font-size: 11px; font-weight: 600; }
.quota-progress-track {
  height: 8px;
  margin-top: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--c-border) 68%, transparent);
}
.quota-progress-fill {
  display: block;
  height: 100%;
  min-width: 0;
  border-radius: inherit;
  background: var(--c-accent);
  transition: width .2s ease, background .2s ease;
}
.quota-progress-fill.danger { background: #ef4444; }
.quota-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-top: 15px;
  text-align: center;
}
.quota-metrics > div {
  display: grid;
  min-width: 0;
  gap: 4px;
  padding: 0 10px;
  border-right: 1px solid color-mix(in srgb, var(--c-border) 70%, transparent);
}
.quota-metrics > div:last-child { border-right: 0; }
.quota-metrics strong {
  color: var(--c-text);
  font-size: 24px;
  font-weight: 750;
  line-height: 1;
}
.quota-metrics strong.quota-remaining { color: #ef4444; }
.quota-metrics span { color: var(--c-text-dim); font-size: 10px; }
.quota-status-legend {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  margin-top: 15px;
  color: var(--c-text-soft);
  font-size: 11px;
}
.quota-status-legend span,
.quota-account-name {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.quota-status-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 50%;
  background: var(--c-border-strong);
}
.quota-status-dot.running { background: #10b981; }
.quota-status-dot.stopped { background: #94a3b8; }
.quota-account-group {
  margin-top: 14px;
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: 12px;
  background: var(--c-surface);
}
.quota-account-group-header {
  display: flex;
  min-height: 48px;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
  border-bottom: 1px solid var(--c-border);
}
.quota-group-icon {
  display: grid;
  width: 25px;
  height: 25px;
  place-items: center;
  color: var(--c-text-soft);
  font-size: 17px;
}
.quota-account-group-header strong { color: var(--c-text); font-size: 13px; }
.quota-account-group-header > span:last-child { color: var(--c-text-dim); font-size: 10px; }
.quota-account-row {
  display: flex;
  min-height: 45px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--c-border) 70%, transparent);
  color: var(--c-text-soft);
  font-size: 12px;
}
.quota-account-row:last-child { border-bottom: 0; }
.quota-account-state {
  color: var(--c-text-dim);
  font-size: 11px;
  white-space: nowrap;
}
.quota-account-state.running { color: #10b981; }
.quota-account-state.stopped { color: var(--c-text-dim); }
.quota-account-empty { padding: 18px 14px; color: var(--c-text-dim); font-size: 12px; text-align: center; }
@media (max-width: 640px) {
  .account-management-header { align-items: stretch; flex-direction: column; }
  .account-actions { width: 100%; justify-content: flex-start; }
  .account-actions :deep(.btn) { flex: 1 1 auto; }
  .account-card-top { display: flex !important; flex-direction: column; gap: 10px; }
  .account-card-status { width: 100%; min-width: 0; align-items: flex-end !important; flex-direction: column !important; justify-content: flex-start !important; gap: 6px; }
  .account-card-footer { margin-top: 10px !important; }
  .account-card-footer :deep(.btn) { min-width: 32px; padding-inline: 8px; }
  .quota-modal { padding: 16px; border-radius: 14px; }
  .quota-usage-panel { padding: 14px 12px; }
  .quota-metrics strong { font-size: 21px; }
  .wx-refresh-modal { border-radius: 12px; }
  .wx-refresh-modal-header { padding: 17px 16px 14px; }
  .wx-refresh-modal-body { padding: 16px; }
  .wx-refresh-modal-footer { padding: 12px 16px 15px; }
  .wx-refresh-delay-field { align-items: flex-start; flex-direction: column; gap: 10px; }
  .wx-refresh-stepper { width: 100%; flex-basis: 34px; }
}

/* Bag seed priority cards keep the plant image and rank visible without changing the ordering controls. */
.bag-seed-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.bag-land-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.bag-land-tab {
  display: inline-flex;
  height: 28px;
  align-items: center;
  justify-content: center;
  padding: 4px 10px;
  border: 1px solid var(--c-border);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}
.bag-land-tab--active {
  border-color: #3b82f6;
  background: color-mix(in srgb, #3b82f6 12%, var(--c-surface));
  color: #2563eb;
  font-weight: 600;
}
.bag-assignment-overview {
  padding: 10px 12px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  font-size: 13px;
}
.bag-assignment-overview summary { cursor: pointer; }
.bag-seeds-separated .bag-seed-card--available { opacity: 1; }
.bag-seed-card {
  display: flex;
  min-width: 0;
  min-height: 64px;
  align-items: center;
  gap: 9px;
  padding: 8px 9px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: var(--c-surface);
}
.bag-seed-card--priority {
  border-color: color-mix(in srgb, #f59e0b 38%, var(--c-border));
}
.bag-seed-card--available {
  opacity: .62;
  background: color-mix(in srgb, var(--c-surface) 82%, var(--c-bg));
}
.bag-seed-leading {
  position: relative;
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  display: grid;
  place-items: center;
}
.bag-seed-image,
.bag-seed-image-fallback {
  width: 38px;
  height: 38px;
  object-fit: contain;
}
.bag-seed-image-fallback {
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--c-border) 72%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-accent) 10%, var(--c-surface));
  color: var(--c-text-dim);
  font-size: 13px;
  font-weight: 700;
}
.bag-seed-rank {
  position: absolute;
  right: -3px;
  bottom: -3px;
  display: grid;
  width: 19px;
  height: 19px;
  place-items: center;
  border: 2px solid var(--c-surface);
  border-radius: 50%;
  background: #f59e0b;
  color: #fff;
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
}
.bag-seed-add {
  position: absolute;
  right: -3px;
  bottom: -3px;
  display: grid;
  width: 21px;
  height: 21px;
  place-items: center;
  border: 2px solid var(--c-surface);
  border-radius: 6px;
  background: #dcfce7;
  color: #16a34a;
  font-size: 17px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
}
.bag-seed-add:hover { background: #bbf7d0; }
.bag-seed-copy { min-width: 0; flex: 1 1 auto; }
.bag-seed-name {
  overflow: hidden;
  color: var(--c-text);
  font-size: 13px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bag-seed-meta {
  overflow: hidden;
  margin-top: 2px;
  color: var(--c-text-dim);
  font-size: 11px;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bag-seed-actions {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 4px;
}

/* Shared strategy/automation preset actions sit in the section header, like the reference UI. */
.preset-actions {
  display: inline-flex;
  min-width: 0;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
}
.preset-actions :deep(.btn) {
  min-height: 30px;
  padding: 5px 11px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
}
.preset-actions :deep(.btn) i {
  width: 14px;
  height: 14px;
  margin: 0;
  font-size: 14px;
}

.preset-modal-backdrop {
  position: fixed;
  z-index: 80;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(15, 23, 42, .38);
}
.preset-modal {
  width: min(100%, 460px);
  max-height: min(640px, calc(100vh - 40px));
  overflow: auto;
  padding: 18px;
  border: 1px solid var(--c-border);
  border-radius: 12px;
  background: var(--c-surface);
  color: var(--c-text);
  box-shadow: 0 18px 46px rgba(15, 23, 42, .22);
}
.preset-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.preset-modal-header h3 {
  margin: 0;
  color: var(--c-text);
  font-size: 16px;
  font-weight: 700;
}
.preset-modal-header > button,
.preset-delete {
  display: grid;
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  place-items: center;
  border: 1px solid var(--c-border);
  border-radius: 7px;
  background: transparent;
  color: var(--c-text-dim);
  cursor: pointer;
  transition: background .15s, color .15s, border-color .15s;
}
.preset-modal-header > button:hover,
.preset-delete:hover {
  border-color: color-mix(in srgb, var(--c-accent) 45%, var(--c-border));
  background: color-mix(in srgb, var(--c-accent) 10%, transparent);
  color: var(--c-accent);
}
.preset-modal-note {
  margin: 0 0 14px;
  color: var(--c-text-dim);
  font-size: 12px;
  line-height: 1.5;
}
.preset-modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--c-border);
}
.preset-modal-empty {
  display: grid;
  min-height: 88px;
  place-items: center;
  color: var(--c-text-dim);
  font-size: 13px;
}
.preset-list {
  display: grid;
  gap: 8px;
  max-height: 360px;
  overflow: auto;
}
.preset-item {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 11px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-surface) 92%, var(--c-border));
}
.preset-item-copy {
  display: grid;
  min-width: 0;
  gap: 3px;
}
.preset-item-copy strong {
  overflow: hidden;
  color: var(--c-text);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preset-item-copy small {
  color: var(--c-text-dim);
  font-size: 10px;
}
.preset-item-actions {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
}
.preset-item-actions :deep(.btn) {
  min-height: 28px;
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 11px;
}

@media (max-width: 960px) {
  .bag-seed-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 560px) {
  .bag-seed-grid { grid-template-columns: 1fr; }
  .bag-seed-card { min-height: 60px; padding: 7px 8px; }
  .bag-seed-actions { flex-direction: row; gap: 5px; }
  .preset-actions { gap: 10px; }
  .preset-actions :deep(.btn) { padding: 5px 8px; }
  .preset-modal-backdrop { padding: 12px; }
  .preset-modal { padding: 15px; }
}
@media (max-width: 420px) {
  .preset-actions :deep(.btn) { min-width: 0; padding-inline: 7px; }
  .preset-item { align-items: flex-start; }
  .preset-item-actions { flex-direction: column; align-items: stretch; }
}

.automation-timing-stack { display: grid; gap: 0; background: var(--c-surface); }
.friend-schedule-list { display: grid; gap: 0; }
.friend-schedule-row {
  display: flex;
  min-width: 0;
  min-height: 34px;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  padding: 0;
  background: var(--c-surface);
}
.friend-schedule-row :deep(.switch) { min-width: 0; flex: 0 0 auto; }
.friend-schedule-row :deep(.switch-label) { white-space: nowrap; }
.friend-schedule-time-range { display: flex; min-width: 0; flex: 0 1 232px; align-items: center; gap: 6px; }
.friend-schedule-time-range :deep(.field) { min-width: 0; flex: 1 1 0; }
.friend-schedule-time-range :deep(.field-input) { height: 32px; min-height: 32px; padding: 1px 9px; border-radius: 8px; font-size: 13px; line-height: 30px; }
.friend-schedule-time-separator { flex: 0 0 auto; color: var(--c-text-dim); font-size: 13px; }

.fast-farming-section { display: grid; gap: 6px; background: var(--c-surface); }
.fast-farming-header { display: flex; min-height: 32px; flex-wrap: wrap; align-items: center; gap: 6px; }
.fast-farming-mode-select { width: 120px; flex: 0 0 120px; }
.fast-farming-mode-select :deep(.select-trigger) { min-height: 32px; padding: 6px 8px; font-size: 12px; }
.fast-farming-add-button { min-height: 32px; padding: 5px 10px; font-size: 11px; gap: 5px; }
@media (max-width: 480px) {
  .fast-farming-mode-select { width: 106px; flex-basis: 106px; }
}
.fast-farming-periods { display: grid; width: min(100%, 300px); gap: 6px; background: var(--c-surface); }
.fast-farming-period { display: grid; min-width: 0; grid-template-columns: minmax(0,1fr) auto minmax(0,1fr) auto; align-items: center; gap: 6px; }
.fast-farming-time-input {
  width: 100%;
  min-width: 0;
  padding: 7px 8px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: var(--c-surface);
  color: var(--c-text);
  font-family: var(--font);
  font-size: 12px;
  outline: none;
}
.fast-farming-time-input:focus { border-color: var(--c-accent); box-shadow: 0 0 0 3px var(--c-accent-dim); }
.fast-farming-time-separator { color: var(--c-text-dim); font-size: 13px; }

.fertilizer-scope {
  padding: 12px;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  background: transparent;
}
.fertilizer-scope-title { margin-bottom: 10px; color: #0f172a; font-size: 14px; font-weight: 700; }
.bag-land-scope-header { margin-bottom: 10px; }
.bag-land-scope-header .fertilizer-scope-title { margin-bottom: 0; }
.fertilizer-scope-options { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); column-gap: 24px; row-gap: 10px; }
.fertilizer-scope-option { display: inline-flex; min-width: 0; min-height: 22px; align-items: center; gap: 8px; color: #347ff0; font-size: 12px; font-weight: 500; cursor: pointer; }
.fertilizer-scope-checkbox { width: 14px; height: 14px; flex: 0 0 14px; accent-color: #3b82f6; }
.fertilizer-scope-note { margin-top: 10px; color: #64748b; font-size: 11px; line-height: 1.45; }
:global(.dark .fertilizer-scope) { border-color: #475569; }
:global(.dark .fertilizer-scope-title) { color: #e2e8f0; }
:global(.dark .fertilizer-scope-note) { color: #94a3b8; }
.fertilizer-strategy-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.scheduled-bad-panel { display: grid; gap: 10px; padding: 0; border: 0; background: var(--c-surface); }
.scheduled-bad-title-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.scheduled-bad-title-main { display: flex; min-width: 0; flex-wrap: wrap; align-items: center; gap: 8px; }
.scheduled-bad-title { color: #991b1b; font-size: 13px; font-weight: 700; }
.scheduled-bad-fields {
  display: grid;
  min-width: 0;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.scheduled-bad-fields :deep(.field) {
  min-width: 0;
  gap: 4px;
}
.scheduled-bad-fields :deep(.field-label) {
  overflow: hidden;
  font-size: 11px;
  letter-spacing: 0;
  text-overflow: ellipsis;
  text-transform: none;
  white-space: nowrap;
}
.scheduled-bad-fields :deep(.field-input),
.scheduled-bad-fields :deep(.select-trigger) {
  height: 32px;
  min-height: 32px;
  padding: 1px 10px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 30px;
}
.scheduled-bad-fields :deep(.field-icon) { right: 6px; }
.scheduled-bad-time-range { display: flex; min-width: 0; align-items: flex-end; gap: 6px; }
.scheduled-bad-time-range :deep(.field) { flex: 1 1 0; min-width: 0; }
.scheduled-bad-time-separator { display: grid; height: 32px; flex: 0 0 auto; place-items: center; color: var(--c-text-dim); font-size: 13px; }

.settings-tab {
  display: grid;
  width: 100%;
  min-height: 52px;
  grid-template-columns: 32px minmax(0, 1fr) 3px;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--c-text-dim);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: all 0.15s;
}
.settings-tab:hover { background: #f1f5f9; }
.settings-tab.sel {
  background: #3b82f6;
  color: #fff;
  font-weight: 600;
  box-shadow: none;
}
.settings-tab-icon { display: grid; width: 32px; height: 32px; place-items: center; border-radius: 7px; background: color-mix(in srgb, var(--c-border) 35%, transparent); font-size: 16px; }
.settings-tab.sel .settings-tab-icon { background: rgba(255,255,255,.16); }
.settings-tab-copy { display: grid; min-width: 0; gap: 2px; }
.settings-tab-copy strong,.settings-tab-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.settings-tab-copy strong { font-size: 13px; font-weight: 600; }.settings-tab-copy small { font-size: 10px; font-weight: 500; opacity: .72; }
.settings-tab-mark { width: 3px; height: 20px; border-radius: 3px; }.settings-tab.sel .settings-tab-mark { background: rgba(255,255,255,.58); }
@media (max-width: 1180px) {
  .scheduled-bad-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .scheduled-bad-time-range { grid-column: 1 / -1; }
}
@media (min-width: 768px) { .fertilizer-scope-options { grid-template-columns: repeat(4,minmax(0,1fr)); } }
@media (max-width: 1023px) { .settings-tab { min-width: 96px; grid-template-columns: 1fr; justify-items: center; text-align: center; }.settings-tab-copy small,.settings-tab-mark { display: none; }.settings-content-inner { padding: 12px; } }
@media (max-width: 767px) {
  .settings-nav { display: grid; grid-template-columns: repeat(auto-fit, minmax(64px, 1fr)); gap: 3px; overflow: hidden; padding: 8px 5px; }
  .settings-tab {
    width: 100%; min-width: 0; min-height: 56px; height: 56px;
    grid-template-columns: minmax(0, 1fr); grid-template-rows: 22px 24px;
    place-items: center; align-content: center; gap: 4px; padding: 5px 2px; text-align: center;
  }
  .settings-tab-icon { width: 22px; height: 22px; border-radius: 0; background: transparent; font-size: 17px; }
  .settings-tab.sel .settings-tab-icon { background: transparent; }
  .settings-tab-copy { display: grid; width: 100%; height: 24px; align-items: start; justify-items: center; }
  .settings-tab-copy strong { width: 100%; overflow: visible; text-overflow: clip; white-space: normal; overflow-wrap: anywhere; font-size: 12px; line-height: 1.25; }
  .settings-tab-copy small,.settings-tab-mark { display: none; }
  .napcat-config-header { align-items: flex-start; flex-direction: column; gap: 10px; }
  .napcat-overview { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .napcat-summary-item:first-child { grid-column: 1 / -1; }
  .napcat-summary-item { min-height: 58px; padding: 8px 9px; }
  .napcat-summary-item strong { font-size: 14px; }
  .napcat-node-row { min-height: 44px; padding-inline: 11px; }
  .napcat-actions { grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); }
}
@media (max-width: 640px) {
  .friend-schedule-row { gap: 6px; }
  .friend-schedule-row :deep(.switch) { gap: 8px; }
  .friend-schedule-row :deep(.switch-label) { font-size: 12px; }
  .friend-schedule-time-range { flex-basis: 184px; gap: 4px; }
  .friend-schedule-time-range :deep(.field-input) { padding: 1px 4px; }
  .scheduled-bad-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
  .scheduled-bad-title-row { align-items: flex-start; flex-wrap: wrap; }
  .scheduled-bad-title-main { flex: 1 1 auto; }
}
</style>
