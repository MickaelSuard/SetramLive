import type { LatLng, RealtimeSnapshot, StaticNetwork, TripStop, Vehicle } from '../types/transit'

const FLEET_GRACE_MS = 35_000
type FleetState = { entries: Map<string, { vehicle: Vehicle; seenAt: number }>; vehicles: Vehicle[]; feedTimestamp?: number }

export function reconcileFleet(previous: FleetState | undefined, snapshot: RealtimeSnapshot, feedFailed = false): FleetState {
  const entries = new Map(previous?.entries)
  const lastFeed = previous?.feedTimestamp
  const stamp = snapshot.feedTimestamp
  const newer = !previous || stamp === undefined || lastFeed === undefined || stamp > lastFeed
  const older = stamp !== undefined && lastFeed !== undefined && stamp < lastFeed
  const seen = new Set<string>()
  for (const vehicle of feedFailed || older ? [] : snapshot.vehicles) {
    const old = entries.get(vehicle.id)
    const outdated = old?.vehicle.timestamp !== undefined && vehicle.timestamp !== undefined && vehicle.timestamp < old.vehicle.timestamp
    const newPoint = vehicle.timestamp !== undefined && old?.vehicle.timestamp !== undefined && vehicle.timestamp > old.vehicle.timestamp
    if (outdated || (!newer && !old)) continue
    seen.add(vehicle.id)
    if (!newer && !newPoint && old) {
      entries.set(vehicle.id, { ...old, vehicle: { ...old.vehicle, route: vehicle.route ?? old.vehicle.route,
        stopName: vehicle.stopName ?? old.vehicle.stopName, destination: vehicle.destination ?? old.vehicle.destination,
        upcomingStops: vehicle.upcomingStops ?? old.vehicle.upcomingStops } })
      continue
    }
    entries.set(vehicle.id, { vehicle, seenAt: snapshot.fetchedAt })
  }
  const vehicles: Vehicle[] = []
  for (const [id, entry] of entries) {
    if (snapshot.fetchedAt - entry.seenAt >= FLEET_GRACE_MS) { entries.delete(id); continue }
    const outdatedPoint = entry.vehicle.timestamp !== undefined && snapshot.fetchedAt - entry.vehicle.timestamp * 1000 > 30_000
    const signalLost = Boolean(outdatedPoint || (newer && !seen.has(id)) || feedFailed || entry.vehicle.signalLost)
    const vehicle = { ...entry.vehicle, signalLost, dwelling: isDwellingAtStop({ ...entry.vehicle, signalLost }, snapshot.fetchedAt) }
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

export function matchTramFix<T extends VehiclePosition & Pick<Vehicle, 'timestamp'>>(points: readonly LatLng[], raw: T, previous?: VehiclePosition & Pick<Vehicle, 'timestamp'>): T | undefined {
  const route = indexRoute(points)
  const match = projectToRoute(route, raw, false, true, 35)
  if (!match) return undefined
  const prior = previous && projectToRoute(route, previous, false, true, 1)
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
  { rail = false, via }: { rail?: boolean; via?: VehiclePosition } = {}) {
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
  if (!forward(start, end) && via) {
    // Two consecutive fixes can confirm a forward course while the marker is still behind them.
    const a = projectToRoute(route, from, false), b = projectToRoute(route, to, false), v = projectToRoute(route, via, false)
    if (a && b && v && Math.max(a.distance, b.distance, v.distance) <= 12
      && a.offset < v.offset && v.offset <= b.offset && b.offset - a.offset > 600
      && v.offset - a.offset <= distance(from, via) * 2.5 + 20
      && b.offset - v.offset <= Math.min(600, distance(via, to) * 2.5 + 20)) {
      start = a; end = b; ignoreGpsBearing = true
    } else return undefined
  } else if (!forward(start, end)) return undefined
  if (!start || !end) return undefined
  const first = routePosition(route, start.offset), last = routePosition(route, end.offset)
  const sample = (offset: number, displacement = 0) => routePosition(route, Math.max(0, Math.min(route.total, offset + displacement)))
  const heading = (offset: number) => {
    const a = sample(offset, -8), b = sample(offset, 8)
    return (Math.atan2((b.lng - a.lng) * route.scale, (b.lat - a.lat) * 111_320) * 180 / Math.PI + 360) % 360
  }
  const diff = (from: number, to: number) => ((to - from + 540) % 360) - 180
  const startHeading = heading(start.offset), endHeading = heading(end.offset)
  return (t: number) => {
    t = Math.max(0, Math.min(1, t))
    const offset = start.offset + t * (end.offset - start.offset)
    const point = sample(offset)
    const enter = Math.max(0, 1 - t * 5), exit = Math.max(0, 1 - (1 - t) * 5)
    const stationary = rail && end.offset === start.offset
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

export function advanceBusClock(clock: number, elapsed: number) {
  // Keep slow renderers close to wall time, but cap a single wake-up step
  // at about 5 m at the confirmed-playback speed limit.
  return clock + Math.max(0, Math.min(300, elapsed))
}

export function confirmedBusPlayback(previous: BusFix | undefined, received: BusFix, drawn: VehiclePosition,
  shape?: readonly LatLng[]) {
  return confirmedVehiclePlayback(previous, received, drawn, shape)
}

export function samePlaybackVehicle(previous: Pick<Vehicle, 'id'> | undefined, incoming: Pick<Vehicle, 'id'>) {
  return previous?.id === incoming.id
}

export function confirmedVehiclePlayback(previous: BusFix | undefined, received: BusFix, drawn: VehiclePosition,
  shape?: readonly LatLng[], { rail = false, mappedRail = false } = {}) {
  if (!previous) return { target: received, duration: 0 }
  const timestamp = received.timestamp ?? 0, priorTimestamp = previous.timestamp ?? 0
  if (timestamp > 0 && priorTimestamp > 0 && timestamp <= priorTimestamp) return { target: previous, duration: 0, ignored: true }
  if (shape) {
    const route = indexRoute(shape)
    const last = projectToRoute(route, previous, false), next = projectToRoute(route, received, false)
    if (last && next && Math.max(last.distance, next.distance) <= 12 && last.offset - next.offset > .75 && last.offset - next.offset <= 30) {
      const backwards = (point: BusFix, offset: number) => point.bearing !== undefined
        && Math.cos((point.bearing - (routePosition(route, offset).bearing ?? 0)) * Math.PI / 180) < -.5
      if (rail || !backwards(previous, last.offset) || !backwards(received, next.offset) || (received.speed ?? 0) <= 3) {
        return { target: previous, duration: 0, ignored: true }
      }
    }
  }
  if (drawn.lat === received.lat && drawn.lng === received.lng) return { target: received, duration: 0 }
  const path = shape && pathBetweenVehiclePoints(shape, drawn, received, { rail, via: previous })
  if (shape && !path && guardBusPlayback(shape, previous, received, drawn, received)) return { target: previous, duration: 0, ignored: true }
  // Time the displayed distance, not just the packet interval. Never rush to catch up with the feed.
  const cadence = timestamp > 0 && priorTimestamp > 0 ? timestamp - priorTimestamp : 5
  const pointAt = path ?? ((t: number) => interpolateVehicle(drawn, received, t))
  let maxStep = 0
  let last = drawn
  for (let i = 1; i <= 24; i++) {
    const point = pointAt(i / 24)
    maxStep = Math.max(maxStep, Math.hypot((point.lat - last.lat) * 111_320,
      (point.lng - last.lng) * Math.cos(point.lat * Math.PI / 180) * 111_320))
    last = point
  }
  // A verified rail path can catch up as soon as the fix arrives; it does not
  // need to spend the whole polling interval approaching the measured position.
  const smoothing = mappedRail && path ? Math.min(2500, cadence * 650) : Math.min(15_000, cadence * 950)
  const duration = Math.max(1000, smoothing, maxStep * 24 * 60)
  return { target: received, path, duration }
}

export function isDwellingAtStop(vehicle: Pick<Vehicle, 'stopStatus' | 'stopId' | 'speed' | 'timestamp' | 'signalLost'>, now: number) {
  const age = vehicle.timestamp === undefined ? Infinity : now - vehicle.timestamp * 1000
  return !vehicle.signalLost && vehicle.stopStatus === 'stopped' && Boolean(vehicle.stopId)
    && vehicle.speed !== undefined && vehicle.speed >= 0 && vehicle.speed <= .5 && age >= -2000 && age <= 25_000
}

export const FIRST_PLAYBACK_MS = 12_000

export function predictFirstPosition(vehicle: VehiclePosition & Pick<Vehicle, 'speed' | 'timestamp' | 'status' | 'signalLost' | 'dwelling' | 'stopStatus'>,
  now: number, elapsed: number, shape?: readonly LatLng[], rail = false): VehiclePosition {
  const { lat, lng, bearing, speed, timestamp, status } = vehicle
  const origin = { lat, lng, bearing }
  const age = timestamp === undefined ? Infinity : now - timestamp * 1000
  const conflictingStop = Boolean(shape && vehicle.stopStatus === 'stopped' && (speed ?? 0) >= 8)
  if (rail && !shape) return origin
  if (vehicle.signalLost || vehicle.dwelling || age < -2000 || age > 25000 || (!rail && status !== 'En route' && !conflictingStop) || speed === undefined || !Number.isFinite(speed) || speed <= (rail ? 3 : .5)
    || ((!rail || !shape) && (bearing === undefined || !Number.isFinite(bearing))) || Math.abs(lat) >= 85) return origin
  // Use the same km/h convention as the vehicle card for this feed.
  const metres = Math.min(rail || conflictingStop ? 35 : Infinity, Math.min(8, speed / 3.6) * Math.max(0, Math.min(elapsed, FIRST_PLAYBACK_MS)) / 1000)
  if (shape && metres > 0) {
    const route = indexRoute(shape)
    const start = projectToRoute(route, origin, !rail)
    return start ? routePosition(route, Math.min(route.total, start.offset + metres)) : origin
  }
  const angle = (bearing ?? 0) * Math.PI / 180
  return { lat: lat + metres * Math.cos(angle) / 111_320,
    lng: lng + metres * Math.sin(angle) / (111_320 * Math.cos(lat * Math.PI / 180)), bearing }
}

export function vehicleMotionCorrection(drawn: VehiclePosition, vehicle: Vehicle, now: number, elapsed: number, shape?: readonly LatLng[], rail = false): VehiclePosition {
  const predicted = predictFirstPosition(vehicle, now, elapsed, shape, rail)
  if (rail) {
    if (shape && drawn.alongRoute && (predicted.lng !== vehicle.lng || predicted.lat !== vehicle.lat)) {
      const route = indexRoute(shape)
      const current = projectToRoute(route, drawn, false), next = projectToRoute(route, predicted, false)
      if (current && next && current.offset > next.offset && current.offset - next.offset < 50) return drawn
    }
    return predicted
  }
  if ((predicted.lng === vehicle.lng && predicted.lat === vehicle.lat) || vehicle.bearing === undefined || drawn.bearing === undefined) return predicted
  const angle = vehicle.bearing * Math.PI / 180
  const north = (predicted.lat - drawn.lat) * 111_320
  const east = (predicted.lng - drawn.lng) * Math.cos(vehicle.lat * Math.PI / 180) * 111_320
  const aligned = Math.cos((vehicle.bearing - drawn.bearing) * Math.PI / 180) > .7
  return aligned && Math.hypot(north, east) < 70 && north * Math.cos(angle) + east * Math.sin(angle) < 0
    ? { ...drawn, bearing: vehicle.bearing } : predicted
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
  const upcoming = index < 0 ? undefined : stops.slice(firstUpcoming, firstUpcoming + 5)
  return { ...(destination ? { destination } : {}), ...(upcoming ? { upcoming } : {}) }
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
