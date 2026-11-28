<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api from '@/api'
import { useUserStore } from '@/stores/user'

const APP_VERSION = __APP_VERSION__
const userStore = useUserStore()

const isLogin = ref(true)
const username = ref('')
const password = ref('')
const cardCode = ref('')
const passwordVisible = ref(false)
const error = ref('')
const success = ref('')
const loading = ref(false)
const gameVersion = ref('')

const showForgotModal = ref(false)
const showResetModal = ref(false)
const resetUsername = ref('')
const resetCardCode = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const resetError = ref('')
const resetLoading = ref(false)

const showRenewModal = ref(false)
const renewUsername = ref('')
const renewCardCode = ref('')
const renewError = ref('')
const renewSuccess = ref('')
const renewLoading = ref(false)
const showChangelog = ref(false)

const unameValid = computed(() => {
  const value = username.value
  if (!value) return { ok: true, msg: '' }
  if (value.length < 3) return { ok: false, msg: '用户名至少3位' }
  if (value.length > 32) return { ok: false, msg: '用户名最多32位' }
  if (!/^\w+$/.test(value)) return { ok: false, msg: '只能包含字母、数字、下划线' }
  return { ok: true, msg: '' }
})

const passwordStrength = computed(() => {
  const value = password.value
  if (!value) return { score: 0, label: '', color: '#ef5350' }
  let categories = 0
  if (/[a-z]/.test(value)) categories++
  if (/[A-Z]/.test(value)) categories++
  if (/\d/.test(value)) categories++
  if (/[^a-zA-Z0-9]/.test(value)) categories++
  let score = Math.min(7, categories + (value.length >= 6 ? 1 : 0) + (value.length >= 10 ? 2 : 0))
  if (['password', '123456', 'qwerty', 'abc123', '111111'].some(item => value.toLowerCase().includes(item)))
    score = Math.max(0, score - 2)
  if (score <= 2) return { score, label: '弱', color: '#ef5350' }
  if (score <= 4) return { score, label: '中', color: '#ffa726' }
  if (score <= 6) return { score, label: '强', color: '#66bb6a' }
  return { score, label: '非常强', color: '#43a047' }
})

function clearMessages() {
  error.value = ''
  success.value = ''
}

function switchMode(login: boolean) {
  isLogin.value = login
  password.value = ''
  cardCode.value = ''
  passwordVisible.value = false
  clearMessages()
}

function validate() {
  if (!username.value) { error.value = '请输入用户名'; return false }
  if (!unameValid.value.ok) { error.value = unameValid.value.msg; return false }
  if (!password.value) { error.value = '请输入密码'; return false }
  if (!isLogin.value) {
    if (password.value.length < 6) { error.value = '密码长度至少6位'; return false }
    if (!cardCode.value) { error.value = '请输入卡密'; return false }
  }
  return true
}

async function submit() {
  if (!validate()) return
  loading.value = true
  clearMessages()
  try {
    if (isLogin.value) {
      const result = await userStore.login(username.value, password.value)
      if (result.ok) {
        success.value = '登录成功'
        setTimeout(() => { window.location.href = '/' }, 500)
      }
      else {
        error.value = result.error || '登录失败'
      }
    }
    else {
      const result = await userStore.register(username.value, password.value, cardCode.value)
      if (result.ok) {
        switchMode(true)
        success.value = '注册成功，请登录'
      }
      else {
        error.value = result.error || '注册失败'
      }
    }
  }
  catch (e: any) {
    error.value = e?.response?.data?.error || e?.message || '操作失败'
  }
  finally {
    loading.value = false
  }
}

function openForgot() {
  resetUsername.value = username.value
  resetCardCode.value = ''
  resetError.value = ''
  showForgotModal.value = true
}

async function verifyReset() {
  if (!resetUsername.value || !resetCardCode.value) {
    resetError.value = '请输入用户名和注册时使用的卡密'
    return
  }
  resetLoading.value = true
  resetError.value = ''
  try {
    const { data } = await api.post('/api/public/reset-password/verify', {
      username: resetUsername.value,
      cardCode: resetCardCode.value,
    })
    if (!data.ok) {
      resetError.value = data.error || '验证失败'
      return
    }
    showForgotModal.value = false
    newPassword.value = ''
    confirmPassword.value = ''
    showResetModal.value = true
  }
  catch (e: any) {
    resetError.value = e?.response?.data?.error || e?.message || '验证失败'
  }
  finally {
    resetLoading.value = false
  }
}

async function confirmReset() {
  if (newPassword.value.length < 6) { resetError.value = '密码长度至少6位'; return }
  if (newPassword.value !== confirmPassword.value) { resetError.value = '两次输入的密码不一致'; return }
  resetLoading.value = true
  resetError.value = ''
  try {
    const { data } = await api.post('/api/public/reset-password/confirm', {
      username: resetUsername.value,
      cardCode: resetCardCode.value,
      newPassword: newPassword.value,
    })
    if (!data.ok) {
      resetError.value = data.error || '重置失败'
      return
    }
    showResetModal.value = false
    password.value = ''
    success.value = '密码重置成功，请重新登录'
  }
  catch (e: any) {
    resetError.value = e?.response?.data?.error || e?.message || '重置失败'
  }
  finally {
    resetLoading.value = false
  }
}

function openRenew() {
  renewUsername.value = username.value
  renewCardCode.value = ''
  renewError.value = ''
  renewSuccess.value = ''
  showRenewModal.value = true
}

async function submitRenew() {
  if (!renewUsername.value || !renewCardCode.value) {
    renewError.value = '请输入用户名和卡密'
    return
  }
  renewLoading.value = true
  renewError.value = ''
  renewSuccess.value = ''
  try {
    const { data } = await api.post('/api/public/renew', {
      username: renewUsername.value,
      cardCode: renewCardCode.value,
    })
    if (data.ok) renewSuccess.value = '续费成功'
    else renewError.value = data.error || '续费失败'
  }
  catch (e: any) {
    renewError.value = e?.response?.data?.error || e?.message || '续费失败'
  }
  finally {
    renewLoading.value = false
  }
}

onMounted(async () => {
  try {
    const { data } = await api.get('/api/game-version')
    if (data.ok) gameVersion.value = data.clientVersion || ''
  }
  catch {}
})
</script>

<template>
  <div class="login-page">
    <main class="login-card">
      <aside class="brand-panel">
        <div class="brand-inner">
          <div class="brand-logo" aria-hidden="true">
            <svg viewBox="0 0 80 80" fill="none" width="64" height="64">
              <circle cx="40" cy="40" r="36" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.25)" />
              <path d="M22 43 40 27 58 43" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              <rect x="26" y="43" width="28" height="14" rx="1.5" stroke="#fff" stroke-width="2" />
              <rect x="37" y="49" width="6" height="8" rx="1" stroke="#fff" stroke-width="1.5" />
              <path d="M17 57Q19 49 21 51M19 53Q17 51 15 53M63 57Q61 49 59 51M61 53Q63 51 65 53" stroke="#fff" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          </div>
          <h1 class="brand-title">猫白QQ农场</h1>
          <p class="brand-sub">{{ isLogin ? '欢迎回来，继续打理你的农场' : '创建账号，开启自动化种植之旅' }}</p>
          <ul class="brand-features">
            <li><span />自动种植 / 收获 / 除虫除草</li>
            <li><span />多账号统一管理，实时状态监控</li>
            <li><span />安全稳定，卡密激活即用</li>
          </ul>
          <footer class="brand-footer">
            <span>v{{ APP_VERSION }}</span>
            <small v-if="gameVersion">游戏 {{ gameVersion }}</small>
          </footer>
        </div>
      </aside>

      <section class="form-panel">
        <div class="login-inner">
          <div class="mobile-brand">
            <div class="mobile-brand-logo" aria-hidden="true">
              <svg viewBox="0 0 80 80" fill="none" width="36" height="36">
                <circle cx="40" cy="40" r="36" fill="#f5f5f7" stroke="#e0e0e0" />
                <path d="M22 43 40 27 58 43" stroke="#06c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                <rect x="26" y="43" width="28" height="14" rx="1.5" stroke="#06c" stroke-width="2" />
                <rect x="37" y="49" width="6" height="8" rx="1" stroke="#06c" stroke-width="1.5" />
                <path d="M17 57Q19 49 21 51M19 53Q17 51 15 53M63 57Q61 49 59 51M61 53Q63 51 65 53" stroke="#06c" stroke-width="1.5" stroke-linecap="round" />
              </svg>
            </div>
            <div>
              <h1>猫白QQ农场</h1>
              <p>{{ isLogin ? '欢迎回来' : '创建账号' }}</p>
            </div>
          </div>

          <header class="login-head">
            <h2>{{ isLogin ? '账号登录' : '注册账号' }}</h2>
            <p>{{ isLogin ? '请输入账号信息' : '请填写以下信息创建账号' }}</p>
          </header>

          <form class="login-form" @submit.prevent="submit">
            <label class="login-field">
              <span class="field-label">用户名</span>
              <input v-model="username" autocomplete="username" placeholder="输入用户名" @input="clearMessages">
              <small v-if="username && !unameValid.ok" class="field-error">{{ unameValid.msg }}</small>
            </label>

            <label class="login-field">
              <span class="field-label">密码</span>
              <span class="password-wrap">
                <input
                  v-model="password"
                  :type="passwordVisible ? 'text' : 'password'"
                  :autocomplete="isLogin ? 'current-password' : 'new-password'"
                  placeholder="输入密码"
                  @input="clearMessages"
                >
                <button type="button" :title="passwordVisible ? '隐藏密码' : '显示密码'" @click="passwordVisible = !passwordVisible">
                  <i :class="passwordVisible ? 'i-carbon-view-off-filled' : 'i-carbon-view-filled'" />
                </button>
              </span>
              <span v-if="!isLogin && password" class="password-strength">
                <span class="strength-track">
                  <i :style="{ width: String(Math.min(passwordStrength.score * 14.28, 100)) + '%', background: passwordStrength.color }" />
                </span>
                <small :style="{ color: passwordStrength.color }">{{ passwordStrength.label }}</small>
              </span>
            </label>

            <label v-if="!isLogin" class="login-field">
              <span class="field-label">卡密</span>
              <input v-model="cardCode" autocomplete="off" placeholder="输入卡密" @input="clearMessages">
            </label>

            <div v-if="error" class="login-alert error">{{ error }}</div>
            <div v-if="success" class="login-alert success">{{ success }}</div>

            <button class="submit-button" type="submit" :disabled="loading">
              <span v-if="loading" class="spinner" />
              <span v-else>{{ isLogin ? '登录' : '注册' }}</span>
            </button>
          </form>

          <nav class="login-nav" aria-label="账号操作">
            <button type="button" @click="switchMode(!isLogin)">{{ isLogin ? '注册新账号' : '返回登录' }}</button>
            <i />
            <template v-if="isLogin">
              <button type="button" @click="openForgot">忘记密码</button>
              <i />
            </template>
            <button type="button" @click="openRenew">账号续费</button>
          </nav>

          <footer class="login-footer">
            <span>v{{ APP_VERSION }}</span>
            <button type="button" @click="showChangelog = true">更新日志</button>
            <small v-if="gameVersion">游戏 {{ gameVersion }}</small>
          </footer>
        </div>
      </section>
    </main>

    <div v-if="showForgotModal" class="modal-overlay" @click.self="showForgotModal = false">
      <section class="login-modal">
        <h2>找回密码</h2>
        <p>请输入账号和注册时使用的卡密</p>
        <label><span>用户名</span><input v-model="resetUsername" placeholder="输入用户名"></label>
        <label><span>卡密</span><input v-model="resetCardCode" placeholder="输入注册时使用的卡密"></label>
        <div v-if="resetError" class="login-alert error">{{ resetError }}</div>
        <div class="modal-actions">
          <button type="button" class="outline" @click="showForgotModal = false">取消</button>
          <button type="button" :disabled="resetLoading" @click="verifyReset">{{ resetLoading ? '验证中...' : '验证' }}</button>
        </div>
      </section>
    </div>

    <div v-if="showResetModal" class="modal-overlay" @click.self="showResetModal = false">
      <section class="login-modal">
        <h2>设置新密码</h2>
        <p>验证通过，请设置新密码</p>
        <label><span>新密码</span><input v-model="newPassword" type="password" placeholder="输入新密码"></label>
        <label><span>确认密码</span><input v-model="confirmPassword" type="password" placeholder="再次输入新密码"></label>
        <div v-if="resetError" class="login-alert error">{{ resetError }}</div>
        <div class="modal-actions">
          <button type="button" class="outline" @click="showResetModal = false">取消</button>
          <button type="button" :disabled="resetLoading" @click="confirmReset">{{ resetLoading ? '重置中...' : '确认重置' }}</button>
        </div>
      </section>
    </div>

    <div v-if="showRenewModal" class="modal-overlay" @click.self="showRenewModal = false">
      <section class="login-modal">
        <h2>账号续费</h2>
        <p>输入用户名和卡密，延长账号有效期</p>
        <label><span>用户名</span><input v-model="renewUsername" placeholder="输入用户名"></label>
        <label><span>卡密</span><input v-model="renewCardCode" placeholder="输入卡密" @keyup.enter="submitRenew"></label>
        <div v-if="renewError" class="login-alert error">{{ renewError }}</div>
        <div v-if="renewSuccess" class="login-alert success">{{ renewSuccess }}</div>
        <div class="modal-actions">
          <button type="button" class="outline" @click="showRenewModal = false">取消</button>
          <button type="button" :disabled="renewLoading" @click="submitRenew">{{ renewLoading ? '续费中...' : '确认续费' }}</button>
        </div>
      </section>
    </div>

    <div v-if="showChangelog" class="modal-overlay" @click.self="showChangelog = false">
      <section class="login-modal changelog-modal">
        <h2>更新日志</h2>
        <pre>猫白专用 v{{ APP_VERSION }}

- SQLite 事务存储、账号状态版本与旧数据自动迁移
- 好友、日志、统计和装扮状态稳定性升级
- 页面刷新、土地倒计时与 Docker 健康检查优化</pre>
        <button type="button" class="outline close-button" @click="showChangelog = false">关闭</button>
      </section>
    </div>
  </div>
</template>

<style scoped>
.login-page,
.login-page * { box-sizing: border-box; }

.login-page {
  display: flex;
  width: 100%;
  min-height: 100dvh;
  align-items: center;
  justify-content: center;
  overflow-y: auto;
  padding: max(24px, env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left));
  color: #1d1d1f;
  background: #f5f5f7;
  font-family: "SF Pro Text", "SF Pro Display", "Microsoft YaHei", system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
}

.login-card {
  display: grid;
  width: 100%;
  max-width: 960px;
  overflow: hidden;
  grid-template-columns: 1fr 1fr;
  border-radius: 22px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, .04), 0 20px 50px rgba(0, 0, 0, .08);
}

.brand-panel {
  position: relative;
  overflow: hidden;
  color: #fff;
  background: linear-gradient(135deg, #0a84ff 0%, #06c 50%, #004999 100%);
}

.brand-panel::before,
.brand-panel::after {
  position: absolute;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 255, 255, .12), transparent 70%);
  content: "";
  pointer-events: none;
}

.brand-panel::before { top: -120px; right: -120px; width: 320px; height: 320px; }
.brand-panel::after { bottom: -100px; left: -100px; width: 260px; height: 260px; opacity: .55; }

.brand-inner {
  position: relative;
  z-index: 1;
  display: flex;
  height: 100%;
  min-height: 584px;
  flex-direction: column;
  padding: 56px 44px 40px;
}

.brand-logo {
  display: inline-flex;
  width: 80px;
  height: 80px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  margin-bottom: 28px;
  border-radius: 20px;
  background: rgba(255, 255, 255, .12);
  backdrop-filter: blur(8px);
}

.brand-title { margin: 0 0 10px; color: #fff; font-size: 32px; font-weight: 700; line-height: 1.15; letter-spacing: 0; }
.brand-sub { max-width: 320px; margin: 0 0 36px; color: rgba(255, 255, 255, .82); font-size: 16px; line-height: 1.5; letter-spacing: 0; }
.brand-features { display: flex; flex-direction: column; gap: 14px; margin: 0 0 auto; padding: 0; list-style: none; }
.brand-features li { display: flex; align-items: center; gap: 12px; color: rgba(255, 255, 255, .92); font-size: 14px; line-height: 1.5; }
.brand-features li span { width: 6px; height: 6px; flex-shrink: 0; border-radius: 50%; background: #fff; box-shadow: 0 0 0 4px rgba(255, 255, 255, .18); }
.brand-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: 40px; padding-top: 20px; border-top: 1px solid rgba(255, 255, 255, .15); }
.brand-footer span { color: rgba(255, 255, 255, .7); font-size: 12px; }
.brand-footer small { color: rgba(255, 255, 255, .55); font-size: 11px; }

.form-panel { display: flex; align-items: center; justify-content: center; background: #fff; }
.login-inner { width: 100%; padding: 56px 48px 44px; }
.mobile-brand { display: none; }
.login-head { margin-bottom: 32px; text-align: center; }
.login-head h2 { margin: 0 0 6px; color: #1d1d1f; font-size: 26px; font-weight: 600; line-height: 1.14; letter-spacing: 0; }
.login-head p { margin: 0; color: #7a7a7a; font-size: 15px; line-height: 1.47; letter-spacing: 0; }
.login-form { display: flex; flex-direction: column; gap: 18px; }
.login-field { display: flex; flex-direction: column; gap: 6px; }
.field-label,
.login-modal label > span { color: #1d1d1f; font-size: 14px; font-weight: 600; line-height: 1.29; }

.login-field > input,
.password-wrap,
.login-modal input {
  width: 100%;
  height: 44px;
  border: 1px solid #e0e0e0;
  border-radius: 9999px;
  background: #fff;
  transition: border-color .2s, box-shadow .2s;
}

.login-field > input,
.password-wrap input,
.login-modal input {
  padding: 0 16px;
  color: #1d1d1f;
  outline: 0;
  background: transparent;
  font: inherit;
  font-size: 16px;
  letter-spacing: 0;
}

.login-field > input { border: 1px solid #e0e0e0; }
.password-wrap input,
.login-modal input { border: 0; }
.login-field > input:focus,
.password-wrap:focus-within,
.login-modal input:focus { border-color: #06c; box-shadow: 0 0 0 3px rgba(0, 102, 204, .12); }
.login-field input::placeholder,
.login-modal input::placeholder { color: #c8c8c8; }
.password-wrap { display: flex; align-items: center; overflow: hidden; }
.password-wrap input { min-width: 0; height: 42px; flex: 1; }
.password-wrap button { display: grid; width: 44px; height: 42px; flex: 0 0 44px; place-items: center; color: #9a9a9a; border: 0; background: transparent; cursor: pointer; }
.password-wrap button:hover { color: #06c; }
.password-wrap i { display: block; width: 16px; height: 16px; }
.field-error { padding-left: 16px; color: #ef5350; font-size: 12px; }
.password-strength { display: flex; align-items: center; gap: 10px; margin-top: 2px; }
.strength-track { height: 3px; flex: 1; overflow: hidden; border-radius: 2px; background: #f0f0f0; }
.strength-track i { display: block; height: 100%; border-radius: 2px; transition: width .4s, background .4s; }
.password-strength small { min-width: 36px; color: #7a7a7a; font-size: 12px; font-weight: 600; text-align: right; }

.login-alert { padding: 12px 16px; border-radius: 11px; font-size: 14px; line-height: 1.43; }
.login-alert.error { color: #c62828; background: #fff5f5; }
.login-alert.success { color: #2e7d32; background: #f0faf0; }
.submit-button,
.modal-actions button,
.close-button {
  display: inline-flex;
  height: 44px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 22px;
  color: #fff;
  border: 0;
  border-radius: 9999px;
  background: #06c;
  font: inherit;
  font-size: 17px;
  cursor: pointer;
  transition: background .2s, transform .15s;
}
.submit-button:hover:not(:disabled),
.modal-actions button:hover:not(:disabled) { background: #0071e3; }
.submit-button:active:not(:disabled),
.modal-actions button:active:not(:disabled) { transform: scale(.98); }
.submit-button:disabled,
.modal-actions button:disabled { cursor: not-allowed; opacity: .5; }
.spinner { width: 18px; height: 18px; border: 2px solid rgba(255, 255, 255, .3); border-top-color: #fff; border-radius: 50%; animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

.login-nav { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 12px; margin-top: 22px; }
.login-nav button,
.login-footer button { min-height: 44px; padding: 10px 8px; color: #06c; border: 0; background: transparent; font: inherit; font-size: 14px; cursor: pointer; }
.login-nav button:hover,
.login-footer button:hover { color: #0071e3; }
.login-nav i { width: 3px; height: 3px; flex-shrink: 0; border-radius: 50%; background: #e0e0e0; }
.login-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; margin-top: 28px; padding-top: 20px; border-top: 1px solid #f0f0f0; }
.login-footer span { color: #7a7a7a; font-size: 12px; }
.login-footer button { min-height: 36px; padding: 8px 6px; font-size: 12px; }
.login-footer small { width: 100%; margin-top: 4px; color: #ccc; font-size: 10px; text-align: center; }

.modal-overlay { position: fixed; z-index: 1000; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(0, 0, 0, .4); }
.login-modal { width: 100%; max-width: 380px; padding: 36px 32px 32px; border-radius: 18px; background: #fff; box-shadow: 0 20px 60px rgba(0, 0, 0, .16); }
.login-modal h2 { margin: 0 0 8px; color: #1d1d1f; font-size: 21px; font-weight: 600; text-align: center; }
.login-modal > p { margin: 0 0 20px; color: #7a7a7a; font-size: 14px; line-height: 1.43; text-align: center; }
.login-modal label { display: flex; flex-direction: column; gap: 6px; margin-bottom: 16px; }
.login-modal input { height: 44px; border: 1px solid #e0e0e0; }
.login-modal .login-alert { margin-bottom: 14px; }
.modal-actions { display: flex; gap: 12px; margin-top: 4px; }
.modal-actions button { flex: 1; }
.modal-actions .outline,
.close-button.outline { color: #06c; border: 1px solid #e0e0e0; background: #fff; }
.modal-actions .outline:hover,
.close-button.outline:hover { background: #f5f5f7; }
.changelog-modal { display: flex; max-width: 560px; max-height: 80vh; flex-direction: column; }
.changelog-modal pre { flex: 1; max-height: 50vh; margin: 0 0 16px; padding: 16px; overflow-y: auto; color: #1d1d1f; border-radius: 11px; background: #f5f5f7; font: 13px/1.6 "SF Mono", Monaco, Consolas, monospace; white-space: pre-wrap; }
.close-button { width: 100%; }

@media (max-width: 960px) {
  .login-page { align-items: stretch; padding: max(20px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) max(20px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left)); }
  .login-card { max-width: 440px; align-self: center; grid-template-columns: 1fr; }
  .brand-panel { display: none; }
  .mobile-brand { display: flex; align-items: center; gap: 12px; margin-bottom: 24px; }
  .mobile-brand-logo { display: inline-flex; width: 56px; height: 56px; flex-shrink: 0; align-items: center; justify-content: center; border-radius: 14px; background: #f5f5f7; }
  .mobile-brand h1 { margin: 0; color: #1d1d1f; font-size: 18px; font-weight: 600; line-height: 1.2; }
  .mobile-brand p { margin: 2px 0 0; color: #7a7a7a; font-size: 13px; }
  .login-inner { padding: 40px 32px 32px; }
}

@media (max-width: 480px) {
  .login-page { align-items: stretch; padding: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left)); }
  .login-card { max-width: 100%; align-self: stretch; margin: auto 0; border-radius: 18px; }
  .login-inner { padding: 28px 20px 24px; }
  .mobile-brand { margin-bottom: 22px; }
  .mobile-brand-logo { width: 48px; height: 48px; border-radius: 12px; }
  .mobile-brand-logo svg { width: 30px; height: 30px; }
  .mobile-brand h1 { font-size: 17px; }
  .mobile-brand p { font-size: 12px; }
  .login-head { margin-bottom: 22px; }
  .login-head h2 { font-size: 20px; }
  .login-head p { font-size: 13px; }
  .login-form { gap: 14px; }
  .field-label { font-size: 13px; }
  .login-field > input,
  .password-wrap,
  .submit-button { height: 48px; }
  .password-wrap input,
  .password-wrap button { height: 46px; }
  .login-nav { gap: 4px; margin-top: 18px; }
  .login-nav button { padding: 8px 6px; font-size: 13px; }
  .login-footer { gap: 4px; margin-top: 20px; padding-top: 16px; }
  .modal-overlay { align-items: flex-end; padding: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left)); }
  .login-modal { max-width: 100%; max-height: 90dvh; overflow-y: auto; padding: 24px 20px 20px; border-radius: 16px 16px 0 0; }
}

@media (max-width: 360px) {
  .login-inner { padding: 24px 16px 20px; }
  .mobile-brand { gap: 10px; }
  .mobile-brand-logo { width: 44px; height: 44px; }
  .login-form { gap: 12px; }
  .login-nav button { font-size: 12px; }
}

@media (max-width: 960px) and (max-height: 600px) {
  .login-page { align-items: flex-start; }
  .login-card { align-self: stretch; margin: 0 auto; }
}
</style>
