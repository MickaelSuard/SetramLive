import type { RealtimeSnapshot, StaticNetwork, TripStop, Vehicle } from '../types/transit'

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
    if (outdated || (!newer && !old)) continue
    seen.add(vehicle.id)
    if (!newer && old) {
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
    const vehicle = { ...entry.vehicle, signalLost }
    entries.set(id, { ...entry, vehicle })
    vehicles.push(vehicle)
  }
  vehicles.sort((a, b) => ((a.route?.sortOrder ?? 99999) - (b.route?.sortOrder ?? 99999)) || a.label.localeCompare(b.label, 'fr', { numeric: true }))
  return { entries, vehicles, feedTimestamp: newer && !feedFailed ? stamp ?? lastFeed : lastFeed }
}

export type VehiclePosition = Pick<Vehicle, 'lat' | 'lng' | 'bearing'>

export const FIRST_PLAYBACK_MS = 12_000

export function predictFirstPosition(vehicle: VehiclePosition & Pick<Vehicle, 'speed' | 'timestamp' | 'status' | 'signalLost'>,
  now: number, elapsed: number): VehiclePosition {
  const { lat, lng, bearing, speed, timestamp, status } = vehicle
  const origin = { lat, lng, bearing }
  const age = timestamp === undefined ? Infinity : now - timestamp * 1000
  if (vehicle.signalLost || age < -2000 || age > 25000 || status !== 'En route' || speed === undefined || !Number.isFinite(speed) || speed <= .5
    || bearing === undefined || !Number.isFinite(bearing) || Math.abs(lat) >= 85) return origin
  // Use the same km/h convention as the vehicle card for this feed.
  const metres = Math.min(8, speed / 3.6) * Math.max(0, Math.min(elapsed, FIRST_PLAYBACK_MS)) / 1000
  const angle = bearing * Math.PI / 180
  return { lat: lat + metres * Math.cos(angle) / 111_320,
    lng: lng + metres * Math.sin(angle) / (111_320 * Math.cos(lat * Math.PI / 180)), bearing }
}

export function vehicleMotionCorrection(drawn: VehiclePosition, vehicle: Vehicle, now: number, elapsed: number): VehiclePosition {
  const predicted = predictFirstPosition(vehicle, now, elapsed)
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
