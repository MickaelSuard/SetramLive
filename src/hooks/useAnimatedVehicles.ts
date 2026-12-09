import { useEffect, useMemo, useRef, useState } from 'react'
import { REALTIME_REFRESH_MS } from '../constants/endpoints'
import type { StaticNetwork, Vehicle } from '../types/transit'
import { FIRST_PLAYBACK_MS, interpolateVehicle, pathBetweenVehiclePoints, predictFirstPosition, vehicleMotionCorrection } from '../utils/vehicle'
import type { VehiclePosition } from '../utils/vehicle'

type PlaybackPath = (progress: number) => VehiclePosition
type Track = { from: VehiclePosition; to: Vehicle; target: VehiclePosition; start: number; duration: number; correction?: VehiclePosition; path?: PlaybackPath; tail?: PlaybackPath; shapeId?: string }
type AnimatedVehicle = Vehicle & { trail?: readonly VehiclePosition[] }
const PLAYBACK_MS = REALTIME_REFRESH_MS
const FRAME_MS = 50 // Bound GeoJSON worker traffic and Leaflet updates to 20 Hz.

function positionAt(track: Track, time: number) {
  if (track.correction) {
    const elapsed = time - track.start
    const first = elapsed / PLAYBACK_MS
    const second = (elapsed - PLAYBACK_MS) / (track.duration - PLAYBACK_MS)
    return elapsed <= PLAYBACK_MS
      ? track.path?.(first) ?? interpolateVehicle(track.from, track.correction, first)
      : track.tail?.(second) ?? interpolateVehicle(track.correction, track.target, second)
  }
  const progress = track.duration ? (time - track.start) / track.duration : 1
  return track.path?.(progress) ?? interpolateVehicle(track.from, track.target, progress)
}

export function useAnimatedVehicles(vehicles: Vehicle[], traceTrams = false, enabled = true, network?: StaticNetwork) {
  const tracks = useRef(new Map<string, Track>())
  const trails = useRef(new Map<string, VehiclePosition[]>())
  const [frame, setFrame] = useState<AnimatedVehicle[]>(vehicles)
  const shapes = useMemo(() => new Map(network?.shapes.map(shape => [shape.id, shape.points])), [network])

  useEffect(() => {
    if (!enabled) return
    const prior = tracks.current
    const now = performance.now()
    const nowUtc = Date.now()
    const next = new Map(vehicles.map(vehicle => {
      const old = prior.get(vehicle.id)
      const shapeId = vehicle.tripId ? network?.tripShapeIds[vehicle.tripId] : undefined
      const shape = shapeId ? shapes.get(shapeId) : undefined
      if (old && old.to.lat === vehicle.lat && old.to.lng === vehicle.lng && old.to.bearing === vehicle.bearing && old.to.status === vehicle.status && old.to.signalLost === vehicle.signalLost
        && old.shapeId === shapeId && old.to.tripId === vehicle.tripId && ((vehicle.speed ?? 0) > .5) === ((old.to.speed ?? 0) > .5)) {
        return [vehicle.id, { ...old, to: vehicle }]
      }
      const predicted = predictFirstPosition(vehicle, nowUtc, FIRST_PLAYBACK_MS, shape)
      const moves = predicted.lat !== vehicle.lat || predicted.lng !== vehicle.lng
      const continuing = old && old.to.tripId === vehicle.tripId
      const from = continuing ? positionAt(old, now) : vehicle
      const target = moves && continuing ? vehicleMotionCorrection(from, vehicle, nowUtc, FIRST_PLAYBACK_MS, shape) : predicted
      const correction = moves && continuing ? vehicleMotionCorrection(from, vehicle, nowUtc, PLAYBACK_MS, shape) : undefined
      return [vehicle.id, { from, to: vehicle, target, start: now, shapeId,
        duration: moves ? FIRST_PLAYBACK_MS : old ? PLAYBACK_MS : 0,
        correction, path: shape && pathBetweenVehiclePoints(shape, from, correction ?? target),
        tail: shape && correction && pathBetweenVehiclePoints(shape, correction, target) }]
    }))
    tracks.current = next
    for (const id of trails.current.keys()) if (!next.has(id)) trails.current.delete(id)
    const trackList = Array.from(next.values())
    let raf = 0
    let last = -Infinity
    const tick = (time: number) => {
      const done = trackList.every(track => time - track.start >= track.duration)
      if (done || time - last >= FRAME_MS) {
        last = time
        const positions = trackList.map(track => ({ ...track.to, ...positionAt(track, time) }))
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
  }, [vehicles, traceTrams, enabled, network, shapes])

  return frame
}