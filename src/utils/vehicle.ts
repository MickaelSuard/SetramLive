import type { LatLng, RealtimeSnapshot, StaticNetwork, TripStop, Vehicle } from '../types/transit'

const FLEET_GRACE_MS = 60_000
/** The one being looked at stays much longer: a tram says nothing for 6 to 11 minutes while it rests at the end of its line. */
const WATCHED_GRACE_MS = 20 * 60_000
/** The feed drops a running vehicle for one or two packets now and then: only the age of its last fix tells it is lost. */
const SIGNAL_LOST_MS = 45_000
const WAITING_KMH = 3
type FleetState = { entries: Map<string, { vehicle: Vehicle; seenAt: number }>; vehicles: Vehicle[]; feedTimestamp?: number }

export function reconcileFleet(previous: FleetState | undefined, snapshot: RealtimeSnapshot, feedFailed = false, watched: string | null = null): FleetState {
  const entries = new Map(previous?.entries)
  const lastFeed = previous?.feedTimestamp
  const stamp = snapshot.feedTimestamp
  const newer = !previous || stamp === undefined || lastFeed === undefined || stamp > lastFeed
  const older = stamp !== undefined && lastFeed !== undefined && stamp < lastFeed
  for (const vehicle of feedFailed || older ? [] : snapshot.vehicles) {
    const old = entries.get(vehicle.id)
    const outdated = old?.vehicle.timestamp !== undefined && vehicle.timestamp !== undefined && vehicle.timestamp < old.vehicle.timestamp
    const newPoint = vehicle.timestamp !== undefined && old?.vehicle.timestamp !== undefined && vehicle.timestamp > old.vehicle.timestamp
    if (outdated || (!newer && !old)) continue
    if (!newer && !newPoint && old) {
      entries.set(vehicle.id, { ...old, vehicle: { ...old.vehicle, route: vehicle.route ?? old.vehicle.route,
        stopName: vehicle.stopName ?? old.vehicle.stopName, destination: vehicle.destination ?? old.vehicle.destination,
        upcomingStops: vehicle.upcomingStops ?? old.vehicle.upcomingStops, atTerminus: vehicle.atTerminus || old.vehicle.atTerminus } })
      continue
    }
    entries.set(vehicle.id, { vehicle, seenAt: snapshot.fetchedAt })
  }
  const vehicles: Vehicle[] = []
  for (const [id, entry] of entries) {
    if (snapshot.fetchedAt - entry.seenAt >= (id === watched ? WATCHED_GRACE_MS : FLEET_GRACE_MS)) { entries.delete(id); continue }
    const lastFix = entry.vehicle.timestamp === undefined ? entry.seenAt : Math.min(entry.seenAt, entry.vehicle.timestamp * 1000)
    // Vehicles say nothing while they wait at the end of the line: that is a break, not a lost signal.
    const silent = snapshot.fetchedAt - lastFix > SIGNAL_LOST_MS, waiting = silent && Boolean(entry.vehicle.atTerminus) && (entry.vehicle.speed ?? 0) <= WAITING_KMH, signalLost = silent && !waiting
    const vehicle = { ...entry.vehicle, signalLost, waiting, dwelling: isDwellingAtStop({ ...entry.vehicle, signalLost }, snapshot.fetchedAt) }
    entries.set(id, { ...entry, vehicle })
    vehicles.push(vehicle)
  }
  vehicles.sort((a, b) => ((a.route?.sortOrder ?? 99999) - (b.route?.sortOrder ?? 99999)) || a.label.localeCompare(b.label, 'fr', { numeric: true }))
  return { entries, vehicles, feedTimestamp: newer && !feedFailed ? stamp ?? lastFeed : lastFeed }
}

export type VehiclePosition = Pick<Vehicle, 'lat' | 'lng' | 'bearing'> & { alongRoute?: (metres: number) => VehiclePosition }

export function tramFallbackBearing(from: VehiclePosition, to: VehiclePosition, current = from.bearing) {
  const north = (to.lat - from.lat) * 111_320
  const east = (to.lng - from.lng) * Math.cos(to.lat * Math.PI / 180) * 111_320
  const distance = Math.hypot(north, east)
  if (distance < 7 || distance > 240) return current ?? to.bearing
  return (Math.atan2(east, north) * 180 / Math.PI + 360) % 360
}

const routeCache = new WeakMap<readonly LatLng[], { segments: Segment[]; total: number; scale: number }>()
type Segment = { a: LatLng; north: number; east: number; length: number; start: number; bearing: number }
function indexRoute(points: readonly LatLng[]) {
  const cached = routeCache.get(points)
  if (cached) return cached
  const scale = 111_320 * Math.cos((points[0]?.lat ?? 0) * Math.PI / 180)
  const segments: Segment[] = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const east = (b.lng - a.lng) * scale, north = (b.lat - a.lat) * 111_320
    const length = Math.hypot(north, east)
    if (length < .1) continue
    segments.push({ a, north, east, length, start: total, bearing: (Math.atan2(east, north) * 180 / Math.PI + 360) % 360 })
    total += length
  }
  const route = { segments, total, scale }
  routeCache.set(points, route)
  return route
}

function projectToRoute(route: ReturnType<typeof indexRoute>, position: VehiclePosition, useGpsBearing = true, requireUnique = true, limit = 20) {
  let best: { distance: number; offset: number } | undefined
  let alternative: typeof best
  for (const segment of route.segments) {
    if (useGpsBearing && position.bearing !== undefined && Math.cos((position.bearing - segment.bearing) * Math.PI / 180) < .25) continue
    const x = (position.lng - segment.a.lng) * route.scale, y = (position.lat - segment.a.lat) * 111_320
    if (Math.abs(x) > segment.length + limit || Math.abs(y) > segment.length + limit) continue
    const t = Math.max(0, Math.min(1, (x * segment.east + y * segment.north) / segment.length ** 2))
    const distance = Math.hypot(x - t * segment.east, y - t * segment.north)
    if (distance > limit) continue
    const candidate = { distance, offset: segment.start + t * segment.length }
    if (!best || distance < best.distance) {
      if (best && Math.abs(best.offset - candidate.offset) > 60) alternative = best
      best = candidate
    } else if (Math.abs(best.offset - candidate.offset) > 60 && (!alternative || distance < alternative.distance)) alternative = candidate
  }
  if (requireUnique && best && alternative && Math.abs(best.offset - alternative.offset) > 60 && alternative.distance <= best.distance + 4) return undefined
  return best
}

function routePosition(route: ReturnType<typeof indexRoute>, offset: number): VehiclePosition {
  let low = 0, high = route.segments.length - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    const segment = route.segments[mid]
    if (offset >= segment.start + segment.length) low = mid + 1
    else high = mid
  }
  const segment = route.segments[low]
  const t = (offset - segment.start) / segment.length
  return { lat: segment.a.lat + t * segment.north / 111_320, lng: segment.a.lng + t * segment.east / route.scale, bearing: segment.bearing }
}

/** Metres from the start of a route to a place beside it; with `around`, only that stretch is searched. */
export function offsetOnRoute(points: readonly LatLng[], place: LatLng, limit: number, [from, to]: readonly [number, number] = [0, Infinity]) {
  const route = indexRoute(points)
  let best: { distance: number; offset: number } | undefined
  for (const segment of route.segments) {
    if (segment.start + segment.length < from || segment.start > to) continue
    const x = (place.lng - segment.a.lng) * route.scale, y = (place.lat - segment.a.lat) * 111_320
    if (Math.abs(x) > segment.length + limit || Math.abs(y) > segment.length + limit) continue
    const t = Math.max(0, Math.min(1, (x * segment.east + y * segment.north) / segment.length ** 2)), distance = Math.hypot(x - t * segment.east, y - t * segment.north)
    if (distance <= limit && (!best || distance < best.distance)) best = { distance, offset: segment.start + t * segment.length }
  }
  return best
}
/** Every time a route passes by a place: metres from its start, and how far aside. */
export function passesNear(points: readonly LatLng[], place: LatLng, limit: number) {
  const route = indexRoute(points), passes: Array<{ offset: number; distance: number }> = []
  for (const segment of route.segments) {
    const x = (place.lng - segment.a.lng) * route.scale, y = (place.lat - segment.a.lat) * 111_320
    if (Math.abs(x) > segment.length + limit || Math.abs(y) > segment.length + limit) continue
    const t = Math.max(0, Math.min(1, (x * segment.east + y * segment.north) / segment.length ** 2)), distance = Math.hypot(x - t * segment.east, y - t * segment.north)
    if (distance > limit) continue
    const offset = segment.start + t * segment.length, last = passes[passes.length - 1]
    if (!last || offset - last.offset > 100) passes.push({ offset, distance })
    else if (distance < last.distance) passes[passes.length - 1] = { offset, distance }
  }
  return passes
}
export const routeLength = (points: readonly LatLng[]) => indexRoute(points).total

/** The place that many metres along a route, heading the way the route runs there. */
export function placeOnRoute(points: readonly LatLng[], offset: number): VehiclePosition {
  const route = indexRoute(points)
  const sample = (metres: number) => routePosition(route, Math.max(0, Math.min(route.total, metres)))
  const at = (metres: number): VehiclePosition => {
    const a = sample(metres - 8), b = sample(metres + 8)
    return { ...sample(metres), bearing: (Math.atan2((b.lng - a.lng) * route.scale, (b.lat - a.lat) * 111_320) * 180 / Math.PI + 360) % 360 }
  }
  return { ...at(offset), alongRoute: (metres) => at(offset + metres) }
}

export function matchTramFix<T extends VehiclePosition & Pick<Vehicle, 'timestamp'>>(points: readonly LatLng[], raw: T, previous?: VehiclePosition & Pick<Vehicle, 'timestamp'>): T | undefined {
  const route = indexRoute(points)
  const prior = previous && projectToRoute(route, previous, false, true, 1)
  // A tram cannot leave its rails: between buildings a fix 40 to 90 m aside still tells how far along it is,
  // as long as the progress since the last confirmed fix (checked below) is plausible.
  const match = projectToRoute(route, raw, false, true, 35) ?? (prior && projectToRoute(route, raw, false, true, 90))
  if (!match) return undefined
  if (prior) {
    const elapsed = (raw.timestamp ?? 0) - (previous?.timestamp ?? 0)
    const advance = match.offset - prior.offset
    if (elapsed < 0 || advance < -12 || (elapsed > 0 && advance > Math.min(600, elapsed * 22 + 35))) return undefined
    if (advance < 0) return { ...raw, ...routePosition(route, prior.offset) }
  }
  return { ...raw, ...routePosition(route, match.offset) }
}

type BusPosition = VehiclePosition & Pick<Vehicle, 'speed' | 'dwelling' | 'signalLost'>

export function advanceBusPose(point: BusPosition, previous?: VehiclePosition, shape?: readonly LatLng[]): VehiclePosition {
  const { lat, lng } = point
  if (!previous) {
    const route = shape && indexRoute(shape)
    const projection = route && projectToRoute(route, point, false)
    const bearing = route && projection && projection.distance <= 12
      ? routePosition(route, projection.offset).bearing : point.bearing
    return { lat, lng, bearing }
  }
  const east = (lng - previous.lng) * Math.cos(lat * Math.PI / 180) * 111_320
  const north = (lat - previous.lat) * 111_320
  const travelled = Math.hypot(east, north)
  if (point.dwelling || point.signalLost || travelled > 45) return { lat, lng, bearing: previous.bearing }
  // Accumulate small steps; the state position is only an orientation reference, not a map coordinate.
  if (travelled < ((point.speed ?? 0) > 3 ? .25 : 2)) return previous
  const movement = (Math.atan2(east, north) * 180 / Math.PI + 360) % 360
  const tangent = point.alongRoute?.(0).bearing
  const turn = (a: number, b: number) => ((b - a + 540) % 360) - 180
  const target = tangent !== undefined && Math.abs(turn(movement, tangent)) <= 55 ? tangent : movement
  const old = previous.bearing ?? target
  const limit = Math.min(7, 4 * travelled)
  return { lat, lng, bearing: (old + Math.max(-limit, Math.min(limit, turn(old, target))) + 360) % 360 }
}

export function pathBetweenVehiclePoints(points: readonly LatLng[], from: VehiclePosition, to: VehiclePosition,
  { rail = false }: { rail?: boolean } = {}) {
  const route = indexRoute(points)
  const distance = (a: VehiclePosition, b: VehiclePosition) => Math.hypot((b.lat - a.lat) * 111_320, (b.lng - a.lng) * route.scale)
  const direct = distance(from, to)
  type Match = ReturnType<typeof projectToRoute>
  const forward = (a: Match, b: Match) => a && b && (rail ? b.offset >= a.offset : b.offset > a.offset) && b.offset - a.offset <= Math.min(600, direct * 2.5 + 20)
  let start = projectToRoute(route, from, !rail), end = projectToRoute(route, to, !rail)
  let ignoreGpsBearing = rail
  if (!rail && !forward(start, end)) {
    // Drop a noisy heading only when both samples are close to one unambiguous forward path.
    const a = projectToRoute(route, from, false), b = projectToRoute(route, to, false)
    if (a && b && a.distance <= 12 && b.distance <= 12 && forward(a, b)) {
      start = a; end = b; ignoreGpsBearing = true
    }
  }
  if (!forward(start, end)) return undefined
  if (!start || !end) return undefined
  return routeStretch(route, start.offset, end.offset, from, to, rail, ignoreGpsBearing)
}

/**
 * The stretch of route a moving vehicle has just covered before its first known fix: the reported speed over the last
 * 20 s matches the distance really covered within some 15 m. It ends on the fix and never goes past it.
 */
export function pathLeadingTo(points: readonly LatLng[], to: VehiclePosition, metres: number, rail = false, heading = to.bearing) {
  const route = indexRoute(points)
  const end = projectToRoute(route, to, !rail)
  if (!end) return undefined
  // A tram heading the other way than its announced trip did not come from there.
  if (rail && heading !== undefined && Math.cos((heading - (routePosition(route, end.offset).bearing ?? 0)) * Math.PI / 180) < 0) return undefined
  const offset = Math.max(0, end.offset - metres)
  if (end.offset - offset < 1) return undefined
  return routeStretch(route, offset, end.offset, routePosition(route, offset), to, rail, true)
}

function routeStretch(route: ReturnType<typeof indexRoute>, startOffset: number, endOffset: number, from: VehiclePosition, to: VehiclePosition, rail: boolean, ignoreGpsBearing: boolean) {
  const first = routePosition(route, startOffset), last = routePosition(route, endOffset)
  const sample = (offset: number, displacement = 0) => routePosition(route, Math.max(0, Math.min(route.total, offset + displacement)))
  const heading = (offset: number) => {
    const a = sample(offset, -8), b = sample(offset, 8)
    return (Math.atan2((b.lng - a.lng) * route.scale, (b.lat - a.lat) * 111_320) * 180 / Math.PI + 360) % 360
  }
  const diff = (from: number, to: number) => ((to - from + 540) % 360) - 180
  const startHeading = heading(startOffset), endHeading = heading(endOffset)
  return (t: number) => {
    t = Math.max(0, Math.min(1, t))
    const offset = startOffset + t * (endOffset - startOffset)
    const point = sample(offset)
    const enter = Math.max(0, 1 - t * 5), exit = Math.max(0, 1 - (1 - t) * 5)
    const stationary = rail && endOffset === startOffset
    return { ...point, lat: stationary ? from.lat + (to.lat - from.lat) * t : point.lat + (from.lat - first.lat) * enter + (to.lat - last.lat) * exit,
      lng: stationary ? from.lng + (to.lng - from.lng) * t : point.lng + (from.lng - first.lng) * enter + (to.lng - last.lng) * exit,
      bearing: ignoreGpsBearing ? heading(offset) : (heading(offset) + diff(startHeading, from.bearing ?? startHeading) * enter + diff(endHeading, to.bearing ?? endHeading) * exit + 360) % 360,
      alongRoute: (metres: number) => {
        const distance = Math.max(0, Math.min(route.total, offset + metres))
        return { ...sample(distance), bearing: heading(distance) }
      } }
  }
}

export function guardBusPlayback(points: readonly LatLng[], observedFrom: VehiclePosition, observedTo: VehiclePosition,
  drawn: VehiclePosition, firstTarget: VehiclePosition, finalTarget = firstTarget,
  firstPath?: ReturnType<typeof pathBetweenVehiclePoints>, tailPath?: ReturnType<typeof pathBetweenVehiclePoints>) {
  const route = indexRoute(points)
  const distanceToRoute = (point: VehiclePosition) => projectToRoute(route, point, false, false)?.distance ?? Infinity
  const unsafeStraight = (from: VehiclePosition, to: VehiclePosition) => {
    const distance = Math.hypot((to.lat - from.lat) * 111_320, (to.lng - from.lng) * route.scale)
    const samples = Math.min(80, Math.max(2, Math.ceil(distance / 6)))
    for (let i = 0; i <= samples; i++) {
      if (distanceToRoute(interpolateVehicle(from, to, i / samples)) > 15) return true
    }
    return false
  }
  if (distanceToRoute(observedFrom) > 12 || distanceToRoute(observedTo) > 12) return undefined
  const unsafeFirst = !(firstPath ?? pathBetweenVehiclePoints(points, drawn, firstTarget)) && unsafeStraight(drawn, firstTarget)
  const unsafeTail = finalTarget !== firstTarget && !(tailPath ?? pathBetweenVehiclePoints(points, firstTarget, finalTarget)) && unsafeStraight(firstTarget, finalTarget)
  if (!unsafeFirst && !unsafeTail) return undefined
  // The prediction has no safe continuation. Prefer a route to the actual reading;
  // if none can be validated, show that reading without inventing the crossing in between.
  const path = distanceToRoute(drawn) <= 12 ? pathBetweenVehiclePoints(points, drawn, observedTo) : undefined
  return { target: observedTo, path }
}

type BusFix = BusPosition & Pick<Vehicle, 'timestamp'>

/**
 * True when a new fix cannot continue the previous one: nothing was received for a while (locked phone, feed outage),
 * or fixes kept being rejected until the vehicle got too far for any path.
 */
export function playbackExpired(target: LatLng & Pick<Vehicle, 'timestamp'>, lastReceived: number | undefined, received: LatLng & Pick<Vehicle, 'timestamp'>) {
  const now = received.timestamp
  if (now === undefined || target.timestamp === undefined || now - target.timestamp <= 45) return false
  const away = Math.hypot(received.lat - target.lat, (received.lng - target.lng) * Math.cos(received.lat * Math.PI / 180)) * 111_320
  return away > (now - (lastReceived ?? now) > 45 ? 60 : 600)
}

/**
 * Way between two consecutive fixes, or `undefined` when the new one must not be drawn. `stay` marks a small step back:
 * position noise around a vehicle that has not moved, which still proves where it was at that time.
 */
export function confirmedSegment(previous: BusFix, received: BusFix, shape?: readonly LatLng[], rail = false): { path?: ReturnType<typeof pathBetweenVehiclePoints>; stay?: boolean } | undefined {
  const elapsed = (received.timestamp ?? 0) - (previous.timestamp ?? 0)
  const distance = Math.hypot((received.lat - previous.lat) * 111_320, (received.lng - previous.lng) * Math.cos(received.lat * Math.PI / 180) * 111_320)
  if (previous.timestamp !== undefined && received.timestamp !== undefined && distance > elapsed * 28 + 60) return undefined
  if (shape) {
    const route = indexRoute(shape)
    const last = projectToRoute(route, previous, false), next = projectToRoute(route, received, false)
    if (last && next && Math.max(last.distance, next.distance) <= 12 && last.offset - next.offset > .75 && last.offset - next.offset <= 30) {
      const backwards = (point: BusFix, offset: number) => point.bearing !== undefined
        && Math.cos((point.bearing - (routePosition(route, offset).bearing ?? 0)) * Math.PI / 180) < -.5
      if (rail || !backwards(previous, last.offset) || !backwards(received, next.offset) || (received.speed ?? 0) <= 3) return { stay: true }
    }
  }
  const path = shape && pathBetweenVehiclePoints(shape, previous, received, { rail })
  if (shape && !path && distance > 0 && guardBusPlayback(shape, previous, received, previous, received)) return undefined
  return { path }
}

export function isDwellingAtStop(vehicle: Pick<Vehicle, 'stopStatus' | 'stopId' | 'speed' | 'timestamp' | 'signalLost'>, now: number) {
  const age = vehicle.timestamp === undefined ? Infinity : now - vehicle.timestamp * 1000
  return !vehicle.signalLost && vehicle.stopStatus === 'stopped' && Boolean(vehicle.stopId)
    && vehicle.speed !== undefined && vehicle.speed >= 0 && vehicle.speed <= .5 && age >= -30_000 && age <= 40_000
}

export function interpolateVehicle(from: VehiclePosition, to: VehiclePosition, progress: number): VehiclePosition {
  if (progress <= 0) return from
  if (progress >= 1) return to
  const delta = from.bearing !== undefined && to.bearing !== undefined ? ((to.bearing - from.bearing + 540) % 360) - 180 : undefined
  return {
    lat: from.lat + (to.lat - from.lat) * progress,
    lng: from.lng + (to.lng - from.lng) * progress,
    bearing: delta === undefined ? to.bearing : (from.bearing! + delta * progress + 360) % 360,
  }
}

export function vehicleJourney(vehicle: Pick<Vehicle, 'tripId' | 'stopId' | 'stopSequence' | 'stopStatus'>,
  network?: Pick<StaticNetwork, 'tripsById' | 'tripStopsByTripId' | 'stopsById'>): { destination?: string; upcoming?: TripStop[] } {
  if (!vehicle.tripId || !network) return {}
  const trip = network.tripsById[vehicle.tripId]
  const stops = network.tripStopsByTripId[vehicle.tripId] ?? []
  const sequenceIndex = vehicle.stopSequence === undefined ? -1 : stops.findIndex(stop => stop.sequence === vehicle.stopSequence)
  const stopId = vehicle.stopId
  const station = stopId ? network.stopsById[stopId]?.parentStation ?? stopId : undefined
  const uniqueIndex = (match: (stop: TripStop) => boolean) => {
    const first = stops.findIndex(match)
    return first >= 0 && stops.findIndex((stop, i) => i > first && match(stop)) < 0 ? first : -1
  }
  const exact = stopId ? uniqueIndex(stop => stop.stopId === stopId) : -1
  const stationIndex = station ? uniqueIndex(stop => stop.stationId === station) : -1
  const index = sequenceIndex >= 0 ? sequenceIndex : exact >= 0 ? exact : stationIndex
  const current = stops[index]
  const destination = current?.headsign || trip?.headsign || stops.at(-1)?.name
  const firstUpcoming = index + (vehicle.stopStatus === 'stopped' ? 1 : 0)
  const upcoming = index < 0 ? undefined : stops.slice(firstUpcoming)
  return { ...(destination ? { destination } : {}), ...(upcoming ? { upcoming } : {}) }
}

const TERMINUS_M = 250
const terminals = new WeakMap<object, LatLng[]>()
/** Whether a place is at either end of the trip, or of any trip when it is unknown. */
export function isAtTerminus({ lat, lng, tripId }: LatLng & Pick<Vehicle, 'tripId'>, network?: Pick<StaticNetwork, 'tripStopsByTripId' | 'stopsById'>) {
  if (!network) return false
  const stops = tripId ? network.tripStopsByTripId[tripId] : undefined
  const near = (stop?: LatLng, reach = TERMINUS_M) => Boolean(stop) && Math.hypot(stop!.lat - lat, (stop!.lng - lng) * Math.cos(lat * Math.PI / 180)) * 111_320 < reach
  if (stops?.length) return near(network.stopsById[stops[0].stopId]) || near(network.stopsById[stops[stops.length - 1].stopId])
  let ends = terminals.get(network.tripStopsByTripId)
  if (!ends) {
    const ids = new Set(Object.values(network.tripStopsByTripId).flatMap((list) => list.length ? [list[0].stopId, list[list.length - 1].stopId] : []))
    ends = [...ids].flatMap((id) => network.stopsById[id] ?? [])
    terminals.set(network.tripStopsByTripId, ends)
  }
  return ends.some((stop) => near(stop, TERMINUS_M / 2))
}

export function getVehicleEmoji(vehicle: Pick<Vehicle, 'route' | 'routeId'>) {
  const isTram = vehicle.route?.type === 'Tram' || (!vehicle.route && vehicle.routeId?.startsWith('T'))

  return isTram ? '\u{1F68B}' : '\u{1F68C}'
}

export function formatDirection(vehicle: Pick<Vehicle, 'directionId'>, compact = false) {
  if (typeof vehicle.directionId !== 'number') {
    return compact ? 'S?' : 'Sens inconnu'
  }

  const directionNumber = vehicle.directionId + 1

  return compact ? `S${directionNumber}` : `Sens ${directionNumber}`
}
