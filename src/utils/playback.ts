import type { LatLng, Shape, Vehicle } from '../types/transit'
import { stopBeside, usualSpeed, whereNow } from './course.ts'
import type { Course } from './course'
import { confirmedSegment, interpolateVehicle, matchTramFix, offsetOnRoute, pathBetweenVehiclePoints, placeOnRoute, playbackExpired, tramFallbackBearing } from './vehicle.ts'
import type { VehiclePosition } from './vehicle'

/**
 * Vehicles are drawn where they should be now. A fix is some 10 s old when it arrives and the next one comes 10 to 20 s
 * later: in between, the vehicle goes on along its route at the usual pace of the place, then blends into the next fix.
 */
const MOVING_KMH = 3
/** Without news for longer than this, it waits where it is supposed to be. */
const HORIZON_S = 45
/** Further than this from where it should be, it is put there at once. */
const JUMP_M = 350
/** Metres per second no tram is seen to go beyond here. */
const TRAM_MOST = 50 / 3.6
const SHIFT_MS = 1_500

type Fix = {
  /** On the feed's clock, in ms. */
  time: number
  vehicle: Vehicle
  position: VehiclePosition & Pick<Vehicle, 'timestamp'>
  onRails: boolean
  /** Metres along the course; unknown away from it. */
  along?: number
  /** Since when it has been standing there. */
  still?: number
}
export type Timeline = {
  vehicle: Vehicle
  shapeId?: string
  /** The last fix that made sense. */
  fix: Fix
  lastReceived: number
  course?: Course
  /** On its course. */
  ride?: { at: number; speed: number; stop?: number; ahead: number }
  /** Off its course, where nothing can be foreseen: on its way to the last fix. */
  glide?: { from: VehiclePosition; start: number; end: number; now: number; path?: (progress: number) => VehiclePosition }
  /** Distance left to blend in after joining a course, in degrees. */
  shift?: LatLng
  /** Changes when the vehicle is put elsewhere at once: its trail no longer holds. */
  jumps: number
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
const isTram = (vehicle: Vehicle) => vehicle.route?.type === 'Tram'

/** How far along its course a fix is. A route may pass twice by the same place: go by the last fix, else by the next stop. */
function alongCourse(course: Course, fix: Fix, last?: Fix) {
  const { position, vehicle } = fix, limit = fix.onRails ? 3 : 35
  if (last?.along !== undefined) {
    const found = offsetOnRoute(course.points, position, limit, [last.along - 40, last.along + (fix.time - last.time) / 1000 * 22 + 60])
    if (found) return Math.max(last.along, found.offset)
  }
  const next = vehicle.upcomingStops?.[0], index = next ? course.stops.findIndex(({ index }) => course.calls[index]?.sequence === next.sequence) : -1
  const near = index < 0 ? undefined : offsetOnRoute(course.points, position, limit, [(course.stops[index - 1]?.at ?? 0) - 60, course.stops[index].at + 60])
  const found = near ?? offsetOnRoute(course.points, position, limit)
  if (!found) return undefined
  // Heading the other way, it is not on this trip yet.
  const heading = placeOnRoute(course.points, found.offset).bearing ?? 0
  return (vehicle.speed ?? 0) > MOVING_KMH && vehicle.bearing !== undefined && Math.cos((vehicle.bearing - heading) * Math.PI / 180) < -.5 ? undefined : found.offset
}

/** Where the vehicle should be at that time, from its last fix. */
function due({ course, fix }: Timeline, now: number) {
  const seconds = Math.max(0, Math.min(HORIZON_S, (now - fix.time) / 1000))
  return whereNow(course!, fix.along!, seconds, isTram(fix.vehicle), fix.still === undefined ? undefined : (fix.time - fix.still) / 1000)
}

function placed({ course, ride, glide, shift, fix }: Timeline): VehiclePosition {
  if (ride && course) {
    const place = placeOnRoute(course.points, ride.at)
    return shift ? { ...place, lat: place.lat + shift.lat, lng: place.lng + shift.lng } : place
  }
  if (!glide) return fix.position
  const progress = glide.end > glide.start ? Math.max(0, Math.min(1, (glide.now - glide.start) / (glide.end - glide.start))) : 1
  return glide.path?.(progress) ?? interpolateVehicle(glide.from, fix.position, progress)
}

/** Sets the vehicle off from where it is drawn towards what the new fix tells. */
function headFor(timeline: Timeline, now: number, before?: Timeline, way?: LatLng[]): Timeline {
  const { course, fix } = timeline, drawn = before && placed(before)
  if (course && fix.along !== undefined) {
    if (before?.ride && before.course?.points === course.points) return { ...timeline, ride: before.ride, glide: undefined }
    const aim = due(timeline, now), later = { at: Math.min(course.total, aim.at + 1) }
    let ride = { at: aim.at, speed: aim.stop === undefined ? due(timeline, now + 1000).at - aim.at : 0, stop: aim.stop, ahead: 0 }
    if (!drawn) return { ...timeline, ride, glide: undefined, shift: undefined }
    const joined = offsetOnRoute(course.points, drawn, 60, [Math.max(0, aim.at - JUMP_M), later.at + 60])
    if (joined) ride = { ...ride, at: joined.offset, speed: before.ride?.speed ?? ride.speed }
    const place = placeOnRoute(course.points, ride.at)
    return joined ? { ...timeline, ride, glide: undefined, shift: { lat: drawn.lat - place.lat, lng: drawn.lng - place.lng } }
      : { ...timeline, ride, glide: undefined, shift: undefined, jumps: timeline.jumps + 1 }
  }
  const rest = { ...timeline, ride: undefined, shift: undefined }
  if (!drawn) return { ...rest, glide: undefined }
  const metres = metresBetween(drawn, fix.position)
  if (metres > 500) return { ...rest, glide: undefined, jumps: timeline.jumps + 1 }
  // As long as the way took, so that it is still moving when the next fix comes.
  const seconds = Math.max(metres / 18, Math.min(20, Math.max(5, (fix.time - before.fix.time) / 1000)))
  const path = way && pathBetweenVehiclePoints(way, drawn, fix.position, { rail: isTram(fix.vehicle) })
  return { ...rest, glide: { from: { lat: drawn.lat, lng: drawn.lng, bearing: drawn.bearing }, start: now, end: now + seconds * 1000, now, path } }
}

/** Adds the fix just received. Returns the same history when it brings nothing, `undefined` when it cannot be placed yet. */
export function receiveFix(old: Timeline | undefined, vehicle: Vehicle, now: number, shapeId?: string, geometry?: Shape, course?: Course): Timeline | undefined {
  const time = vehicle.timestamp === undefined ? now : vehicle.timestamp * 1000
  const last = old?.fix
  if (old && last && time <= old.lastReceived) {
    // Same fix again, possibly with the line and destination that had not loaded yet.
    if (time !== last.time) return { ...old, vehicle }
    const same: Timeline = { ...old, vehicle, shapeId, course, fix: { ...last, vehicle } }
    if (!course || old.course?.points === course.points || old.reversed) return course === old.course ? same : { ...same, course: old.reversed ? undefined : course }
    same.fix.along = alongCourse(course, same.fix)
    return same.fix.along === undefined ? { ...same, course: old.course } : headFor(same, now, old)
  }
  const rail = isTram(vehicle), shape = geometry?.points, rails = rail && geometry?.mappedRails ? shape : undefined
  const settle = (next: Timeline, before?: Timeline, way?: LatLng[]) => {
    const { fix } = next, sameTrip = last && last.vehicle.tripId === vehicle.tripId
    if (next.course) fix.along = alongCourse(next.course, fix, sameTrip && !next.reversed ? last : undefined)
    if ((vehicle.speed ?? 0) <= MOVING_KMH) fix.still = last?.still !== undefined && metresBetween(last.position, fix.position) < 12 ? last.still : time
    return headFor(next, now, before, way)
  }
  const begin = (): Timeline | undefined => {
    const match = rails && matchTramFix(rails, vehicle)
    // Trams turn round on tracks beyond the end of their trip: standing there, they are where they say.
    if (rails && !match && !(vehicle.atTerminus && (vehicle.speed ?? 0) <= MOVING_KMH)) return undefined
    return settle({ vehicle, shapeId, lastReceived: time, course, jumps: (old?.jumps ?? -1) + 1, fix: { time, vehicle, position: match ?? vehicle, onRails: Boolean(match) } })
  }
  if (!old || !last) return begin()

  const expired = playbackExpired(last.position, old.lastReceived / 1000, vehicle)
  if (expired && time - old.lastReceived > 45_000 && metresBetween(placed(old), vehicle) > JUMP_M) return begin()
  const sameTrip = last.vehicle.tripId === vehicle.tripId
  const next: Timeline = { ...old, vehicle, lastReceived: time, strayed: undefined, reversed: sameTrip && old.reversed }
  const previous = sameTrip && last.onRails && old.shapeId === shapeId && !expired ? last.position : undefined
  let way = shape && next.reversed ? backwards(shape) : shape
  let match = rails && way && matchTramFix(way, vehicle, previous)
  if (rails && way && !match) {
    // Two rejected fixes in a row, each further back along the rails, are not noise: the tram is running the other way.
    const strayed = metresBetween(vehicle, last.position)
    const opposite = way === shape ? backwards(rails) : rails
    if (previous && old.strayed !== undefined && strayed > old.strayed + 10) match = matchTramFix(opposite, vehicle, previous)
    if (!match) return { ...next, strayed }
    way = opposite
    next.reversed = !next.reversed
  }
  const position = match ?? vehicle
  const segment = expired ? {} : confirmedSegment(last.position, position, sameTrip ? way : undefined, rail)
  if (!segment) return next
  Object.assign(next, { shapeId, course: next.reversed ? undefined : course })
  if (segment.stay) return settle({ ...next, fix: { ...last, time, vehicle, position: { ...last.position, timestamp: vehicle.timestamp } } }, old, way)
  const bearing = rail && !match && !segment.path ? tramFallbackBearing(last.position, vehicle, last.position.bearing) : position.bearing
  return settle({ ...next, fix: { time, vehicle, position: { ...position, bearing }, onRails: Boolean(match) } }, old, way)
}

/** Moves the vehicle on to `now`: like a driver, gently, and never backwards. */
export function advance(timeline: Timeline, now: number, elapsed: number) {
  if (timeline.glide) timeline.glide.now = now
  const { ride, course } = timeline
  if (!ride || !course) return
  const aim = due(timeline, now), gap = aim.at - ride.at, seconds = Math.max(0, elapsed) / 1000
  if (timeline.shift) {
    const left = Math.exp(-elapsed / SHIFT_MS), { lat, lng } = timeline.shift
    timeline.shift = Math.hypot(lat, lng) * left < 2e-6 || elapsed > 1_500 ? undefined : { lat: lat * left, lng: lng * left }
  }
  // Too far ahead for long: it was held up on the way.
  ride.ahead = gap < -80 ? ride.ahead + elapsed : 0
  const far = gap > JUMP_M || ride.ahead > 60_000
  // Nobody was watching during a long pause either: go straight to the right place.
  if (far || elapsed > 1_500) {
    if (far && elapsed <= 1_500) timeline.jumps++
    Object.assign(ride, { at: elapsed > 1_500 && !far ? Math.max(ride.at, aim.at) : aim.at, speed: 0, stop: aim.stop, ahead: 0 })
    return
  }
  const pace = aim.stop === undefined ? Math.max(0, due(timeline, now + 1000).at - aim.at) : 0, halted = pace < .3
  // Behind, it catches up; ahead, it slows down until the time comes.
  let wanted = gap < 0 ? pace * Math.max(0, 1 + gap / 30) : halted ? braking(gap) : Math.min(19, pace + Math.min(gap / 4, Math.sqrt(1.8 * gap)))
  // It calls at every stop it should not have left yet, and brakes in time.
  const gate = course.stops.findIndex(({ at }, k) => at >= ride.at - .3 && (aim.stop === k || aim.at < at)), left = gate < 0 ? Infinity : course.stops[gate].at - ride.at
  // Ahead of a vehicle seen standing just short of its stop, it waits there too.
  if (gap < 0 && left < 40) wanted = Math.max(wanted, braking(left))
  // Catching up must not look like racing: a little over what is usual here, no more.
  wanted = Math.min(wanted, braking(left), usualSpeed(course, ride.at) * 1.6 + 1, isTram(timeline.vehicle) ? TRAM_MOST : Infinity)
  ride.speed = Math.max(0, ride.speed + Math.max(-2 * seconds, Math.min(1.4 * seconds, wanted - ride.speed)))
  const end = Math.min(course.total, ride.at + left, halted && gap >= 0 ? aim.at : Infinity)
  ride.at = Math.max(ride.at, Math.min(end, ride.at + ride.speed * seconds))
  if (end - ride.at < .05) ride.speed = 0
  ride.stop = ride.speed ? undefined : left < .3 ? gate : aim.stop !== undefined && Math.abs(gap) < 3 ? aim.stop : undefined
}
/** The speed from which a vehicle can still stop within that distance. */
const braking = (metres: number) => Math.max(.6, Math.sqrt(2.4 * Math.max(0, metres)))

/**
 * Km/h to tell. The picture hurries to join the next fix, which the real vehicle does not: tell at most what is usual at
 * this place, or a little more when the vehicle itself said so. Away from its route only its own word is known.
 */
const told = (drawn: number, reported = 0, usual?: number) => Math.min(drawn, usual === undefined ? Math.max(reported, 20) : Math.min(Math.max(reported, usual), usual * 1.15))

/** What to draw now: the position, and the vehicle's state there. */
export function drawnVehicle(timeline: Timeline): Vehicle & VehiclePosition {
  const { course, ride, glide, fix, vehicle } = timeline, { lat, lng, bearing, alongRoute } = placed(timeline)
  const base = { ...vehicle, lat, lng, bearing, alongRoute }
  if (!ride || !course) {
    const moving = glide && glide.now < glide.end, metres = glide ? metresBetween(glide.from, fix.position) : 0
    const speed = moving && metres > 5 ? told(metres / (glide.end - glide.start) * 3600, fix.vehicle.speed) : 0
    return { ...base, dwelling: Boolean(vehicle.dwelling && !speed), speed }
  }
  const speed = ride.speed * 3.6 < 2 ? 0 : told(ride.speed * 3.6, fix.vehicle.speed, usualSpeed(course, ride.at) * 3.6)
  if (vehicle.tripId !== fix.vehicle.tripId || !course.calls.length) return { ...base, dwelling: Boolean(vehicle.dwelling && !speed), speed }
  const stop = speed ? -1 : ride.stop ?? stopBeside(course, ride.at), at = course.stops[stop]
  const passed = stop >= 0 ? stop : course.stops.findLastIndex((stop) => stop.at <= ride.at)
  const upcomingStops = course.calls.slice((course.stops[passed]?.index ?? -1) + 1)
  return { ...base, upcomingStops, stopName: at ? course.calls[at.index].name : upcomingStops[0]?.name ?? vehicle.stopName, dwelling: Boolean(at && !vehicle.signalLost), speed }
}
