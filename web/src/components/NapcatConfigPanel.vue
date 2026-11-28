<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const message = ref('')
const messageType = ref<'success' | 'error' | ''>('')
const status = ref<any>(null)
const config = ref({
  enabled: true,
  apiBase: 'http://napcat-gateway:6100/api',
  token: '',
  appId: '1112386029',
})
const nodes = computed<any[]>(() => Array.isArray(status.value?.nodes) ? status.value.nodes : [])

async function loadConfig() {
  if (loading.value) return
  loading.value = true
  message.value = ''
  try {
    const response = await api.get('/api/admin/napcat-config')
    if (response.data?.ok && response.data.data) {
      config.value = {
        enabled: response.data.data.enabled !== false,
        apiBase: String(response.data.data.apiBase || 'http://napcat-gateway:6100/api'),
        token: String(response.data.data.token || ''),
        appId: String(response.data.data.appId || '1112386029'),
      }
      if (config.value.enabled && config.value.token) void testConnection()
    }
  }
  catch (error: any) {
    messageType.value = 'error'
    message.value = error?.response?.data?.error || error?.message || '读取 QQ 扫码配置失败'
  }
  finally {
    loading.value = false
  }
}

async function testConnection() {
  if (testing.value) return false
  testing.value = true
  message.value = '正在测试 NapCat 网关连接…'
  messageType.value = ''
  try {
    const response = await api.post('/api/admin/napcat-config/test', config.value)
    status.value = response.data?.data || null
    messageType.value = 'success'
    message.value = status.value?.message || 'NapCat 网关连接正常'
    return true
  }
  catch (error: any) {
    status.value = null
    messageType.value = 'error'
    message.value = error?.response?.data?.error || error?.message || 'NapCat 网关连接失败'
    return false
  }
  finally {
    testing.value = false
  }
}

async function saveConfig() {
  if (saving.value) return
  saving.value = true
  message.value = '正在保存并应用…'
  messageType.value = ''
  try {
    const response = await api.post('/api/admin/napcat-config', config.value)
    if (response.data?.data) config.value = { ...config.value, ...response.data.data }
    messageType.value = 'success'
    message.value = config.value.enabled ? '配置已保存，QQ 扫码服务连接正常' : '配置已保存，QQ 扫码服务已关闭'
  }
  catch (error: any) {
    messageType.value = 'error'
    message.value = error?.response?.data?.error || error?.message || '保存 QQ 扫码配置失败'
  }
  finally {
    saving.value = false
  }
}

onMounted(() => { void loadConfig() })
</script>

<template>
  <div class="napcat-config-panel">
    <div class="napcat-config-header">
      <div>
        <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">QQ 扫码服务</h3>
        <p>连接 NapCat 网关后，添加 QQ 账号时即可直接拉取二维码并获取农场 Code。</p>
      </div>
      <BaseSwitch v-model="config.enabled" label="启用 QQ 扫码" :disabled="loading || saving" />
    </div>

    <div v-if="status" class="napcat-overview">
      <div class="napcat-summary-item">
        <span>服务状态</span>
        <strong :class="status.healthy ? 'is-healthy' : 'is-unhealthy'">{{ status.message || (status.healthy ? '扫码服务正常' : '扫码服务不可用') }}</strong>
      </div>
      <div class="napcat-summary-item"><span>正在使用</span><strong>{{ Number(status.active || 0) }}</strong></div>
      <div class="napcat-summary-item"><span>总容量</span><strong>{{ Number(status.capacity || 0) }}</strong></div>
      <div class="napcat-summary-item"><span>剩余容量</span><strong>{{ Number(status.availableSlots || 0) }}</strong></div>
    </div>

    <div v-if="nodes.length" class="napcat-node-list" aria-label="NapCat 实例状态">
      <div v-for="(node, index) in nodes" :key="node.id || index" class="napcat-node-row">
        <span class="napcat-node-name"><span class="napcat-node-dot" :class="{ online: node.healthy === true && !node.draining }" />NapCat 实例 {{ index + 1 }}</span>
        <strong>{{ Number(node.activeSessions || 0) }} / {{ Number(node.maxSessions || 0) }}</strong>
      </div>
    </div>

    <div class="napcat-config-fields">
      <BaseInput v-model="config.apiBase" label="网关 API 地址" placeholder="http://napcat-gateway:6100/api" :disabled="loading || saving" spellcheck="false" />
      <BaseInput v-model="config.token" label="网关 Token" type="password" autocomplete="new-password" placeholder="请输入与 PANEL_API_TOKEN 相同的 Token" :disabled="loading || saving" spellcheck="false" />
      <BaseInput v-model="config.appId" label="农场 AppID" placeholder="1112386029" :disabled="loading || saving" spellcheck="false" />
    </div>

    <p v-if="message" class="napcat-status-message" :class="messageType" role="status">{{ message }}</p>

    <div class="napcat-actions">
      <BaseButton variant="secondary" :loading="testing" :disabled="loading || saving" @click="testConnection"><i class="i-carbon-connect" />测试连接</BaseButton>
      <BaseButton variant="primary" :loading="saving" :disabled="loading || testing" @click="saveConfig"><i class="i-carbon-save" />保存并应用</BaseButton>
    </div>
  </div>
</template>

<style scoped>
.napcat-config-panel { display: grid; gap: 16px; }
.napcat-config-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; }
.napcat-config-header h3 { margin: 0; }
.napcat-config-header p { max-width: 680px; margin: 5px 0 0; color: var(--c-text-dim); font-size: 12px; line-height: 1.55; }
.napcat-config-header :deep(.switch) { min-height: 32px; flex: 0 0 auto; }
.napcat-config-header :deep(.switch-label) { font-size: 14px; font-weight: 600; white-space: nowrap; }
.napcat-overview { display: grid; grid-template-columns: minmax(150px, 1.7fr) repeat(3, minmax(90px, 1fr)); gap: 8px; }
.napcat-summary-item { display: grid; min-width: 0; min-height: 66px; align-content: center; gap: 4px; padding: 10px 12px; border: 1px solid var(--c-border); border-radius: 10px; background: var(--c-surface); }
.napcat-summary-item span { color: var(--c-text-dim); font-size: 11px; }
.napcat-summary-item strong { overflow: hidden; color: var(--c-text); font-size: 15px; text-overflow: ellipsis; white-space: nowrap; }
.napcat-summary-item strong.is-healthy { color: #059669; }
.napcat-summary-item strong.is-unhealthy { color: #dc2626; }
.napcat-node-list { overflow: hidden; border: 1px solid var(--c-border); border-radius: 10px; background: var(--c-surface); }
.napcat-node-row { display: flex; min-height: 46px; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 13px; color: var(--c-text); font-size: 13px; }
.napcat-node-row + .napcat-node-row { border-top: 1px solid var(--c-border); }
.napcat-node-row > strong { color: #047857; font-size: 13px; }
.napcat-node-name { display: inline-flex; min-width: 0; align-items: center; gap: 9px; font-weight: 600; }
.napcat-node-dot { width: 8px; height: 8px; flex: 0 0 8px; border-radius: 50%; background: #ef4444; box-shadow: 0 0 0 3px rgba(239, 68, 68, .1); }
.napcat-node-dot.online { background: #10b981; box-shadow: 0 0 0 3px rgba(16, 185, 129, .12); }
.napcat-config-fields { display: grid; max-width: 820px; gap: 12px; }
.napcat-config-fields :deep(.field-label) { color: var(--c-text); font-size: 13px; font-weight: 600; letter-spacing: 0; text-transform: none; }
.napcat-status-message { margin: -3px 0 0; padding: 9px 11px; border: 1px solid var(--c-border); border-radius: 8px; background: color-mix(in srgb, var(--c-border) 16%, transparent); color: var(--c-text-dim); font-size: 12px; line-height: 1.5; }
.napcat-status-message.success { border-color: rgba(16, 185, 129, .26); background: rgba(16, 185, 129, .08); color: #047857; }
.napcat-status-message.error { border-color: rgba(239, 68, 68, .26); background: rgba(239, 68, 68, .07); color: #dc2626; }
.napcat-actions { display: grid; max-width: 820px; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 10px; padding-top: 14px; border-top: 1px solid var(--c-border); }
.napcat-actions :deep(.btn) { width: 100%; }
@media (max-width: 767px) {
  .napcat-config-header { align-items: flex-start; flex-direction: column; gap: 10px; }
  .napcat-overview { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .napcat-summary-item:first-child { grid-column: 1 / -1; }
  .napcat-summary-item { min-height: 58px; padding: 8px 9px; }
  .napcat-summary-item strong { font-size: 14px; }
  .napcat-node-row { min-height: 44px; padding-inline: 11px; }
  .napcat-actions { grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); }
}
</style>
