import earcut from 'earcut'
import type { LatLng } from '../types/transit'
import { BLOCKS, CELL } from './buildings.ts'
import type { Block } from './buildings'

/** Same files as the buildings; what is filed by its middle may stick out of its cell. */
const MARGIN = .3
const SPAN = 1 + 2 * MARGIN
/** Squares per side of a cell telling town from garden. */
export const DENSITY = 16

export type Road = {
  points: LatLng[]
  /** Metres from kerb to kerb. */
  width: number
  lanes: number
  oneway: boolean
  urban: boolean
  /** Footpaths, stairs and tracks: no kerb, no markings. */
  path: boolean
  /** Other streets meet it at its first or last point. */
  starts: boolean
  ends: boolean
}
export type Surface = 'concrete' | 'grass' | 'paving' | 'gravel'
export const SURFACES: Surface[] = ['concrete', 'grass', 'paving', 'gravel']
export type Track = { points: LatLng[]; surface: Surface }
export type Area = { ring: LatLng[] }
/** Measured from above: metres to the top, and from the trunk to the edge of the crown. */
export type Tree = LatLng & { height: number; reach: number; kind: 'broad' | 'conifer' | 'bush' }
const TREES: Array<Tree['kind']> = ['broad', 'conifer', 'bush']
/** A bridge over the street, with the height of its surface above the sea. */
export type Deck = { points: Array<LatLng & { z: number }>; width: number }
/** `angle` is the direction of the street, in radians from the east. */
export type Crossing = LatLng & { angle: number; width: number }
export type Streets = { roads: Road[]; tracks: Track[]; areas: Area[]; trees: Tree[]; crossings: Crossing[]; decks: Deck[]; density: Uint8Array }

export function encodeStreets({ roads, tracks, areas, trees, crossings, decks, density }: Streets, i: number, j: number) {
  const bytes: number[] = []
  const u8 = (value: number) => bytes.push(Math.max(0, Math.min(255, Math.round(value))))
  const u16 = (value: number) => { const v = Math.max(0, Math.min(65_535, Math.round(value))); bytes.push(v >> 8, v & 255) }
  const place = ({ lat, lng }: LatLng) => { u16((lng / CELL.lng - j + MARGIN) / SPAN * 65_535); u16((lat / CELL.lat - i + MARGIN) / SPAN * 65_535) }
  u16(roads.length)
  for (const { points, width, lanes, oneway, urban, path, starts, ends } of roads) {
    u8(width * 10); u8(Math.min(7, lanes) << 5 | Number(oneway) | Number(urban) << 1 | Number(path) << 2 | Number(starts) << 3 | Number(ends) << 4); u8(points.length)
    points.forEach(place)
  }
  u16(tracks.length)
  for (const { points, surface } of tracks) { u8(SURFACES.indexOf(surface)); u8(points.length); points.forEach(place) }
  u16(areas.length)
  for (const { ring } of areas) { u16(ring.length); ring.forEach(place) }
  u16(trees.length)
  for (const tree of trees) { u8(Math.min(63, Math.round(tree.height * 2)) << 2 | TREES.indexOf(tree.kind)); u8(tree.reach * 10); place(tree) }
  u16(crossings.length)
  for (const crossing of crossings) { u8((crossing.angle % Math.PI + Math.PI) % Math.PI / Math.PI * 255); u8(crossing.width * 10); place(crossing) }
  u16(decks.length)
  for (const { points, width } of decks) { u8(width * 10); u8(points.length); for (const p of points) { place(p); u16((p.z + 100) * 50) } }
  density.forEach(u8)
  return new Uint8Array(bytes)
}

export function decodeStreets(buffer: ArrayBuffer, i: number, j: number): Streets {
  const view = new DataView(buffer)
  let at = 0
  const u8 = () => view.getUint8(at++), u16 = () => { at += 2; return view.getUint16(at - 2) }
  const place = (): LatLng => { const x = u16(), y = u16(); return { lng: (x / 65_535 * SPAN - MARGIN + j) * CELL.lng, lat: (y / 65_535 * SPAN - MARGIN + i) * CELL.lat } }
  const several = <T>(size: number, read: () => T) => Array.from({ length: size }, read)
  return {
    roads: several(u16(), () => {
      const width = u8() / 10, flags = u8()
      return { width, lanes: flags >> 5, oneway: Boolean(flags & 1), urban: Boolean(flags & 2), path: Boolean(flags & 4), starts: Boolean(flags & 8), ends: Boolean(flags & 16), points: several(u8(), place) }
    }),
    tracks: several(u16(), () => ({ surface: SURFACES[u8()], points: several(u8(), place) })),
    areas: several(u16(), () => ({ ring: several(u16(), place) })),
    trees: several(u16(), () => { const tree = u8(); return { height: (tree >> 2) / 2, kind: TREES[tree & 3], reach: u8() / 10, ...place() } }),
    crossings: several(u16(), () => ({ angle: u8() / 255 * Math.PI, width: u8() / 10, ...place() })),
    decks: several(u16(), () => ({ width: u8() / 10, points: several(u8(), () => ({ ...place(), z: u16() / 50 - 100 })) })),
    density: new Uint8Array(several((DENSITY + 1) ** 2, u8)),
  }
}

export type Point = [number, number]
/** Metres east and north of the south-west corner of a cell. */
export function cellMetres(i: number, j: number) {
  const north = 111_320, east = north * Math.cos((i + .5) * CELL.lat * Math.PI / 180)
  return ({ lat, lng }: LatLng): Point => [(lng - j * CELL.lng) * east, (lat - i * CELL.lat) * north]
}

/** What the ground is made of; the shader draws each kind. */
export const GROUND = { water: 2, pavement: 3, path: 4, kerb: 5, asphalt: 6, marking: 7, track: 8, rail: 12, zebra: 13 } as const
/** Painted one over the other for the whole view, just above the land: streets that meet blend into one another. */
export const GROUND_PASSES = 7
export const GROUND_STRIDE = 24
/** Metres between two heights along a street, as in the relief itself. */
const STEP = 5
const PAVEMENT = 2.3
const KERB = .2

/** Layout: x, y, height, metres along, metres across (5 floats), then kind, half-width in tenths of a metre, detail, seed (4 bytes). */
export function groundMesh({ roads, tracks, areas, crossings }: Streets, i: number, j: number, level: (x: number, y: number) => number = () => 0) {
  const metres = cellMetres(i, j)
  const size = metres({ lat: (i + 1) * CELL.lat, lng: (j + 1) * CELL.lng })
  const passes: number[][][] = Array.from({ length: GROUND_PASSES }, () => Array.from({ length: BLOCKS * BLOCKS }, () => []))
  let block = 0
  const settle = ([x, y]: Point) => { block = [y / size[1], x / size[0]].reduce((sum, t) => sum * BLOCKS + Math.max(0, Math.min(BLOCKS - 1, Math.floor(t * BLOCKS))), 0) }
  const add = (pass: number, x: number, y: number, u: number, v: number, kind: number, half: number, detail = 0, seed = 0) => { passes[pass][block].push(x, y, level(x, y), u, v, kind, half, detail, seed) }

  function ribbon(pass: number, points: Point[], half: number, kind: number, { round = false, detail = 0, seed = 0, from = 0, to = Infinity } = {}) {
    const line = points.filter((p, k) => !k || Math.hypot(p[0] - points[k - 1][0], p[1] - points[k - 1][1]) > .05)
    if (line.length < 2) return
    const way = line.slice(1).map((p, k): Point => { const l = Math.hypot(p[0] - line[k][0], p[1] - line[k][1]); return [(p[0] - line[k][0]) / l, (p[1] - line[k][1]) / l] })
    const sides = line.map((_, k): Point => {
      const a = way[Math.max(0, k - 1)], b = way[Math.min(way.length - 1, k)], x = -a[1] - b[1], y = a[0] + b[0], l = Math.hypot(x, y) || 1
      const stretch = Math.min(2, 1 / Math.max(.3, Math.sqrt(Math.max(0, (1 + a[0] * b[0] + a[1] * b[1]) / 2))))
      return [x / l * stretch, y / l * stretch]
    })
    let along = 0
    for (let k = 0; k < way.length; k++) {
      const length = Math.hypot(line[k + 1][0] - line[k][0], line[k + 1][1] - line[k][1])
      const start = Math.max(0, (from - along) / length), end = Math.min(1, (to - along) / length)
      if (start < end) {
        const at = (t: number, side: number) => {
          const x = line[k][0] + (line[k + 1][0] - line[k][0]) * t, y = line[k][1] + (line[k + 1][1] - line[k][1]) * t
          add(pass, x + (sides[k][0] * (1 - t) + sides[k + 1][0] * t) * half * side, y + (sides[k][1] * (1 - t) + sides[k + 1][1] * t) * half * side, along + length * t, half * side, kind, half * 10, detail, seed)
        }
        const steps = Math.max(1, Math.ceil(length * (end - start) / STEP)), edges = half > 1 ? [-1, 0, 1] : [-1, 1]
        for (let n = 0; n < steps; n++) for (let e = 1; e < edges.length; e++) {
          const a = start + (end - start) * n / steps, b = start + (end - start) * (n + 1) / steps, l = edges[e - 1], r = edges[e]
          at(a, l); at(b, l); at(b, r); at(a, l); at(b, r); at(a, r)
        }
      }
      along += length
    }
    // Round ends fill the corners where streets meet.
    if (round) for (const [p, [dx, dy], u] of [[line[0], [-way[0][0], -way[0][1]], 0], [line.at(-1)!, way.at(-1)!, along]] as Array<[Point, Point, number]>) for (let k = 0; k < 8; k++) {
      add(pass, p[0], p[1], u, 0, kind, half * 10, detail, seed)
      for (const step of [k, k + 1]) { const angle = (step / 8 - .5) * Math.PI, c = Math.cos(angle) * half, s = Math.sin(angle) * half; add(pass, p[0] + dx * c - dy * s, p[1] + dy * c + dx * s, u + c, s, kind, half * 10, detail, seed) }
    }
  }
  const lengthOf = (points: Point[]) => points.reduce((sum, p, k) => k ? sum + Math.hypot(p[0] - points[k - 1][0], p[1] - points[k - 1][1]) : 0, 0)

  /** Large triangles are cut until they can follow the land. */
  const drape = (a: Point, b: Point, c: Point) => {
    const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(a[0] - c[0], a[1] - c[1]), most = Math.max(ab, bc, ca)
    if (most > 18) {
      const [p, q, r] = most === ab ? [a, b, c] : most === bc ? [b, c, a] : [c, a, b], m: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
      drape(p, m, r); drape(m, q, r)
      return
    }
    settle(a)
    for (const [x, y] of [a, b, c]) add(0, x, y, x, y, GROUND.water, 0)
  }
  for (const { ring } of areas) {
    const flat = ring.map(metres), index = earcut(flat.flat())
    for (let k = 0; k < index.length; k += 3) drape(flat[index[k]], flat[index[k + 1]], flat[index[k + 2]])
  }
  roads.forEach(({ points, width, lanes, oneway, urban, path, starts, ends }, seed) => {
    const line = points.map(metres), half = width / 2
    settle(line[line.length >> 1])
    if (path) { ribbon(1, line, half, GROUND.path, { round: true, detail: Number(urban), seed }); return }
    if (urban) {
      ribbon(1, line, half + PAVEMENT, GROUND.pavement, { round: true, seed })
      ribbon(3, line, half + KERB, GROUND.kerb, { round: true, seed })
    }
    ribbon(4, line, half, GROUND.asphalt, { round: true, detail: Number(urban), seed })
    // Lines stop before a junction, as painted ones do.
    const length = lengthOf(line), gap = 6
    if (width >= 5 && (!oneway || lanes > 1)) ribbon(5, line, half, GROUND.marking, { detail: Number(oneway) | Number(width >= 6.5) << 1 | Number(!urban) << 2, seed, from: starts ? gap : 0, to: length - (ends ? gap : 0) })
  })
  tracks.forEach(({ points, surface }, seed) => {
    const line = points.map(metres)
    settle(line[line.length >> 1])
    ribbon(2, line, 1.55, GROUND.track + SURFACES.indexOf(surface), { seed })
    for (const rail of [-1, 1]) ribbon(6, line.map((p, k): Point => {
      const a = line[Math.max(0, k - 1)], b = line[Math.min(line.length - 1, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      return [p[0] - (b[1] - a[1]) / l * .75 * rail, p[1] + (b[0] - a[0]) / l * .75 * rail]
    }), .11, GROUND.rail)
  })
  for (const crossing of crossings) {
    settle(metres(crossing))
    const [x, y] = metres(crossing), c = Math.cos(crossing.angle), s = Math.sin(crossing.angle), half = crossing.width / 2
    const at = (u: number, v: number) => add(5, x + c * u - s * v, y + s * u + c * v, u, v, GROUND.zebra, half * 10)
    for (const [from, to] of [[-half, 0], [0, half]]) { at(-1.6, from); at(1.6, from); at(1.6, to); at(-1.6, from); at(1.6, to); at(-1.6, to) }
  }

  const count = passes.flat().reduce((sum, list) => sum + list.length / 9, 0), data = new DataView(new ArrayBuffer(count * GROUND_STRIDE)), ranges: Block[][] = []
  let vertex = 0
  for (const lists of passes) ranges.push(lists.filter((list) => list.length).map((pass) => {
    const from = vertex, box = [Infinity, Infinity, -Infinity, -Infinity]
    for (let k = 0; k < pass.length; k += 9, vertex++) {
      box[0] = Math.min(box[0], pass[k]); box[1] = Math.min(box[1], pass[k + 1]); box[2] = Math.max(box[2], pass[k]); box[3] = Math.max(box[3], pass[k + 1])
      for (let f = 0; f < 5; f++) data.setFloat32(vertex * GROUND_STRIDE + f * 4, pass[k + f], true)
      for (let f = 0; f < 4; f++) data.setUint8(vertex * GROUND_STRIDE + 20 + f, Math.max(0, Math.min(255, Math.round(pass[k + 5 + f]))) & 255)
    }
    return { from, count: vertex - from, x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2, reach: Math.hypot(box[2] - box[0], box[3] - box[1]) / 2 }
  }))
  return { data: new Uint8Array(data.buffer), count, ranges }
}

export type Street = Pick<Road, 'width' | 'lanes' | 'oneway' | 'path' | 'urban'> & { line: Point[] }
export type Nearby = { street: Street; /** Closest point of its middle line, and the direction it runs. */ x: number; y: number; dx: number; dy: number; off: number }

/** The street a point is on. With a heading (radians from the north), only streets running that way count. */
export function nearestStreet(streets: Iterable<Street>, [px, py]: Point, reach: number, heading?: number): Nearby | undefined {
  let best: Nearby | undefined, least = Infinity
  for (const street of streets) if (!street.path) for (let k = 1; k < street.line.length; k++) {
    const a = street.line[k - 1], b = street.line[k], ex = b[0] - a[0], ey = b[1] - a[1], length = Math.hypot(ex, ey)
    if (!length || Math.min(a[0], b[0]) - reach > px || Math.max(a[0], b[0]) + reach < px || Math.min(a[1], b[1]) - reach > py || Math.max(a[1], b[1]) + reach < py) continue
    const t = Math.max(0, Math.min(1, ((px - a[0]) * ex + (py - a[1]) * ey) / length ** 2)), x = a[0] + ex * t, y = a[1] + ey * t, off = Math.hypot(px - x, py - y)
    if (off > reach) continue
    const askew = heading === undefined ? 0 : Math.abs(ex * Math.cos(heading) - ey * Math.sin(heading)) / length
    if (askew > .5 || off + askew * 6 >= least) continue
    least = off + askew * 6
    best = { street, x, y, dx: ex / length, dy: ey / length, off }
  }
  return best
}

/** Metres to the right that bring a bus from its published route to its lane on the street as drawn. */
export function laneShift(streets: Iterable<Street>, point: Point, heading: number) {
  const near = nearestStreet(streets, point, 9, heading)
  if (!near) return 0
  const { street: { width, lanes, oneway }, x, y } = near
  const middle = (x - point[0]) * Math.cos(heading) - (y - point[1]) * Math.sin(heading)
  return middle + (oneway && lanes < 2 ? 0 : Math.min(width / 4, 2.2))
}

/** Where a stop stands: the point of the kerb or platform edge, and the direction it faces, in radians from the north. */
export type Berth = { x: number; y: number; towards: number }
export const PLATFORM = { length: 34, width: 3, gap: 1.42 }

const closest = (line: readonly Point[], [px, py]: Point) => {
  let best = { off: Infinity, x: 0, y: 0, dx: 0, dy: 1 }
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1], line[k]], ex = b[0] - a[0], ey = b[1] - a[1], length = Math.hypot(ex, ey) || 1, t = Math.max(0, Math.min(1, ((px - a[0]) * ex + (py - a[1]) * ey) / length ** 2)), x = a[0] + ex * t, y = a[1] + ey * t, off = Math.hypot(px - x, py - y)
    if (off < best.off) best = { off, x, y, dx: ex / length, dy: ey / length }
  }
  return best
}

/** Beside a track, on the side nearest to the published stop where the platform covers no other track. */
export function platformBerth(tracks: ReadonlyArray<readonly Point[]>, stop: Point): Berth | undefined {
  const middle = PLATFORM.gap + PLATFORM.width / 2, near = tracks.map((line) => ({ line, ...closest(line, stop) })).filter(({ off }) => off < 14)
  let best: Berth | undefined, least = Infinity
  for (const { x, y, dx, dy } of near) for (const side of [-1, 1]) {
    const nx = dy * side, ny = -dx * side, cx = x + nx * middle, cy = y + ny * middle, far = Math.hypot(cx - stop[0], cy - stop[1])
    // Checked along its whole length: tracks split and bend near stations.
    const covers = [-.45, -.2, 0, .2, .45].some((t) => { const p: Point = [cx + dx * PLATFORM.length * t, cy + dy * PLATFORM.length * t]; return near.some(({ line }) => closest(line, p).off < PLATFORM.width / 2 + 1.25) })
    if (covers || far >= least) continue
    least = far
    best = { x: x + nx * PLATFORM.gap, y: y + ny * PLATFORM.gap, towards: Math.atan2(-nx, -ny) }
  }
  return best
}

/** On the pavement, on its own side of the street; to the right of the traffic when it is mapped in the middle. */
export function kerbBerth(streets: readonly Street[], stop: Point, heading: number): Berth | undefined {
  const near = nearestStreet(streets, stop, 16)
  if (!near) return undefined
  const right = [near.dy, -near.dx], aside = (stop[0] - near.x) * right[0] + (stop[1] - near.y) * right[1]
  const side = Math.abs(aside) > .7 ? Math.sign(aside) : right[0] * Math.cos(heading) - right[1] * Math.sin(heading) > 0 ? 1 : -1, reach = Math.max(near.street.width / 2 + .55, Math.abs(aside))
  let x = near.x + right[0] * side * reach, y = near.y + right[1] * side * reach
  // By a junction, this can be the middle of another street: step back to its kerb.
  for (let step = 0; step < 4; step++) {
    const other = nearestStreet(streets, [x, y], 9), lack = other ? other.street.width / 2 + .5 - other.off : 0
    if (!other || lack <= .05) break
    const ox = x - other.x, oy = y - other.y, l = Math.hypot(ox, oy), [ux, uy] = l > .2 ? [ox / l, oy / l] : [right[0] * side, right[1] * side]
    x += ux * lack; y += uy * lack
  }
  return { x, y, towards: Math.atan2(-right[0] * side, -right[1] * side) }
}
