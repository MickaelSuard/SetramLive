import type { LatLng, StaticNetwork, Vehicle } from '../types/transit'
import { alignLiveStops } from './livePassages.ts'
import type { LiveTrip } from './livePassages'

export type Racer = { vehicle: Vehicle; kmh: number; km: number }
type Raced = Pick<StaticNetwork, 'tripStopsByTripId' | 'tripShapeIds' | 'stopsById' | 'shapes'>

/** Shorter runs say more about one green light than about the vehicle. */
const MIN_KM = 1.5
const MIN_SECONDS = 300
const OFF_ROUTE_M = 120

/** Metres travelled along `points` at each stop, or `undefined` when a stop is not on the way. */
export function distancesAlong(points: readonly LatLng[], stops: readonly LatLng[]): number[] | undefined {
  if (points.length < 2) return undefined
  const east = 111_320 * Math.cos(points[0].lat * Math.PI / 180), north = 111_320
  const lengths = [0]
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot((points[i].lng - points[i - 1].lng) * east, (points[i].lat - points[i - 1].lat) * north))
  const reached: number[] = []
  let from = 0
  for (const stop of stops) {
    const start = reached.at(-1) ?? 0
    let best = Infinity, gap = Infinity, at = start, segment = from
    for (let i = from; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1]
      const dx = (b.lng - a.lng) * east, dy = (b.lat - a.lat) * north
      const x = (stop.lng - a.lng) * east, y = (stop.lat - a.lat) * north
      const length = lengths[i + 1] - lengths[i]
      // Never before the previous stop: the way back must not match the way out.
      const least = length ? Math.max(0, Math.min(1, (start - lengths[i]) / length)) : 0
      const t = Math.max(least, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)))
      const along = lengths[i] + t * length
      const off = Math.hypot(x - t * dx, y - t * dy)
      // Routes come back along the same street: prefer the first time they pass the stop.
      const cost = off + (along - start) * .02
      if (cost < best) { best = cost; gap = off; at = along; segment = i }
    }
    if (gap > OFF_ROUTE_M) return undefined
    reached.push(at)
    from = segment
  }
  return reached
}

const known = new WeakMap<object, { shapeId?: string; distances?: number[] }>()

/** Average speed of every vehicle since its trip began, stops included, fastest first. */
export function raceStandings(network: Raced, vehicles: readonly Vehicle[], live: ReadonlyMap<string, LiveTrip>, now: number): Racer[] {
  const racers: Racer[] = []
  for (const vehicle of vehicles) {
    const update = vehicle.tripId ? live.get(vehicle.tripId) : undefined
    const pattern = vehicle.tripId ? network.tripStopsByTripId[vehicle.tripId] : undefined
    if (!update || !pattern || update.canceled || vehicle.signalLost) continue
    const times = alignLiveStops(pattern, update.stops)
    const passed = (i: number) => Boolean(times[i]?.dueAt && !times[i]?.skipped && times[i]!.dueAt! <= now)
    const first = times.findIndex((_, i) => passed(i))
    const last = times.findLastIndex((_, i) => passed(i))
    const seconds = first < 0 ? 0 : times[last]!.dueAt! - times[first]!.dueAt!
    if (seconds < MIN_SECONDS) continue
    const shapeId = network.tripShapeIds[vehicle.tripId!]
    let way = known.get(pattern)
    if (!way || way.shapeId !== shapeId) {
      const points = network.shapes.find(({ id }) => id === shapeId)?.points
      const stops = pattern.map(({ stopId }) => network.stopsById[stopId])
      way = { shapeId, distances: points && stops.every(Boolean) ? distancesAlong(points, stops) : undefined }
      known.set(pattern, way)
    }
    if (!way.distances) continue
    const km = (way.distances[last] - way.distances[first]) / 1000
    if (km >= MIN_KM) racers.push({ vehicle, km, kmh: km / seconds * 3600 })
  }
  return racers.sort((a, b) => b.kmh - a.kmh)
}
