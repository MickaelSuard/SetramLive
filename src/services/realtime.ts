import * as GtfsRealtimeBindings from 'gtfs-realtime-bindings'
import { ALERTS_URL, TRIP_UPDATES_URL, VEHICLE_POSITIONS_URL } from '../constants/endpoints'
import { readAlerts } from '../utils/alerts'
import type { AlertFeed } from '../utils/alerts'
import { clockNow } from '../utils/clock'
import { collectLiveTrips } from '../utils/livePassages'
import type { PassageFeed } from '../utils/livePassages'
import type { RealtimeSnapshot, StaticNetwork, Vehicle } from '../types/transit'
import { isAtTerminus, vehicleJourney } from '../utils/vehicle'
import { realtimeRoute } from '../utils/realtimeRoute'

type MaybeLong = number | string | { toString(): string } | null | undefined

type FeedMessageLike = {
  header: {
    gtfsRealtimeVersion?: string
    timestamp?: MaybeLong
  }
  entity: Array<{
    id?: string
    vehicle?: {
      trip?: {
        tripId?: string
        routeId?: string
        directionId?: number
      } | null
      vehicle?: {
        id?: string
        label?: string
      } | null
      position?: {
        latitude?: number
        longitude?: number
        bearing?: number
        speed?: number
      } | null
      timestamp?: MaybeLong
      stopId?: string
      currentStopSequence?: number
      currentStatus?: number | string
    } | null
  }>
}

type GtfsRoot = {
  transit_realtime: {
    FeedMessage: {
      decode(buffer: Uint8Array): FeedMessageLike
    }
  }
}

const gtfsRoot = (
  (GtfsRealtimeBindings as unknown as GtfsRoot).transit_realtime
    ? GtfsRealtimeBindings
    : (GtfsRealtimeBindings as unknown as { default: GtfsRoot }).default
) as unknown as GtfsRoot

export async function fetchLiveTrips(signal: AbortSignal) {
  const response = await fetch(TRIP_UPDATES_URL, { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) })
  if (!response.ok) throw new Error(`Horaires temps réel indisponibles (${response.status})`)
  const data = gtfsRoot.transit_realtime.FeedMessage.decode(new Uint8Array(await response.arrayBuffer())) as unknown as PassageFeed
  return collectLiveTrips(data, clockNow() / 1000)
}

export async function fetchAlerts(signal: AbortSignal) {
  const response = await fetch(ALERTS_URL, { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) })
  if (!response.ok) throw new Error(`Annonces indisponibles (${response.status})`)
  return readAlerts(gtfsRoot.transit_realtime.FeedMessage.decode(new Uint8Array(await response.arrayBuffer())) as unknown as AlertFeed, clockNow() / 1000)
}

export async function fetchVehiclePositions(network?: StaticNetwork): Promise<RealtimeSnapshot> {
  const response = await fetch(VEHICLE_POSITIONS_URL, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  })

  if (!response.ok) {
    throw new Error(`Flux temps réel indisponible (${response.status})`)
  }

  return decodeVehicles(new Uint8Array(await response.arrayBuffer()), clockNow(), network)
}

export function decodeVehicles(buffer: Uint8Array, fetchedAt: number, network?: StaticNetwork): RealtimeSnapshot {
  const feed = gtfsRoot.transit_realtime.FeedMessage.decode(buffer)
  const vehicles = feed.entity
    .map((entity) => mapVehicle(entity, network))
    .filter((vehicle): vehicle is Vehicle => Boolean(vehicle))
    .sort((a, b) => {
      const routeSort = (a.route?.sortOrder ?? 99999) - (b.route?.sortOrder ?? 99999)

      return routeSort || a.label.localeCompare(b.label, 'fr', { numeric: true })
    })

  return {
    vehicles,
    feedTimestamp: Object.hasOwn(feed.header, 'timestamp') ? toNumber(feed.header.timestamp) : undefined,
    fetchedAt,
    version: feed.header.gtfsRealtimeVersion,
  }
}

function mapVehicle(entity: FeedMessageLike['entity'][number], network?: StaticNetwork): Vehicle | null {
  const vehicle = entity.vehicle
  const position = vehicle?.position
  const lat = position?.latitude
  const lng = position?.longitude

  if (
    !vehicle ||
    !position ||
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return null
  }

  const tripId = vehicle.trip?.tripId
  // Absent protobuf strings read as '', not undefined.
  const routeId = vehicle.trip?.routeId || (tripId ? network?.tripRouteIds[tripId] : undefined)
  const stopId = vehicle.stopId
  const stop = stopId ? network?.stopsById[stopId] : undefined
  const route = realtimeRoute(routeId, network?.routesById)
  const stopSequence = Object.hasOwn(vehicle, 'currentStopSequence') ? normalizeNumber(vehicle.currentStopSequence) : undefined
  const stopStatus = vehicle.currentStatus === 1 || vehicle.currentStatus === 'STOPPED_AT' ? 'stopped' : 'transit'
  const journey = vehicleJourney({ tripId, stopId, stopSequence, stopStatus }, network)

  return {
    id: vehicle.vehicle?.id ?? entity.id ?? `${lat}-${lng}`,
    label: vehicle.vehicle?.label ?? vehicle.vehicle?.id ?? entity.id ?? 'Véhicule',
    routeId,
    tripId,
    directionId: vehicle.trip && Object.hasOwn(vehicle.trip, 'directionId') ? vehicle.trip.directionId : tripId ? network?.tripsById[tripId]?.directionId : undefined,
    stopId,
    stopStatus,
    destination: journey.destination,
    upcomingStops: journey.upcoming,
    stopName: stop?.parentStationName ?? stop?.name,
    lat,
    lng,
    bearing: Object.hasOwn(position, 'bearing') ? normalizeNumber(position.bearing) : undefined,
    speed: Object.hasOwn(position, 'speed') ? normalizeNumber(position.speed) : undefined,
    timestamp: Object.hasOwn(vehicle, 'timestamp') ? toNumber(vehicle.timestamp) : undefined,
    status: getStatusLabel(vehicle.currentStatus),
    route,
    atTerminus: isAtTerminus({ lat, lng, tripId }, network),
  }
}

function toNumber(value: MaybeLong) {
  if (value === null || value === undefined) {
    return undefined
  }

  const parsed = Number(value.toString())

  return Number.isFinite(parsed) ? parsed : undefined
}

function normalizeNumber(value: number | undefined) {
  return Number.isFinite(value) ? value : undefined
}

function getStatusLabel(status: number | string | undefined) {
  const key = String(status ?? '')
  const labels: Record<string, string> = {
    '0': "Arrive à l'arrêt",
    '1': "À l'arrêt",
    '2': 'En route',
    INCOMING_AT: "Arrive à l'arrêt",
    STOPPED_AT: "À l'arrêt",
    IN_TRANSIT_TO: 'En route',
  }

  return labels[key] ?? 'Position reçue'
}
