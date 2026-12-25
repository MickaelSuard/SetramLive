import type { LatLng, Shape, Vehicle } from '../types/transit'
import { confirmedSegment, interpolateVehicle, matchTramFix, pathLeadingTo, playbackExpired, tramFallbackBearing } from './vehicle.ts'
import type { VehiclePosition } from './vehicle'

/**
 * Vehicles are drawn where they were this long ago. Fixes arrive 10 to 20 s apart: by then the next one is
 * nearly always known, so movement is replayed between two confirmed points instead of waiting or guessing.
 */
export const DISPLAY_DELAY_MS = 30_000
const MOVING_KMH = 3

type Fix = {
  /** On the feed's clock, in ms. */
  time: number
  vehicle: Vehicle
  position: VehiclePosition & Pick<Vehicle, 'timestamp'>
  onRails: boolean
  /** Way from the previous fix; a straight line when absent. */
  path?: (progress: number) => VehiclePosition
  /** Too far from the previous fix to be drawn as a journey. */
  jump?: boolean
}
export type Timeline = {
  vehicle: Vehicle
  shapeId?: string
  fixes: Fix[]
  playhead: number
  lastReceived: number
  /** Runs against its announced trip, as trams do around a terminus until the feed switches to the next trip. */
  reversed?: boolean
  /** Distance to the last accepted fix of the one rejected since. */
  strayed?: number
}

const reversals = new WeakMap<readonly LatLng[], LatLng[]>()
function backwards(points: LatLng[]) {
  const known = reversals.get(points) ?? [...points].reverse()
  reversals.set(points, known)
  return known
}
function metresBetween(a: LatLng, b: LatLng) {
  return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111_320
}

/** Adds the fix just received. Returns the same history when it brings nothing, `undefined` when it cannot be placed yet. */
export function receiveFix(old: Timeline | undefined, vehicle: Vehicle, now: number, shapeId?: string, geometry?: Shape): Timeline | undefined {
  const time = vehicle.timestamp === undefined ? now : vehicle.timestamp * 1000
  const last = old?.fixes.at(-1)
  if (old && last && time <= old.lastReceived) {
    // Same fix again, possibly with the line and destination that had not loaded yet.
    const fixes = time === last.time ? [...old.fixes.slice(0, -1), { ...last, vehicle }] : old.fixes
    return { ...old, vehicle, fixes }
  }
  const rail = vehicle.route?.type === 'Tram'
  const shape = geometry?.points
  const rails = rail && geometry?.mappedRails ? shape : undefined
  const begin = (): Timeline | undefined => {
    const match = rails && matchTramFix(rails, vehicle)
    // Trams turn round on tracks beyond the end of their trip: standing there, they are where they say.
    if (rails && !match && !(vehicle.atTerminus && (vehicle.speed ?? 0) <= MOVING_KMH)) return undefined
    const first: Fix = { time, vehicle, position: match ?? vehicle, onRails: Boolean(match) }
    // Nothing is known yet of the half minute before: let the vehicle drive up to this fix along its route, so that it
    // moves at once, and at the right moment, instead of waiting there for the next one.
    const due = Math.max(now, time) - DISPLAY_DELAY_MS
    const path = shape && time > due && (vehicle.speed ?? 0) > MOVING_KMH
      ? pathLeadingTo(shape, first.position, vehicle.speed! / 3.6 * (time - due) / 1000, rail, vehicle.bearing) : undefined
    return path ? { vehicle, shapeId, lastReceived: time, playhead: due, fixes: [{ ...first, time: due, position: path(0) }, { ...first, path }] }
      : { vehicle, shapeId, lastReceived: time, playhead: time, fixes: [first] }
  }
  if (!old || !last) return begin()

  const expired = playbackExpired(last.position, old.lastReceived / 1000, vehicle)
  if (expired && time - old.lastReceived > 45_000) return begin()
  const sameTrip = last.vehicle.tripId === vehicle.tripId
  const next: Timeline = { ...old, vehicle, shapeId, lastReceived: time, strayed: undefined, reversed: sameTrip && old.reversed }
  const previous = sameTrip && last.onRails && old.shapeId === shapeId && !expired ? last.position : undefined
  let way = shape && next.reversed ? backwards(shape) : shape
  let match = rails && way && matchTramFix(way, vehicle, previous)
  if (rails && way && !match) {
    // A rejected fix leaves a longer stretch to replay between its neighbours. Two in a row, each further
    // back along the rails, are not noise: the tram is running the other way.
    const strayed = metresBetween(vehicle, last.position)
    const opposite = way === shape ? backwards(rails) : rails
    if (previous && old.strayed !== undefined && strayed > old.strayed + 10) match = matchTramFix(opposite, vehicle, previous)
    if (!match) return { ...next, strayed }
    way = opposite
    next.reversed = !next.reversed
  }
  const position = match ?? vehicle
  if (expired) return { ...next, fixes: [...old.fixes, { time, vehicle, position, onRails: Boolean(match), jump: true }] }
  const segment = confirmedSegment(last.position, position, sameTrip ? way : undefined, rail)
  if (!segment) return next
  // Held at its last fix for want of news, as during a wait at a terminus: it leaves from there when it is due, at
  // 60 km/h at most, rather than dragging the whole wait behind it.
  if (old.playhead >= last.time) {
    const leaving = Math.min(now - DISPLAY_DELAY_MS, time - metresBetween(position, last.position) * 60)
    if (leaving > last.time) {
      next.playhead = leaving
      old = { ...old, fixes: [...old.fixes.slice(0, -1), { ...last, time: leaving }] }
    }
  }
  if (segment.stay) {
    const held = last.path?.(1)
    return { ...next, fixes: [...old.fixes, { ...last, time, vehicle, position: { ...last.position, timestamp: vehicle.timestamp }, path: held && (() => held), jump: false }] }
  }
  const bearing = rail && !match && !segment.path ? tramFallbackBearing(last.position, vehicle, last.position.bearing) : position.bearing
  return { ...next, fixes: [...old.fixes, { time, vehicle, position: { ...position, bearing }, onRails: Boolean(match), path: segment.path }] }
}

/**
 * Moves the playhead towards `target`, never past the last fix. A vehicle first seen standing, or off any known route,
 * starts at that fix and plays slowly until the delay is built up; one that fell behind plays a little faster.
 */
export function advancePlayhead(timeline: Timeline, target: number, elapsed: number) {
  const end = timeline.fixes[timeline.fixes.length - 1].time
  const late = target - timeline.playhead
  // With hardly anything left to replay, slow down like a vehicle would rather than freeze between two fixes.
  const ease = Math.max(.1, Math.min(1, (end - timeline.playhead) / 5_000))
  const rate = Math.max(.5, Math.min(1.5, 1 + late / 20_000)) * ease
  // Nobody was watching during a long pause: go straight to the right moment.
  const next = elapsed > 1_500 ? Math.max(timeline.playhead, target) : timeline.playhead + Math.max(0, elapsed) * rate
  timeline.playhead = Math.min(end, next)
  while (timeline.fixes.length > 2 && timeline.fixes[1].time <= timeline.playhead) timeline.fixes.shift()
}

/** Km/h of the movement on screen. The speed reported with a fix is the one before it leaves: 0 all the way out of a stop. */
function speedAt(at: (share: number) => LatLng, progress: number, seconds: number) {
  const second = 1 / Math.max(1, seconds), from = Math.max(0, Math.min(1 - second, progress - second / 2)), to = Math.min(1, from + second)
  const speed = metresBetween(at(from), at(to)) / (to - from) / seconds * 3.6
  // A parked vehicle still wanders by a metre or two from one fix to the next.
  return speed < 2 ? 0 : speed
}

/** What to draw at the playhead: the position, and the vehicle's state at that moment. */
export function drawnVehicle({ fixes, playhead, vehicle }: Timeline): Vehicle & VehiclePosition {
  let index = fixes.length - 1
  while (index > 0 && fixes[index].time > playhead) index--
  const from = fixes[index], to = fixes[index + 1]
  const progress = to ? Math.max(0, (playhead - from.time) / (to.time - from.time)) : 0
  // Fixes can hold whole vehicles: keep the position only.
  const at = (share: number): VehiclePosition => !to || to.jump ? { ...(from.path?.(1) ?? from.position) }
    : to.path?.(share) ?? interpolateVehicle(from.position, to.position, share)
  const { lat, lng, bearing, alongRoute } = at(progress)
  const moved = metresBetween({ lat, lng }, from.position)
  // Line and destination of the trip under way at that moment, once known.
  const shown = from.vehicle.route && from.vehicle.tripId !== vehicle.tripId ? from.vehicle : vehicle
  // The next stop at that moment, not the one half a minute later.
  const upcomingStops = shown === vehicle && from.vehicle.tripId === vehicle.tripId ? from.vehicle.upcomingStops ?? vehicle.upcomingStops : shown.upcomingStops
  // Alongside a stop, that one; not the next, which the feed already gives.
  const stopName = from.vehicle.dwelling && from.vehicle.stopName ? from.vehicle.stopName : shown.stopName
  return { ...shown, upcomingStops, stopName, signalLost: vehicle.signalLost, waiting: vehicle.waiting, dwelling: Boolean(from.vehicle.dwelling && moved < 3), speed: to && !to.jump ? speedAt(at, progress, (to.time - from.time) / 1000) : 0, lat, lng, bearing, alongRoute }
}
