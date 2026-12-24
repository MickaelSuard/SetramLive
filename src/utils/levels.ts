import { CELL } from './buildings.ts'
import { NODES } from './relief.ts'
import type { LatLng } from '../types/transit'

/** A bridge or an underpass that lines run along: latitude, longitude and height above the sea. */
export type Level = { under: boolean; /** The slope itself, evened out where surveys contradict each other: neither a bridge nor an underpass. */ even?: boolean; /** Tram tracks: no slab of their own. */ rail: boolean; half: number; points: Array<[lat: number, lng: number, z: number]> }
/**
 * The ground has a single height at each place, so a bridge and what passes below cannot both have theirs. The route being
 * driven decides: `apply` when it uses that level, `skip` when it passes below a bridge, `spare` when it passes above an underpass.
 */
export type Choice = 'apply' | 'skip' | 'spare'

/** As published: flags, half width, then the points one after the other. */
export const readLevels = (list: Array<[flags: number, half: number, points: number[]]>): Level[] => list.map(([flags, half, flat]) => ({ under: Boolean(flags & 1), rail: Boolean(flags & 2), even: Boolean(flags & 4), half, points: Array.from({ length: flat.length / 3 }, (_, k) => [flat[k * 3], flat[k * 3 + 1], flat[k * 3 + 2]] as [number, number, number]) }))

const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), STEP = 5, BESIDE = 9
type Way = { x: number; y: number; way: number }
type Route = { near: (x: number, y: number, reach: number, each: (off: number, way: number) => void) => void }

/** Finds the route around a place. */
export function indexRoute(points: readonly LatLng[]): Route {
  const cells = new Map<string, Way[]>(), size = 25
  for (let k = 1; k < points.length; k++) {
    const ax = points[k - 1].lng * KX, ay = points[k - 1].lat * KY, dx = points[k].lng * KX - ax, dy = points[k].lat * KY - ay, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 3)), way = Math.atan2(dx, dy)
    if (!dx && !dy) continue
    for (let t = 0; t <= n; t++) {
      const x = ax + dx * t / n, y = ay + dy * t / n, key = `${Math.floor(x / size)}:${Math.floor(y / size)}`, list = cells.get(key)
      if (list) list.push({ x, y, way }); else cells.set(key, [{ x, y, way }])
    }
  }
  return { near(x, y, reach, each) {
    const from = Math.floor((x - reach) / size), to = Math.floor((x + reach) / size)
    for (let i = from; i <= to; i++) for (let j = Math.floor((y - reach) / size); j <= Math.floor((y + reach) / size); j++) for (const p of cells.get(`${i}:${j}`) ?? []) { const off = Math.hypot(p.x - x, p.y - y); if (off <= reach) each(off, p.way) }
  } }
}

/** Cuts a route that uses a bridge and also passes below it, halfway between the two: each leg then sees that bridge one way only. */
export function legsOf(levels: readonly Level[], points: readonly LatLng[]): LatLng[][] {
  if (points.length < 2) return [[...points]]
  const spots: Array<{ at: LatLng; x: number; y: number; way: number }> = []
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1], b = points[k], dx = (b.lng - a.lng) * KX, dy = (b.lat - a.lat) * KY, n = Math.max(1, Math.round(Math.hypot(dx, dy) / STEP))
    if (dx || dy) for (let t = 0; t < n; t++) { const at = { lat: a.lat + (b.lat - a.lat) * t / n, lng: a.lng + (b.lng - a.lng) * t / n }; spots.push({ at, x: at.lng * KX, y: at.lat * KY, way: Math.atan2(dx, dy) }) }
  }
  const cuts = new Set<number>()
  for (const { rail, even, half, points: line } of levels) {
    if (rail || even) continue
    const west = Math.min(...line.map((p) => p[1])) * KX - 20, east = Math.max(...line.map((p) => p[1])) * KX + 20, south = Math.min(...line.map((p) => p[0])) * KY - 20, north = Math.max(...line.map((p) => p[0])) * KY + 20
    const along: number[] = [], across: number[] = []
    spots.forEach(({ x, y, way }, n) => {
      if (x < west || x > east || y < south || y > north) return
      let off = Infinity, turn = 0
      for (let k = 1; k < line.length; k++) {
        const ax = line[k - 1][1] * KX - x, ay = line[k - 1][0] * KY - y, ex = (line[k][1] - line[k - 1][1]) * KX, ey = (line[k][0] - line[k - 1][0]) * KY, t = Math.max(0, Math.min(1, -(ax * ex + ay * ey) / (ex * ex + ey * ey || 1))), far = Math.hypot(ax + ex * t, ay + ey * t)
        if (far < off) { off = far; turn = Math.abs(Math.sin(Math.atan2(ex, ey) - way)) }
      }
      if (off < BESIDE && turn < .45) along.push(n)
      else if (off < half && turn > .7) across.push(n)
    })
    // A bend onto the bridge also looks like a crossing, right beside it.
    for (const n of across) { const nearest = along.reduce((best, m) => Math.abs(m - n) < Math.abs(best - n) ? m : best, Infinity); if (Number.isFinite(nearest) && Math.abs(nearest - n) * STEP > 60) cuts.add(Math.round((nearest + n) / 2)) }
  }
  // Several places of one crossing ask for nearly the same cut.
  const legs: LatLng[][] = [], sorted = [...cuts].sort((a, b) => a - b).filter((cut, k, list) => !k || cut - list[k - 1] > 8)
  let from = 0
  for (const to of [...sorted, spots.length - 1]) { if (to > from) legs.push(spots.slice(from, to + 1).map(({ at }) => at)); from = to }
  return legs
}

/** Without a route, every bridge and every underpass is applied. */
export function chooseLevels(levels: readonly Level[], route?: Route): Choice[] {
  return levels.map(({ under, even, rail, half, points }) => {
    if (!route) return 'apply'
    let length = 0, along = 0, touched = false
    for (let k = 1; k < points.length; k++) {
      const [a, b] = [points[k - 1], points[k]], dx = (b[1] - a[1]) * KX, dy = (b[0] - a[0]) * KY, l = Math.hypot(dx, dy), n = Math.max(1, Math.round(l / STEP)), way = Math.atan2(dx, dy)
      for (let t = 0; t < n; t++) {
        let on = false
        route.near(a[1] * KX + dx * (t + .5) / n, a[0] * KY + dy * (t + .5) / n, Math.max(BESIDE, half + 3), (off, other) => { touched = true; if (off <= BESIDE && Math.abs(Math.sin(other - way)) < .45) on = true })
        length += l / n
        if (on) along += l / n
      }
    }
    // A slope is evened for those following it to its end.
    if (even) return along >= length * .85 ? 'apply' : 'skip'
    if (along >= Math.min(40, length * .5)) return 'apply'
    return under ? touched ? 'spare' : 'apply' : touched || !rail ? 'skip' : 'apply'
  })
}

/** Ways a cell can look, to tell whether another route changes it. */
export function levelsAround(levels: readonly Level[], i: number, j: number) {
  return levels.flatMap(({ points }, k) => points.some(([lat], n) => {
    const next = points[Math.min(n + 1, points.length - 1)], lng = points[n][1]
    return Math.max(lat, next[0]) > i * CELL.lat - .0004 && Math.min(lat, next[0]) < (i + 1) * CELL.lat + .0004 && Math.max(lng, next[1]) > j * CELL.lng - .0006 && Math.min(lng, next[1]) < (j + 1) * CELL.lng + .0006
  }) ? [k] : [])
}

/** The bare ground of a cell, with its bridges raised and its underpasses dug as the route needs them. */
export function shapeGround(bare: Float32Array<ArrayBuffer>, i: number, j: number, levels: readonly Level[], choices: readonly Choice[], route?: Route) {
  const sheet = bare.slice(), last = NODES - 1
  // Underpasses after bridges, evened slopes last.
  const rank = ({ under, even }: Level) => even ? 2 : Number(under)
  for (const index of levelsAround(levels, i, j).sort((a, b) => rank(levels[a]) - rank(levels[b]))) {
    const { half, points, under, even } = levels[index], choice = choices[index], reach = half + 3
    if (choice === 'skip') continue
    for (let k = 0; k < points.length - 1; k++) {
      const [a, b] = [points[k], points[k + 1]], ex = (b[1] - a[1]) * KX, ey = (b[0] - a[0]) * KY
      const row = (lat: number) => (lat / CELL.lat - i) * last, column = (lng: number) => (lng / CELL.lng - j) * last, up = reach / KY / CELL.lat * last, side = reach / KX / CELL.lng * last
      for (let y = Math.max(0, Math.ceil(row(Math.min(a[0], b[0])) - up)); y <= Math.min(last, row(Math.max(a[0], b[0])) + up); y++) for (let x = Math.max(0, Math.ceil(column(Math.min(a[1], b[1])) - side)); x <= Math.min(last, column(Math.max(a[1], b[1])) + side); x++) {
        const lat = (i + y / last) * CELL.lat, lng = (j + x / last) * CELL.lng, ax = (a[1] - lng) * KX, ay = (a[0] - lat) * KY, t = Math.max(0, Math.min(1, -(ax * ex + ay * ey) / (ex * ex + ey * ey || 1)))
        if (Math.hypot(ax + ex * t, ay + ey * t) >= reach) continue
        const value = a[2] + (b[2] - a[2]) * t, n = y * NODES + x
        if (!Number.isFinite(value) || !even && (under ? value >= sheet[n] : value <= sheet[n])) continue
        let spared = false
        if (choice === 'spare') route?.near(lng * KX, lat * KY, BESIDE, () => { spared = true })
        if (!spared) sheet[n] = value
      }
    }
  }
  return sheet
}
