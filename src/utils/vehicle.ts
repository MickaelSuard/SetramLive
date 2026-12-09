import type { StaticNetwork, TripStop, Vehicle } from '../types/transit'

export type VehiclePosition = Pick<Vehicle, 'lat' | 'lng' | 'bearing'>

export const FIRST_PLAYBACK_MS = 4_000

export function predictFirstPosition(vehicle: VehiclePosition & Pick<Vehicle, 'speed' | 'timestamp' | 'status'>,
  now: number, elapsed: number): VehiclePosition {
  const { lat, lng, bearing, speed, timestamp, status } = vehicle
  const origin = { lat, lng, bearing }
  const age = timestamp === undefined ? Infinity : now - timestamp * 1000
  if (age < -2000 || age > 25000 || status !== 'En route' || speed === undefined || !Number.isFinite(speed) || speed <= .5
    || bearing === undefined || !Number.isFinite(bearing) || Math.abs(lat) >= 85) return origin
  // Use the same km/h convention as the vehicle card for this feed.
  const metres = Math.min(24, Math.min(8, speed / 3.6) * Math.max(0, Math.min(elapsed, FIRST_PLAYBACK_MS)) / 1000)
  const angle = bearing * Math.PI / 180
  return { lat: lat + metres * Math.cos(angle) / 111_320,
    lng: lng + metres * Math.sin(angle) / (111_320 * Math.cos(lat * Math.PI / 180)), bearing }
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
