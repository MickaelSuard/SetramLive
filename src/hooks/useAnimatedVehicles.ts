import { useEffect, useMemo, useRef, useState } from 'react'
import { REALTIME_REFRESH_MS } from '../constants/endpoints'
import type { StaticNetwork, Vehicle } from '../types/transit'
import { advanceBusClock, advanceBusPose, confirmedBusPlayback, FIRST_PLAYBACK_MS, interpolateVehicle, pathBetweenVehiclePoints, predictFirstPosition, tramFallbackBearing, vehicleMotionCorrection } from '../utils/vehicle'
import type { VehiclePosition } from '../utils/vehicle'
import { advanceTramPose } from '../utils/vehicleModels'
import type { TramPose } from '../utils/vehicleModels'

type PlaybackPath = (progress: number) => VehiclePosition
type Track = { from: VehiclePosition; to: Vehicle; target: VehiclePosition & Pick<Vehicle, 'timestamp'>; start: number; duration: number; correction?: VehiclePosition; path?: PlaybackPath; tail?: PlaybackPath; shapeId?: string }
type AnimatedVehicle = Vehicle & VehiclePosition & { trail?: readonly VehiclePosition[]; steering?: number; wheelPhase?: number; tramPose?: TramPose }
type WheelState = { position: VehiclePosition; tripId?: string; phase: number; steering: number }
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
  const tramPoses = useRef(new Map<string, TramPose>())
  const busPoses = useRef(new Map<string, VehiclePosition>())
  const busClock = useRef(0)
  const wheels = useRef(new Map<string, WheelState>())
  const [frame, setFrame] = useState<AnimatedVehicle[]>(vehicles)
  const shapes = useMemo(() => new Map(network?.shapes.map(shape => [shape.id, shape.points])), [network])

  useEffect(() => {
    if (!enabled) return
    const prior = tracks.current
    const now = performance.now()
    const nowUtc = Date.now()
    const next = new Map(vehicles.map(vehicle => {
      const old = prior.get(vehicle.id)
      if (old && old.to.tripId !== vehicle.tripId) trails.current.delete(vehicle.id)
      const shapeId = vehicle.tripId ? network?.tripShapeIds[vehicle.tripId] : undefined
      const shape = shapeId ? shapes.get(shapeId) : undefined
      const rail = vehicle.route?.type === 'Tram'
      const moving = (point: Vehicle) => (point.speed ?? 0) > (rail ? 3 : .5)
      if (old && old.to.lat === vehicle.lat && old.to.lng === vehicle.lng && old.to.bearing === vehicle.bearing && old.to.status === vehicle.status && old.to.signalLost === vehicle.signalLost
        && old.shapeId === shapeId && old.to.tripId === vehicle.tripId && moving(vehicle) === moving(old.to) && old.to.route?.type === vehicle.route?.type) {
        return [vehicle.id, { ...old, to: vehicle }]
      }
      const continuing = old && old.to.tripId === vehicle.tripId && old.to.route?.type === vehicle.route?.type
      const from = continuing ? positionAt(old, rail ? now : busClock.current) : vehicle
      if (!rail) {
        const plan = confirmedBusPlayback(continuing ? old.target : undefined, vehicle, from, shape)
        if (plan.ignored && continuing) return [vehicle.id, { ...old, to: vehicle }]
        if (plan.duration === 0 && continuing && (from.lat !== vehicle.lat || from.lng !== vehicle.lng)) {
          const pose = busPoses.current.get(vehicle.id)
          if (pose) busPoses.current.set(vehicle.id, { lat: vehicle.lat, lng: vehicle.lng, bearing: pose.bearing })
          const wheel = wheels.current.get(vehicle.id)
          if (wheel) wheels.current.set(vehicle.id, { ...wheel, position: vehicle })
        }
        return [vehicle.id, { from, to: vehicle, target: plan.target, path: plan.path, start: busClock.current, shapeId, duration: plan.duration }]
      }
      const predicted = predictFirstPosition(vehicle, nowUtc, FIRST_PLAYBACK_MS, shape, rail)
      const moves = predicted.lat !== vehicle.lat || predicted.lng !== vehicle.lng
      const target = moves && continuing ? vehicleMotionCorrection(from, vehicle, nowUtc, FIRST_PLAYBACK_MS, shape, rail) : predicted
      const correction = moves && continuing ? vehicleMotionCorrection(from, vehicle, nowUtc, PLAYBACK_MS, shape, rail) : undefined
      const path = shape && pathBetweenVehiclePoints(shape, from, correction ?? target, { rail })
      const tail = shape && correction && pathBetweenVehiclePoints(shape, correction, target, { rail })
      const bearing = rail && !path && continuing ? tramFallbackBearing(old.to, vehicle, from.bearing) : undefined
      return [vehicle.id, { from, to: vehicle, target: bearing === undefined ? target : { ...target, bearing }, start: now, shapeId,
        duration: moves ? FIRST_PLAYBACK_MS : old ? PLAYBACK_MS : 0,
        correction: correction && bearing !== undefined ? { ...correction, bearing } : correction, path,
        tail }]
    }))
    tracks.current = next
    for (const id of trails.current.keys()) if (!next.has(id)) trails.current.delete(id)
    for (const id of tramPoses.current.keys()) if (!next.has(id)) tramPoses.current.delete(id)
    for (const id of busPoses.current.keys()) if (!next.has(id)) busPoses.current.delete(id)
    for (const id of wheels.current.keys()) if (!next.has(id)) wheels.current.delete(id)
    const trackList = Array.from(next.values())
    let raf = 0
    let last = -Infinity
    let clockSample = now
    const tick = (time: number) => {
      const railTrack = (track: Track) => track.to.route?.type === 'Tram'
      const done = trackList.every(track => (railTrack(track) ? time : busClock.current) - track.start >= track.duration)
      if (done || time - last >= FRAME_MS) {
        busClock.current = advanceBusClock(busClock.current, time - clockSample)
        clockSample = time
        last = time
        const positions = trackList.map(track => {
          const sample = railTrack(track) ? time : busClock.current
          const point = { ...track.to, ...positionAt(track, sample) }
          if (point.route?.type === 'Tram') return point
          if (sample - track.start < track.duration && (point.lat !== track.target.lat || point.lng !== track.target.lng)) point.dwelling = false
          const pose = advanceBusPose(point, busPoses.current.get(point.id), track.shapeId ? shapes.get(track.shapeId) : undefined)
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