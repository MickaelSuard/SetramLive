import type { LatLng } from '../types/transit'
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'

/** Every street, path and footbridge one can walk along, joined where they meet. */
export type Streets = { nodes: LatLng[]; edges: Edge[]; /** Edges leaving each node. */ from: number[][]; grid: Map<string, Array<[edge: number, part: number]>> }
type Edge = { a: number; b: number; points: LatLng[]; /** Metres from the start to each point. */ along: number[]; length: number }
/** A place on the nearest street. */
export type Footing = { edge: number; at: number; off: number; place: LatLng }

const FINE = 1e5, KY = 111_320, CELL = 150
/** Metres per second: a brisk visitor waits a little, a slow one does not miss the bus. */
export const WALK_MS = 1.2
/** Streets wind: what a straight line lacks, where the map of streets is missing. */
const DETOUR = 1.35
export const seconds = (metres: number) => metres / WALK_MS

const metres = (a: LatLng, b: LatLng) => Math.hypot((a.lat - b.lat) * KY, (a.lng - b.lng) * KY * Math.cos(a.lat * Math.PI / 180))
const cellOf = (place: LatLng): [number, number] => [Math.floor(place.lat * KY / CELL), Math.floor(place.lng * KY * .669 / CELL)]

/** `lines`: node, node, then the points between them. */
export type PackedStreets = { nodes: number[]; lines: number[][] }
export const packStreets = (streets: PackedStreets) => gzipSync(strToU8(JSON.stringify(streets)), { level: 9, mtime: 0 })

export function unpackStreets(bytes: Uint8Array): Streets {
  const { nodes: steps, lines }: PackedStreets = JSON.parse(strFromU8(gunzipSync(bytes)))
  const nodes: LatLng[] = []
  for (let k = 0, lat = 0, lng = 0; k < steps.length; k += 2) { lat += steps[k]; lng += steps[k + 1]; nodes.push({ lat: lat / FINE, lng: lng / FINE }) }
  const from: number[][] = nodes.map(() => []), grid: Streets['grid'] = new Map()
  let start = 0
  const edges = lines.map(([step, reach, ...rest], edge): Edge => {
    start += step
    const a = start, b = a + reach, points = [nodes[a]]
    for (let k = 0, lat = Math.round(nodes[a].lat * FINE), lng = Math.round(nodes[a].lng * FINE); k < rest.length; k += 2) { lat += rest[k]; lng += rest[k + 1]; points.push({ lat: lat / FINE, lng: lng / FINE }) }
    points.push(nodes[b])
    const along = [0]
    for (let k = 1; k < points.length; k++) along.push(along[k - 1] + metres(points[k - 1], points[k]))
    from[a].push(edge)
    if (b !== a) from[b].push(edge)
    for (let k = 0; k + 1 < points.length; k++) {
      const [y0, x0] = cellOf(points[k]), [y1, x1] = cellOf(points[k + 1])
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) { const key = `${y},${x}`, cell = grid.get(key); if (cell) cell.push([edge, k]); else grid.set(key, [[edge, k]]) }
    }
    return { a, b, points, along, length: along.at(-1)! }
  })
  return { nodes, edges, from, grid }
}

/** The nearest street to a place, unless it is lost in the fields. */
export function standOn({ edges, grid }: Streets, place: LatLng): Footing | undefined {
  const [y, x] = cellOf(place), east = KY * Math.cos(place.lat * Math.PI / 180)
  let best: Footing | undefined
  for (let ring = 0; ring <= 3 && !(best && best.off < (ring - 1) * CELL); ring++) for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
    if (Math.max(Math.abs(dy), Math.abs(dx)) !== ring) continue
    for (const [edge, k] of grid.get(`${y + dy},${x + dx}`) ?? []) {
      const { points, along } = edges[edge], a = points[k], b = points[k + 1], bx = (b.lng - a.lng) * east, by = (b.lat - a.lat) * KY, px = (place.lng - a.lng) * east, py = (place.lat - a.lat) * KY
      const t = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by || 1))), off = Math.hypot(px - t * bx, py - t * by)
      if (!best || off < best.off) best = { edge, off, at: along[k] + t * (along[k + 1] - along[k]), place: { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) } }
    }
  }
  return best
}

/** Metres on foot from a place to all nodes within `limit`, and the edge each was reached by. */
export type Reach = { from: Footing; metres: Map<number, number>; by: Map<number, number> }
export function walkFrom({ edges, from }: Streets, start: Footing, limit: number): Reach {
  const best = new Map<number, number>(), by = new Map<number, number>(), done = new Set<number>(), { a, b, length } = edges[start.edge]
  // A heap of [metres, node].
  const heap: Array<[number, number]> = []
  const push = (cost: number, node: number, edge: number) => {
    if (cost > limit || cost >= (best.get(node) ?? Infinity)) return
    best.set(node, cost); by.set(node, edge)
    let k = heap.push([cost, node]) - 1
    while (k && heap[(k - 1) >> 1][0] > heap[k][0]) { const up = (k - 1) >> 1; [heap[k], heap[up]] = [heap[up], heap[k]]; k = up }
  }
  push(start.off + start.at, a, start.edge)
  push(start.off + length - start.at, b, start.edge)
  while (heap.length) {
    const [cost, node] = heap[0], last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      for (let k = 0; ;) { let low = k; for (const child of [2 * k + 1, 2 * k + 2]) if (child < heap.length && heap[child][0] < heap[low][0]) low = child; if (low === k) break; [heap[k], heap[low]] = [heap[low], heap[k]]; k = low }
    }
    if (done.has(node)) continue
    done.add(node)
    for (const edge of from[node]) { const line = edges[edge]; push(cost + line.length, line.a === node ? line.b : line.a, edge) }
  }
  return { from: start, metres: best, by }
}

/** Metres to a place, by the street it stands on. */
export function metresOnFoot({ edges }: Streets, reach: Reach, to: Footing) {
  const { a, b, length } = edges[to.edge], direct = to.edge === reach.from.edge ? Math.abs(to.at - reach.from.at) + reach.from.off : Infinity
  return to.off + Math.min(direct, (reach.metres.get(a) ?? Infinity) + to.at, (reach.metres.get(b) ?? Infinity) + length - to.at)
}

/** The way there, to be drawn. */
export function pathOnFoot({ edges }: Streets, reach: Reach, to: Footing): LatLng[] {
  const cut = (edge: number, from: number, until: number) => {
    const { points, along } = edges[edge], inner = points.filter((_, k) => along[k] > Math.min(from, until) && along[k] < Math.max(from, until))
    return from <= until ? inner : inner.reverse()
  }
  const { a, b, length } = edges[to.edge], start = reach.from, viaA = (reach.metres.get(a) ?? Infinity) + to.at, viaB = (reach.metres.get(b) ?? Infinity) + length - to.at
  if (to.edge === start.edge && Math.abs(to.at - start.at) + start.off <= Math.min(viaA, viaB)) return [start.place, ...cut(to.edge, start.at, to.at), to.place]
  if (!Number.isFinite(Math.min(viaA, viaB))) return [start.place, to.place]
  const back: LatLng[][] = [[...cut(to.edge, viaA <= viaB ? 0 : length, to.at), to.place]]
  let node = viaA <= viaB ? a : b
  back.push([edges[to.edge].points[viaA <= viaB ? 0 : edges[to.edge].points.length - 1]])
  for (let guard = 0; guard < 5_000; guard++) {
    const edge = reach.by.get(node)!, line = edges[edge], cost = reach.metres.get(node)!
    // A street that ends where it begins can be left by either end.
    const walked = cost - start.off, byA = line.a === node && Math.abs(walked - start.at) < .01, byB = line.b === node && Math.abs(walked - line.length + start.at) < .01
    if (edge === start.edge && (byA || byB)) { back.push([start.place, ...cut(edge, start.at, byA ? 0 : line.length)]); break }
    back.push(line.b === node ? line.points.slice(0, -1) : line.points.slice(1).reverse())
    node = line.b === node ? line.a : line.b
  }
  return back.reverse().flat()
}

/** Without the map of streets. */
export const guessMetres = (a: LatLng, b: LatLng) => metres(a, b) * DETOUR
