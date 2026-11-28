import { onScopeDispose, readonly, ref } from 'vue'

const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
let subscribers = 0

function startClock() {
  if (timer) return
  now.value = Date.now()
  timer = setInterval(() => {
    now.value = Date.now()
  }, 1000)
}

function stopClock() {
  if (!timer) return
  clearInterval(timer)
  timer = null
}

export function useSharedNow() {
  subscribers++
  startClock()
  onScopeDispose(() => {
    subscribers = Math.max(0, subscribers - 1)
    if (subscribers === 0) stopClock()
  })
  return readonly(now)
}
