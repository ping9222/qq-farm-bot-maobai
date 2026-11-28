<script setup lang="ts">
/* eslint-disable ts/ban-ts-comment */
// @ts-nocheck
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import { useAgentPanel } from '@/composables/admin/useAgentPanel'

const {
  userStore, toast, router, activeTab, tabs, visibleTabs, modalVisible, modalConfig,
  showAlert, cards, cardsLoading, showCreateModal, newCard, selectedCards, selectAll, searchQuery,
  filterStatus, cardTypeFilter, cardClaimEnabled, cardClaimLoading, unusedTimeCardsCount, filteredCards, fetchCards, fetchCardClaimStatus,
  toggleCardClaimStatus, createCard, toggleCardStatus, deleteCard, deleteSelectedCards, copyCode, copySelectedCards, formatDate,
  formatDateForFile, getCardTypeLabel, getCardUnitLabel, getCardValueLabel, exportCardsToFile, toggleSelectAll, toggleSelectCard, users,
  usersLoading, userSearch, agentSearch, agentUsers, normalUsers, agentStats, agentStatsLoading, fetchAgentStats,
  fetchAllAgentStats, showEditModal, showPermissionModal, permissionUser, permissionRole, permissionSaving, permissionAccountLimit, permissionExpiresAt,
  permissionIsPermanent, selectedUser, editForm, editLoading, currentUsername, fetchUsers, showRechargeModal, rechargeTarget,
  rechargeAmount, openRechargeModal, handleRecharge, toggleUserStatus, deleteUser, openPermissionModal, savePermission, openEditModal,
  formatDateTimeLocal, handleEdit, getDaysLabel, isExpired, loginLogs, loginLogsLoading, loginLogsTotal, showClearLogsConfirm,
  clearLogsLoading, fetchLoginLogs, openClearLogsConfirm, confirmClearLogs, formatLogTime, getEventLabel, getEventClass, getErrorTypeLabel,
  parseBrowser, priceList, quotaPrice, priceSaving, priceMsg, priceOk, addPriceItem, fetchPrices,
  savePrices, systemConfigSaving, systemConfigLoading, localSystemConfig, defaultSystemConfig, selectedClientVersion, wxConfigSaving, localWxConfig, platformOptions,
  osOptions, loadWxConfig, handleSaveWxConfig, handleResetWxConfig, loadSystemConfig, handleSaveSystemConfig, handleResetSystemConfig,
} = useAgentPanel()
</script>

<template>
  <div class="agent-panel admin-panel ui-page h-full flex flex-col p-4 bg-white text-gray-900 dark:bg-gray-800 dark:text-gray-100">
    <h2 class="mb-4 flex items-center gap-2 text-2xl font-bold">
      <div class="i-fas-user-shield" />
      后台管理
    </h2>

      <!-- Top Tab Navigation -->
      <div class="flex flex-wrap gap-2 mb-4">
        <button
          v-for="tab in visibleTabs"
          :key="tab.key"
          class="rounded-lg px-4 py-2 text-sm font-semibold transition-colors"
          :class="activeTab === tab.key
            ? 'text-white shadow-sm'
            : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'"
          :style="activeTab === tab.key ? { backgroundColor: 'var(--c-accent)' } : {}"
          @click="activeTab = tab.key"
        >
          {{ tab.label }}
        </button>
      </div>

      <!-- Content -->
      <div class="min-w-0 flex-1 overflow-y-auto border border-gray-200 rounded-lg bg-white p-4 shadow dark:border-gray-700 dark:bg-gray-800">
        <!-- 卡密管理 -->
        <div v-if="activeTab === 'card'" class="space-y-4">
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

          <div class="flex gap-2">
            <button
              class="rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
              :class="cardTypeFilter === 'all'
                ? 'text-white'
                : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'"
              :style="cardTypeFilter === 'all' ? { backgroundColor: 'var(--c-accent)' } : {}"
              @click="cardTypeFilter = 'all'"
            >
              全部
            </button>
            <button
              class="rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
              :class="cardTypeFilter === 'time'
                ? 'text-white'
                : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'"
              :style="cardTypeFilter === 'time' ? { backgroundColor: 'var(--c-accent)' } : {}"
              @click="cardTypeFilter = 'time'"
            >
              时间卡密
            </button>
            <button
              class="rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
              :class="cardTypeFilter === 'quota'
                ? 'text-white'
                : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'"
              :style="cardTypeFilter === 'quota' ? { backgroundColor: 'var(--c-accent)' } : {}"
              @click="cardTypeFilter = 'quota'"
            >
              配额卡密
            </button>
            <span
              v-if="(userStore.userInfo?.cardCreateLimit ?? 0) >= 0"
              class="ml-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-bold shadow-sm text-white"
              :style="{ backgroundColor: (userStore.userInfo?.cardCreateLimit ?? 0) - (userStore.userInfo?.cardCreated ?? 0) > 0 ? '#16a34a' : '#dc2626' }"
            >
              💰 余额 {{ Math.max(0, (userStore.userInfo?.cardCreateLimit ?? 0) - (userStore.userInfo?.cardCreated ?? 0)) }} 元
            </span>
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

          <div v-if="selectedCards.size > 0" class="flex items-center gap-3 rounded-lg p-3" style="background-color: rgba(139, 92, 246, 0.1);">
            <span style="color: var(--c-accent);">
              已选择 {{ selectedCards.size }} 个卡密
            </span>
            <BaseButton variant="secondary" size="sm" @click="copySelectedCards">
              一键复制
            </BaseButton>
            <BaseButton v-if="userStore.userInfo?.role === 'admin' || userStore.userInfo?.role === 'agent'" variant="danger" size="sm" @click="deleteSelectedCards">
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
                      <div class="flex justify-end gap-1.5">
                        <button class="rounded px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-100 hover:bg-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:hover:bg-blue-900/50 transition-colors" @click="copyCode(card.code)">
                          复制
                        </button>
                        <button v-if="userStore.userInfo?.role === 'admin' || userStore.userInfo?.role === 'agent'" class="rounded px-2.5 py-1 text-xs font-semibold transition-colors" :class="card.enabled ? 'text-amber-700 bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:hover:bg-amber-900/50' : 'text-green-700 bg-green-100 hover:bg-green-200 dark:bg-green-900/30 dark:text-green-400 dark:hover:bg-green-900/50'" @click="toggleCardStatus(card)">
                          {{ card.enabled ? '禁用' : '启用' }}
                        </button>
                        <button v-if="userStore.userInfo?.role === 'admin' || userStore.userInfo?.role === 'agent'" class="rounded px-2.5 py-1 text-xs font-semibold text-red-700 bg-red-100 hover:bg-red-200 dark:bg-red-900/30 dark:text-red-400 dark:hover:bg-red-900/50 transition-colors" @click="deleteCard(card)">
                          删除
                        </button>
                      </div>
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
                    <option v-for="p in priceList" :key="p.days" :value="p.days">{{ p.label || (p.days === -1 ? '永久' : p.days + '天') }}（{{ p.price }}元）</option>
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
                    合计：{{ (priceList.find(p => p.days === newCard.days)?.price || 0) * (Number(newCard.count) || 1) }} 元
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
            <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">用户管理</h3>
            <BaseButton variant="primary" size="sm" @click="fetchUsers">刷新</BaseButton>
          </div>
          <div class="flex items-center gap-2 rounded-lg bg-white px-2 py-1.5 shadow dark:bg-gray-800">
            <input v-model="userSearch" type="text" placeholder="搜索用户名..." class="h-8 w-64 border border-gray-300 rounded-lg bg-white px-3 text-sm text-gray-900 outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20">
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
                    <td class="whitespace-nowrap px-3 py-2 text-right text-sm">
                      <div class="flex justify-end gap-1.5">
                        <button v-if="userStore.userInfo?.role === 'admin'" class="rounded px-2.5 py-1 text-xs font-semibold bg-blue-100 text-blue-700 hover:bg-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:hover:bg-blue-900/50 transition-colors" @click="openEditModal(user)">编辑</button>
                        <button v-if="userStore.userInfo?.role === 'admin'" class="rounded px-2.5 py-1 text-xs font-semibold bg-green-100 text-green-700 hover:bg-green-200 dark:bg-green-900/30 dark:text-green-400 dark:hover:bg-green-900/50 transition-colors" @click="openPermissionModal(user)">权限</button>
                        <button v-if="user.card && (userStore.userInfo?.role === 'admin' || userStore.userInfo?.role === 'agent')" class="rounded px-2.5 py-1 text-xs font-semibold bg-amber-100 text-amber-700 hover:bg-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:hover:bg-amber-900/50 transition-colors" @click="toggleUserStatus(user)">{{ user.card.enabled === false ? '解封' : '封禁' }}</button>
                        <button v-if="userStore.userInfo?.role === 'admin'" class="rounded px-2.5 py-1 text-xs font-semibold bg-red-100 text-red-700 hover:bg-red-200 dark:bg-red-900/30 dark:text-red-400 dark:hover:bg-red-900/50 transition-colors" @click="deleteUser(user)">删除</button>
                      </div>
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
          <div class="flex items-center gap-2 rounded-lg bg-white px-2 py-1.5 shadow dark:bg-gray-800">
            <input v-model="agentSearch" type="text" placeholder="搜索代理用户名..." class="h-8 w-64 border border-gray-300 rounded-lg bg-white px-3 text-sm text-gray-900 outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20">
          </div>
          <div v-if="usersLoading" class="py-8 text-center text-gray-500">
            <div i-svg-spinners-90-ring-with-bg class="mb-2 inline-block text-2xl" /><div>加载中...</div>
          </div>
          <div v-else>
            <div class="overflow-hidden border border-gray-200 rounded-lg dark:border-gray-700">
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead class="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">用户名</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">角色</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">额度</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">金额</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">已创建</th>
                    <th class="px-3 py-2 text-left text-xs text-gray-500 font-medium uppercase dark:text-gray-300">剩余</th>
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
                    <td class="whitespace-nowrap px-3 py-2 text-sm text-gray-900 dark:text-white">{{ u.cardCreated || 0 }}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-sm font-medium" :class="(u.cardCreateLimit - (u.cardCreated || 0)) > 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'">{{ Math.max(0, (u.cardCreateLimit || 0) - (u.cardCreated || 0)) }}</td>
                    <td class="whitespace-nowrap px-3 py-2">
                      <span v-if="u.card" class="inline-flex rounded-full px-2 text-xs font-semibold leading-5"
                        :class="u.card.enabled === false ? 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200' : 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'">
                        {{ u.card.enabled === false ? '封禁' : '正常' }}
                      </span>
                      <span v-else class="text-gray-500 dark:text-gray-400">-</span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-right text-sm">
                      <div class="flex justify-end gap-1.5">
                        <button v-if="userStore.userInfo?.role === 'admin'" class="rounded px-2.5 py-1 text-xs font-semibold bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:hover:bg-emerald-900/50 transition-colors" @click="openRechargeModal(u)">充值</button>
                        <button v-if="userStore.userInfo?.role === 'admin'" class="rounded px-2.5 py-1 text-xs font-semibold bg-blue-100 text-blue-700 hover:bg-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:hover:bg-blue-900/50 transition-colors" @click="openEditModal(u)">编辑</button>
                        <button v-if="userStore.userInfo?.role === 'admin'" class="rounded px-2.5 py-1 text-xs font-semibold bg-green-100 text-green-700 hover:bg-green-200 dark:bg-green-900/30 dark:text-green-400 dark:hover:bg-green-900/50 transition-colors" @click="openPermissionModal(u)">权限</button>
                        <button v-if="u.card && (userStore.userInfo?.role === 'admin')" class="rounded px-2.5 py-1 text-xs font-semibold bg-amber-100 text-amber-700 hover:bg-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:hover:bg-amber-900/50 transition-colors" @click="toggleUserStatus(u)">{{ u.card.enabled === false ? '解封' : '封禁' }}</button>
                        <button v-if="u.username !== currentUsername && (userStore.userInfo?.role === 'admin')" class="rounded px-2.5 py-1 text-xs font-semibold bg-red-100 text-red-700 hover:bg-red-200 dark:bg-red-900/30 dark:text-red-400 dark:hover:bg-red-900/50 transition-colors" @click="deleteUser(u)">删除</button>
                      </div>
                    </td>
                  </tr>
                  <tr v-if="agentUsers.length === 0"><td colspan="7" class="px-3 py-4 text-center text-gray-500 dark:text-gray-400">暂无代理</td></tr>
                </tbody>
              </table>
            </div>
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

        <!-- 价格设置 -->
        <div v-else-if="activeTab === 'price'" class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">卡密价格设置</h3>
            <BaseButton variant="primary" size="sm" @click="addPriceItem">+ 新增</BaseButton>
          </div>
          <div class="overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
            <table class="w-full text-left text-sm">
              <thead class="border-b border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900">
                <tr>
                  <th class="px-4 py-3 font-medium text-gray-700 dark:text-gray-300">标签（选填）</th>
                  <th class="px-4 py-3 font-medium text-gray-700 dark:text-gray-300">天数</th>
                  <th class="px-4 py-3 font-medium text-gray-700 dark:text-gray-300">价格（元）</th>
                  <th class="px-4 py-3 w-16"></th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                <tr v-for="(item, i) in priceList" :key="i">
                  <td class="px-2 py-2"><BaseInput v-model="item.label" placeholder="如：周卡" class="!w-20" /></td>
                  <td class="px-2 py-2"><BaseInput v-model.number="item.days" type="number" min="-1" placeholder="-1=永久" class="!w-20" /></td>
                  <td class="px-2 py-2"><BaseInput v-model.number="item.price" type="number" min="1" class="!w-20" /></td>
                  <td class="px-2 py-2"><button class="rounded px-2.5 py-1 text-xs font-semibold bg-red-100 text-red-700 hover:bg-red-200 dark:bg-red-900/30 dark:text-red-400 dark:hover:bg-red-900/50 transition-colors" @click="priceList.splice(i,1)">删除</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="mt-4 flex items-center gap-3 text-sm">
            <span class="text-gray-700 dark:text-gray-300 font-medium">额度卡价格：</span>
            <BaseInput v-model.number="quotaPrice" type="number" min="1" class="!w-20" />
            <span class="text-gray-500">元/额度</span>
          </div>
          <BaseButton variant="primary" size="sm" :loading="priceSaving" @click="savePrices">保存价格</BaseButton>
          <p v-if="priceMsg" class="text-sm" :class="priceOk ? 'text-green-600' : 'text-red-600'">{{ priceMsg }}</p>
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
                      :style="localSystemConfig.platform === option.value ? { backgroundColor: 'var(--c-accent)' } : {}"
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
                      :style="localSystemConfig.os === option.value ? { backgroundColor: 'var(--c-accent)' } : {}"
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

              <div class="mb-3 rounded p-2 text-xs" style="background-color: rgba(139, 92, 246, 0.1); color: var(--c-accent);">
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
                />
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

<style>
/* 代理面板跟随全局主题 */
.agent-panel { background: var(--c-bg); color: var(--c-text); }
/* 角色/状态标签恢复原始颜色 */
.agent-panel span[class*="bg-blue-100"] { background: #dbeafe !important; color: #1e40af !important; }
.agent-panel span[class*="bg-green-100"] { background: #d1fae5 !important; color: #065f46 !important; }
.agent-panel span[class*="bg-gray-100"] { background: #f3f4f6 !important; color: #374151 !important; }
.agent-panel span[class*="bg-purple-100"] { background: #ede9fe !important; color: #5b21b6 !important; }
.agent-panel span[class*="bg-orange-100"] { background: #ffedd5 !important; color: #9a3412 !important; }
.agent-panel span[class*="bg-red-100"] { background: #fee2e2 !important; color: #991b1b !important; }

/* 手机端按钮样式 */
@media (max-width: 767px) {
  .agent-panel button,
  .agent-panel [role="button"],
  .agent-panel a:not(.nav-link) {
    min-height: 40px;
    font-size: 14px !important;
    font-weight: 600 !important;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 8px 16px !important;
    border-radius: 8px !important;
    cursor: pointer;
  }
  .agent-panel input, .agent-panel select, .agent-panel textarea {
    font-size: 16px !important;
  }
  /* 绿色按钮 */
  .agent-panel button:where(.bg-green-100, [class*="bg-green-100"]),
  .agent-panel [class*="text-green-700"] {
    background: #16a34a !important;
    color: #fff !important;
    border: 1px solid #15803d !important;
  }
  /* 黄色/琥珀按钮 */
  .agent-panel button:where(.bg-amber-100, [class*="bg-amber-100"]),
  .agent-panel [class*="text-amber-700"] {
    background: #d97706 !important;
    color: #fff !important;
    border: 1px solid #b45309 !important;
  }
  /* 红色/删除按钮 */
  .agent-panel button:where(.bg-red-100, [class*="bg-red-100"]),
  .agent-panel [class*="text-red-700"] {
    background: #dc2626 !important;
    color: #fff !important;
    border: 1px solid #b91c1c !important;
  }
  /* 翠绿/充值按钮 */
  .agent-panel button:where(.bg-emerald-100, [class*="bg-emerald-100"]),
  .agent-panel [class*="text-emerald-700"] {
    background: #059669 !important;
    color: #fff !important;
    border: 1px solid #047857 !important;
  }
  /* 紫色按钮 */
  .agent-panel button:where(.bg-purple-100, [class*="bg-purple-100"]) {
    background: #7c3aed !important;
    color: #fff !important;
    border: 1px solid #6d28d9 !important;
  }
  /* 橙色按钮 */
  .agent-panel button:where(.bg-orange-100, [class*="bg-orange-100"]) {
    background: #ea580c !important;
    color: #fff !important;
    border: 1px solid #c2410c !important;
  }
  /* 未选中标签按钮（灰色底） */
  .agent-panel button:not([style*="background"]):not(.bg-green-100):not([class*="bg-green-100"]):not(.bg-amber-100):not([class*="bg-amber-100"]):not(.bg-red-100):not([class*="bg-red-100"]):not(.bg-purple-100):not([class*="bg-purple-100"]):not(.bg-orange-100):not([class*="bg-orange-100"]):not(.bg-emerald-100):not([class*="bg-emerald-100"]) {
    background: var(--c-surface-raised) !important;
    border: 1px solid var(--c-border) !important;
    color: var(--c-text) !important;
    font-weight: 700 !important;
  }
}
</style>
