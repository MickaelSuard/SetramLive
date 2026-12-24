import { useEffect, useState } from 'react'
import { clockNow } from '../utils/clock'

/** Current time in seconds, refreshed often enough for countdowns in minutes. */
export function useNow(every = 5_000) {
  const [now, setNow] = useState(() => clockNow() / 1000)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(clockNow() / 1000), every)
    return () => window.clearInterval(timer)
  }, [every])
  return now
}
