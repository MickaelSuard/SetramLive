import { useEffect, useState } from 'react'
import { fetchLiveTrips } from '../services/realtime'
import type { LiveTrip } from '../utils/livePassages'
import { pollWhileVisible } from '../utils/poll'

const NONE: ReadonlyMap<string, LiveTrip> = new Map()

/** Predicted passages of every trip under way. Empty when the feed is unavailable: the timetable takes over. */
export function useLiveTrips() {
  const [trips, setTrips] = useState(NONE)
  useEffect(() => {
    const controller = new AbortController()
    let failures = 0
    const stop = pollWhileVisible(async () => {
      try {
        const next = await fetchLiveTrips(controller.signal)
        failures = 0
        if (!controller.signal.aborted) setTrips(next)
      } catch {
        // One missed answer changes nothing; predictions older than a minute would mislead.
        if (!controller.signal.aborted && ++failures >= 3) setTrips(NONE)
      }
    }, 20_000)
    return () => { stop(); controller.abort() }
  }, [])
  return trips
}
