import { DEFAULT_CENTER } from '../constants/endpoints.ts'
import type { LatLng, StaticNetwork, Stop } from '../types/transit'

export type Place = LatLng & { /** Metres. */ accuracy: number }
/** A stop kept by the visitor. The name finds it again when the operator renumbers its stops. */
export type KeptStop = { id: string; name: string }
export type NearStop = { stop: Stop; metres: number }

/** Around here means within a walk. */
export const WALK_M = 1_500
/** Further away than this from every stop, the visitor is not in town. */
const AWAY_M = 10_000

export function metresTo(a: LatLng, b: LatLng) {
  return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111_320
}

/** Served stops around a place, nearest first: those within a walk, else the closest few, else none but how far they are. */
export function stopsAround({ stationStops }: Pick<StaticNetwork, 'stationStops'>, place: LatLng, count = 8): { stops: NearStop[]; nearest?: number; away: boolean } {
  const all = stationStops.filter(({ routeIds }) => routeIds.length).map((stop) => ({ stop, metres: metresTo(place, stop) })).sort((a, b) => a.metres - b.metres)
  const nearest = all[0]?.metres, away = nearest === undefined || nearest > AWAY_M, walk = all.filter(({ metres }) => metres <= WALK_M)
  return { stops: away ? [] : (walk.length ? walk : all.slice(0, 3)).slice(0, count), nearest, away }
}

/** Outside, the map stays on the network rather than following the visitor to another town. */
export const isInTown = (place: LatLng) => metresTo(DEFAULT_CENTER, place) < 25_000

export function formatDistance(metres: number) {
  if (metres < 995) return `${Math.max(10, Math.round(metres / 10) * 10)} m`
  return `${(metres / 1_000).toLocaleString('fr-FR', { maximumFractionDigits: metres < 10_000 ? 1 : 0 })} km`
}

export const isKeptStops = (value: unknown): value is KeptStop[] => Array.isArray(value) && value.every((one) => typeof one?.id === 'string' && typeof one.name === 'string')
export const stationOf = (network: Pick<StaticNetwork, 'stopsById'>, stop: Stop) => (stop.parentStation ? network.stopsById[stop.parentStation] : undefined) ?? stop
export const isKept = (kept: readonly KeptStop[], { id, name }: Stop) => kept.some((one) => one.id === id || one.name === name)
export const toggleKept = (kept: readonly KeptStop[], stop: Stop): KeptStop[] => isKept(kept, stop) ? kept.filter(({ id, name }) => id !== stop.id && name !== stop.name) : [...kept, { id: stop.id, name: stop.name }]
export function findKept({ stopsById, stationStops }: Pick<StaticNetwork, 'stopsById' | 'stationStops'>, kept: readonly KeptStop[]): Stop[] {
  return kept.flatMap(({ id, name }) => {
    const same = stopsById[id]
    return same?.name === name ? same : stationStops.find((stop) => stop.name === name) ?? same ?? []
  })
}
