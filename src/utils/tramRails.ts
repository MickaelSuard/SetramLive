import type { LatLng } from '../types/transit'

const TOLERANCE_M = 25
type RailPaths = ReadonlyMap<string, LatLng[]>

/**
 * Finds the mapped rail path a GTFS shape runs on, from geometry alone: every shape point must lie on the
 * path and the shape must travel it forwards. Shape identifiers change between timetable releases.
 */
export function findRailPath(routeId: string, shape: readonly LatLng[], rails: RailPaths): LatLng[] | undefined {
  let best: { path: LatLng[]; error: number } | undefined
  for (const [key, path] of rails) {
    if (!key.startsWith(`${routeId}:`)) continue
    const fits = shape.map((point) => locate(path, point))
    const error = fits.reduce((sum, { distance }) => sum + distance, 0) / fits.length
    if (fits.some(({ distance }) => distance > TOLERANCE_M) || fits[fits.length - 1].offset <= fits[0].offset) continue
    if (!best || error < best.error) best = { path, error }
  }
  return best?.path
}

function locate(path: readonly LatLng[], point: LatLng) {
  const scale = 111_320 * Math.cos(point.lat * Math.PI / 180)
  let best = { distance: Infinity, offset: 0 }
  let start = 0
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i]
    const east = (b.lng - a.lng) * scale, north = (b.lat - a.lat) * 111_320
    const length = Math.hypot(east, north)
    if (!length) continue
    const x = (point.lng - a.lng) * scale, y = (point.lat - a.lat) * 111_320
    const t = Math.max(0, Math.min(1, (x * east + y * north) / length ** 2))
    const distance = Math.hypot(x - t * east, y - t * north)
    if (distance < best.distance) best = { distance, offset: start + t * length }
    start += length
  }
  return best
}
