import { useCallback, useEffect, useState } from 'react'
import { metresTo } from '../utils/nearby'
import type { Place } from '../utils/nearby'

export type MyPlace = { position?: Place; trouble?: 'denied' | 'unavailable'; retry: () => void }
/** A phone lying on a table still wanders by a few metres: that must not reshuffle the list. */
const STILL_M = 15

/** Where the visitor is, asked only while `wanted`. It never leaves the device. */
export function useMyPlace(wanted: boolean): MyPlace {
  const [position, setPosition] = useState<Place>()
  const [trouble, setTrouble] = useState<MyPlace['trouble']>()
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!wanted) return
    const place = navigator.geolocation as Geolocation | undefined
    if (!place) { queueMicrotask(() => setTrouble('unavailable')); return }
    const watch = place.watchPosition(({ coords: { latitude: lat, longitude: lng, accuracy } }) => {
      setTrouble(undefined)
      setPosition((old) => old && metresTo(old, { lat, lng }) < STILL_M && accuracy > old.accuracy * .7 ? old : { lat, lng, accuracy })
    }, ({ code, PERMISSION_DENIED }) => {
      setTrouble(code === PERMISSION_DENIED ? 'denied' : 'unavailable')
      if (code === PERMISSION_DENIED) setPosition(undefined)
    }, { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 })
    return () => place.clearWatch(watch)
  }, [wanted, round])
  // Safari holds on to a refusal until the page is loaded again; the sheet comes back with it.
  const denied = trouble === 'denied'
  const retry = useCallback(() => { if (denied) { window.location.reload(); return } setTrouble(undefined); setRound((count) => count + 1) }, [denied])
  return { position, trouble, retry }
}
