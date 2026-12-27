import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_CENTER } from '../constants/endpoints'
import { clockNow } from '../utils/clock'
import { pollWhileVisible } from '../utils/poll'
import { nightAt, readWeather, sunHeight } from '../utils/sky'
import type { Air, Weather } from '../utils/sky'

/** The weather is asked for the town, never for where the visitor is. */
const WEATHER_URL = `https://api.open-meteo.com/v1/forecast?latitude=${DEFAULT_CENTER.lat}&longitude=${DEFAULT_CENTER.lng}&current=precipitation,cloud_cover`
const EVERY_MS = 10 * 60_000

/** Light and weather over Le Mans now. Without an answer: a clear sky, day or night. */
export function useAir(): Air {
  const [weather, setWeather] = useState<Weather>(), [minute, setMinute] = useState(() => Math.floor(clockNow() / 60_000))
  useEffect(() => {
    const controller = new AbortController()
    const stop = pollWhileVisible(async () => {
      try {
        const response = await fetch(WEATHER_URL, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]) }), read = response.ok ? readWeather(await response.json()) : undefined
        if (read && !controller.signal.aborted) setWeather(read)
      } catch { /* The street stays as it was. */ }
    }, EVERY_MS)
    const timer = window.setInterval(() => setMinute(Math.floor(clockNow() / 60_000)), 30_000)
    return () => { stop(); controller.abort(); window.clearInterval(timer) }
  }, [])
  return useMemo(() => ({ night: Math.round(nightAt(sunHeight(minute * 60, DEFAULT_CENTER)) * 100) / 100, cloud: weather?.cloud ?? 0, rain: weather?.rain ?? 0 }), [minute, weather])
}
