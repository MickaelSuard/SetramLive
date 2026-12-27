import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import type { LatLng, Route, ServiceCalendar, StaticNetwork, Stop, TripInfo, TripStop } from '../types/transit'

/**
 * The whole network in a tenth of the published archive, shipped with the site for a first visit. Trips share their stops
 * and their running times, and shapes lose the points that change nothing to them.
 */
type Pack = {
  /** SHA-256 of the archive it was made from. */
  source: string
  stops: Array<[id: string, name: string, lat: number, lng: number, type: string, parent: number, code: string | 0, wheelchair?: 0 | 1]>
  routes: Route[]
  shapes: Array<[id: string, routeId: string, rails: 0 | 1, steps: number[]]>
  services: Record<string, ServiceCalendar>
  headsigns: string[]
  /** Stop, sequence and headsign of each call. */
  patterns: Array<Array<[stop: number, sequence: number, headsign: number]>>
  /** Seconds between calls. */
  runs: number[][]
  trips: { ids: string[]; route: number[]; service: number[]; shape: number[]; headsign: number[]; direction: number[]; pattern: number[]; run: number[]; start: number[] }
}
const FINE = 1e6, KY = 111_320

/** Keeps the points further than `reach` metres from the line drawn without them. */
export function simplify(points: readonly LatLng[], reach: number): LatLng[] {
  const kept = new Uint8Array(points.length), east = KY * Math.cos((points[0]?.lat ?? 0) * Math.PI / 180), stack: Array<[number, number]> = [[0, points.length - 1]]
  kept[0] = kept[points.length - 1] = 1
  while (stack.length) {
    const [from, to] = stack.pop()!, a = points[from], b = points[to], dx = (b.lng - a.lng) * east, dy = (b.lat - a.lat) * KY, square = dx * dx + dy * dy
    let worst = reach, at = -1
    for (let k = from + 1; k < to; k++) {
      const x = (points[k].lng - a.lng) * east, y = (points[k].lat - a.lat) * KY, t = square ? Math.max(0, Math.min(1, (x * dx + y * dy) / square)) : 0, off = Math.hypot(x - t * dx, y - t * dy)
      if (off > worst) { worst = off; at = k }
    }
    if (at > 0) { kept[at] = 1; stack.push([from, at], [at, to]) }
  }
  return points.filter((_, k) => kept[k])
}

export function packNetwork(network: StaticNetwork, source: string) {
  const table = <T>() => { const known = new Map<string, number>(), list: T[] = []; return { list, of: (value: T, key = JSON.stringify(value)) => { let at = known.get(key); if (at === undefined) { known.set(key, at = list.length); list.push(value) } return at } } }
  const stopAt = new Map(network.stops.map(({ id }, k) => [id, k])), routeAt = new Map(network.routes.map(({ id }, k) => [id, k])), shapeAt = new Map(network.shapes.map(({ id }, k) => [id, k])), serviceAt = new Map(Object.keys(network.timetable.services).map((id, k) => [id, k]))
  const headsigns = table<string>(), patterns = table<Pack['patterns'][number]>(), runs = table<number[]>(), known = new Map<TripStop[], number>()
  const trips: Pack['trips'] = { ids: [], route: [], service: [], shape: [], headsign: [], direction: [], pattern: [], run: [], start: [] }
  const sign = (value?: string) => value === undefined ? -1 : headsigns.of(value, value)
  for (const trip of Object.values(network.tripsById)) {
    const stops = network.tripStopsByTripId[trip.id], times = stops && trip.timesAt !== undefined ? network.timetable.times.subarray(trip.timesAt, trip.timesAt + stops.length) : undefined
    let pattern = -1
    if (stops) { pattern = known.get(stops) ?? patterns.of(stops.map((stop) => [stopAt.get(stop.stopId)!, stop.sequence, sign(stop.headsign)])); known.set(stops, pattern) }
    trips.ids.push(trip.id); trips.route.push(routeAt.get(trip.routeId ?? '') ?? -1); trips.service.push(serviceAt.get(trip.serviceId ?? '') ?? -1); trips.shape.push(shapeAt.get(trip.shapeId ?? '') ?? -1)
    trips.headsign.push(sign(trip.headsign)); trips.direction.push(trip.directionId ?? -1); trips.pattern.push(pattern)
    trips.run.push(times ? runs.of([...times].map((time, k) => k ? time - times[k - 1] : 0)) : -1); trips.start.push(times?.[0] ?? -1)
  }
  const pack: Pack = {
    source, routes: network.routes, services: network.timetable.services, headsigns: headsigns.list, patterns: patterns.list, runs: runs.list, trips,
    stops: network.stops.map(({ id, name, lat, lng, locationType, parentStation, code, wheelchair }): Pack['stops'][number] => {
      const parent = parentStation ? stopAt.get(parentStation) ?? -1 : -1
      return wheelchair === undefined ? [id, name, lat, lng, locationType, parent, code ?? 0] : [id, name, lat, lng, locationType, parent, code ?? 0, wheelchair ? 1 : 0]
    }),
    shapes: network.shapes.map(({ id, routeId, mappedRails, points }) => {
      let lat = 0, lng = 0
      return [id, routeId, mappedRails ? 1 : 0, simplify(points, .5).flatMap((p) => { const step = [Math.round(p.lat * FINE) - lat, Math.round(p.lng * FINE) - lng]; lat += step[0]; lng += step[1]; return step })]
    }),
  }
  return gzipSync(strToU8(JSON.stringify(pack)), { level: 9, mtime: 0 })
}

export function unpackNetwork(bytes: Uint8Array): { source: string; network: Omit<StaticNetwork, 'stationStops'> } {
  const pack: Pack = JSON.parse(strFromU8(gunzipSync(bytes)))
  const stops: Stop[] = pack.stops.map(([id, name, lat, lng, locationType, parent, code, wheelchair]) => ({ id, code: code || undefined, name, lat, lng, locationType, parentStation: parent < 0 ? undefined : pack.stops[parent][0], ...(parent < 0 ? {} : { parentStationName: pack.stops[parent][1] }), ...(wheelchair === undefined ? {} : { wheelchair: wheelchair === 1 }), routeIds: [], transportTypes: [] }))
  const shapes = pack.shapes.map(([id, routeId, rails, steps]) => {
    const points: LatLng[] = [], bounds = { north: -90, south: 90, east: -180, west: 180 }
    for (let k = 0, lat = 0, lng = 0; k < steps.length; k += 2) {
      lat += steps[k]; lng += steps[k + 1]
      const p = { lat: lat / FINE, lng: lng / FINE }
      points.push(p)
      bounds.north = Math.max(bounds.north, p.lat); bounds.south = Math.min(bounds.south, p.lat); bounds.east = Math.max(bounds.east, p.lng); bounds.west = Math.min(bounds.west, p.lng)
    }
    return { id, routeId, points, bounds, mappedRails: Boolean(rails) }
  })
  const sign = (at: number) => at < 0 ? undefined : pack.headsigns[at]
  // Trips sharing a list of stops share the array too: the timetable relies on it.
  const patterns: TripStop[][] = pack.patterns.map((calls) => calls.map(([at, sequence, headsign]) => { const stop = stops[at]; return { stopId: stop.id, stationId: stop.parentStation ?? stop.id, sequence, name: stop.parentStationName ?? stop.name, headsign: sign(headsign) } }))
  const { trips } = pack, serviceIds = Object.keys(pack.services), times = new Int32Array(trips.run.reduce((sum, run) => sum + (run < 0 ? 0 : pack.runs[run].length), 0))
  const tripsById: Record<string, TripInfo> = {}, tripRouteIds: Record<string, string> = {}, tripShapeIds: Record<string, string> = {}, tripStopsByTripId: Record<string, TripStop[]> = {}
  let next = 0
  trips.ids.forEach((id, k) => {
    const routeId = pack.routes[trips.route[k]]?.id, shapeId = pack.shapes[trips.shape[k]]?.[0], run = pack.runs[trips.run[k]]
    tripsById[id] = { id, routeId, serviceId: serviceIds[trips.service[k]], shapeId, headsign: sign(trips.headsign[k]), directionId: trips.direction[k] < 0 ? undefined : trips.direction[k], ...(run ? { timesAt: next } : {}) }
    if (routeId) tripRouteIds[id] = routeId
    if (shapeId) tripShapeIds[id] = shapeId
    if (trips.pattern[k] >= 0) tripStopsByTripId[id] = patterns[trips.pattern[k]]
    if (run) { let time = trips.start[k]; for (const step of run) times[next++] = time += step }
  })
  return { source: pack.source, network: { stops, stopsById: Object.fromEntries(stops.map((stop) => [stop.id, stop])), routes: pack.routes, routesById: Object.fromEntries(pack.routes.map((route) => [route.id, route])), shapes, tripRouteIds, tripShapeIds, tripsById, tripStopsByTripId, timetable: { times, services: pack.services } } }
}
