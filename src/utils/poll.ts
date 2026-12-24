/** Runs `task` now, then after `delay` ms or the delay it returns. Pauses while the page is hidden and runs again as soon as it returns. */
export function pollWhileVisible(task: () => Promise<number | void>, delay: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let stopped = false

  async function run() {
    clearTimeout(timer)
    if (stopped || running) return
    running = true
    let wait = delay
    try {
      wait = await task() ?? delay
    } finally {
      running = false
      if (!stopped && !document.hidden) timer = setTimeout(run, wait)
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

/**
 * The feed is republished every 10 s. Ask right after that: `misses` counts the polls that found nothing new.
 * A hit at the first try may be late, so the next one comes slightly earlier and hugs the publication time.
 */
export function nextFeedDelay(changed: boolean, misses: number) {
  if (changed) return misses ? 9_800 : 9_000
  return misses < 4 ? 1_200 : 5_000
}
