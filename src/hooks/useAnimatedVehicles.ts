import { useEffect, useMemo, useRef, useState } from 'react'
import type { StaticNetwork, Vehicle } from '../types/transit'
import { advanceBusClock, advanceBusPose, confirmedVehiclePlayback, interpolateVehicle, matchTramFix, playbackExpired, samePlaybackVehicle, tramFallbackBearing } from '../utils/vehicle'
import type { VehiclePosition } from '../utils/vehicle'
import { advanceTramPose } from '../utils/vehicleModels'
import type { TramPose } from '../utils/vehicleModels'

type PlaybackPath = (progress: number) => VehiclePosition
type Track = { from: VehiclePosition; to: Vehicle; target: VehiclePosition & Pick<Vehicle, 'timestamp'>; start: number; duration: number; path?: PlaybackPath; shapeId?: string; railMatched?: boolean; awaitingRail?: boolean }
type AnimatedVehicle = Vehicle & VehiclePosition & { trail?: readonly VehiclePosition[]; steering?: number; wheelPhase?: number; tramPose?: TramPose }
type WheelState = { position: VehiclePosition; tripId?: string; phase: number; steering: number }
const FRAME_MS = 50 // Bound GeoJSON worker traffic and Leaflet updates to 20 Hz.

function positionAt(track: Track, time: number) {
  const progress = track.duration ? (time - track.start) / track.duration : 1
  // Both ends can be whole vehicles: keep the position only, or an old fix would overwrite the current line and status.
  const { lat, lng, bearing, alongRoute }: VehiclePosition = track.path?.(progress) ?? interpolateVehicle(track.from, track.target, progress)
  return { lat, lng, bearing, alongRoute }
}

export function useAnimatedVehicles(vehicles: Vehicle[], traceTrams = false, enabled = true, network?: StaticNetwork) {
  const tracks = useRef(new Map<string, Track>())
  const trails = useRef(new Map<string, VehiclePosition[]>())
  const tramPoses = useRef(new Map<string, TramPose>())
  const busPoses = useRef(new Map<string, VehiclePosition>())
  const playbackClock = useRef(0)
  const wheels = useRef(new Map<string, WheelState>())
  const [frame, setFrame] = useState<AnimatedVehicle[]>(vehicles)
  const shapes = useMemo(() => new Map(network?.shapes.map(shape => [shape.id, shape])), [network])

  useEffect(() => {
    if (!enabled) return
    const prior = tracks.current
    const now = performance.now()
    const next = new Map(vehicles.map(vehicle => {
      const old = prior.get(vehicle.id)
      if (old && old.to.tripId !== vehicle.tripId) trails.current.delete(vehicle.id)
      const shapeId = vehicle.tripId ? network?.tripShapeIds[vehicle.tripId] : undefined
      const geometry = shapeId ? shapes.get(shapeId) : undefined
      const shape = geometry?.points
      const rail = vehicle.route?.type === 'Tram'
      const moving = (point: Vehicle) => (point.speed ?? 0) > (rail ? 3 : .5)
      if (old && !geometry?.mappedRails && old.to.lat === vehicle.lat && old.to.lng === vehicle.lng && old.to.bearing === vehicle.bearing && old.to.status === vehicle.status && old.to.signalLost === vehicle.signalLost
        && old.shapeId === shapeId && old.to.tripId === vehicle.tripId && moving(vehicle) === moving(old.to) && old.to.route?.type === vehicle.route?.type) {
        // A repeated position confirms the target: keep its age current so a long stop is not taken for a gap.
        const confirmed = old.target.lat === vehicle.lat && old.target.lng === vehicle.lng
        return [vehicle.id, { ...old, to: vehicle, target: confirmed ? { ...old.target, timestamp: vehicle.timestamp } : old.target }]
      }
      const expired = old !== undefined && playbackExpired(old.target, old.to.timestamp, vehicle)
      if (expired) for (const history of [trails, tramPoses, busPoses, wheels]) history.current.delete(vehicle.id)
      const active = samePlaybackVehicle(old?.to, vehicle) && !expired ? old : undefined
      const sameTrip = active?.to.tripId === vehicle.tripId
      const priorRail = sameTrip && active?.shapeId === shapeId && active?.railMatched ? active.target : undefined
      const useMappedRail = rail && geometry?.mappedRails && shape
      const match = useMappedRail ? matchTramFix(useMappedRail, vehicle, priorRail) : undefined
      if (priorRail && active && !match) return [vehicle.id, { ...active, to: { ...vehicle, signalLost: true, dwelling: false } }]
      if (useMappedRail && !match) return [vehicle.id, { from: vehicle, target: vehicle, to: vehicle, shapeId, start: playbackClock.current, duration: 0, awaitingRail: true }]
      const received = match ?? vehicle
      const from = active && !active.awaitingRail ? positionAt(active, playbackClock.current) : received
      const priorTarget = active?.awaitingRail ? undefined : match && !priorRail && sameTrip && active ? { ...active.target, timestamp: undefined } : active?.target
      const plan = confirmedVehiclePlayback(priorTarget, received, from, active && !sameTrip ? undefined : shape, { rail, mappedRail: Boolean(match) })
      if (plan.ignored && active) return [vehicle.id, { ...active, to: vehicle }]
      const fallbackBearing = rail && active && !match && !plan.path ? tramFallbackBearing(active.target, vehicle, from.bearing) : undefined
      const target = fallbackBearing === undefined ? plan.target : { ...plan.target, bearing: fallbackBearing }
      return [vehicle.id, { from, to: vehicle, target, path: plan.path, start: playbackClock.current, shapeId, duration: plan.duration, railMatched: Boolean(match) }]
    }))
    tracks.current = next
    for (const id of trails.current.keys()) if (!next.has(id)) trails.current.delete(id)
    for (const id of tramPoses.current.keys()) if (!next.has(id)) tramPoses.current.delete(id)
    for (const id of busPoses.current.keys()) if (!next.has(id)) busPoses.current.delete(id)
    for (const id of wheels.current.keys()) if (!next.has(id)) wheels.current.delete(id)
    const trackList = Array.from(next.values()).filter(track => !track.awaitingRail)
    let raf = 0
    let last = -Infinity
    let clockSample = now
    const tick = (time: number) => {
      const done = trackList.every(track => playbackClock.current - track.start >= track.duration)
      if (done || time - last >= FRAME_MS) {
        playbackClock.current = advanceBusClock(playbackClock.current, time - clockSample)
        clockSample = time
        last = time
        const positions = trackList.map(track => {
          const point = { ...track.to, ...positionAt(track, playbackClock.current) }
          const stop = track.railMatched ? track.target : track.to
          if (Math.hypot(point.lat - stop.lat, point.lng - stop.lng) > 1e-8) point.dwelling = false
          if (point.route?.type === 'Tram') return point
          const pose = advanceBusPose(point, busPoses.current.get(point.id), track.shapeId ? shapes.get(track.shapeId)?.points : undefined)
          busPoses.current.set(point.id, pose)
          return { ...point, bearing: pose.bearing }
        })
        setFrame(traceTrams ? positions.map(vehicle => {
          if (vehicle.route?.type !== 'Tram') {
            const prior = wheels.current.get(vehicle.id)
            const old = prior?.tripId === vehicle.tripId ? prior : undefined
            const before = old?.position ?? vehicle
            const metres = Math.hypot(vehicle.lat - before.lat, (vehicle.lng - before.lng) * Math.cos(vehicle.lat * Math.PI / 180)) * 111_320
            const moving = metres > .01 && metres < 40 && !vehicle.dwelling && !vehicle.signalLost
            const back = vehicle.alongRoute?.(-5).bearing ?? before.bearing ?? vehicle.bearing ?? 0
            const ahead = vehicle.alongRoute?.(5).bearing ?? vehicle.bearing ?? back
            const turn = ((ahead - back + 540) % 360) - 180
            const steering = (old?.steering ?? 0) * .55 + (moving ? Math.max(-34, Math.min(34, 1.15 * turn)) : 0) * .45
            const phase = ((old?.phase ?? 0) + (moving ? metres / (1.75 * .46) : 0)) % (2 * Math.PI)
            wheels.current.set(vehicle.id, { position: vehicle, tripId: vehicle.tripId, phase, steering })
            return { ...vehicle, steering, wheelPhase: phase }
          }
          let trail = trails.current.get(vehicle.id) ?? []
          const latest = trail.at(-1)
          if (latest) {
            const metres = Math.hypot(vehicle.lat - latest.lat, (vehicle.lng - latest.lng) * Math.cos(vehicle.lat * Math.PI / 180)) * 111_320
            if (metres > 250) trail = []
            if (metres >= .8) trail = [...trail.slice(-127), { lat: vehicle.lat, lng: vehicle.lng, bearing: vehicle.bearing }]
          } else {
            trail = [{ lat: vehicle.lat, lng: vehicle.lng, bearing: vehicle.bearing }]
          }
          trails.current.set(vehicle.id, trail)
          const tramPose = advanceTramPose(vehicle, trail, tramPoses.current.get(vehicle.id))
          tramPoses.current.set(vehicle.id, tramPose)
          return { ...vehicle, trail, tramPose }
        }) : positions)
      }
      if (!done) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [vehicles, traceTrams, enabled, network, shapes])

  return frame
}