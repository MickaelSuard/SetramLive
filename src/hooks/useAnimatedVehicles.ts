import { useEffect, useMemo, useRef, useState } from 'react'
import type { StaticNetwork, Vehicle } from '../types/transit'
import { feedNow } from '../utils/feedClock'
import { advancePlayhead, DISPLAY_DELAY_MS, drawnVehicle, receiveFix } from '../utils/playback'
import type { Timeline } from '../utils/playback'
import { advanceBusPose } from '../utils/vehicle'
import type { VehiclePosition } from '../utils/vehicle'
import { advanceTramPose } from '../utils/vehicleModels'
import type { TramPose } from '../utils/vehicleModels'

export type AnimatedVehicle = Vehicle & VehiclePosition & { trail?: readonly VehiclePosition[]; steering?: number; wheelPhase?: number; tramPose?: TramPose }
type WheelState = { position: VehiclePosition; tripId?: string; phase: number; steering: number }
const FRAME_MS = 50 // Bound GeoJSON worker traffic and Leaflet updates to 20 Hz.
/** Vehicles need the routes to be set in motion: draw them together, unless the network is slow to come. */
const NETWORK_WAIT_MS = 6_000

/** Replays every vehicle's confirmed fixes, `DISPLAY_DELAY_MS` late. `shown` picks those to draw; the others keep their history. */
export function useAnimatedVehicles(vehicles: Vehicle[], shown: Vehicle[], traceTrams = false, enabled = true, network?: StaticNetwork) {
  const timelines = useRef(new Map<string, Timeline>())
  const trails = useRef(new Map<string, VehiclePosition[]>())
  const tramPoses = useRef(new Map<string, TramPose>())
  const busPoses = useRef(new Map<string, VehiclePosition>())
  const wheels = useRef(new Map<string, WheelState>())
  const visible = useRef(new Set<string>())
  const changed = useRef(true)
  const started = useRef(false)
  const [waited, setWaited] = useState(false)
  const active = enabled && (waited || Boolean(network))
  const [frame, setFrame] = useState<AnimatedVehicle[]>([])
  const shapes = useMemo(() => new Map(network?.shapes.map(shape => [shape.id, shape])), [network])

  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), NETWORK_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    visible.current = new Set(shown.map(({ id }) => id))
    changed.current = true
  }, [shown])

  useEffect(() => {
    // Until something is drawn, start again from the latest fix: it can now be placed on its route.
    const prior = started.current || !network ? timelines.current : new Map<string, Timeline>()
    const next = new Map<string, Timeline>()
    for (const vehicle of vehicles) {
      const old = prior.get(vehicle.id)
      const shapeId = vehicle.tripId ? network?.tripShapeIds[vehicle.tripId] : undefined
      const timeline = receiveFix(old, vehicle, feedNow(), shapeId, shapeId ? shapes.get(shapeId) : undefined)
      if (timeline) next.set(vehicle.id, timeline)
      // A history that starts over must not leave its trail or its heading behind.
      if (old && timeline?.fixes[0].time !== old.fixes[0].time) for (const history of [trails, tramPoses, busPoses, wheels]) history.current.delete(vehicle.id)
    }
    timelines.current = next
    changed.current = true
    for (const history of [trails, tramPoses, busPoses, wheels]) for (const id of history.current.keys()) if (!next.has(id)) history.current.delete(id)
  }, [vehicles, network, shapes])

  useEffect(() => {
    if (!active) return
    let raf = 0
    // The first frame goes straight to the right moment, however long the map took to load.
    let last = started.current ? performance.now() : -Infinity
    started.current = true
    const drawn = new Map<string, string>()
    const tick = (time: number) => {
      raf = requestAnimationFrame(tick)
      if (time - last >= FRAME_MS) {
        const elapsed = time - last
        last = time
        const target = feedNow() - DISPLAY_DELAY_MS
        for (const timeline of timelines.current.values()) advancePlayhead(timeline, target, elapsed)
        const points = Array.from(timelines.current.values()).filter(({ vehicle }) => visible.current.has(vehicle.id)).map((timeline) => ({ timeline, point: drawnVehicle(timeline) }))
        // At night, or when everything is at a stop, there is nothing to redraw.
        for (const { point } of points) {
          const key = `${point.lat},${point.lng},${point.dwelling}`
          if (drawn.get(point.id) !== key) { drawn.set(point.id, key); changed.current = true }
        }
        if (!changed.current) return
        changed.current = false
        const positions = points.map(({ timeline, point }) => {
          if (point.route?.type === 'Tram') return point
          const pose = advanceBusPose(point, busPoses.current.get(point.id), timeline.shapeId ? shapes.get(timeline.shapeId)?.points : undefined)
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
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [traceTrams, active, shapes])

  return frame
}