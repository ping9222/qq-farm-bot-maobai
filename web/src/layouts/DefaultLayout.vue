<script setup lang="ts">
import { useDateFormat, useIntervalFn, useNow } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import { useToastStore } from '@/stores/toast'
import AccountModal from '@/components/AccountModal.vue'
import RemarkModal from '@/components/RemarkModal.vue'
import GameBulletinModal from '@/components/GameBulletinModal.vue'
import { menuRoutes, ranchMenuRoutes } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useUserStore } from '@/stores/user'

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const userStore = useUserStore()
const appStore = useAppStore()
const settingStore = useSettingStore()
const route = useRoute()
const router = useRouter()
const APP_VERSION = __APP_VERSION__
const { accounts, currentAccount } = storeToRefs(accountStore)
const { status } = storeToRefs(statusStore)

const showAccountModal = ref(false)
const showRemarkModal = ref(false)
const accountToEdit = ref<any>(null)
const showAccountDropdown = ref(false)
const showRenewModal = ref(false)
const renewCardCode = ref('')
const renewLoading = ref(false)
const renewError = ref('')
const renewSuccess = ref(false)
const showUserDropdown = ref(false)
const renewCardInfo = ref<any>(null)
const renewChecking = ref(false)
const showAnnouncementModal = ref(false)
const showAnnouncementViewModal = ref(false)
const showGameBulletinModal = ref(false)
const currentAnnouncement = ref<any>(null)
const announcementLoaded = ref(false)
const announceForm = ref({ content: '', showOnce: false })
const announceSaving = ref(false)
const mobileMenuOpen = ref(false)

const systemConnected = ref(true)
const now = useNow()
const formattedDateTime = useDateFormat(now, 'YYYY-MM-DD HH:mm:ss')
const serverUptimeBase = ref(0)
const lastPingAt = ref(Date.now())

const isAdmin = computed(() => userStore.isAdmin)
const mysteryShopState = computed(() => status.value?.mysteryShop || null)
const mysteryShopOffer = computed(() => mysteryShopState.value?.offer || null)
const mysteryNoticeDismissed = ref(false)
const mysteryNoticeKey = computed(() => {
  const offer = mysteryShopOffer.value
  return offer ? `${offer.npcId || ''}:${offer.itemId || ''}:${offer.endTime || ''}` : ''
})
watch(mysteryNoticeKey, () => {
  // 新一轮神秘商店出现时重新显示提醒；关闭只对当前这一轮生效。
  mysteryNoticeDismissed.value = false
})
const showMysteryShopNotice = computed(() => {
  const state = mysteryShopState.value
  const offer = mysteryShopOffer.value
  if (mysteryNoticeDismissed.value)
    return false
  if (currentAccount.value?.running !== true || status.value?.connection?.connected !== true)
    return false
  if (!state || !offer?.active || offer.purchased)
    return false
  if (Number(offer.endTime || 0) > 0 && Number(offer.endTime) * 1000 <= now.value.getTime())
    return false
  if (!state.autoBuyEnabled)
    return true
  return ['error', 'skipped'].includes(String(state.autoBuyResult || ''))
})

const isRanchSpace = computed(() => route.meta.gameSpace === 'ranch')
const brandName = computed(() => isRanchSpace.value ? '猫白QQ牧场' : '猫白QQ农场')
watch(brandName, (name) => {
  document.title = name
}, { immediate: true })
const navItems = computed(() =>
  (isRanchSpace.value ? ranchMenuRoutes : menuRoutes).filter(i => {
    if (i.hidden) return false
    if (i.adminOnly && !isAdmin.value) return false
    if ((i as any).role === 'agent' && userStore.userInfo?.role !== 'agent' && !userStore.isAdmin) return false
    return true
  }).map(i => ({
    path: i.path ? `/${i.path}` : '/',
    label: i.label,
    description: i.description,
    icon: i.icon,
  })))

const displayName = computed(() => {
  const acc = currentAccount.value
  if (!acc) return '选择账号'
  const live = status.value?.status?.name
  if (live && live !== '未登录') return live
  if (acc.nick) return acc.nick
  if (acc.name) return acc.name
  if (acc.nick) return acc.nick
  return acc.uin
})

const accountDisplayLabel = computed(() => {
  const name = String(displayName.value || '未选择账号')
  return `${name}（${name}）`
})

const platformLabel = computed(() => {
  const platform = String((currentAccount.value as any)?.platform || 'qq').toLowerCase()
  return platform === 'wx' ? '微信' : 'QQ'
})

const accountCode = computed(() => String(
  (currentAccount.value as any)?.uin
  || (currentAccount.value as any)?.qq
  || (currentAccount.value as any)?.gid
  || currentAccount.value?.id
  || '-',
))

const userRoleLabel = computed(() => userStore.userInfo?.role === 'agent' ? '代理' : isAdmin.value ? '管理员' : '用户')
const cardDaysLabel = computed(() => userStore.userCard ? getDaysLabel(userStore.userCard.days) : '未激活')

async function copyToken() {
  const token = String(userStore.token || '')
  if (!token) {
    useToastStore().info('当前没有可复制的 Token')
    return
  }
  try {
    await navigator.clipboard.writeText(token)
    useToastStore().success('Token 已复制')
  } catch {
    useToastStore().error('复制失败，请手动复制')
  }
}

const serverUptime = computed(() => {
  const elapsed = (now.value.getTime() - lastPingAt.value) / 1000
  const s = Math.floor(serverUptimeBase.value + elapsed)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return `${h}h ${pad(m)}m ${pad(sec)}s`
})

function pad(n: number) { return String(n).padStart(2, '0') }

async function checkConnection() {
  try {
    const r = await api.get('/api/ping')
    systemConnected.value = true
    if (r.data.ok && r.data.data) {
      if (r.data.data.uptime) {
        serverUptimeBase.value = r.data.data.uptime
        lastPingAt.value = Date.now()
      }
    }
    if (currentAccount.value?.id) statusStore.connectRealtime(String(currentAccount.value.id))
  } catch { systemConnected.value = false }
}

async function fetchAnnouncement() {
  if (isAdmin.value || announcementLoaded.value) return
  try {
    const r = await api.get('/api/announcement')
    if (r.data?.ok && r.data?.data) {
      currentAnnouncement.value = r.data.data
      if (r.data.data.shouldShow && r.data.data.content) showAnnouncementViewModal.value = true
    }
  } catch {}
  finally { announcementLoaded.value = true }
}

async function markAnnouncementRead() {
  try { await api.post('/api/announcement/read'); showAnnouncementViewModal.value = false } catch {}
}

async function openAnnouncementEditor() {
  try {
    const r = await api.get('/api/announcement')
    if (r.data?.ok && r.data?.data) {
      announceForm.value.content = r.data.data.content || ''
      announceForm.value.showOnce = r.data.data.showOnce || false
    }
  } catch { announceForm.value = { content: '', showOnce: false } }
  showAnnouncementModal.value = true
}

async function saveAnnouncement() {
  announceSaving.value = true
  try {
    const r = await api.post('/api/admin/announcement', announceForm.value)
    if (r.data.ok) {
      showAnnouncementModal.value = false
      const toast = useToastStore()
      toast.success(announceForm.value.content ? '公告已发布' : '公告已清除')
    }
  } catch {}
  finally { announceSaving.value = false }
}

async function handleLogout() { await userStore.logout(); router.push('/login') }

function openMysteryShopOffer() {
  router.push('/mystery-shop')
}

function openGameBulletinModal() {
  showGameBulletinModal.value = true
}

function dismissMysteryShopNotice() {
  mysteryNoticeDismissed.value = true
}

async function openAddAccount() {
  showAccountModal.value = true
}

function handleAccountSaved() { accountStore.fetchAccounts(); showAccountModal.value = false; showRemarkModal.value = false }

function getDaysLabel(d: number) { if (d === -1) return '永久'; if (d <= 0) return '已过期'; return `${d}天` }

// 续费弹窗中"查询卡密"返回的类型/数值显示
// time: 时间卡 → "时间卡 · 30天" / "时间卡 · 永久"
// quota: 额度卡 → "额度卡 · 5额度"（card.days 实际是卡密 value，原意指额度数）
function getCardTypeLabel(t: string) { if (t === 'quota') return '额度卡'; return '时间卡' }
function getCardValueLabel(info: { type: string, days: number }) {
  if (info.type === 'quota') return `${info.days}额度`
  if (info.days === -1) return '永久'
  return `${info.days}天`
}

async function openRenewModal() { showAccountDropdown.value = false; renewCardCode.value = ''; renewError.value = ''; renewSuccess.value = false; renewCardInfo.value = null; showRenewModal.value = true }

async function checkCardInfo() {
  if (!renewCardCode.value.trim()) { renewError.value = '请输入卡密'; return }
  renewChecking.value = true; renewError.value = ''; renewCardInfo.value = null
  try { const r = await api.get(`/api/card/info/${renewCardCode.value.trim()}`); renewCardInfo.value = r.data.ok ? r.data.data : null; if (!r.data.ok) renewError.value = r.data.error || '卡密不存在' } catch (e: any) { renewError.value = e?.response?.data?.error || e?.message || '查询失败' }
  finally { renewChecking.value = false }
}

async function handleRenew() {
  if (!renewCardCode.value.trim()) { renewError.value = '请输入卡密'; return }
  renewLoading.value = true; renewError.value = ''; renewSuccess.value = false
  try {
    const r = await userStore.renew(renewCardCode.value.trim())
    if (r.ok) { renewSuccess.value = true; setTimeout(() => { showRenewModal.value = false; renewSuccess.value = false }, 1500) }
    else renewError.value = r.error || '续费失败'
  } catch (e: any) { renewError.value = e?.response?.data?.error || e?.message || '续费失败' }
  finally { renewLoading.value = false }
}

function handleClickOutside(e: Event) {
  const target = e.target as HTMLElement
  if (!target.closest('.dropdown-wrap') && !target.closest('.dropdown-wrap-right')) {
    showAccountDropdown.value = false
    showUserDropdown.value = false
  }
}

onMounted(() => {
  void accountStore.fetchAccounts()
  checkConnection(); userStore.fetchUserInfo(); fetchAnnouncement()
  document.addEventListener('click', handleClickOutside)
  document.addEventListener('touchstart', handleClickOutside)
})
onBeforeUnmount(() => {
  statusStore.disconnectRealtime()
  document.removeEventListener('click', handleClickOutside)
  document.removeEventListener('touchstart', handleClickOutside)
})
useIntervalFn(checkConnection, 30000)

watch(() => route.path, () => {
  mobileMenuOpen.value = false
  showAccountDropdown.value = false
  showUserDropdown.value = false
  showRenewModal.value = false
  showAnnouncementModal.value = false
  showAnnouncementViewModal.value = false
  showAccountModal.value = false
  showRemarkModal.value = false
  accountToEdit.value = null
})

// 切换账号时自动拉取配置
watch(() => currentAccount.value?.id, (id) => {
  if (id) {
    settingStore.fetchSettings(String(id))
    settingStore.fetchWxRefreshConfig(String(id))
  }
})
</script>

<template>
  <div class="layout">
    <aside class="app-sidebar" :class="{ open: mobileMenuOpen }">
      <div class="sidebar-header">
        <div class="brand" role="img" :aria-label="brandName" :title="brandName">
          <span class="brand-icon"><i class="i-carbon-sprout" /></span>
          <strong>{{ brandName }}</strong>
        </div>
        <button class="sidebar-close" type="button" title="关闭导航" aria-label="关闭导航" @click="mobileMenuOpen = false">
          <i class="i-carbon-close" />
        </button>
      </div>

      <div class="dropdown-wrap sidebar-user-card-wrap">
        <button class="sidebar-user-card" type="button" @click.stop="showUserDropdown = !showUserDropdown">
          <img :src="userStore.avatar || '/gly.jpg?v=20260803'" class="user-avatar-img">
          <span class="sidebar-user-copy">
            <strong>{{ userStore.username || '用户' }}</strong>
            <small><b>{{ userRoleLabel }}</b><span>{{ cardDaysLabel }}</span><span>{{ userStore.accountLimit }}额度</span></small>
          </span>
          <i class="i-carbon-chevron-down sidebar-chevron" />
        </button>
        <div v-if="showUserDropdown" class="dropdown sidebar-user-dropdown">
          <div class="dropdown-hd">
            <strong>{{ userStore.username }}</strong>
            <small>{{ userRoleLabel }} · {{ cardDaysLabel }} · 剩余额度 {{ userStore.accountLimit }}</small>
            <small v-if="userStore.userCard?.expiresAt">到期时间：{{ userStore.expireTimeText }}</small>
          </div>
          <div class="dropdown-foot">
            <button v-if="isAdmin" class="dropdown-item" @click="openAnnouncementEditor(); showUserDropdown = false">公告设置</button>
            <button v-else class="dropdown-item" @click="openRenewModal(); showUserDropdown = false">续费卡密/额度</button>
            <button class="dropdown-item" @click="copyToken(); showUserDropdown = false">复制 Token</button>
            <button class="dropdown-item danger" @click="handleLogout()">退出登录</button>
          </div>
        </div>
      </div>

      <div class="game-space-switch" aria-label="农场牧场切换"><router-link to="/" :class="{active:!isRanchSpace}"><i class="i-carbon-sprout" />农场</router-link><router-link to="/ranch" :class="{active:isRanchSpace}"><i class="i-carbon-pet-image-o" />牧场</router-link></div>
      <nav class="side-nav custom-scrollbar" aria-label="主导航">
        <router-link
          v-for="item in navItems"
          :key="item.path"
          :to="item.path"
          class="side-nav-link"
          :class="{ active: route.path === item.path || (!['/', '/ranch'].includes(item.path) && route.path.startsWith(`${item.path}/`)) }"
          @click="mobileMenuOpen = false"
        >
          <span class="side-nav-icon"><i :class="item.icon" /></span>
          <strong>{{ item.label }}</strong>
          <span class="side-nav-active-mark" />
        </router-link>
      </nav>

      <div class="sidebar-footer">
        <button class="token-button bulletin-entry" type="button" @click="openGameBulletinModal">
          <span class="token-button-copy">
            <span class="token-icon"><i class="i-carbon-volume-up" /></span>
            <strong>游戏公告</strong>
          </span>
          <i class="i-carbon-chevron-right token-chevron" />
        </button>

        <div class="sidebar-runtime">
          <div class="runtime-row">
            <span class="runtime-state"><i :style="{ background: systemConnected ? '#22c55e' : '#ef4444' }" />{{ systemConnected ? '运行中' : '离线' }}</span>
            <strong>{{ serverUptime }}</strong>
          </div>
          <div class="runtime-row runtime-time">
            <span>{{ formattedDateTime }}</span>
            <button type="button" :title="appStore.isDark ? '切换到白天模式' : '切换到夜间模式'" @click="appStore.toggleMode">
              <i v-if="appStore.isDark" class="i-carbon-moon" />
              <i v-else class="i-carbon-sun" />
            </button>
          </div>
          <div class="runtime-version-row">
            <span>Web v{{ APP_VERSION }}</span>
            <span>Core v{{ APP_VERSION }}</span>
          </div>
        </div>
      </div>
    </aside>

    <div class="workspace">
      <header class="topbar">
        <button class="mobile-nav-button" type="button" aria-label="打开导航" @click="mobileMenuOpen = true">
          <i class="i-carbon-menu" />
        </button>

        <div v-if="showMysteryShopNotice" class="mystery-notice-wrap" data-testid="mystery-shop-notice">
          <div class="mystery-notice">
            <i class="i-carbon-store" />
            <strong>神秘商店有可购买商品</strong>
            <button type="button" @click="openMysteryShopOffer">去查看</button>
            <button type="button" class="mystery-notice-close" aria-label="关闭神秘商店提醒" title="关闭" @click="dismissMysteryShopNotice">
              <i class="i-carbon-close" />
            </button>
          </div>
        </div>

        <div class="dropdown-wrap-right header-account-wrap">
          <button class="header-account" type="button" @click.stop="showAccountDropdown = !showAccountDropdown">
            <img v-if="currentAccount?.avatar" :src="currentAccount.avatar" class="acct-avatar">
            <span v-else class="acct-avatar-placeholder">{{ (displayName || '?')[0] }}</span>
            <span class="header-account-copy">
              <strong>{{ accountDisplayLabel }}</strong>
              <small><b>{{ platformLabel }}</b>{{ accountCode }}</small>
            </span>
            <i class="i-carbon-chevron-down" />
          </button>
          <div v-if="showAccountDropdown" class="dropdown header-account-dropdown">
            <div v-if="accounts.length" class="dropdown-scroll">
              <button
                v-for="acc in accounts"
                :key="acc.id || acc.uin"
                class="dropdown-item dropdown-acct"
                :class="{ active: currentAccount?.id === acc.id }"
                @click="accountStore.setCurrentAccount(acc); showAccountDropdown = false"
              >
                <img v-if="acc.avatar" :src="acc.avatar" class="acct-avatar">
                <span v-else class="acct-avatar-placeholder">{{ (acc.nick || acc.name || acc.id || '?')[0] }}</span>
                <span class="acct-info">
                  <span class="acct-game-name">{{ acc.nick || acc.name || '' }}</span>
                  <span class="acct-sub">{{ (acc as any).gid ? `GID:${(acc as any).gid}` : acc.id }}</span>
                </span>
              </button>
            </div>
            <div v-else class="dropdown-empty">暂无账号</div>
            <div class="dropdown-foot">
              <button class="dropdown-item" @click="openAddAccount(); showAccountDropdown = false"><i class="i-carbon-add" />添加账号</button>
              <router-link to="/settings" class="dropdown-item" @click="showAccountDropdown = false"><i class="i-carbon-settings" />管理账号</router-link>
            </div>
          </div>
        </div>
      </header>

      <main class="main custom-scrollbar">
        <RouterView v-slot="{ Component, route: r }">
          <Transition name="page" mode="out-in">
            <component :is="Component" :key="`${r.path}_${currentAccount?.id || 'none'}`" />
          </Transition>
        </RouterView>
      </main>
    </div>

    <Transition name="fade">
      <button v-if="mobileMenuOpen" class="mobile-overlay" type="button" aria-label="关闭导航" @click="mobileMenuOpen = false" />
    </Transition>
  </div>

  <!-- ===== 弹窗 ===== -->
  <AccountModal :show="showAccountModal" :edit-data="accountToEdit" @close="showAccountModal = false; accountToEdit = null" @saved="handleAccountSaved" />
  <RemarkModal :show="showRemarkModal" :account="accountToEdit" @close="showRemarkModal = false" @saved="handleAccountSaved" />
  <GameBulletinModal :show="showGameBulletinModal" @close="showGameBulletinModal = false" />

  <!-- 续费弹窗 -->
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="showRenewModal" class="modal-overlay" @click.self="showRenewModal = false">
        <div class="modal-box" @click.stop>
          <h3 class="modal-title">续费卡密</h3>
          <input v-model="renewCardCode" class="modal-input" placeholder="输入卡密" @input="renewError = ''; renewCardInfo = null">
          <button class="modal-btn-link" :disabled="renewChecking" @click="checkCardInfo">{{ renewChecking ? '查询中...' : '查询卡密' }}</button>
          <div v-if="renewCardInfo" class="modal-info">类型: {{ getCardTypeLabel(renewCardInfo.type) }} · {{ getCardValueLabel(renewCardInfo) }}</div>
          <div v-if="renewError" class="modal-err">{{ renewError }}</div>
          <div v-if="renewSuccess" class="modal-ok">续费成功！</div>
          <button class="modal-btn" :disabled="!renewCardInfo || renewLoading" @click="handleRenew">{{ renewLoading ? '续费中...' : '确认续费' }}</button>
          <button class="modal-btn-cancel" @click="showRenewModal = false">取消</button>
        </div>
      </div>
    </Transition>
  </Teleport>

  <!-- 公告查看弹窗 -->
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="showAnnouncementViewModal" class="modal-overlay" @click.self="markAnnouncementRead">
        <div class="modal-box">
          <h3 class="modal-title">公告</h3>
          <p class="modal-body">{{ currentAnnouncement?.content }}</p>
          <button class="modal-btn" @click="markAnnouncementRead">知道了</button>
        </div>
      </div>
    </Transition>
  </Teleport>

  <!-- 公告设置弹窗 -->
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="showAnnouncementModal" class="modal-overlay" @click.self="showAnnouncementModal = false">
        <div class="modal-box" style="max-width:420px">
          <h3 class="modal-title">📢 公告设置</h3>
          <div class="space-y-3 py-2">
            <textarea v-model="announceForm.content" rows="4" class="modal-input" placeholder="输入公告内容，留空则清除公告" style="resize:vertical;font-size:13px"></textarea>
            <label class="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
              <input v-model="announceForm.showOnce" type="checkbox" class="rounded border-gray-300 text-blue-600 focus:ring-blue-500">
              每个用户仅显示一次
            </label>
          </div>
          <div class="flex justify-end gap-3 mt-2">
            <button class="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors" @click="showAnnouncementModal = false">取消</button>
            <button class="rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors" style="background:var(--c-accent)" :disabled="announceSaving" @click="saveAnnouncement">{{ announceSaving ? '保存中...' : '保存' }}</button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* ===== 布局 ===== */
.layout {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  max-height: 100%;
  min-height: 0;
  overflow: clip;
  background: #f8f9fb;
  color: #1a1d2e;
}

/* ===== 顶部导航 ===== */
.topbar {
  height: 56px;
  background: #fff;
  border-bottom: 1px solid #e8eaef;
  flex-shrink: 0;
  z-index: 50;
}
.topbar-inner {
  height: 100%;
  padding: 0 20px;
  display: flex;
  align-items: center;
  position: relative;
}
.topbar-left { display: flex; align-items: center; gap: 12px; z-index: 1; }
.topbar-right { display: flex; align-items: center; gap: 10px; z-index: 1; margin-left: auto; }

/* 品牌 */
.brand { display: flex; align-items: center; gap: 10px; text-decoration: none; flex-shrink: 0; }
.brand-text { font-size: 15px; font-weight: 700; color: #1a1d2e; }

/* 用户按钮 */
.user-btn {
  display: flex; align-items: center; gap: 6px;
  padding: 4px 10px; border: 1px solid #e8eaef; border-radius: 8px;
  background: #fff; font-family: inherit; font-size: 13px;
  color: #1a1d2e; cursor: pointer; transition: all 0.15s;
}
.user-btn:hover { background: #f8f9fb; border-color: #d4d7e0; }
.user-avatar-img { width: 22px; height: 22px; border-radius: 50%; object-fit: cover; }
.user-avatar-placeholder {
  width: 22px; height: 22px; border-radius: 50%;
  background: #4f46e5; color: #fff;
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 700;
}

/* 导航链接（绝对居中） */
.nav-links {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 2px;
}
.nav-link {
  padding: 6px 14px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  color: #64748b;
  text-decoration: none;
  transition: all 0.15s;
}
.nav-link:hover { background: #f1f5f9; color: #1a1d2e; }
.nav-link.active { background: #4f46e5; color: #fff; font-weight: 600; }

/* 账号按钮 */
.acct-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 12px;
  border: 1px solid #e8eaef;
  border-radius: 8px;
  background: #fff;
  font-family: inherit;
  font-size: 13px;
  color: #1a1d2e;
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
}
.acct-btn:hover { background: #f8f9fb; border-color: #d4d7e0; }
.acct-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
.acct-avatar { width: 22px; height: 22px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
.acct-avatar-placeholder {
  width: 22px; height: 22px; border-radius: 50%;
  background: #4f46e5; color: #fff;
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 700; flex-shrink: 0;
}
.acct-name { max-width: 100px; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }

/* 下拉菜单 */
.dropdown-wrap, .dropdown-wrap-right { position: relative; }
.dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 180px;
  background: #fff;
  border: 1px solid #e8eaef;
  border-radius: 12px;
  box-shadow: 0 8px 32px rgba(0,0,0,0.08);
  z-index: 60;
  overflow: hidden;
  animation: drop 0.15s ease-out;
}
.dropdown-right { left: auto; right: 0; }
@keyframes drop { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
.dropdown-scroll { max-height: 240px; overflow-y: auto; }
.dropdown-item {
  display: block;
  width: 100%;
  padding: 10px 16px;
  border: none;
  background: none;
  font-family: inherit;
  font-size: 13px;
  color: #1a1d2e;
  text-align: left;
  cursor: pointer;
  text-decoration: none;
  transition: background 0.1s;
}
.dropdown-item:hover { background: #f8f9fb; }
.dropdown-item.active { color: #4f46e5; font-weight: 600; background: #eef2ff; }
.dropdown-acct { display: flex; align-items: center; gap: 10px; }
.acct-info { display: flex; flex-direction: column; min-width: 0; }
.acct-game-name { font-size: 13px; font-weight: 600; color: #1a1d2e; line-height: 1.2; max-width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.acct-sub { font-size: 10px; color: #94a3b8; font-weight: 400; max-width: 60px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dropdown-empty { padding: 16px; text-align: center; font-size: 13px; color: #94a3b8; }
.dropdown-foot { border-top: 1px solid #f1f5f9; }
.dropdown-hd { padding: 12px 16px; border-bottom: 1px solid #f1f5f9; }

/* ===== 主内容 ===== */
.main {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  overflow-anchor: none;
  -webkit-overflow-scrolling: touch;
}
@media (min-width: 768px) {
  .main { padding: 24px; }
}

/* ===== 底部状态栏 ===== */
.bottombar {
  height: 36px;
  min-height: 36px;
  flex: 0 0 36px;
  background: #fff;
  border-top: 1px solid #e8eaef;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 0 20px;
  font-size: 11px;
  color: #94a3b8;
  flex-shrink: 0;
}

/* ===== 过渡 ===== */
.page-enter-active { animation: fade-up 0.2s ease-out; }
.page-leave-active { animation: fade-up 0.15s ease-in reverse; }
@keyframes fade-up { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }

/* ===== 弹窗 ===== */
.modal-overlay {
  position: fixed; inset: 0; z-index: 100;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,0.3); padding: 20px;
}
.modal-box {
  width: 100%; max-width: 380px;
  background: #fff; border: 1px solid #e8eaef; border-radius: 16px;
  padding: 28px 24px; box-shadow: 0 16px 48px rgba(0,0,0,0.1);
  display: flex; flex-direction: column; gap: 14px;
}
.modal-title { font-size: 17px; font-weight: 700; }
.modal-body { font-size: 13px; color: #64748b; white-space: pre-wrap; }
.modal-input { width: 100%; padding: 10px 14px; border: 1px solid #e8eaef; border-radius: 8px; font-family: inherit; font-size: 13px; outline: none; }
.modal-input:focus { border-color: #4f46e5; }
.modal-btn {
  padding: 10px; background: #4f46e5; color: #fff; border: none; border-radius: 8px;
  font-family: inherit; font-size: 14px; font-weight: 600; cursor: pointer;
}
.modal-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.modal-btn-link { background: none; border: none; color: #4f46e5; font-size: 13px; cursor: pointer; padding: 0; text-align: left; }
.modal-btn-cancel { background: none; border: none; color: #94a3b8; font-size: 13px; cursor: pointer; }
.modal-info { font-size: 12px; color: #16a34a; }
.modal-err { font-size: 12px; color: #dc2626; }
.modal-ok { font-size: 13px; color: #16a34a; font-weight: 600; }

.modal-enter-active { animation: pop 0.2s ease-out; }
.modal-leave-active { animation: pop 0.15s ease-in reverse; }
@keyframes pop { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }

/* ===== 移动端汉堡菜单 ===== */
.hamburger {
  display: none;
  background: none;
  border: none;
  font-size: 22px;
  cursor: pointer;
  padding: 4px 8px;
  color: #1a1d2e;
  line-height: 1;
}
.hamburger span { transition: transform 0.2s; display: inline-block; }
.hamburger span.open { transform: rotate(90deg); }

.mobile-overlay {
  display: none;
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.3);
  z-index: 45;
  top: 56px;
}
.mobile-menu {
  display: none;
  position: fixed;
  top: 56px;
  left: 0;
  right: 0;
  bottom: 0;
  background: #fff;
  z-index: 46;
  overflow-y: auto;
  flex-direction: column;
}

/* 用户信息 */
.m-user { display: flex; align-items: center; gap: 14px; padding: 20px 20px 16px; border-bottom: 1px solid #f1f5f9; }
.m-avatar { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; }
.m-username { font-size: 16px; font-weight: 700; color: #1a1d2e; }
.m-role { font-size: 12px; color: #94a3b8; margin-top: 2px; }

/* 分组 */
.m-section { padding: 12px 20px; border-bottom: 1px solid #f1f5f9; }
.m-label { font-size: 11px; font-weight: 600; color: #94a3b8; text-transform: uppercase; letter-spacing: 0; margin-bottom: 4px; }

.m-link, .m-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 13px 8px;
  font-size: 15px;
  color: #1a1d2e;
  text-decoration: none;
  background: none;
  border: none;
  text-align: left;
  cursor: pointer;
  border-radius: 8px;
  transition: background 0.1s;
}
.m-link:hover, .m-item:hover { background: #f1f5f9; }
.m-link.active, .m-item.active { background: #4f46e5; color: #fff; font-weight: 600; }
.m-item.danger { color: #ef4444; }
.m-item-avatar { width: 24px; height: 24px; border-radius: 50%; object-fit: cover; }
.m-item-dot { color: #4f46e5; font-size: 14px; }

/* 只在移动端显示 */
@media (max-width: 767px) {
  .hamburger { display: block; }
  .mobile-overlay { display: block; }
  .mobile-menu { display: flex; }
  .nav-links { display: none; }
  .brand-text { display: none; }
}

/* 滑动动画 */
.slide-enter-active { animation: slideDown 0.2s ease-out; }
.slide-leave-active { animation: slideDown 0.15s ease-in reverse; }
@keyframes slideDown { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: translateY(0); } }

/* ===== 滚动条 ===== */
.custom-scrollbar::-webkit-scrollbar { width: 4px; }
.custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
.custom-scrollbar::-webkit-scrollbar-thumb { background: var(--c-border); border-radius: 2px; }
.custom-scrollbar::-webkit-scrollbar-thumb:hover { background: var(--c-border-strong); }

/* ===== 活动中心同款全局左侧导航 ===== */
.layout {
  display: flex;
  flex-direction: row;
  gap: 16px;
  padding: 12px 0 12px 12px;
  background: #f6f8fb;
}

.app-sidebar {
  position: relative;
  z-index: 50;
  display: flex;
  width: 220px;
  min-width: 220px;
  min-height: 0;
  overflow: visible;
  flex-direction: column;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  transition: width 0.22s ease, min-width 0.22s ease, transform 0.22s ease;
}

.sidebar-header {
  display: flex;
  min-height: 70px;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border: 1px solid #e1e7ef;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 2px 9px rgba(15, 23, 42, 0.04);
}

.sidebar-header .brand {
  min-width: 0;
  flex: 1;
}

.sidebar-header .brand svg {
  width: 34px;
  min-width: 34px;
  height: 34px;
}

.brand-copy,
.side-nav-copy,
.sidebar-card-copy {
  min-width: 0;
}

.brand-copy strong,
.brand-copy small,
.side-nav-copy strong,
.side-nav-copy small,
.sidebar-card-copy strong,
.sidebar-card-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.brand-copy strong {
  color: #111827;
  font-size: 15px;
}

.brand-copy small {
  margin-top: 1px;
  color: #98a1b2;
  font-size: 10px;
}

.collapse-button,
.sidebar-close {
  display: grid;
  width: 28px;
  min-width: 28px;
  height: 28px;
  place-items: center;
  color: #7c8799;
  border: 1px solid #e3e7ed;
  border-radius: 8px;
  background: #f8fafc;
  font-size: 21px;
  line-height: 1;
  cursor: pointer;
}

.collapse-button:hover,
.sidebar-close:hover {
  color: #2f76e9;
  border-color: #b9d0fb;
  background: #edf4ff;
}

.sidebar-close {
  display: none;
}

.side-nav {
  display: grid;
  min-height: 0;
  order: 2;
  margin: 10px 0;
  padding: 10px;
  overflow-x: hidden;
  overflow-y: auto;
  align-content: start;
  gap: 5px;
  flex: 1;
  border: 1px solid #e1e7ef;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 2px 9px rgba(15, 23, 42, 0.04);
}

.side-nav-link {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr);
  align-items: center;
  gap: 9px;
  min-height: 54px;
  padding: 8px 10px;
  color: #667085;
  border-radius: 10px;
  text-decoration: none;
  transition: color 0.15s, background 0.15s, box-shadow 0.15s, transform 0.15s;
}

.side-nav-link:hover {
  color: #2f76e9;
  background: #f4f7fb;
  text-decoration: none;
  transform: translateX(1px);
}

.side-nav-link.active {
  color: #fff;
  background: #3f7ff2;
  box-shadow: 0 6px 13px rgba(63, 127, 242, 0.25);
}

.side-nav-icon {
  display: grid;
  width: 38px;
  height: 38px;
  place-items: center;
  color: #748094;
  border-radius: 9px;
  background: #f1f3f7;
  font-size: 19px;
}

.side-nav-icon i {
  display: block;
  width: 20px;
  height: 20px;
}

.side-nav-link.active .side-nav-icon {
  color: #fff;
  background: rgba(255, 255, 255, 0.18);
}

.side-nav-copy strong {
  font-size: 14px;
  line-height: 1.25;
}

.side-nav-copy small { display: none; }

.sidebar-bottom {
  display: contents;
}

.sidebar-account { order: 1; margin-top: 10px; }
.sidebar-user { order: 3; margin-top: auto; }
.sidebar-runtime { order: 4; }

.sidebar-card {
  display: grid;
  width: 100%;
  min-width: 0;
  grid-template-columns: 38px minmax(0, 1fr) 14px;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  color: #344054;
  border: 1px solid #e1e7ef;
  border-radius: 13px;
  background: #fff;
  box-shadow: 0 2px 9px rgba(15, 23, 42, 0.04);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.sidebar-card:hover {
  border-color: #c7d9f9;
  background: #f7faff;
}

.sidebar-card-copy strong {
  font-size: 12px;
}

.sidebar-card-copy small {
  margin-top: 2px;
  color: #8b96a9;
  font-size: 9px;
}

.sidebar-card-arrow {
  color: #98a2b3;
  font-size: 13px;
}

.avatar-wrap {
  position: relative;
  display: block;
  width: 36px;
  height: 36px;
}

.sidebar-card .acct-avatar,
.sidebar-card .acct-avatar-placeholder,
.sidebar-card .user-avatar-img {
  width: 36px;
  height: 36px;
}

.sidebar-card .acct-dot {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 9px;
  height: 9px;
  border: 2px solid #fff;
}

.sidebar-runtime {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
  padding: 9px 10px;
  color: #98a2b3;
  border: 1px solid #e1e7ef;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 2px 9px rgba(15, 23, 42, 0.04);
  font-size: 9px;
}

.sidebar-runtime span:first-child {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.sidebar-runtime i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.sidebar-dropdown {
  top: auto !important;
  right: auto !important;
  bottom: 0;
  left: calc(100% + 10px) !important;
  min-width: 250px;
}

.workspace {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.mobile-topbar {
  display: none;
}

.layout.sidebar-is-collapsed .app-sidebar {
  width: 76px;
  min-width: 76px;
}

.layout.sidebar-is-collapsed .sidebar-header {
  flex-direction: column;
  padding: 10px;
}

.layout.sidebar-is-collapsed .sidebar-header .brand {
  flex: none;
}

.layout.sidebar-is-collapsed .brand-copy,
.layout.sidebar-is-collapsed .side-nav-copy,
.layout.sidebar-is-collapsed .sidebar-card-copy,
.layout.sidebar-is-collapsed .sidebar-card-arrow,
.layout.sidebar-is-collapsed .sidebar-runtime {
  display: none;
}

.layout.sidebar-is-collapsed .side-nav {
  padding: 8px;
}

.layout.sidebar-is-collapsed .side-nav-link {
  min-height: 48px;
  grid-template-columns: 38px;
  justify-content: center;
  padding: 5px;
}

.layout.sidebar-is-collapsed .sidebar-card {
  grid-template-columns: 38px;
  justify-content: center;
  padding: 5px;
}

.layout.sidebar-is-collapsed .sidebar-bottom {
  padding: 8px;
}

@media (max-width: 900px) {
  .layout,
  .layout.sidebar-is-collapsed {
    gap: 0;
    padding: 0;
  }

  .app-sidebar,
  .layout.sidebar-is-collapsed .app-sidebar {
    position: fixed;
    inset: 10px auto 10px 10px;
    z-index: 70;
    width: min(286px, calc(100vw - 32px));
    min-width: min(286px, calc(100vw - 32px));
    transform: translateX(calc(-100% - 20px));
  }

  .app-sidebar.open {
    transform: translateX(0);
  }

  .layout.sidebar-is-collapsed .sidebar-header {
    flex-direction: row;
    padding: 12px;
  }

  .layout.sidebar-is-collapsed .sidebar-header .brand {
    flex: 1;
  }

  .layout.sidebar-is-collapsed .brand-copy,
  .layout.sidebar-is-collapsed .side-nav-copy,
  .layout.sidebar-is-collapsed .sidebar-card-copy,
  .layout.sidebar-is-collapsed .sidebar-card-arrow,
  .layout.sidebar-is-collapsed .sidebar-runtime {
    display: block;
  }

  .layout.sidebar-is-collapsed .side-nav {
    padding: 10px;
  }

  .layout.sidebar-is-collapsed .side-nav-link {
    min-height: 54px;
    grid-template-columns: 38px minmax(0, 1fr);
    justify-content: initial;
    padding: 8px 10px;
  }

  .layout.sidebar-is-collapsed .sidebar-card {
    grid-template-columns: 38px minmax(0, 1fr) 14px;
    justify-content: initial;
    padding: 7px 8px;
  }

  .layout.sidebar-is-collapsed .sidebar-bottom {
    padding: 10px;
  }

  .layout.sidebar-is-collapsed .sidebar-runtime {
    display: flex;
  }

  .collapse-button {
    display: none;
  }

  .sidebar-close {
    display: grid;
  }

  .sidebar-dropdown {
    position: fixed;
    right: 16px !important;
    bottom: 16px;
    left: 16px !important;
    min-width: 0;
  }

  .mobile-topbar {
    display: flex;
    min-height: 56px;
    align-items: center;
    gap: 10px;
    padding: 0 14px;
    border-bottom: 1px solid #e8eaef;
    background: #fff;
  }

  .mobile-nav-button {
    display: grid;
    width: 34px;
    height: 34px;
    place-items: center;
    color: #344054;
    border: 1px solid #e1e5eb;
    border-radius: 9px;
    background: #f8fafc;
    font-size: 18px;
  }

  .mobile-brand {
    color: #182230;
    font-weight: 800;
    text-decoration: none;
  }

  .mobile-account {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    padding: 6px 9px;
    overflow: hidden;
    color: #667085;
    border: 0;
    border-radius: 8px;
    background: #f4f6f9;
    font-size: 11px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mobile-overlay {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 65;
    width: 100%;
    height: 100%;
    border: 0;
    background: rgba(15, 23, 42, 0.38);
  }

  .main {
    padding: 16px;
  }
}

@media (max-width: 560px) {
  .main {
    padding: 12px;
  }

  .bottombar span:first-child {
    display: none;
  }
}
.game-space-switch{display:grid;grid-template-columns:1fr 1fr;gap:5px;flex-shrink:0;padding:5px;margin:0 10px 6px;border:1px solid var(--c-border);border-radius:10px;background:var(--c-bg)}.game-space-switch a{display:flex;align-items:center;justify-content:center;gap:8px;padding:8px;color:var(--c-text-dim);font-size:13px;border-radius:7px;text-decoration:none}.game-space-switch a.active{color:#fff;background:var(--c-accent)}
</style>

<style scoped>
/* Reference-site shell. This block intentionally comes last and owns the final layout. */
.layout {
  position: fixed;
  inset: 0;
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 0;
  gap: 0;
  overflow: clip;
  color: var(--c-text);
  background: var(--c-bg);
}

.app-sidebar {
  position: static;
  z-index: 70;
  display: flex;
  width: 240px;
  min-width: 240px;
  height: 100%;
  min-height: 0;
  padding: 10px;
  gap: 10px;
  overflow: visible;
  flex-direction: column;
  border: 0;
  border-right: 1px solid color-mix(in srgb, var(--c-border) 58%, transparent);
  border-radius: 0;
  background: color-mix(in srgb, var(--c-bg) 88%, var(--c-surface));
  box-shadow: none;
  transition: transform 220ms ease;
}

.sidebar-header {
  display: flex;
  min-height: 54px;
  align-items: center;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--c-border) 72%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-surface) 88%, transparent);
  box-shadow: 0 1px 4px rgba(15, 23, 42, .04);
}

.brand {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 10px;
  color: #347ff0;
  text-decoration: none;
}

.brand:hover { text-decoration: none; }
.brand strong { overflow: hidden; font-size: 15px; font-weight: 750; text-overflow: ellipsis; white-space: nowrap; }
.brand-icon {
  display: grid;
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  place-items: center;
  border-radius: 9px;
  color: #347ff0;
  background: #edf4ff;
  font-size: 18px;
  animation: layout-brand-breathe 3s ease-in-out infinite;
}

.sidebar-close {
  display: none;
  width: 32px;
  height: 32px;
  place-items: center;
  color: var(--c-text-dim);
  border: 0;
  border-radius: 8px;
  background: transparent;
  font-size: 20px;
  cursor: pointer;
}

.sidebar-user-card-wrap { flex: 0 0 auto; }
.sidebar-user-card {
  display: grid;
  width: 100%;
  min-height: 76px;
  grid-template-columns: 42px minmax(0, 1fr) 16px;
  align-items: center;
  gap: 8px;
  padding: 10px;
  color: var(--c-text);
  border: 1px solid color-mix(in srgb, var(--c-border) 72%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-surface) 88%, transparent);
  box-shadow: 0 1px 4px rgba(15, 23, 42, .04);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.user-avatar-img {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  object-fit: cover;
}

.sidebar-user-copy { min-width: 0; }
.sidebar-user-copy strong { display: block; overflow: hidden; font-size: 14px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.sidebar-user-copy small { display: flex; margin-top: 4px; align-items: center; gap: 5px; color: var(--c-text-dim); font-size: 10px; white-space: nowrap; }
.sidebar-user-copy small b { padding: 1px 4px; color: #347ff0; border-radius: 3px; background: #eaf2ff; font-weight: 700; }
.sidebar-chevron { color: #98a2b3; font-size: 14px; }

.side-nav {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  margin: 0;
  padding: 8px;
  gap: 0;
  overflow-x: hidden;
  overflow-y: auto;
  border: 1px solid color-mix(in srgb, var(--c-border) 72%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-surface) 88%, transparent);
  box-shadow: 0 1px 4px rgba(15, 23, 42, .04);
}

.side-nav-link {
  position: relative;
  display: grid;
  min-height: 46px;
  grid-template-columns: 30px minmax(0, 1fr) 3px;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  color: var(--c-text-dim);
  border-radius: 8px;
  text-decoration: none;
  transition: color 150ms ease, background 150ms ease, box-shadow 150ms ease;
}

.side-nav-link:hover { color: #2868d6; background: color-mix(in srgb, var(--c-border) 28%, transparent); text-decoration: none; transform: none; }
.side-nav-link strong { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.side-nav-icon {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  color: var(--c-text-dim);
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-border) 35%, transparent);
  font-size: 17px;
}

.side-nav-link.active {
  color: #fff;
  background: #3b82f6;
  box-shadow: 0 5px 12px rgba(59, 130, 246, .24);
}
.side-nav-link.active .side-nav-icon { color: #fff; background: rgba(255, 255, 255, .15); }
.side-nav-active-mark { width: 3px; height: 22px; border-radius: 3px; }
.side-nav-link.active .side-nav-active-mark { background: rgba(255, 255, 255, .55); }

.sidebar-footer { display: grid; flex: 0 0 auto; order: 3; gap: 10px; }
.token-wrap {
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--c-border) 72%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-surface) 88%, transparent);
  box-shadow: 0 1px 4px rgba(15, 23, 42, .04);
}
.token-button {
  display: flex;
  width: 100%;
  height: 40px;
  min-height: 40px;
  box-sizing: border-box;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  color: var(--c-text);
  border: 0;
  border-radius: 8px;
  background: transparent;
  font: inherit;
  outline: none;
  text-align: left;
  cursor: pointer;
  transition: background 150ms ease;
}
.bulletin-entry {
  height: 60px;
  min-height: 60px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--c-border) 72%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-surface) 88%, transparent);
  box-shadow: 0 1px 4px rgba(15, 23, 42, .04);
}
.bulletin-entry:hover { border-color: color-mix(in srgb, var(--c-accent) 38%, var(--c-border)); }
.token-button:hover { background: color-mix(in srgb, var(--c-border) 28%, transparent); }
.token-button:focus-visible { box-shadow: 0 0 0 2px rgba(59, 130, 246, .18); }
.token-button-copy { display: flex; min-width: 0; align-items: center; gap: 10px; }
.token-button strong { font-size: 12px; font-weight: 650; }
.token-icon { display: grid; width: 30px; height: 30px; place-items: center; color: #4e7cc5; border-radius: 8px; background: #edf4ff; font-size: 8px; font-weight: 750; }
.token-icon { transition: box-shadow .3s ease, transform .3s ease; }
.token-button:hover .token-icon,
.token-button:focus-visible .token-icon {
  box-shadow: 0 0 8px rgba(59, 130, 246, .25);
  transform: scale(1.1);
}
.token-chevron { flex: 0 0 auto; color: #98a2b3; font-size: 14px; transition: transform 180ms ease; }
.token-wrap.expanded .token-chevron { transform: rotate(180deg); }
.token-panel {
  padding: 10px 4px 0;
}
.token-panel code { display: block; overflow-wrap: anywhere; padding: 6px 8px; color: var(--c-text-dim); border-radius: 4px; background: color-mix(in srgb, var(--c-border) 28%, transparent); font-size: 10px; line-height: 15px; white-space: normal; }
.token-actions { display: flex; min-height: 24px; margin-bottom: 4px; align-items: center; justify-content: space-between; gap: 8px; }
.token-panel button { display: inline-flex; min-height: 24px; align-items: center; gap: 4px; padding: 0 4px; color: var(--c-text-dim); border: 0; border-radius: 5px; background: transparent; font: inherit; font-size: 10px; cursor: pointer; }
.token-panel button:hover { color: #347ff0; background: color-mix(in srgb, var(--c-border) 28%, transparent); }

@keyframes layout-brand-breathe {
  0%, 100% { box-shadow: 0 0 0 0 rgba(59, 130, 246, .2); }
  50% { box-shadow: 0 0 12px 2px rgba(59, 130, 246, .2); }
}
@media (prefers-reduced-motion: reduce) {
  .brand-icon,
  .token-icon { animation: none; transition: none; }
}

.sidebar-runtime {
  display: grid;
  width: 100%;
  margin: 0;
  padding: 10px;
  align-items: stretch;
  justify-content: stretch;
  gap: 7px;
  color: var(--c-text-dim);
  border: 1px solid color-mix(in srgb, var(--c-border) 72%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-surface) 88%, transparent);
  box-shadow: 0 1px 4px rgba(15, 23, 42, .04);
  font-size: 11px;
}
.runtime-row { display: flex; min-width: 0; align-items: center; justify-content: space-between; gap: 8px; }
.runtime-row strong { color: var(--c-text-dim); font-size: 10px; font-variant-numeric: tabular-nums; font-weight: 500; text-align: right; white-space: nowrap; }
.runtime-state { display: inline-flex; align-items: center; gap: 5px; }
.runtime-state i { width: 7px; height: 7px; border-radius: 50%; }
.runtime-time span { overflow: hidden; color: color-mix(in srgb, var(--c-text-dim) 82%, transparent); font-size: 10px; font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }
.runtime-time button { display: grid; width: 24px; height: 24px; justify-self: end; place-items: center; color: #347ff0; border: 0; border-radius: 6px; background: transparent; font-size: 15px; cursor: pointer; }
.runtime-time button i { display: block; width: 15px; height: 15px; border-radius: 0; }
.runtime-time button:hover { background: #edf4ff; }
.runtime-version-row { display: flex; min-width: 0; align-items: center; justify-content: space-between; gap: 8px; color: color-mix(in srgb, var(--c-text-dim) 62%, transparent); font-size: 10px; font-weight: 600; letter-spacing: 0; }
.runtime-version-row span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:global(.dark .runtime-time button:hover) { background: rgba(59, 130, 246, .14); }

.workspace { display: flex; min-width: 0; min-height: 0; flex: 1; flex-direction: column; }
.topbar {
  position: relative;
  z-index: 55;
  display: flex;
  width: 100%;
  height: 64px;
  min-height: 64px;
  align-items: center;
  justify-content: flex-end;
  padding: 0 20px;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--c-border) 48%, transparent);
  background: var(--c-bg);
}
.mobile-nav-button { display: none; }
.header-account-wrap { position: relative; }
.header-account {
  display: flex;
  min-width: 0;
  height: 52px;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  color: var(--c-text);
  border: 0;
  border-radius: 12px;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.header-account:hover { background: color-mix(in srgb, var(--c-border) 28%, transparent); }
.header-account .acct-avatar, .header-account .acct-avatar-placeholder { width: 30px; height: 30px; flex: 0 0 30px; }
.header-account-copy { display: grid; min-width: 0; }
.header-account-copy strong { overflow: hidden; max-width: 190px; font-size: 13px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.header-account-copy small { display: flex; margin-top: 1px; align-items: center; gap: 6px; color: var(--c-text-dim); font-size: 10px; }
.header-account-copy small b { padding: 1px 4px; color: #347ff0; border-radius: 3px; background: #eaf2ff; font-size: 8px; }

.mystery-notice-wrap {
  min-width: 0;
  flex: 1 1 auto;
  margin-right: auto;
  padding: 0;
  background: transparent;
}
.mystery-notice {
  display: inline-flex;
  min-height: 42px;
  align-items: center;
  gap: 9px;
  padding: 7px 10px 7px 12px;
  color: #9a4d00;
  border: 1px solid #f4ce6a;
  border-radius: 9px;
  background: #fffaf0;
  font-size: 12px;
}
.mystery-notice > i { width: 16px; height: 16px; flex: 0 0 16px; }
.mystery-notice strong { font-weight: 750; }
.mystery-notice button {
  min-height: 28px;
  margin-left: 4px;
  padding: 0 12px;
  color: #fff;
  border: 0;
  border-radius: 7px;
  background: #f59e0b;
  font: inherit;
  font-size: 11px;
  font-weight: 750;
  cursor: pointer;
}
.mystery-notice button:hover { background: #d97706; }
.mystery-notice .mystery-notice-close {
  display: grid;
  width: 28px;
  min-height: 28px;
  margin-left: 1px;
  padding: 0;
  place-items: center;
  color: #9a8b76;
  border-radius: 50%;
  background: transparent;
  font-size: 15px;
}
.mystery-notice .mystery-notice-close:hover { color: #6b5b49; background: rgba(154, 77, 0, .1); }
.mystery-notice .mystery-notice-close i { width: 15px; height: 15px; }
:global(.dark .mystery-notice) { color: #f7c66a; border-color: #6e5730; background: #2a261f; }
:global(.dark .mystery-notice .mystery-notice-close) { color: #d8bc85; }

.acct-avatar { border-radius: 50%; object-fit: cover; }
.acct-avatar-placeholder { display: grid; place-items: center; color: #fff; border-radius: 50%; background: #3b82f6; font-size: 11px; font-weight: 700; }
.header-account-dropdown { top: calc(100% + 1px); right: 0; left: auto; width: 318px; }
.sidebar-user-dropdown { top: 0; right: auto; left: calc(100% + 10px); width: 280px; }

.dropdown {
  position: absolute;
  z-index: 95;
  overflow: hidden;
  color: var(--c-text);
  border: 1px solid var(--c-border);
  border-radius: 10px;
  background: var(--c-surface);
  box-shadow: 0 12px 34px rgba(15, 23, 42, .14);
  animation: drop 140ms ease-out;
}
@keyframes drop { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
.dropdown-scroll { max-height: 280px; overflow-y: auto; }
.dropdown-item {
  display: flex;
  width: 100%;
  min-height: 36px;
  align-items: center;
  gap: 9px;
  padding: 8px 12px;
  color: var(--c-text);
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.dropdown-item:hover { background: color-mix(in srgb, var(--c-border) 30%, transparent); text-decoration: none; }
.dropdown-item.active { color: #2868d6; background: #edf4ff; font-weight: 650; }
.dropdown-item.danger { color: #ef4444; }
.dropdown-acct { display: flex; }
.dropdown-acct .acct-avatar, .dropdown-acct .acct-avatar-placeholder { width: 32px; height: 32px; flex: 0 0 32px; }
.acct-info { display: grid; min-width: 0; }
.acct-game-name { overflow: hidden; font-size: 12px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.acct-sub { color: var(--c-text-dim); font-size: 10px; }
.dropdown-empty { padding: 18px; color: var(--c-text-dim); text-align: center; font-size: 12px; }
.dropdown-foot { border-top: 1px solid color-mix(in srgb, var(--c-border) 65%, transparent); }
.dropdown-hd { display: grid; padding: 12px 14px; gap: 4px; border-bottom: 1px solid color-mix(in srgb, var(--c-border) 65%, transparent); }
.dropdown-hd strong { font-size: 13px; }
.dropdown-hd small { color: var(--c-text-dim); font-size: 10px; line-height: 1.5; }

.main {
  min-width: 0;
  min-height: 0;
  flex: 1 1 0;
  padding: 16px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--c-bg);
}

.page-enter-active { animation: page-in 170ms ease-out; }
.page-leave-active { animation: page-in 110ms ease-in reverse; }
@keyframes page-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }

.mobile-overlay { display: none; }

.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 110;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, .42);
}
.modal-box {
  display: flex;
  width: 100%;
  max-width: 500px;
  min-height: 0;
  flex-direction: column;
  padding: 22px 24px;
  gap: 14px;
  color: var(--c-text);
  border: 1px solid var(--c-border);
  border-radius: 14px;
  background: var(--c-surface);
  box-shadow: 0 22px 52px rgba(15, 23, 42, .24);
}
.modal-title { color: var(--c-text); font-size: 18px; font-weight: 750; }
.modal-body { max-height: 46vh; overflow-y: auto; color: var(--c-text); font-size: 13px; line-height: 1.65; white-space: pre-wrap; }
.modal-input { width: 100%; padding: 9px 11px; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 8px; outline: none; background: var(--c-surface); font: inherit; font-size: 13px; }
.modal-input:focus { border-color: #3b82f6; box-shadow: 0 0 0 3px rgba(59, 130, 246, .12); }
.modal-btn { align-self: flex-end; min-height: 34px; padding: 0 15px; color: #fff; border: 0; border-radius: 8px; background: #3b82f6; font: inherit; font-size: 13px; font-weight: 650; cursor: pointer; }
.modal-btn:disabled { opacity: .5; cursor: not-allowed; }
.modal-btn-link, .modal-btn-cancel { border: 0; background: transparent; font: inherit; font-size: 12px; cursor: pointer; }
.modal-btn-link { color: #347ff0; text-align: left; }
.modal-btn-cancel { color: var(--c-text-dim); }
.modal-info { color: #16a34a; font-size: 12px; }
.modal-err { color: #dc2626; font-size: 12px; }
.modal-ok { color: #16a34a; font-size: 12px; font-weight: 650; }

:global(.dark .sidebar-user-copy small b),
:global(.dark .header-account-copy small b) { color: #8bb8ff; background: rgba(59, 130, 246, .18); }
:global(.dark .dropdown-item.active) { color: #9ec2ff; background: rgba(59, 130, 246, .14); }
:global(.dark .brand-icon),
:global(.dark .token-icon) { background: rgba(59, 130, 246, .16); }

@media (max-width: 1023px) {
  .app-sidebar {
    position: fixed;
    inset: 0 auto 0 0;
    width: 240px;
    min-width: 240px;
    transform: translateX(-100%);
    box-shadow: 16px 0 40px rgba(15, 23, 42, .16);
  }
  .app-sidebar.open { transform: translateX(0); }
  .sidebar-close { display: grid; }
  .topbar { justify-content: space-between; padding: 0 12px; }
  .mystery-notice-wrap {
    position: fixed;
    z-index: 60;
    top: 72px;
    right: 12px;
    pointer-events: none;
  }
  .mystery-notice { box-shadow: 0 10px 28px rgba(15, 23, 42, .14); pointer-events: auto; }
  .mobile-nav-button {
    display: grid;
    width: 40px;
    height: 40px;
    place-items: center;
    color: var(--c-text-dim);
    border: 0;
    border-radius: 8px;
    background: transparent;
    font-size: 20px;
    cursor: pointer;
  }
  .header-account { height: 44px; padding: 4px 7px; gap: 7px; }
  .header-account-copy small { display: none; }
  .header-account-copy strong { max-width: 160px; font-size: 12px; }
  .header-account > i { font-size: 12px; }
  .header-account-dropdown { position: fixed; top: 56px; right: 12px; width: min(320px, calc(100vw - 24px)); }
  .sidebar-user-dropdown { position: fixed; top: 76px; right: auto; left: 10px; width: 220px; }
  .token-panel { min-width: 0; }
  .token-panel code { max-width: 100%; }
  .mobile-overlay { position: fixed; inset: 0; z-index: 65; display: block; width: 100%; height: 100%; border: 0; background: rgba(15, 23, 42, .46); }
  .main { padding: 12px; }
}

@media (max-width: 560px) {
  .main { padding: 10px 8px; }
  .header-account-copy strong { max-width: 120px; }
  .mystery-notice-wrap { top: 68px; right: 8px; left: 8px; }
  .mystery-notice { display: grid; width: 100%; grid-template-columns: 16px minmax(0, 1fr) auto 28px; line-height: 1.35; }
  .mystery-notice button { margin-left: 0; }
}
</style>
