import { useEffect, useRef, useState } from 'react'
import { REALTIME_REFRESH_MS } from '../constants/endpoints'
import type { Vehicle } from '../types/transit'
import { interpolateVehicle } from '../utils/vehicle'
import type { VehiclePosition } from '../utils/vehicle'

type Track = { from: VehiclePosition; to: Vehicle; start: number }
type AnimatedVehicle = Vehicle & { trail?: readonly VehiclePosition[] }
const PLAYBACK_MS = REALTIME_REFRESH_MS
const FRAME_MS = 50 // Bound GeoJSON worker traffic and Leaflet updates to 20 Hz.

function positionAt(track: Track, time: number) {
  return interpolateVehicle(track.from, track.to, (time - track.start) / PLAYBACK_MS)
}

export function useAnimatedVehicles(vehicles: Vehicle[], traceTrams = false) {
  const tracks = useRef(new Map<string, Track>())
  const trails = useRef(new Map<string, VehiclePosition[]>())
  const [frame, setFrame] = useState<AnimatedVehicle[]>(vehicles)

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
    for (const id of trails.current.keys()) if (!next.has(id)) trails.current.delete(id)
    const trackList = Array.from(next.values())
    let raf = 0
    let last = -Infinity
    const tick = (time: number) => {
      const done = preference.matches || trackList.every(track => time - track.start >= PLAYBACK_MS)
      if (done || time - last >= FRAME_MS) {
        last = time
        const positions = done ? vehicles : trackList.map(track => ({ ...track.to, ...positionAt(track, time) }))
        setFrame(traceTrams ? positions.map(vehicle => {
          if (vehicle.route?.type !== 'Tram') return vehicle
          let trail = trails.current.get(vehicle.id) ?? []
          const latest = trail.at(-1)
          if (latest) {
            const metres = Math.hypot(vehicle.lat - latest.lat, (vehicle.lng - latest.lng) * Math.cos(vehicle.lat * Math.PI / 180)) * 111_320
            if (metres < .8) return { ...vehicle, trail }
            if (metres > 250) trail = []
          }
          const updated = [...trail.slice(-127), { lat: vehicle.lat, lng: vehicle.lng, bearing: vehicle.bearing }]
          trails.current.set(vehicle.id, updated)
          return { ...vehicle, trail: updated }
        }) : positions)
      }
      if (!done) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [vehicles, traceTrams])

  return frame
}
