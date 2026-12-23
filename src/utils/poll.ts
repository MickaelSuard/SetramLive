/** Runs `task` now, then `delay` ms after each run. Pauses while the page is hidden and runs again as soon as it returns. */
export function pollWhileVisible(task: () => Promise<void>, delay: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let stopped = false

  async function run() {
    clearTimeout(timer)
    if (stopped || running) return
    running = true
    try {
      await task()
    } finally {
      running = false
      if (!stopped && !document.hidden) timer = setTimeout(run, delay)
    }
  }
  function onVisibility() {
    if (document.hidden) clearTimeout(timer)
    else void run()
  }

  document.addEventListener('visibilitychange', onVisibility)
  void run()
  return () => {
    stopped = true
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
