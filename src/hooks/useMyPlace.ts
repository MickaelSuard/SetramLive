import { useCallback, useEffect, useState } from 'react'
import { metresTo } from '../utils/nearby'
import type { Place } from '../utils/nearby'
import { useStoredPreference } from './useStoredPreference'

export type MyPlace = {
  position?: Place
  /** The same, held still while the visitor hardly moves: a phone on a table wanders, and must not reshuffle a list. */
  anchor?: Place
  trouble?: 'denied' | 'unavailable'
  retry: () => void
}
const STILL_M = 3
const ANCHOR_M = 15
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const moved = (metres: number, next: Place) => (old?: Place) => old && metresTo(old, next) < metres && next.accuracy > old.accuracy * .7 ? old : next

/**
 * Where the visitor is, from the opening on. It never leaves the device. Someone who said no is not asked again until they
 * look for the stops around them (`wanted`).
 */
export function useMyPlace(wanted: boolean): MyPlace {
  const [position, setPosition] = useState<Place>()
  const [anchor, setAnchor] = useState<Place>()
  const [trouble, setTrouble] = useState<MyPlace['trouble']>()
  const [refused, setRefused] = useStoredPreference('place-refused', false, isBoolean)
  const [round, setRound] = useState(0)
  const watching = wanted || !refused
  useEffect(() => {
    if (!watching) return
    const place = navigator.geolocation as Geolocation | undefined
    if (!place) { queueMicrotask(() => setTrouble('unavailable')); return }
    const watch = place.watchPosition(({ coords: { latitude: lat, longitude: lng, accuracy } }) => {
      setTrouble(undefined)
      setRefused(false)
      setPosition(moved(STILL_M, { lat, lng, accuracy }))
      setAnchor(moved(ANCHOR_M, { lat, lng, accuracy }))
    }, ({ code, PERMISSION_DENIED }) => {
      const denied = code === PERMISSION_DENIED
      setTrouble(denied ? 'denied' : 'unavailable')
      if (!denied) return
      setRefused(true)
      setPosition(undefined)
      setAnchor(undefined)
    }, { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 })
    return () => { place.clearWatch(watch); setTrouble(undefined) }
  }, [watching, round, setRefused])
  // Safari holds on to a refusal until the page is loaded again; the sheet comes back with it.
  const denied = trouble === 'denied'
  const retry = useCallback(() => { if (denied) { window.location.reload(); return } setTrouble(undefined); setRound((count) => count + 1) }, [denied])
  return { position, anchor, trouble, retry }
}
