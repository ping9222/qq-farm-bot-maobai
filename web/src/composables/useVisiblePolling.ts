import { onBeforeUnmount, onMounted } from 'vue'

interface VisiblePollingOptions {
  immediate?: boolean
}

export function useVisiblePolling(
  task: () => void | Promise<void>,
  intervalMs: number,
  options: VisiblePollingOptions = {},
) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let running = false

  function clearTimer() {
    if (timer) clearTimeout(timer)
    timer = null
  }

  function schedule() {
    clearTimer()
    if (stopped) return
    timer = setTimeout(run, Math.max(1000, Number(intervalMs) || 1000))
  }

  async function run() {
    if (stopped || running) return
    if (document.visibilityState !== 'visible') {
      schedule()
      return
    }
    running = true
    try {
      await task()
    }
    finally {
      running = false
      schedule()
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === 'visible' && !running) {
      clearTimer()
      void run()
    }
  }

  onMounted(() => {
    stopped = false
    document.addEventListener('visibilitychange', handleVisibilityChange)
    if (options.immediate === false) schedule()
    else void run()
  })

  onBeforeUnmount(() => {
    stopped = true
    clearTimer()
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  })

  return { refresh: run }
}
