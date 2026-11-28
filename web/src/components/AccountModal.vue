<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, reactive, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { useAccountStore } from '@/stores/account'
import { useWxLoginStore } from '@/stores/wx-login'
import { useUserStore } from '@/stores/user'

const props = defineProps<{
  show: boolean
  editData?: any
}>()

const emit = defineEmits(['close', 'saved'])

const accountStore = useAccountStore()
const wxLoginStore = useWxLoginStore()
const userStore = useUserStore()

// 标签页：qq-QQ 扫码, wx-微信扫码, manual-手动填码
const activeTab = ref<'qq' | 'wx' | 'manual'>('manual')
const loading = ref(false)
const errorMessage = ref('')

// 微信扫码相关
const wxAccountName = ref('')

// NapCat QQ 扫码相关
const qqAccountName = ref('')
const qqSessionId = ref('')
const qqQrCode = ref('')
const qqUin = ref('')
const qqNickname = ref('')
const qqCode = ref('')
const qqLoading = ref(false)
const qqStatusMessage = ref('点击下方按钮生成 QQ 二维码')
const qqErrorMessage = ref('')
const qqTargetUin = ref('')
const qqCodeRefreshing = ref(false)
const qqCodeRefreshMessage = ref('')
const qqCodeRefreshSuccess = ref(false)
let qqCodeRefreshPollVersion = 0
const qqCodeRefreshMessageClass = computed(() => {
  if (qqCodeRefreshSuccess.value) return 'text-emerald-600'
  if (qqCodeRefreshing.value) return 'text-amber-600'
  return 'text-red-600'
})

function wait(ms: number) {
  return new Promise(resolve => window.setTimeout(resolve, ms))
}

// 表单数据
const form = reactive({
  name: '',
  code: '',
  platform: 'qq' as 'qq' | 'wx',
})

// 微信扫码轮询
const { pause: stopWxCheck, resume: startWxCheck } = useIntervalFn(async () => {
  if (wxLoginStore.addingInProgress) return
  if (wxLoginStore.status !== 'qr_ready' && wxLoginStore.status !== 'scanning' && wxLoginStore.status !== 'confirming') {
    return
  }
  const result = await wxLoginStore.checkLogin()
  if (result.success && result.wxid) {
    stopWxCheck()
    wxLoginStore.addingInProgress = true
    // 获取农场 Code
    const codeResult = await wxLoginStore.getFarmCode()
    if (codeResult.success && codeResult.code) {
      const code = codeResult.code
      const name = wxAccountName.value.trim() || result.nickname || `微信账号${Date.now()}`
      // 检查是否启用自动添加账号
      if (wxLoginStore.config.autoAddAccount) {
        await addAccount({
          id: props.editData?.id,
          name: props.editData ? (props.editData.name || name) : name,
          code,
          platform: 'wx',
          loginType: 'wx_qr',
          wxid: result.wxid,
        })
      }
      else {
        // 不自动添加，只显示 code 让用户手动复制
        form.code = code
        form.platform = 'wx'
        activeTab.value = 'manual'
      }
    }
    wxLoginStore.addingInProgress = false
  }
}, 1000, { immediate: false })

async function napcatQQRequest(action: string, payload: Record<string, any> = {}) {
  try {
    const response = await api.post('/api/napcat/qq', { action, ...payload })
    if (!response.data?.ok) {
      throw new Error(response.data?.error || 'NapCat 请求失败')
    }
    return response.data.data || {}
  }
  catch (error: any) {
    throw new Error(error?.response?.data?.error || error?.message || 'NapCat 请求失败')
  }
}

function normalizeQrImage(value: any) {
  const qr = String(value || '').trim()
  if (!qr) return ''
  if (qr.startsWith('data:') || qr.startsWith('http://') || qr.startsWith('https://')) return qr
  return `data:image/png;base64,${qr}`
}

function pickQQQrImage(data: any) {
  return data?.image || data?.qrcodeurl || data?.qrcode || data?.QrCode || ''
}

function accountQQ(account: any) {
  return String(account?.qq || account?.uin || '').trim()
}

function shouldRescanQQ(error: any) {
  const message = String(error?.message || '')
  return /重新扫码|请先扫码|尚未保存快速登录资料|无法确定.*QQ|缺少扫码会话归属|登录凭证|快速登录.*失效|QQ.*未登录|未找到.*QQ/i.test(message)
}

const qqQrImageSrc = computed(() => normalizeQrImage(qqQrCode.value))

const { pause: stopQQCheck, resume: startQQCheck } = useIntervalFn(async () => {
  if (!qqSessionId.value || qqLoading.value) return
  try {
    const data = await napcatQQRequest('status', { sessionId: qqSessionId.value })
    const qrImage = pickQQQrImage(data)
    if (qrImage) qqQrCode.value = qrImage
    const status = String(data.status || '').toLowerCase()
    if (status === 'waiting' || status === 'starting') {
      qqStatusMessage.value = '等待手机 QQ 扫码确认'
      return
    }
    if (status === 'failed' || status === 'closed') {
      qqStatusMessage.value = status === 'closed' ? '二维码会话已关闭，请重新生成' : 'QQ 扫码登录失败，请重新生成'
      qqErrorMessage.value = data.loginError || data.message || ''
      stopQQCheck()
      qqSessionId.value = ''
      return
    }

    const uin = String(data.uin || data.qq || data.Uin || data.QQ || '').trim()
    if (status === 'success' || status === 'authorized' || status === 'confirmed' || uin) {
      if (!uin) return
      if (qqTargetUin.value && uin !== qqTargetUin.value) {
        const mismatchedSessionId = qqSessionId.value
        stopQQCheck()
        qqSessionId.value = ''
        qqErrorMessage.value = `扫码账号为 QQ ${uin}，与当前账号 QQ ${qqTargetUin.value} 不一致`
        qqStatusMessage.value = '请使用当前账号对应的 QQ 重新扫码'
        try { await napcatQQRequest('close', { sessionId: mismatchedSessionId }) } catch (_) {}
        return
      }
      qqUin.value = uin
      qqNickname.value = String(data.nickname || data.nickName || data.Nickname || '').trim()
      qqStatusMessage.value = `QQ ${uin} 已登录，正在获取农场 Code...`
      stopQQCheck()
      const completedSessionId = qqSessionId.value
      qqLoading.value = true
      try {
        const codeData = await napcatQQRequest('code', { qq: uin, sessionId: completedSessionId })
        const code = String(codeData.token || codeData.code || codeData.Token || codeData.Code || '').trim()
        if (!code) throw new Error(codeData.message || 'NapCat 未返回农场 Code')
        qqCode.value = code
        form.code = code
        form.platform = 'qq'
        form.name = qqAccountName.value.trim() || qqNickname.value || `QQ账号${uin}`
        qqStatusMessage.value = '农场 Code 获取成功，可直接添加账号'
      } catch (error: any) {
        qqErrorMessage.value = error?.message || '获取农场 Code 失败'
        qqStatusMessage.value = 'QQ 已登录，但农场 Code 获取失败'
      } finally {
        qqSessionId.value = ''
        qqLoading.value = false
      }
    }
  } catch (error: any) {
    qqErrorMessage.value = error?.message || '查询 QQ 扫码状态失败'
  }
}, 2500, { immediate: false })

async function loadQQQRCode() {
  stopQQCheck()
  qqSessionId.value = ''
  qqQrCode.value = ''
  qqUin.value = ''
  qqNickname.value = ''
  qqCode.value = ''
  qqErrorMessage.value = ''
  qqStatusMessage.value = '正在生成 QQ 二维码...'
  qqLoading.value = true
  try {
    const data = await napcatQQRequest('start', qqTargetUin.value ? { targetUin: qqTargetUin.value } : {})
    qqSessionId.value = String(data.sessionId || data.session_id || '').trim()
    qqQrCode.value = pickQQQrImage(data)
    if (!qqSessionId.value) throw new Error('NapCat 未返回扫码会话')
    if (!qqQrCode.value) qqStatusMessage.value = '扫码服务正在启动，请稍候...'
    else qqStatusMessage.value = '请使用手机 QQ 扫码确认'
    startQQCheck()
  } catch (error: any) {
    qqErrorMessage.value = error?.message || '生成 QQ 二维码失败'
    qqStatusMessage.value = '无法连接 NapCat 扫码服务'
  } finally {
    qqLoading.value = false
  }
}

async function pollQQCodeRefreshJob(jobId: string, pollVersion: number) {
  let transientFailures = 0
  while (props.show && pollVersion === qqCodeRefreshPollVersion) {
    let data: any
    try {
      data = await napcatQQRequest('renewCodeStatus', {
        accountId: props.editData?.id,
        jobId,
      })
    }
    catch (error: any) {
      transientFailures++
      if (transientFailures >= 3) throw error
      const detail = error?.message || '未知错误'
      qqCodeRefreshMessage.value = `查询任务状态失败（${transientFailures}/3）：${detail}，正在重试...`
      await wait(2000)
      continue
    }

    transientFailures = 0
    const status = String(data.status || '').toLowerCase()
    if (status === 'success') {
      const code = String(data.token || data.code || '').trim()
      if (!code) throw new Error('后台已完成任务，但没有返回新的 QQ Code')
      form.code = code
      form.platform = 'qq'
      qqCode.value = code
      qqUin.value = String(data.qq || accountQQ(props.editData)).trim()
      qqTargetUin.value = qqUin.value
      qqCodeRefreshSuccess.value = true
      qqCodeRefreshMessage.value = '新 Code 已获取并自动保存'
      await accountStore.fetchAccounts()
      return
    }
    if (status === 'failed') {
      const stages: Record<string, string> = {
        restore_login_profile: '恢复 QQ 登录资料',
        quick_login: 'QQ 快速登录',
        verify_quick_login: '验证 QQ 登录状态',
        verify_login_profile: '校验 QQ 登录资料',
        save_login_profile: '保存 QQ 登录资料',
        farm_code: '获取农场 Code',
      }
      const stage = stages[String(data.errorStage || '')]
      const detail = data.error || data.message || '更新 QQ Code 失败'
      throw new Error(stage ? `${stage}失败：${detail}` : detail)
    }
    if (status === 'idle') throw new Error('没有找到正在执行的 QQ Code 更新任务')
    qqCodeRefreshMessage.value = data.message || '正在启动 QQ 并获取 Code，请稍候...'
    await wait(2000)
  }
}

async function refreshExistingQQCode() {
  const uin = accountQQ(props.editData)
  qqCodeRefreshMessage.value = ''
  qqCodeRefreshSuccess.value = false
  if (!props.editData?.id || !/^\d{5,20}$/.test(uin)) {
    qqCodeRefreshMessage.value = '未识别到当前账号的 QQ 号，请切换到“QQ 扫码”重新绑定'
    return
  }

  qqCodeRefreshing.value = true
  const pollVersion = ++qqCodeRefreshPollVersion
  try {
    qqCodeRefreshMessage.value = '正在创建 QQ Code 更新任务...'
    const data = await napcatQQRequest('renewCodeStart', { accountId: props.editData.id })
    const jobId = String(data.jobId || '').trim()
    if (!jobId) throw new Error('后台未返回 QQ Code 更新任务编号')
    qqCodeRefreshMessage.value = data.message || '正在启动 QQ 并获取 Code，请稍候...'
    await pollQQCodeRefreshJob(jobId, pollVersion)
  }
  catch (error: any) {
    qqCodeRefreshSuccess.value = false
    qqCodeRefreshMessage.value = error?.message || '更新 QQ Code 失败'
    if (shouldRescanQQ(error)) {
      qqAccountName.value = form.name
      qqTargetUin.value = uin
      qqErrorMessage.value = '快速登录凭证已失效，请重新扫码更新 Code'
      activeTab.value = 'qq'
    }
  }
  finally {
    if (pollVersion === qqCodeRefreshPollVersion) qqCodeRefreshing.value = false
  }
}

async function resumeExistingQQCodeRefresh() {
  const accountId = props.editData?.id
  if (!accountId || qqCodeRefreshing.value) return
  try {
    const data = await napcatQQRequest('renewCodeStatus', { accountId })
    const status = String(data.status || '').toLowerCase()
    if (status !== 'pending' && status !== 'running') return
    const jobId = String(data.jobId || '').trim()
    if (!jobId) return
    qqCodeRefreshing.value = true
    qqCodeRefreshSuccess.value = false
    qqCodeRefreshMessage.value = data.message || '正在启动 QQ 并获取 Code，请稍候...'
    const pollVersion = ++qqCodeRefreshPollVersion
    try {
      await pollQQCodeRefreshJob(jobId, pollVersion)
    }
    catch (error: any) {
      qqCodeRefreshMessage.value = error?.message || '查询 QQ Code 更新结果失败'
    }
    finally {
      if (pollVersion === qqCodeRefreshPollVersion) qqCodeRefreshing.value = false
    }
  }
  catch (_) {}
}

async function refreshQQQRCode() {
  if (!qqSessionId.value) return loadQQQRCode()
  qqLoading.value = true
  qqErrorMessage.value = ''
  try {
    const data = await napcatQQRequest('refresh', { sessionId: qqSessionId.value })
    qqQrCode.value = pickQQQrImage(data) || qqQrCode.value
    qqStatusMessage.value = '二维码已刷新，请重新扫码'
  } catch (error: any) {
    qqErrorMessage.value = error?.message || '刷新 QQ 二维码失败'
  } finally {
    qqLoading.value = false
  }
}

async function closeQQSession() {
  stopQQCheck()
  const sessionId = qqSessionId.value
  qqSessionId.value = ''
  if (sessionId) {
    try { await napcatQQRequest('close', { sessionId }) } catch (_) {}
  }
}

// 获取微信二维码
async function loadWxQRCode() {
  if (activeTab.value !== 'wx')
    return
  wxLoginStore.resetState()
  const success = await wxLoginStore.getQRCode()
  if (success) {
    startWxCheck()
  }
}

// 添加账号
async function addAccount(data: any) {
  // 检查是否过期
  if (userStore.userInfo && !userStore.isAdmin && userStore.isExpired) {
    errorMessage.value = '账号已到期，无法添加账号'
    return false
  }
  loading.value = true
  errorMessage.value = ''
  try {
    const res = await api.post('/api/accounts', data)
    if (res.data.ok) {
      await accountStore.fetchAccounts()
      emit('saved')
      close()
      return true
    }
    else {
      errorMessage.value = `保存失败: ${res.data.error}`
      return false
    }
  }
  catch (e: any) {
    errorMessage.value = `保存失败: ${e.response?.data?.error || e.message}`
    return false
  }
  finally {
    loading.value = false
  }
}

// 手动提交
async function submitManual() {
  errorMessage.value = ''
  if (!form.code) {
    errorMessage.value = '请输入Code'
    return
  }

  let code = form.code.trim()
  const match = code.match(/[?&]code=([^&]+)/i)
  if (match && match[1]) {
    code = decodeURIComponent(match[1])
    form.code = code
  }

  let payload: any = {}
  if (props.editData) {
    const onlyNameChanged = form.name !== props.editData.name
      && form.code === (props.editData.code || '')
      && form.platform === (props.editData.platform || 'qq')

    if (onlyNameChanged) {
      payload = { id: props.editData.id, name: form.name }
    }
    else {
      payload = {
        id: props.editData.id,
        name: form.name,
        code,
        platform: form.platform,
        loginType: (form.platform === 'qq' && qqCode.value && qqUin.value) ? 'napcat_open_auth' : 'manual',
        ...(form.platform === 'qq' && qqUin.value ? { uin: qqUin.value, qq: qqUin.value } : {}),
      }
    }
  }
  else {
    payload = {
      name: form.name,
      code,
      platform: form.platform,
      loginType: (form.platform === 'qq' && qqCode.value && qqUin.value) ? 'napcat_open_auth' : 'manual',
      ...(form.platform === 'qq' && qqUin.value ? { uin: qqUin.value, qq: qqUin.value } : {}),
    }
  }

  await addAccount(payload)
}

async function submitQQAccount() {
  form.platform = 'qq'
  if (!form.name.trim()) form.name = qqNickname.value || (qqUin.value ? `QQ账号${qqUin.value}` : '')
  await submitManual()
}

// 微信二维码图片
const wxQrImageSrc = computed(() => {
  if (!wxLoginStore.qrCode)
    return ''
  if (wxLoginStore.qrCode.startsWith('data:'))
    return wxLoginStore.qrCode
  if (wxLoginStore.qrCode.startsWith('http'))
    return wxLoginStore.qrCode
  return `data:image/png;base64,${wxLoginStore.qrCode}`
})

function close() {
  qqCodeRefreshPollVersion++
  qqCodeRefreshing.value = false
  stopWxCheck()
  void closeQQSession()
  wxLoginStore.resetState()
  emit('close')
}

watch(() => props.show, (newVal) => {
  if (newVal) {
    errorMessage.value = ''
    if (props.editData) {
      activeTab.value = 'manual'
      form.name = props.editData.name || ''
      form.code = props.editData.code || ''
      form.platform = props.editData.platform || 'qq'
      wxAccountName.value = props.editData.name || ''
      qqAccountName.value = props.editData.name || ''
      qqTargetUin.value = accountQQ(props.editData)
      qqUin.value = qqTargetUin.value
    }
    else {
      activeTab.value = 'manual'
      form.name = ''
      form.code = ''
      form.platform = 'qq'
      wxAccountName.value = ''
      qqAccountName.value = ''
      qqTargetUin.value = ''
      qqUin.value = ''
    }
    qqQrCode.value = ''
    qqCode.value = ''
    qqErrorMessage.value = ''
    qqCodeRefreshMessage.value = ''
    qqCodeRefreshSuccess.value = false
    if (props.editData?.id) void resumeExistingQQCodeRefresh()
  }
  else {
    qqCodeRefreshPollVersion++
    qqCodeRefreshing.value = false
    stopWxCheck()
    void closeQQSession()
    wxLoginStore.resetState()
  }
})

watch(activeTab, (tab) => {
  if (tab === 'wx') {
    loadWxQRCode()
  }
  else if (tab === 'qq') {
    stopWxCheck()
    wxLoginStore.resetState()
    if (!qqSessionId.value && !qqCode.value) void loadQQQRCode()
  }
  else {
    stopWxCheck()
    void closeQQSession()
    wxLoginStore.resetState()
  }
})
</script>

<template>
  <div v-if="show" class="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
    <div class="max-h-[90vh] max-w-md w-full overflow-hidden rounded-lg shadow-xl" :style="{ background: 'var(--theme-bg)' }">
      <!-- Header -->
      <div class="flex items-center justify-between border-b p-4" :style="{ borderColor: 'color-mix(in srgb, var(--theme-text) 10%, transparent)' }">
        <h3 class="text-lg font-semibold" :style="{ color: 'var(--theme-text)' }">
          {{ editData ? '编辑账号' : '添加账号' }}
        </h3>
        <BaseButton variant="ghost" class="!p-1" @click="close">
          <div class="i-carbon-close text-xl" :style="{ color: 'var(--theme-text)' }" />
        </BaseButton>
      </div>

      <div class="max-h-[calc(90vh-80px)] overflow-y-auto p-4">
        <!-- 错误信息 -->
        <div v-if="errorMessage" class="mb-4 rounded p-3 text-sm" :style="{ background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444' }">
          {{ errorMessage }}
        </div>

        <!-- Tabs -->
        <div class="mb-4 flex border-b" :style="{ borderColor: 'color-mix(in srgb, var(--theme-text) 10%, transparent)' }">
          <button
            class="flex-1 py-2 text-center text-sm font-medium transition-colors"
            :class="activeTab === 'manual' ? 'border-b-2' : 'opacity-60'"
            :style="{
              color: activeTab === 'manual' ? 'var(--theme-primary)' : 'var(--theme-text)',
              borderColor: 'var(--theme-primary)',
            }"
            @click="activeTab = 'manual'"
          >
            手动填码
          </button>
          <button
            class="flex-1 py-2 text-center text-sm font-medium transition-colors"
            :class="activeTab === 'qq' ? 'border-b-2' : 'opacity-60'"
            :style="{
              color: activeTab === 'qq' ? 'var(--theme-primary)' : 'var(--theme-text)',
              borderColor: 'var(--theme-primary)',
            }"
            @click="activeTab = 'qq'"
          >
            QQ 扫码
          </button>
          <button
            v-if="wxLoginStore.config.useNewApi"
            class="flex-1 py-2 text-center text-sm font-medium transition-colors"
            :class="activeTab === 'wx' ? 'border-b-2' : 'opacity-60'"
            :style="{
              color: activeTab === 'wx' ? 'var(--theme-primary)' : 'var(--theme-text)',
              borderColor: 'var(--theme-primary)',
            }"
            @click="activeTab = 'wx'"
          >
            YYB 扫码
          </button>
        </div>

        <!-- NapCat QQ 扫码 Tab -->
        <div v-if="activeTab === 'qq'" class="space-y-4">
          <BaseInput
            v-model="qqAccountName"
            label="账号备注（可选）"
            placeholder="留空使用 QQ 昵称"
          />

          <div class="flex flex-col items-center justify-center py-4 space-y-4">
            <div
              v-if="qqQrImageSrc"
              class="border rounded-lg p-2"
              :style="{ borderColor: 'color-mix(in srgb, var(--theme-text) 20%, transparent)', background: '#fff' }"
            >
              <img :src="qqQrImageSrc" class="h-56 w-56 object-contain" alt="QQ login QR code">
            </div>
            <div
              v-else
              class="h-56 w-56 flex items-center justify-center rounded-lg text-center px-4"
              :style="{ background: 'color-mix(in srgb, var(--theme-bg) 90%, var(--theme-text))' }"
            >
              <div v-if="qqLoading" i-svg-spinners-90-ring-with-bg class="text-3xl" :style="{ color: 'var(--theme-primary)' }" />
              <span v-else class="text-sm" :style="{ color: 'var(--theme-text)' }">点击下方按钮生成二维码</span>
            </div>

            <p class="text-center text-sm" :style="{ color: 'var(--theme-text)' }">
              {{ qqStatusMessage }}
            </p>
            <p v-if="qqErrorMessage" class="text-center text-sm text-red-600">
              {{ qqErrorMessage }}
            </p>

            <div class="flex flex-wrap items-center justify-center gap-2">
              <BaseButton variant="secondary" size="sm" :loading="qqLoading" @click="refreshQQQRCode">
                {{ qqSessionId ? '刷新二维码' : '生成二维码' }}
              </BaseButton>
            </div>
          </div>

          <div v-if="qqUin" class="space-y-3">
            <div class="rounded-lg p-3 text-sm" :style="{ background: 'color-mix(in srgb, var(--theme-primary) 10%, transparent)', color: 'var(--theme-text)' }">
              已识别 QQ：<strong>{{ qqUin }}</strong><span v-if="qqNickname">（{{ qqNickname }}）</span>
            </div>
            <BaseInput v-model="form.code" label="农场 Code" readonly />
            <div class="flex justify-end pt-2">
              <BaseButton variant="primary" :loading="loading" :disabled="!qqCode" @click="submitQQAccount">
                {{ editData ? '保存新 Code' : '添加 QQ 账号' }}
              </BaseButton>
            </div>
          </div>

          <div class="text-center text-xs opacity-60" :style="{ color: 'var(--theme-text)' }">
            使用手机 QQ 扫描 NapCat 二维码，登录成功后自动获取农场 Code
          </div>
        </div>

        <!-- YYB 扫码 Tab -->
        <div v-if="activeTab === 'wx'" class="space-y-4">
          <BaseInput
            v-model="wxAccountName"
            label="账号备注（可选）"
            placeholder="留空使用微信昵称"
          />

          <div class="flex flex-col items-center justify-center py-4 space-y-4">
            <div
              v-if="wxQrImageSrc"
              class="border rounded-lg p-2"
              :style="{ borderColor: 'color-mix(in srgb, var(--theme-text) 20%, transparent)', background: '#fff' }"
            >
              <img :src="wxQrImageSrc" class="h-48 w-48">
            </div>
            <div
              v-else
              class="h-48 w-48 flex items-center justify-center rounded-lg"
              :style="{ background: 'color-mix(in srgb, var(--theme-bg) 90%, var(--theme-text))' }"
            >
              <div v-if="wxLoginStore.isLoading" i-svg-spinners-90-ring-with-bg class="text-3xl" :style="{ color: 'var(--theme-primary)' }" />
              <span v-else class="text-sm" :style="{ color: 'var(--theme-text)' }">点击获取二维码</span>
            </div>

            <p class="text-center text-sm" :style="{ color: 'var(--theme-text)' }">
              {{ wxLoginStore.statusMessage }}
            </p>

            <p v-if="wxLoginStore.errorMessage" class="text-center text-sm text-red-600">
              {{ wxLoginStore.errorMessage }}
            </p>

            <BaseButton variant="secondary" size="sm" :loading="wxLoginStore.isLoading" @click="loadWxQRCode">
              刷新二维码
            </BaseButton>
          </div>

          <div class="text-center text-xs opacity-60" :style="{ color: 'var(--theme-text)' }">
            使用微信扫描 YYB 二维码，登录成功后将自动添加账号
          </div>
        </div>

        <!-- 手动填码 Tab -->
        <div v-if="activeTab === 'manual'" class="space-y-4">
          <BaseInput
            v-model="form.name"
            label="账号备注（可选）"
            placeholder="留空默认账号"
          />

          <BaseTextarea
            v-model="form.code"
            label="Code"
            placeholder="请输入登录 Code"
            :rows="3"
          />

          <div v-if="editData && form.platform === 'qq'" class="rounded-lg border p-3 space-y-2" :style="{ borderColor: 'color-mix(in srgb, var(--theme-text) 12%, transparent)' }">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-sm" :style="{ color: 'var(--theme-text)' }">
                <span v-if="accountQQ(editData)">当前绑定 QQ：<strong>{{ accountQQ(editData) }}</strong></span>
                <span v-else>当前账号尚未保存 QQ 号</span>
              </div>
              <BaseButton
                variant="secondary"
                size="sm"
                :loading="qqCodeRefreshing"
                :disabled="!accountQQ(editData) || loading || qqCodeRefreshing"
                @click="refreshExistingQQCode"
              >
                <i class="i-carbon-renew" />
                更新 QQ Code
              </BaseButton>
            </div>
            <p
              v-if="qqCodeRefreshMessage"
              class="text-xs"
              :class="qqCodeRefreshMessageClass"
            >
              {{ qqCodeRefreshMessage }}
            </p>
            <button
              v-if="!accountQQ(editData)"
              type="button"
              class="text-xs font-medium"
              :style="{ color: 'var(--theme-primary)' }"
              @click="activeTab = 'qq'"
            >
              使用 QQ 扫码重新绑定
            </button>
          </div>

          <div v-if="!editData" class="flex gap-4">
            <label class="flex cursor-pointer items-center gap-2">
              <input
                v-model="form.platform"
                type="radio"
                value="qq"
                class="h-4 w-4"
                :style="{ accentColor: 'var(--theme-primary)' }"
              >
              <span class="text-sm" :style="{ color: 'var(--theme-text)' }">QQ小程序</span>
            </label>
            <label class="flex cursor-pointer items-center gap-2">
              <input
                v-model="form.platform"
                type="radio"
                value="wx"
                class="h-4 w-4"
                :style="{ accentColor: 'var(--theme-primary)' }"
              >
              <span class="text-sm" :style="{ color: 'var(--theme-text)' }">微信小程序</span>
            </label>
          </div>

          <div class="flex justify-end gap-2 pt-4">
            <BaseButton variant="outline" @click="close">
              取消
            </BaseButton>
            <BaseButton variant="primary" :loading="loading" @click="submitManual">
              {{ editData ? '保存' : '添加' }}
            </BaseButton>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
