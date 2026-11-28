import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

type Accent = 'violet' | 'blue' | 'emerald' | 'rose' | 'amber' | 'cyan'
type Mode = 'dark' | 'light'

interface ThemeVars {
  bg: string; surface: string; surfaceRaised: string; surfaceSoft: string
  border: string; borderStrong: string
  text: string; textSoft: string; textDim: string; accent: string; accentDim: string
}

const ACCENTS: Record<Accent, string> = {
  violet: '#3b82f6', blue: '#3b82f6', emerald: '#10b981',
  rose: '#f43f5e', amber: '#f59e0b', cyan: '#06b6d4',
}

const MODES: Record<Mode, Omit<ThemeVars, 'accent' | 'accentDim'>> = {
  dark: { bg: '#0f172a', surface: '#1f2937', surfaceRaised: '#273449', surfaceSoft: '#172033', border: '#3b4758', borderStrong: '#526075', text: '#f8fafc', textSoft: '#cbd5e1', textDim: '#9ca3af' },
  light: { bg: '#f9fafb', surface: '#ffffff', surfaceRaised: '#ffffff', surfaceSoft: '#f3f6fa', border: '#e5e7eb', borderStrong: '#cbd5e1', text: '#1f2937', textSoft: '#475569', textDim: '#6b7280' },
}

export const ACCENT_OPTIONS: { id: Accent; label: string; color: string }[] = [
  { id: 'violet', label: '紫', color: '#3b82f6' },
  { id: 'blue', label: '蓝', color: '#3b82f6' },
  { id: 'emerald', label: '绿', color: '#10b981' },
  { id: 'rose', label: '红', color: '#f43f5e' },
  { id: 'amber', label: '橙', color: '#f59e0b' },
  { id: 'cyan', label: '青', color: '#06b6d4' },
]

export const useAppStore = defineStore('app', () => {
  const sidebarOpen = ref(false)
  const mode = ref<Mode>((localStorage.getItem('ui_mode') as Mode) || 'light')
  const accent = ref<Accent>((localStorage.getItem('ui_accent') as Accent) || 'violet')
  const isDark = computed(() => mode.value === 'dark')
  const showAccentPicker = ref(false)

  function apply() {
    const m = MODES[mode.value]
    const a = ACCENTS[accent.value]

    const root = document.documentElement.style
    root.setProperty('--c-bg', m.bg)
    root.setProperty('--c-surface', m.surface)
    root.setProperty('--c-surface-raised', m.surfaceRaised)
    root.setProperty('--c-surface-soft', m.surfaceSoft)
    root.setProperty('--c-border', m.border)
    root.setProperty('--c-border-strong', m.borderStrong)
    root.setProperty('--c-text', m.text)
    root.setProperty('--c-text-soft', m.textSoft)
    root.setProperty('--c-text-dim', m.textDim)
    root.setProperty('--c-accent', a)
    root.setProperty('--c-accent-dim', a + '30')

    document.documentElement.classList.toggle('dark', mode.value === 'dark')
    document.documentElement.classList.toggle('light', mode.value === 'light')

    localStorage.setItem('ui_mode', mode.value)
    localStorage.setItem('ui_accent', accent.value)
  }

  function setMode(m: Mode) { mode.value = m }
  function setAccent(a: Accent) { accent.value = a; showAccentPicker.value = false }
  function toggleMode() { mode.value = mode.value === 'dark' ? 'light' : 'dark' }
  function toggleSidebar() { sidebarOpen.value = !sidebarOpen.value }
  function closeSidebar() { sidebarOpen.value = false }

  function init() { apply() }

  watch([mode, accent], apply)

  return {
    sidebarOpen, isDark, mode, accent, showAccentPicker,
    setMode, setAccent, toggleMode, toggleSidebar, closeSidebar, init,
  }
})
