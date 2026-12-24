import type { StaticNetwork, Stop } from '../types/transit'

/** Below this zoom the map shows the network, not its stops. */
export const STOPS_ZOOM = 13.5
/** A single line stays readable with its stops a little further out. */
const LINE_STOPS_ZOOM = 12.5
/** From here on, each platform rather than one point per station. */
const PLATFORM_ZOOM = 15.5
const MAX_STOPS = 450

export function stopsAtZoom(network: Pick<StaticNetwork, 'stops' | 'stationStops'>, zoom: number, routeId: string | null, isVisible: (stop: Stop) => boolean): Stop[] {
  if (zoom < (routeId ? LINE_STOPS_ZOOM : STOPS_ZOOM)) return []
  const platforms = zoom >= PLATFORM_ZOOM
  const source = platforms ? network.stops.filter(({ locationType }) => locationType !== '1') : network.stationStops
  return source.filter((stop) => (routeId ? stop.routeIds.includes(routeId) : stop.routeIds.length > 0) && isVisible(stop)).slice(0, MAX_STOPS)
}
