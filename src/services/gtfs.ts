import { strFromU8, unzipSync } from 'fflate'
import Papa from 'papaparse'
import { STATIC_GTFS_URL } from '../constants/endpoints'
import type {
  Bounds,
  LatLng,
  Route,
  ServiceCalendar,
  Shape,
  StaticNetwork,
  Stop,
  TripInfo,
  TripStop,
} from '../types/transit'

import busPaths from '../constants/busPaths.json'
import tramRailPaths from '../constants/tramRailPaths.json'
import { followStreets } from '../utils/busPaths'
import { readable } from '../utils/color'
import { unpackNetwork } from '../utils/networkPack'
import { serviceDay } from '../utils/timetable'
import { createHeadsignFormatter } from '../utils/headsign'
import { findRailPath } from '../utils/tramRails'

const mappedRailPaths = new Map(Object.entries(tramRailPaths).map(([id, path]) => [id, path.map(([lat, lng]) => ({ lat, lng }))]))

type CsvRow = Record<string, string | undefined>

type ShapePoint = LatLng & {
  sequence: number
}

const REQUIRED_FILES = new Set(['stops.txt', 'routes.txt', 'trips.txt', 'shapes.txt', 'stop_times.txt'])
// A feed may describe its service days in either file.
const OPTIONAL_FILES = new Set(['calendar.txt', 'calendar_dates.txt'])
// Generous: the archive weighs about 2.6 MB and may arrive over a slow mobile network.
const DOWNLOAD_TIMEOUT_MS = 90_000

const STORE = 'setram-gtfs'

const NETWORK_URL = '/reseau.bin'
/** Leaves the line free for the map while the network shipped with the site is enough. */
const REFRESH_AFTER_MS = 12_000

/**
 * Hands over at once the network kept from the last visit, or else the light one shipped with the site; then the published
 * one if it has changed since.
 */
export async function loadStaticNetwork(onNetwork: (network: StaticNetwork) => void) {
  // Storage can be missing or refused, as in private browsing: every visit then starts from the light network.
  const store = await globalThis.caches?.open(STORE).catch(() => undefined)
  const kept = await store?.match(STATIC_GTFS_URL).then((response) => response?.arrayBuffer()).catch(() => undefined)
  let saved = kept && new Uint8Array(kept), source: string | undefined
  try {
    if (saved) onNetwork(readNetwork(saved))
  } catch {
    saved = undefined
  }
  if (!saved) {
    const light = await shippedNetwork()
    if (light) {
      onNetwork(light.network)
      source = light.source
      await new Promise((done) => setTimeout(done, REFRESH_AFTER_MS))
    }
  }

  const response = await fetch(STATIC_GTFS_URL, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })

  if (!response.ok) {
    throw new Error(`GTFS statique indisponible (${response.status})`)
  }

  const archive = new Uint8Array(await response.arrayBuffer())
  if (saved?.length === archive.length && archive.every((byte, i) => byte === saved[i])) return
  // The same archive as the one the light network was made from brings nothing but finer shapes: keep it for the next visit.
  if (!source || await fingerprint(archive) !== source) onNetwork(readNetwork(archive))
  await store?.put(STATIC_GTFS_URL, new Response(archive)).catch(() => undefined)
}

export async function fingerprint(archive: Uint8Array<ArrayBuffer>) {
  const digest = await globalThis.crypto?.subtle?.digest('SHA-256', archive).catch(() => undefined)
  return digest && Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function shippedNetwork() {
  try {
    const response = await fetch(NETWORK_URL)
    // A single-page host may answer with the page itself.
    if (!response.ok || response.headers.get('content-type')?.includes('html')) return undefined
    const { source, network } = unpackNetwork(new Uint8Array(await response.arrayBuffer())), today = serviceDay(Date.now() / 1000).date
    // Timetables that are over would only mislead.
    if (!Object.values(network.timetable.services).some(({ endDate, exceptions }) => endDate >= today || Object.keys(exceptions).some((date) => date >= today))) return undefined
    return { source, network: complete(network) }
  } catch {
    return undefined
  }
}

/** Which lines serve each stop comes from the trips, whatever the network was read from. */
function complete(network: Omit<StaticNetwork, 'stationStops'>): StaticNetwork {
  const served = new Map<string, Set<string>>(), seen = new Set<string>()
  for (const { id, routeId } of Object.values(network.tripsById)) {
    const stops = network.tripStopsByTripId[id]
    if (!routeId || !stops) continue
    const key = `${routeId}|${stops.length}|${stops.map(({ stopId }) => stopId).join()}`
    if (seen.has(key)) continue
    seen.add(key)
    for (const { stopId } of stops) for (const at of [stopId, network.stopsById[stopId]?.parentStation]) if (at) { const lines = served.get(at) ?? new Set(); lines.add(routeId); served.set(at, lines) }
  }
  attachStopRouteMetadata(network.stops, served, network.routesById)
  return { ...network, stationStops: network.stops.filter((stop) => stop.locationType === '1') }
}

export function readNetwork(archive: Uint8Array): StaticNetwork {
  const files = unzipSync(archive, {
    filter: (file) => REQUIRED_FILES.has(file.name) || OPTIONAL_FILES.has(file.name),
  })

  for (const fileName of REQUIRED_FILES) {
    if (!files[fileName]) {
      throw new Error(`Fichier GTFS manquant: ${fileName}`)
    }
  }

  const stops = parseStops(strFromU8(files['stops.txt']))
  const routes = parseRoutes(strFromU8(files['routes.txt']))
  const { tripsById, tripRouteIds, tripShapeIds, shapeRouteIds } = parseTrips(strFromU8(files['trips.txt']), createHeadsignFormatter(stops.map(({ name }) => name)))
  const shapes = parseShapes(strFromU8(files['shapes.txt']), shapeRouteIds)
  const stopsById = Object.fromEntries(stops.map((stop) => [stop.id, stop]))
  const routesById = Object.fromEntries(routes.map((route) => [route.id, route]))
  for (const stop of stops) {
    if (stop.parentStation && stopsById[stop.parentStation]) {
      stop.parentStationName = stopsById[stop.parentStation].name
    }
  }

  const { routeIdsByStopId, tripStopsByTripId, times } = parseStopTimes(
    strFromU8(files['stop_times.txt']),
    tripsById,
    stopsById,
  )
  attachStopRouteMetadata(stops, routeIdsByStopId, routesById)

  return {
    stops,
    stationStops: stops.filter((stop) => stop.locationType === '1'),
    stopsById,
    routes,
    routesById,
    shapes,
    tripRouteIds,
    tripShapeIds,
    tripsById,
    tripStopsByTripId,
    timetable: { times, services: parseServices(files) },
  }
}

function parseCsv(csv: string): CsvRow[] {
  const result = Papa.parse<CsvRow>(csv, {
    header: true,
    skipEmptyLines: true,
  })

  // One row with a missing or extra column must not take the whole network down.
  const fatal = result.errors.find(({ type }) => type !== 'FieldMismatch')
  if (fatal) throw new Error(`CSV GTFS invalide: ${fatal.message}`)

  return result.data
}

function parseStops(csv: string): Stop[] {
  return parseCsv(csv)
    .map((row) => ({
      id: row.stop_id?.trim() ?? '',
      code: row.stop_code?.trim() || undefined,
      name: row.stop_name?.trim() ?? 'Arrêt sans nom',
      lat: Number(row.stop_lat),
      lng: Number(row.stop_lon),
      locationType: row.location_type?.trim() || '0',
      parentStation: row.parent_station?.trim() || undefined,
      ...(/^[12]$/.test(row.wheelchair_boarding?.trim() ?? '') ? { wheelchair: row.wheelchair_boarding!.trim() === '1' } : {}),
      routeIds: [],
      transportTypes: [],
    }))
    .filter((stop) => stop.id && Number.isFinite(stop.lat) && Number.isFinite(stop.lng))
}

function parseRoutes(csv: string): Route[] {
  return parseCsv(csv)
    .map((row) => ({ row, color: normalizeColor(row.route_color, '#dc2626') }))
    .map(({ row, color }) => ({
      id: row.route_id?.trim() ?? '',
      shortName: row.route_short_name?.trim() || row.route_id?.trim() || 'Ligne',
      longName: row.route_long_name?.trim() || 'Destination non renseignée',
      color,
      textColor: readable(color, normalizeColor(row.route_text_color, '#ffffff')),
      type: getRouteType(row.route_type),
      sortOrder: Number(row.route_sort_order ?? Number.MAX_SAFE_INTEGER),
    }))
    .filter((route) => route.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.shortName.localeCompare(b.shortName, 'fr'))
}

function parseTrips(csv: string, formatHeadsign: (headsign: string) => string) {
  const tripsById: Record<string, TripInfo> = {}
  const tripRouteIds: Record<string, string> = {}
  const tripShapeIds: Record<string, string> = {}
  const shapeRouteIds = new Map<string, string>()

  for (const row of parseCsv(csv)) {
    const tripId = row.trip_id?.trim()
    const routeId = row.route_id?.trim()
    const shapeId = row.shape_id?.trim()
    const directionId = row.direction_id === undefined || row.direction_id === '' ? undefined : Number(row.direction_id)

    if (!tripId) {
      continue
    }

    tripsById[tripId] = {
      id: tripId,
      routeId,
      serviceId: row.service_id?.trim() || undefined,
      shapeId,
      headsign: row.trip_headsign?.trim() ? formatHeadsign(row.trip_headsign.trim()) : undefined,
      directionId: Number.isFinite(directionId) ? directionId : undefined,
    }

    if (routeId) {
      tripRouteIds[tripId] = routeId
    }

    if (shapeId) {
      tripShapeIds[tripId] = shapeId
    }

    if (routeId && shapeId && !shapeRouteIds.has(shapeId)) {
      shapeRouteIds.set(shapeId, routeId)
    }
  }

  return { tripsById, tripRouteIds, tripShapeIds, shapeRouteIds }
}

function parseStopTimes(csv: string, tripsById: Record<string, TripInfo>, stopsById: Record<string, Stop>) {
  const routeIdsByStopId = new Map<string, Set<string>>()
  const tripStops = new Map<string, Array<{ point: TripStop; time: number }>>()

  for (const row of parseCsv(csv)) {
    const tripId = row.trip_id?.trim()
    const stopId = row.stop_id?.trim()
    const trip = tripId ? tripsById[tripId] : undefined
    const stop = stopId ? stopsById[stopId] : undefined
    if (!tripId || !stopId || !stop || !trip?.routeId) continue

    for (const id of [stopId, stop.parentStation]) {
      if (!id) continue
      const routeIds = routeIdsByStopId.get(id) ?? new Set<string>()
      routeIds.add(trip.routeId)
      routeIdsByStopId.set(id, routeIds)
    }

    const sequence = Number(row.stop_sequence)
    if (!row.stop_sequence?.trim() || !Number.isInteger(sequence) || sequence < 0) continue
    const points = tripStops.get(tripId) ?? []
    points.push({ time: parseGtfsTime(row.departure_time || row.arrival_time), point: { stopId, stationId: stop.parentStation ?? stop.id, sequence,
      name: stop.parentStationName ?? stop.name, headsign: row.stop_headsign?.trim() || trip.headsign } })
    tripStops.set(tripId, points)
  }

  // Thousands of trips share a few hundred stop lists. Sharing the arrays survives the worker's structured clone.
  const patterns = new Map<string, TripStop[]>()
  const tripStopsByTripId: Record<string, TripStop[]> = {}
  // One flat array for every departure time: a trip reads its own from `timesAt`, in stop order.
  const times = new Int32Array(Array.from(tripStops.values()).reduce((total, rows) => total + rows.length, 0))
  let next = 0
  for (const [tripId, rows] of tripStops) {
    rows.sort((a, b) => a.point.sequence - b.point.sequence)
    tripsById[tripId].timesAt = next
    for (const { time } of rows) times[next++] = time
    const points = rows.map(({ point }) => point)
    const key = JSON.stringify(points.map(({ stopId, sequence, headsign }) => [stopId, sequence, headsign]))
    const shared = patterns.get(key) ?? points
    patterns.set(key, shared)
    tripStopsByTripId[tripId] = shared
  }

  return { routeIdsByStopId, tripStopsByTripId, times }
}

/** Seconds since the start of the service day (may exceed 24 h), or -1. */
function parseGtfsTime(value: string | undefined) {
  const match = value?.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})$/)
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : -1
}

function parseServices(files: Record<string, Uint8Array>): Record<string, ServiceCalendar> {
  const services: Record<string, ServiceCalendar> = {}
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  for (const row of files['calendar.txt'] ? parseCsv(strFromU8(files['calendar.txt'])) : []) {
    const id = row.service_id?.trim()
    if (id) services[id] = { weekdays: days.map((day) => row[day]?.trim() === '1'), startDate: row.start_date?.trim() ?? '', endDate: row.end_date?.trim() ?? '', exceptions: {} }
  }
  for (const row of files['calendar_dates.txt'] ? parseCsv(strFromU8(files['calendar_dates.txt'])) : []) {
    const id = row.service_id?.trim(), date = row.date?.trim(), type = Number(row.exception_type)
    if (!id || !date || (type !== 1 && type !== 2)) continue
    services[id] ??= { weekdays: [], startDate: '', endDate: '', exceptions: {} }
    services[id].exceptions[date] = type
  }
  return services
}

function attachStopRouteMetadata(
  stops: Stop[],
  routeIdsByStopId: ReadonlyMap<string, ReadonlySet<string>>,
  routesById: Record<string, Route>,
) {
  for (const stop of stops) {
    const routeIds = Array.from(routeIdsByStopId.get(stop.id) ?? []).sort(
      (a, b) => {
        const routeA = routesById[a]
        const routeB = routesById[b]

        return (
          (routeA?.sortOrder ?? Number.MAX_SAFE_INTEGER) - (routeB?.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
          (routeA?.shortName ?? a).localeCompare(routeB?.shortName ?? b, 'fr', { numeric: true })
        )
      },
    )

    stop.routeIds = routeIds
    stop.transportTypes = Array.from(
      new Set(routeIds.map((routeId) => routesById[routeId]?.type ?? 'Transport')),
    )
  }
}

function parseShapes(csv: string, shapeRouteIds: Map<string, string>): Shape[] {
  const grouped = new Map<string, ShapePoint[]>()

  for (const row of parseCsv(csv)) {
    const shapeId = row.shape_id?.trim()
    const lat = Number(row.shape_pt_lat)
    const lng = Number(row.shape_pt_lon)
    const sequence = Number(row.shape_pt_sequence)

    if (!shapeId || !Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(sequence)) {
      continue
    }

    grouped.set(shapeId, grouped.get(shapeId) ?? [])
    grouped.get(shapeId)?.push({ lat, lng, sequence })
  }

  return Array.from(grouped.entries())
    .map(([id, points]) => {
      // These points also guide vehicles: uniform downsampling can erase the entire arc of a turn.
      const sortedPoints = points.sort((a, b) => a.sequence - b.sequence).map(({ lat, lng }) => ({ lat, lng }))
      const routeId = shapeRouteIds.get(id) ?? ''
      const rails = findRailPath(routeId, sortedPoints, mappedRailPaths)
      const geometry = rails ?? followStreets(sortedPoints, busPaths)

      return {
        id,
        routeId,
        points: geometry,
        bounds: getBounds(geometry),
        mappedRails: Boolean(rails),
      }
    })
    .filter((shape) => shape.routeId && shape.points.length > 1)
}

function normalizeColor(value: string | undefined, fallback: string) {
  const color = value?.trim().replace('#', '')

  if (color && /^[0-9a-fA-F]{6}$/.test(color)) {
    return `#${color}`
  }

  return fallback
}

function getBounds(points: LatLng[]): Bounds {
  return points.reduce<Bounds>(
    (bounds, point) => ({
      north: Math.max(bounds.north, point.lat),
      south: Math.min(bounds.south, point.lat),
      east: Math.max(bounds.east, point.lng),
      west: Math.min(bounds.west, point.lng),
    }),
    {
      north: -90,
      south: 90,
      east: -180,
      west: 180,
    },
  )
}

function getRouteType(routeType: string | undefined): Route['type'] {
  if (routeType === '0') {
    return 'Tram'
  }

  if (routeType === '3') {
    return 'Bus'
  }

  return 'Transport'
}