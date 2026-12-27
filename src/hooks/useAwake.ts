import { useEffect } from 'react'

/** Keeps the screen on while `wanted`. The device drops it whenever the page is hidden: ask again on return. */
export function useAwake(wanted: boolean) {
  useEffect(() => {
    if (!wanted || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | undefined, over = false
    const hold = async () => {
      if (over || document.hidden || lock && !lock.released) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (over) void next.release()
        else lock = next
      } catch { /* Refused on a low battery: the screen goes off as usual. */ }
    }
    void hold()
    document.addEventListener('visibilitychange', hold)
    return () => { over = true; document.removeEventListener('visibilitychange', hold); void lock?.release().catch(() => undefined) }
  }, [wanted])
}
