<script setup lang="ts">
import { RouterView } from 'vue-router'
import ToastContainer from '@/components/ToastContainer.vue'
</script>

<template>
  <div class="app-root">
    <RouterView />
    <ToastContainer />
  </div>
</template>

<style>
/* ============================================
   参考站设计令牌
   ============================================ */

/* 导入字体 */
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=Noto+Sans+SC:wght@400;500;600;700&display=swap');

:root {
  --c-bg: #f9fafb;
  --c-surface: #ffffff;
  --c-surface-raised: #ffffff;
  --c-surface-soft: #f3f6fa;
  --c-border: #e5e7eb;
  --c-border-strong: #cbd5e1;
  --c-text: #1f2937;
  --c-text-soft: #475569;
  --c-text-dim: #6b7280;
  --c-accent: #3b82f6;
  --c-accent-dim: #3b82f630;

  /* 排版 */
  --font: 'DM Sans', 'Noto Sans SC', 'Microsoft YaHei', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  --font-mono: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace;

  /* 间距 */
  --space-xs: 4px;
  --space-sm: 8px;
  --space-md: 10px;
  --space-lg: 14px;
  --space-xl: 20px;
  --space-2xl: 28px;

  /* 统一控件与页面节奏 */
  --control-height-sm: 26px;
  --control-height: 28px;
  --control-height-lg: 32px;
  --page-gap: 10px;
  --section-gap: 10px;
  --panel-padding: 10px;
  --card-radius: 8px;
  --control-radius: 6px;

  /* 圆角 */
  --radius: 8px;
  --radius-sm: 6px;
  --radius-lg: 16px;
  --radius-xl: 24px;
  --radius-full: 9999px;

  /* 阴影 */
  --shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
  --shadow-md: 0 4px 16px rgba(15, 23, 42, 0.10);
  --shadow-lg: 0 12px 36px rgba(15, 23, 42, 0.16);

  /* 过渡 */
  --ease: cubic-bezier(0.4, 0, 0.2, 1);
  --fast: 0.15s var(--ease);
  --normal: 0.25s var(--ease);
  --slow: 0.4s var(--ease);

  /* xm4 主题变量别名 */
  --theme-bg: var(--c-bg);
  --theme-surface: var(--c-surface);
  --theme-border: var(--c-border);
  --theme-text: var(--c-text);
  --theme-text-muted: var(--c-text-dim);
  --theme-primary: var(--c-accent);
}

/* ============================================
   全局重置
   ============================================ */

*,
*::before,
*::after {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

html, body, #app {
  height: 100%;
  min-height: 0;
  width: 100%;
  overflow: hidden;
  background: var(--c-bg);
  color: var(--c-text);
  font-family: var(--font);
  font-size: 13px;
  font-weight: 400;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

button,
input,
select,
textarea {
  font-family: var(--font);
}

button,
[role='button'] {
  font-weight: 600;
}

.app-root {
  position: fixed;
  inset: 0;
  width: auto;
  height: auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--c-bg);
}

a { color: var(--c-accent); text-decoration: none; }
a:hover { text-decoration: underline; }

/* ============================================
   滚动条
   ============================================ */

::-webkit-scrollbar { width: 5px; height: 5px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--c-border); border-radius: 3px; }
::-webkit-scrollbar-thumb:hover { background: var(--c-text-dim); }

/* ============================================
   动效关键帧
   ============================================ */

@keyframes fade-up {
  from { opacity: 0; transform: translateY(12px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes scale-in {
  from { opacity: 0; transform: scale(0.96); }
  to { opacity: 1; transform: scale(1); }
}
@keyframes slide-right {
  from { opacity: 0; transform: translateX(-8px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

/* ============================================
   工具类
   ============================================ */

.truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.font-mono { font-family: var(--font-mono); }
.text-dim { color: var(--c-text-dim); }
.text-accent { color: var(--c-accent); }

/* 卡片 */
.card {
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--card-radius);
  padding: var(--panel-padding);
}

/* 标签 */
.tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 10px;
  border-radius: var(--radius-full);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: uppercase;
}
.tag-accent { background: var(--c-accent-dim); color: var(--c-accent); }

/* ============================================
   路由过渡
   ============================================ */

.fade-slide-enter-active { animation: fade-up 0.3s var(--ease) both; }
.fade-slide-leave-active { animation: fade-in 0.2s var(--ease) both reverse; }

</style>
