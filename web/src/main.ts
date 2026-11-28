import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { useAppStore } from '@/stores/app'
import { useToastStore } from '@/stores/toast'
import App from './App.vue'
import router from './router'
import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'
import './style.css'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)

// ===== 精简主题系统 =====
// 6 种强调色 + 暗/亮模式，默认暗色 violet
type Accent = 'violet' | 'blue' | 'emerald' | 'rose' | 'amber' | 'cyan'
type Mode = 'dark' | 'light'

interface ThemeVars {
  bg: string
  surface: string
  surfaceRaised: string
  surfaceSoft: string
  border: string
  borderStrong: string
  text: string
  textSoft: string
  textDim: string
  accent: string
  accentDim: string
}

const ACCENTS: Record<Accent, string> = {
  violet: '#3b82f6',
  blue: '#3b82f6',
  emerald: '#10b981',
  rose: '#f43f5e',
  amber: '#f59e0b',
  cyan: '#06b6d4',
}

const MODES: Record<Mode, Omit<ThemeVars, 'accent' | 'accentDim'>> = {
  dark: { bg: '#0f172a', surface: '#1f2937', surfaceRaised: '#273449', surfaceSoft: '#172033', border: '#3b4758', borderStrong: '#526075', text: '#f8fafc', textSoft: '#cbd5e1', textDim: '#9ca3af' },
  light: { bg: '#f9fafb', surface: '#ffffff', surfaceRaised: '#ffffff', surfaceSoft: '#f3f6fa', border: '#e5e7eb', borderStrong: '#cbd5e1', text: '#1f2937', textSoft: '#475569', textDim: '#6b7280' },
}

function applyTheme() {
  const savedMode = (localStorage.getItem('ui_mode') as Mode) || 'light'
  const savedAccent = (localStorage.getItem('ui_accent') as Accent) || 'violet'
  const modeVars = MODES[savedMode]
  const accent = ACCENTS[savedAccent]

  const root = document.documentElement.style
  root.setProperty('--c-bg', modeVars.bg)
  root.setProperty('--c-surface', modeVars.surface)
  root.setProperty('--c-surface-raised', modeVars.surfaceRaised)
  root.setProperty('--c-surface-soft', modeVars.surfaceSoft)
  root.setProperty('--c-border', modeVars.border)
  root.setProperty('--c-border-strong', modeVars.borderStrong)
  root.setProperty('--c-text', modeVars.text)
  root.setProperty('--c-text-soft', modeVars.textSoft)
  root.setProperty('--c-text-dim', modeVars.textDim)
  root.setProperty('--c-accent', accent)
  root.setProperty('--c-accent-dim', accent + '30')

  document.documentElement.classList.toggle('dark', savedMode === 'dark')
  document.documentElement.classList.toggle('light', savedMode === 'light')
}

applyTheme()

// ===== 全局错误处理 =====
const toast = useToastStore()

app.config.errorHandler = (err: any, _instance, info) => {
  console.error('Vue 错误:', err, info)
  const msg = err.message || String(err)
  if (!msg.includes('ResizeObserver')) toast.error(`应用错误: ${msg}`)
}

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  if (reason?.isAxiosError) return
  toast.error(`异步错误: ${reason?.message || String(reason)}`)
})

// ===== 挂载 =====
const appStore = useAppStore()
appStore.init()
app.mount('#app')
