<script setup lang="ts">
import { ACCENT_OPTIONS, useAppStore } from '@/stores/app'

const appStore = useAppStore()
</script>

<template>
  <div class="relative">
    <button class="icon-btn" title="主题设置" @click="appStore.showAccentPicker = !appStore.showAccentPicker">
      <span>🎨</span>
    </button>

    <Teleport to="body">
      <div v-if="appStore.showAccentPicker" class="picker-overlay" @click="appStore.showAccentPicker = false" />
      <div v-if="appStore.showAccentPicker" class="picker-panel">
        <h3>主题设置</h3>

        <!-- 模式切换 -->
        <div class="picker-row">
          <span class="picker-label">模式</span>
          <div class="picker-seg">
            <button :class="{ active: appStore.mode === 'dark' }" @click="appStore.setMode('dark')">🌙 暗色</button>
            <button :class="{ active: appStore.mode === 'light' }" @click="appStore.setMode('light')">☀️ 亮色</button>
          </div>
        </div>

        <!-- 强调色 -->
        <div class="picker-row">
          <span class="picker-label">强调色</span>
          <div class="picker-dots">
            <button
              v-for="a in ACCENT_OPTIONS"
              :key="a.id"
              class="picker-dot"
              :class="{ active: appStore.accent === a.id }"
              :style="{ background: a.color }"
              :title="a.label"
              @click="appStore.setAccent(a.id)"
            />
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.icon-btn {
  background: none;
  border: none;
  font-size: 18px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  transition: background var(--fast);
}
.icon-btn:hover { background: var(--c-border); }

.picker-overlay {
  position: fixed;
  inset: 0;
  z-index: 99;
  background: rgba(0,0,0,0.3);
}

.picker-panel {
  position: fixed;
  z-index: 100;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 300px;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--radius-xl);
  padding: 24px;
  box-shadow: var(--shadow-lg);
  animation: scale-in 0.2s var(--ease);
}
.picker-panel h3 {
  font-size: 16px;
  font-weight: 700;
  margin-bottom: 20px;
}

.picker-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}
.picker-label { font-size: 13px; font-weight: 500; color: var(--c-text-dim); }

.picker-seg {
  display: flex;
  background: var(--c-bg);
  border-radius: var(--radius);
  padding: 3px;
  gap: 2px;
}
.picker-seg button {
  padding: 6px 14px;
  border: none;
  background: transparent;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 500;
  color: var(--c-text-dim);
  cursor: pointer;
  transition: all var(--fast);
}
.picker-seg button.active {
  background: var(--c-accent);
  color: #fff;
}

.picker-dots {
  display: flex;
  gap: 8px;
}
.picker-dot {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  transition: all var(--fast);
}
.picker-dot:hover { transform: scale(1.15); }
.picker-dot.active { border-color: var(--c-text); transform: scale(1.1); }
</style>
