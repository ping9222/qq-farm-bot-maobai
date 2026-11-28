import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useUserStore } from './user'

export interface WxLoginConfig {
  enabled: boolean
  apiBase: string
  apiKey: string
  proxyApiUrl: string
  appId: string
  autoAddAccount: boolean
  userIsolation: boolean
  useNewApi: boolean
  apiBases: string[]
}

function normalizeConfig(raw: any): WxLoginConfig {
  const cfg = (raw && typeof raw === 'object') ? raw : {}
  return {
    enabled: cfg.enabled === undefined ? true : !!cfg.enabled,
    apiBase: String(cfg.apiBase || 'http://154.222.18.134:8061/api').trim(),
    apiKey: String(cfg.apiKey || '').trim(),
    proxyApiUrl: String(cfg.proxyApiUrl || 'http://154.222.18.134:8061/api').trim(),
    appId: String(cfg.appId || 'wx5306c5978fdb76e4').trim(),
    autoAddAccount: cfg.autoAddAccount === undefined ? true : !!cfg.autoAddAccount,
    userIsolation: cfg.userIsolation === undefined ? true : !!cfg.userIsolation,
    useNewApi: cfg.useNewApi === true,
    apiBases: Array.isArray(cfg.apiBases)
      ? cfg.apiBases.map((s: any) => String(s || '').trim()).filter(Boolean)
      : [],
  }
}

export const useWxLoginStore = defineStore('wx-login', () => {
  const userStore = useUserStore()
  const currentUserId = computed(() => userStore.username || 'default')

  const defaultConfig: WxLoginConfig = {
    enabled: true,
    apiBase: 'http://154.222.18.134:8061/api',
    apiKey: '',
    proxyApiUrl: 'http://154.222.18.134:8061/api',
    appId: 'wx5306c5978fdb76e4',
    autoAddAccount: true,
    userIsolation: true,
    useNewApi: false,
    apiBases: [],
  }

  const rawConfig = ref<WxLoginConfig>({ ...defaultConfig })

  async function loadConfigFromServer() {
    try {
      const response = await fetch('/api/user/wxlogin-config', {
        headers: { 'x-admin-token': localStorage.getItem('admin_token') || '' },
      })
      const result = await response.json()
      if (result.ok && result.config) {
        rawConfig.value = normalizeConfig({ ...defaultConfig, ...result.config })
      } else {
        rawConfig.value = normalizeConfig(defaultConfig)
      }
    } catch (e) {
      console.error('从服务器加载配置失败:', e)
      rawConfig.value = normalizeConfig(defaultConfig)
    }
  }

  async function loadConfig() { await loadConfigFromServer() }
  loadConfig()

  const config = computed<WxLoginConfig>(() => normalizeConfig({ ...defaultConfig, ...rawConfig.value }))

  const isLoading = ref(false)
  const qrCode = ref<string | null>(null)
  const uuid = ref('')
  const wxid = ref('')
  const status = ref<'idle' | 'qr_loading' | 'qr_ready' | 'scanning' | 'confirming' | 'success' | 'error'>('idle')
  const statusMessage = ref('')
  const errorMessage = ref('')
  const addingInProgress = ref(false)

  const qrEndpoint = 'LoginGetQRCar'

  function resetState() {
    qrCode.value = null
    uuid.value = ''
    wxid.value = ''
    status.value = 'idle'
    statusMessage.value = ''
    errorMessage.value = ''
  }

  // 代理模式：有 apiKey 时走本地代理转发
  const useProxyMode = computed(() => !!config.value.apiKey)

  const proxyApiUrl = computed(() => config.value.proxyApiUrl || 'http://154.222.18.134:8061/api')

  const availableApiBases = computed(() => {
    const bases = Array.isArray(config.value.apiBases) ? config.value.apiBases.filter(Boolean) : []
    const single = String(config.value.apiBase || '').trim()
    if (!bases.length && single) return [single]
    if (single && !bases.includes(single)) return [single, ...bases]
    return bases
  })

  const selectedApiBase = ref('')
  const currentWxApiBase = computed(() => {
    const list = availableApiBases.value
    if (!list.length) return ''
    if (selectedApiBase.value && list.includes(selectedApiBase.value)) return selectedApiBase.value
    return list[0]
  })

  async function getQRCode(apiBaseOverride?: string): Promise<boolean> {
    isLoading.value = true
    status.value = 'qr_loading'
    statusMessage.value = '正在获取二维码...'
    errorMessage.value = ''
    try {
      let data: any
      if (config.value.useNewApi) {
        // YYB Go 扫码：走本地 Node 代理，避免浏览器 CORS 限制
        const res = await fetch('/api/proxy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-token': localStorage.getItem('admin_token') || '',
            'x-proxy-api-url': '',
            'x-proxy-app-id': config.value.appId,
          },
          body: JSON.stringify({ action: 'getqr', DeviceID: '', DeviceName: '', Proxy: {} }),
        })
        const result = await res.json()
        const apiData = result.data || result.Data
        const ok = (result.code === 0 || result.Code === 1 || result.Success === true)
        data = ok && (apiData || result.Data)
          ? { Success: true, Data: { Uuid: (apiData || result.Data).Uuid || (apiData || result.Data).uuid || '', QrBase64: (apiData || result.Data).QrBase64 || (apiData || result.Data).qrBase64 || '' } }
          : { Success: false, Message: result.msg || result.Message || '获取二维码失败' }
      } else if (useProxyMode.value) {
        const res = await fetch('/api/proxy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-token': localStorage.getItem('admin_token') || '',
            'x-proxy-api-key': config.value.apiKey,
            'x-proxy-api-url': proxyApiUrl.value,
          },
          body: JSON.stringify({ action: 'getqr' }),
        })
        const result = await res.json()
        data = result.code === 0 && result.data
          ? { Success: true, Data: { Uuid: result.data.Uuid, QrBase64: result.data.QrBase64 } }
          : { Success: false, Message: result.msg || '获取二维码失败' }
      } else {
        const apiBase = apiBaseOverride || config.value.apiBase
        const res = await fetch(`${apiBase}/Login/${qrEndpoint}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
        })
        data = await res.json()
      }

      if (data.Success && data.Data) {
        uuid.value = data.Data.Uuid || data.Data.uuid || ''
        qrCode.value = data.Data.QrBase64 || data.Data.qrBase64 || ''
        if (qrCode.value && !qrCode.value.startsWith('data:')) {
          qrCode.value = `data:image/png;base64,${qrCode.value}`
        }
        status.value = 'qr_ready'
        statusMessage.value = '请使用微信扫码登录'
        selectedApiBase.value = apiBaseOverride || ''
        return true
      } else {
        status.value = 'error'
        errorMessage.value = data.Message || '获取二维码失败'
        return false
      }
    } catch (e: any) {
      status.value = 'error'
      errorMessage.value = `请求失败: ${e.message}`
      return false
    } finally {
      isLoading.value = false
    }
  }

  let checkLoginLock = false

  async function checkLogin(): Promise<{ success: boolean, wxid?: string, nickname?: string }> {
    if (!uuid.value) return { success: false }
    // 并发锁：已有成功/正在添加/正在检查，阻止重复
    if (checkLoginLock || status.value === 'success' || addingInProgress.value) return { success: false }
    checkLoginLock = true
    status.value = 'scanning'
    statusMessage.value = '正在检查登录状态...'
    try {
      let data: any
      if (config.value.useNewApi) {
        const res = await fetch('/api/proxy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-token': localStorage.getItem('admin_token') || '',
            'x-proxy-api-url': '',
            'x-proxy-app-id': config.value.appId,
          },
          body: JSON.stringify({ action: 'checkqr', uuid: uuid.value }),
        })
        const rawResult = await res.json()
        // 新版 API / 后端 proxy 统一处理
        const rawData = rawResult.data || rawResult.Data
        const rawCode = rawResult.code ?? rawResult.Code ?? (rawResult.Success === true ? 0 : -1)

        // 登录成功（有 acctSectResp 即视为成功，即使 userName 为空）
        const acct = rawData?.acctSectResp
        if (acct) {
            const wxidResult = acct.userName || acct.UserName || ''
            const nicknameResult = acct.nickName || acct.NickName || acct.nickname || '微信用户'
            wxid.value = wxidResult
            status.value = 'success'
            statusMessage.value = `登录成功！欢迎 ${nicknameResult}`
            return { success: true, wxid: wxidResult, nickname: nicknameResult }
        }

        // 已扫码等确认（Code=-2 或 Data.status=1）
        if (rawCode === -2 || (rawData?.status === 1)) {
            status.value = 'confirming'
            statusMessage.value = '已扫码，请在手机确认登录'
            return { success: false }
        }

        // YYB Go 已授权并保存账号（status=2，wxCode 实际为账号 openid）
        if (rawData?.wxCode) {
            wxid.value = rawData.wxCode
            status.value = 'success'
            statusMessage.value = '扫码成功，正在获取登录信息'
            return { success: true, wxid: rawData.wxCode }
        }

        // 二维码过期
        if (rawCode === -8 || rawCode === -6 || rawCode === -4) {
            status.value = 'error'
            errorMessage.value = rawResult.Message || rawResult.msg || '二维码已过期，请刷新'
            return { success: false }
        }
        
        // 等待扫码
        status.value = 'qr_ready'
        statusMessage.value = '等待扫码中'
        return { success: false }
      } else if (useProxyMode.value) {
        const res = await fetch('/api/proxy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-token': localStorage.getItem('admin_token') || '',
            'x-proxy-api-key': config.value.apiKey,
            'x-proxy-api-url': proxyApiUrl.value,
          },
          body: JSON.stringify({ action: 'checkqr', uuid: uuid.value }),
        })
        const result = await res.json()
        const wxidResult = result.data?.wxid || result.data?.Wxid || result.data?.userName || ''
        const nicknameResult = result.data?.nickname || result.data?.Nickname || result.data?.nickName || '微信用户'
        data = result.code === 0 && wxidResult
          ? { Success: true, Data: { acctSectResp: { userName: wxidResult, nickName: nicknameResult } } }
          : (result.code === -1 || result.code === -2 || (result.code === 0 && !wxidResult)
            ? { Success: true, Data: { status: result.code === -2 ? 1 : 0 } }
            : { Success: false, Message: result.msg || '登录检查失败' })
      } else {
        const apiBase = selectedApiBase.value || config.value.apiBase
        const res = await fetch(`${apiBase}/Login/LoginCheckQR?uuid=${encodeURIComponent(uuid.value)}`, {
          method: 'POST',
        })
        data = await res.json()
      }

      const acctResp = data?.Data?.acctSectResp || data?.Data?.AcctSectResp
      const userName = acctResp?.userName || acctResp?.UserName
      const nickName = acctResp?.nickName || acctResp?.NickName || '微信用户'
      const qrStatus = data?.Data?.status

      if (data.Success && userName) {
        wxid.value = userName
        status.value = 'success'
        statusMessage.value = `登录成功！欢迎 ${nickName}`
        return { success: true, wxid: userName, nickname: nickName }
      } else if (data.Success && (qrStatus === 1 || qrStatus === 0)) {
        status.value = qrStatus === 1 ? 'confirming' : 'qr_ready'
        statusMessage.value = qrStatus === 1 ? '已扫码，请在手机确认登录' : '等待扫码中'
        return { success: false }
      } else {
        status.value = 'error'
        errorMessage.value = data.Message || '登录检查失败'
        return { success: false }
      }
    } catch (e: any) {
      status.value = 'error'
      errorMessage.value = `请求失败: ${e.message}`
      return { success: false }
    } finally {
      checkLoginLock = false
    }
  }

  async function getFarmCode(wxidParam?: string): Promise<{ success: boolean, code?: string }> {
    const targetWxid = wxidParam || wxid.value
    if (!targetWxid) return { success: false }
    isLoading.value = true
    statusMessage.value = '正在获取QQ农场Code...'
    try {
      let data: any
      if (config.value.useNewApi) {
        // YYB Go 已在 confirm 阶段保存账号，这里直接用 openid 取 code。
        const codeRes = await fetch('/api/proxy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-token': localStorage.getItem('admin_token') || '',
            'x-proxy-api-url': '',
            'x-proxy-app-id': config.value.appId,
          },
          body: JSON.stringify({ action: 'jslogin', appid: config.value.appId, wxCode: targetWxid, state: uuid.value }),
        })
        const codeResult = await codeRes.json()
        const codeData = codeResult.data || codeResult.Data
        // 如果返回了account_name，说明exchange成功，用account_name取码
        if (codeData?.account_name) {
          const codeRes2 = await fetch('/api/proxy', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-admin-token': localStorage.getItem('admin_token') || '',
              'x-proxy-api-url': '',
              'x-proxy-app-id': config.value.appId,
            },
            body: JSON.stringify({ action: 'jslogin', appid: config.value.appId, accountName: codeData.account_name }),
          })
          const codeResult2 = await codeRes2.json()
          const codeData2 = codeResult2.data || codeResult2.Data
          if (codeData2?.code) {
            return { success: true, code: codeData2.code }
          }
        } else if (codeData?.code) {
          return { success: true, code: codeData.code }
        }
        errorMessage.value = codeResult.Message || '获取Code失败'
        return { success: false }
      } else if (useProxyMode.value) {
        const res = await fetch('/api/proxy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-token': localStorage.getItem('admin_token') || '',
            'x-proxy-api-key': config.value.apiKey,
            'x-proxy-api-url': proxyApiUrl.value,
          },
          body: JSON.stringify({ action: 'jslogin', wxid: targetWxid }),
        })
        const result = await res.json()
        data = result.code === 0 && result.data
          ? { Success: true, Data: { code: result.data.code } }
          : { Success: false, Message: result.msg || '获取Code失败' }
      } else {
        const apiBase = selectedApiBase.value || config.value.apiBase
        const res = await fetch(`${apiBase}/Wxapp/JSLogin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ Wxid: wxid.value, Appid: config.value.appId }),
        })
        data = await res.json()
      }

      if ((data.Success || data.Code === 0) && data.Data && data.Data.code) {
        return { success: true, code: data.Data.code }
      } else {
        const errMsg = data.Data?.jsapiBaseresponse?.errmsg || data.Message || '获取Code失败'
        errorMessage.value = errMsg
        return { success: false }
      }
    } catch (e: any) {
      errorMessage.value = `请求失败: ${e.message}`
      return { success: false }
    } finally {
      isLoading.value = false
    }
  }

  return {
    config, isLoading, qrCode, uuid, wxid, status, statusMessage, errorMessage, addingInProgress,
    qrEndpoint, currentUserId, useProxyMode, availableApiBases, selectedApiBase, currentWxApiBase,
    resetState, getQRCode, checkLogin, getFarmCode, loadConfigFromServer,
  }
})
