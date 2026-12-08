import { useEffect, useRef, useState } from 'react'
import { REALTIME_REFRESH_MS } from '../constants/endpoints'
import type { Vehicle } from '../types/transit'
import { interpolateVehicle } from '../utils/vehicle'
import type { VehiclePosition } from '../utils/vehicle'

type Track = { from: VehiclePosition; to: Vehicle; start: number }
const PLAYBACK_MS = REALTIME_REFRESH_MS
const FRAME_MS = 50 // Bound GeoJSON worker traffic and Leaflet updates to 20 Hz.

function positionAt(track: Track, time: number) {
  return interpolateVehicle(track.from, track.to, (time - track.start) / PLAYBACK_MS)
}

export function useAnimatedVehicles(vehicles: Vehicle[]) {
  const tracks = useRef(new Map<string, Track>())
  const [frame, setFrame] = useState(vehicles)

  useEffect(() => {
    const prior = tracks.current
    const now = performance.now()
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const next = new Map(vehicles.map(vehicle => {
      const old = prior.get(vehicle.id)
      if (old && old.to.lat === vehicle.lat && old.to.lng === vehicle.lng && old.to.bearing === vehicle.bearing) {
        return [vehicle.id, { ...old, to: vehicle }]
      }
      return [vehicle.id, { from: old ? positionAt(old, now) : vehicle, to: vehicle, start: old ? now : now - PLAYBACK_MS }]
    }))
    tracks.current = next
    const trackList = Array.from(next.values())
    let raf = 0
    let last = -Infinity
    const tick = (time: number) => {
      const done = preference.matches || trackList.every(track => time - track.start >= PLAYBACK_MS)
      if (done || time - last >= FRAME_MS) {
        last = time
        setFrame(done ? vehicles : trackList.map(track => ({ ...track.to, ...positionAt(track, time) })))
      }
      if (!done) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [vehicles])

  return frame
}
