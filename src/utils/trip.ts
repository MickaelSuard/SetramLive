import type { LatLng, StaticNetwork } from '../types/transit'
import { layStops } from './course.ts'
import type { Journey, RideLeg } from './journeys'
import { isId } from './sheets.ts'
import { placeOnRoute } from './vehicle.ts'

/** Either end of a trip: the visitor, a stop, or a point of the map. */
export type TripEnd = { kind: 'me' } | { kind: 'stop'; id: string } | { kind: 'place'; lat: number; lng: number }
export type TripAsked = { from?: TripEnd; to?: TripEnd }

const write = (end?: TripEnd) => !end ? '' : end.kind === 'me' ? 'moi' : end.kind === 'stop' ? `a.${end.id}` : `p.${end.lat.toFixed(5)},${end.lng.toFixed(5)}`
function read(text = ''): TripEnd | undefined {
  if (text === 'moi') return { kind: 'me' }
  if (text.startsWith('a.') && text.length > 2 && isId(text.slice(2))) return { kind: 'stop', id: text.slice(2) }
  const [lat, lng] = text.startsWith('p.') ? text.slice(2).split(',').map(Number) : []
  return Number.isFinite(lat) && Number.isFinite(lng) ? { kind: 'place', lat, lng } : undefined
}
/** The visitor's own position is never written: whoever opens the link leaves from where they are. */
export const writeTrip = ({ from, to }: TripAsked) => `${write(from)}~${write(to)}`
export function readTrip(id: string): TripAsked { const [from, to] = id.split('~'); return { from: read(from), to: read(to) } }

/** The part of the route that is ridden. */
export function rideLine(network: StaticNetwork, leg: RideLeg): LatLng[] {
  const shapeId = network.tripShapeIds[leg.tripId], points = network.shapes.find(({ id }) => id === shapeId)?.points
  const straight = leg.calls.flatMap(({ stop }) => network.stopsById[stop.stopId] ?? [])
  if (!points || points.length < 2) return straight
  const calls = network.tripStopsByTripId[leg.tripId], offsets = layStops(points, calls.map(({ stopId }) => network.stopsById[stopId]))
  const from = offsets[calls.indexOf(leg.calls[0].stop)], to = offsets[calls.indexOf(leg.calls.at(-1)!.stop)]
  if (!(to > from)) return straight
  const inner: LatLng[] = []
  for (let k = 1, along = 0; k < points.length && along < to; k++) {
    along += Math.hypot((points[k].lat - points[k - 1].lat) * 111_320, (points[k].lng - points[k - 1].lng) * 111_320 * Math.cos(points[0].lat * Math.PI / 180))
    if (along > from && along < to) inner.push(points[k])
  }
  return [placeOnRoute(points, from), ...inner, placeOnRoute(points, to)].map(({ lat, lng }) => ({ lat, lng }))
}

/** What the map draws of a journey. */
export type Trace = { key: string; lines: Array<{ points: LatLng[]; color: string; walk: boolean }>; routeIds: string[]; /** Where to get on and off. */ stopIds: string[] }
/** `asked` tells apart two trips that use the same vehicles. */
export const traceOf = (network: StaticNetwork, journey: Journey, asked: string): Trace => ({
  key: `${asked}/${journey.key}`, routeIds: journey.legs.flatMap((leg) => leg.kind === 'ride' ? [leg.routeId] : []),
  stopIds: journey.legs.flatMap((leg) => leg.kind === 'ride' ? [leg.calls[0].stop.stopId, leg.calls.at(-1)!.stop.stopId] : []),
  lines: journey.legs.map((leg) => leg.kind === 'walk' ? { points: leg.path, color: '#172a24', walk: true } : { points: rideLine(network, leg), color: network.routesById[leg.routeId]?.color ?? '#52635b', walk: false }),
})
