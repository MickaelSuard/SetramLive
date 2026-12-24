import { useEffect, useRef, useState } from 'react'
import type { StaticNetwork, Vehicle } from '../types/transit'
import type { FleetPlayback } from '../utils/fleetPlayback'
import { drawnVehicle } from '../utils/playback'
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
export function useAnimatedVehicles(playback: FleetPlayback, shown: Vehicle[], traceTrams = false, enabled = true, network?: StaticNetwork) {
  const trails = useRef(new Map<string, VehiclePosition[]>())
  const tramPoses = useRef(new Map<string, TramPose>())
  const busPoses = useRef(new Map<string, VehiclePosition>())
  const wheels = useRef(new Map<string, WheelState>())
  const visible = useRef(new Set<string>())
  const [waited, setWaited] = useState(false)
  const active = enabled && (waited || Boolean(network))
  const [frame, setFrame] = useState<AnimatedVehicle[]>([])

  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), NETWORK_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    visible.current = new Set(shown.map(({ id }) => id))
    playback.touch()
  }, [playback, shown])

  useEffect(() => {
    if (!active) return
    let raf = 0
    // The first frame goes straight to the right moment, however long the map took to load.
    let last = playback.running ? performance.now() : -Infinity
    const drawn = new Map<string, string>()
    const tick = (time: number) => {
      raf = requestAnimationFrame(tick)
      if (time - last >= FRAME_MS) {
        last = time
        const gone = playback.step(), { timelines, shapes } = playback
        // A history that starts over must not leave its trail or its heading behind.
        for (const history of [trails, tramPoses, busPoses, wheels]) for (const id of history.current.keys()) if (gone(id)) history.current.delete(id)
        const points = Array.from(timelines.values()).filter(({ vehicle }) => visible.current.has(vehicle.id)).map((timeline) => ({ timeline, point: drawnVehicle(timeline) }))
        // At night, or when everything is at a stop, there is nothing to redraw.
        for (const { point } of points) {
          const key = `${point.lat},${point.lng},${point.dwelling}`
          if (drawn.get(point.id) !== key) { drawn.set(point.id, key); playback.touch() }
        }
        if (!playback.settle()) return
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
  }, [traceTrams, active, playback])

  return frame
}