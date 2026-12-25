import earcut from 'earcut'
import type { LatLng } from '../types/transit'

/** Files of about 1.1 km by 1.1 km, named after their south-west corner. */
export const CELL = { lat: .01, lng: .015 }
/** Buildings are filed by their middle and may stick out of their cell. */
const MARGIN = .3
const SPAN = 1 + 2 * MARGIN

export type Building = {
  ring: LatLng[]
  /** Sides against a neighbour: no windows. */
  blind: boolean[]
  /** Metres from the ground to the gutter, and from there to the ridge. */
  eave: number
  rise: number
  /** Direction of the ridge, in radians from the east, between 0 and π. */
  ridge: number
  floors: number
  /** First digit of the land registry codes; 0 when unknown. */
  wall: number
  roof: number
  usage: number
  era: number
  /** Metres above the sea, at the lowest corner. */
  base: number
  /** Colours of the roof seen from above and of the walls seen from the street, 5-6-5 bits; 0 when unknown. */
  tint: number
  paint: number
  /** Metres left clear underneath, where a street or a tramway runs below. */
  open?: number
}

export function encodeBuildings(buildings: readonly Building[], i: number, j: number) {
  const above = buildings.flatMap(({ open }, index) => open ? [[index, open]] : [])
  const view = new DataView(new ArrayBuffer(2 + buildings.reduce((size, { ring }) => size + 14 + ring.length * 4, 0) + above.length * 3))
  let at = 2
  view.setUint16(0, buildings.length)
  for (const { ring, blind, eave, rise, ridge, floors, wall, roof, usage, era, base, tint, paint } of buildings) {
    view.setUint16(at, Math.min(65_535, Math.round(eave * 10)))
    view.setUint8(at + 2, Math.min(255, Math.round(rise * 10)))
    view.setUint8(at + 3, Math.floor(ridge / Math.PI * 256) % 256)
    view.setUint8(at + 4, Math.min(63, floors))
    view.setUint8(at + 5, wall << 4 | roof)
    view.setUint8(at + 6, usage << 4 | era)
    view.setUint8(at + 7, ring.length)
    view.setUint16(at + 8, Math.max(0, Math.min(65_535, Math.round((base + 100) * 50))))
    view.setUint16(at + 10, tint)
    view.setUint16(at + 12, paint)
    at += 14
    ring.forEach(({ lat, lng }, k) => {
      const x = Math.round(Math.max(0, Math.min(1, (lng / CELL.lng - j + MARGIN) / SPAN)) * 32_767)
      const y = Math.round(Math.max(0, Math.min(1, (lat / CELL.lat - i + MARGIN) / SPAN)) * 65_535)
      view.setUint16(at, x << 1 | Number(blind[k]))
      view.setUint16(at + 2, y)
      at += 4
    })
  }
  // Those standing over a street come last: a page opened before they existed reads the rest as it always did.
  for (const [index, open] of above) { view.setUint16(at, index); view.setUint8(at + 2, Math.round(open * 10)); at += 3 }
  return new Uint8Array(view.buffer)
}

export function decodeBuildings(buffer: ArrayBuffer, i: number, j: number): Building[] {
  const view = new DataView(buffer)
  let at = 2
  const list = Array.from({ length: view.getUint16(0) }, () => {
    const materials = view.getUint8(at + 5), kind = view.getUint8(at + 6), size = view.getUint8(at + 7)
    const building: Building = { ring: [], blind: [], eave: view.getUint16(at) / 10, rise: view.getUint8(at + 2) / 10, ridge: (view.getUint8(at + 3) + .5) / 256 * Math.PI,
      floors: view.getUint8(at + 4), wall: materials >> 4, roof: materials & 15, usage: kind >> 4, era: kind & 15, base: view.getUint16(at + 8) / 50 - 100, tint: view.getUint16(at + 10), paint: view.getUint16(at + 12) }
    at += 14
    for (let k = 0; k < size; k++, at += 4) {
      const x = view.getUint16(at)
      building.blind.push(Boolean(x & 1))
      building.ring.push({ lng: ((x >> 1) / 32_767 * SPAN - MARGIN + j) * CELL.lng, lat: (view.getUint16(at + 2) / 65_535 * SPAN - MARGIN + i) * CELL.lat })
    }
    return building
  })
  for (; at + 3 <= buffer.byteLength; at += 3) list[view.getUint16(at)].open = view.getUint8(at + 2) / 10
  return list
}

type Colour = readonly [number, number, number]
// Le Mans: pale limestone, brick, and render in creams and greys.
const WALLS: Record<number, Colour[]> = {
  1: [[222, 208, 180], [213, 199, 172], [228, 216, 192]], 2: [[186, 160, 126], [176, 150, 120]], 3: [[205, 203, 196], [217, 214, 206], [190, 190, 186]],
  4: [[168, 94, 72], [178, 106, 82], [156, 86, 68]], 6: [[142, 106, 74], [120, 92, 68]], 0: [[226, 216, 198], [234, 228, 216], [216, 204, 184], [222, 212, 206], [208, 206, 198]],
}
const ROOFS: Record<number, Colour[]> = {
  1: [[158, 86, 62], [146, 78, 58], [170, 98, 72]], 2: [[74, 82, 94], [66, 74, 86], [84, 91, 101]], 3: [[142, 152, 158], [156, 164, 168]], 4: [[168, 166, 160], [180, 177, 170]],
}
const unpacked = (bits: number): Colour => [(bits >> 11) * 8 + 4, (bits >> 5 & 63) * 4 + 2, (bits & 31) * 8 + 4]
/** Part of a mesh to draw or skip as a whole: first vertex, how many, then the middle and reach of what it covers, in metres. */
export type Block = { from: number; count: number; x: number; y: number; reach: number }
/** Blocks per side of a cell. */
export const BLOCKS = 5

const BEAM: Colour = [150, 143, 134]
/** Metres of wall below the lowest corner, so that no daylight shows under a house. */
const SKIRT = 1

/** x, y, z in metres from the cell's corner, then position on the wall in bays and floors. */
export const STRIDE = 32

/** Triangles for a whole cell, ready for the graphics card. Layout: 3 floats, 2 floats, normal (4 bytes), colour and kind (4), bay width, floor height, floors, seed (4). */
export function buildingMesh(buildings: readonly Building[], i: number, j: number) {
  const north = 111_320, east = north * Math.cos((i + .5) * CELL.lat * Math.PI / 180)
  let capacity = 4_096, count = 0, box = [Infinity, Infinity, -Infinity, -Infinity]
  const blocks: Block[] = []
  let bytes = new Uint8Array(capacity * STRIDE), view = new DataView(bytes.buffer)
  let material = 0, foot = 0
  const vertex = (x: number, y: number, z: number, u: number, v: number, normal: readonly number[], colour: Colour, kind: number, params: readonly number[]) => {
    if (count === capacity) {
      const larger = new Uint8Array((capacity *= 2) * STRIDE)
      larger.set(bytes)
      bytes = larger
      view = new DataView(bytes.buffer)
    }
    const at = count++ * STRIDE
    box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)]
    view.setFloat32(at, x, true); view.setFloat32(at + 4, y, true); view.setFloat32(at + 8, z + foot, true)
    view.setFloat32(at + 12, u, true); view.setFloat32(at + 16, v, true)
    for (let k = 0; k < 3; k++) { view.setInt8(at + 20 + k, Math.round(normal[k] * 127)); view.setUint8(at + 24 + k, colour[k]) }
    view.setInt8(at + 23, material)
    view.setUint8(at + 27, kind)
    for (let k = 0; k < 4; k++) view.setUint8(at + 28 + k, Math.max(0, Math.min(255, Math.round(params[k]))))
  }

  const place = ({ ring: [{ lat, lng }] }: Building) => Math.max(0, Math.min(BLOCKS - 1, Math.floor((lat / CELL.lat - i) * BLOCKS))) * BLOCKS + Math.max(0, Math.min(BLOCKS - 1, Math.floor((lng / CELL.lng - j) * BLOCKS)))
  const sorted = buildings.map((building) => ({ building, block: place(building) })).sort((a, b) => a.block - b.block)
  const close = () => {
    const from = blocks.length ? blocks[blocks.length - 1].from + blocks[blocks.length - 1].count : 0
    if (count > from) blocks.push({ from, count: count - from, x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2, reach: Math.hypot(box[2] - box[0], box[3] - box[1]) / 2 })
    box = [Infinity, Infinity, -Infinity, -Infinity]
  }
  for (const [order, { building, block }] of sorted.entries()) {
    if (order && sorted[order - 1].block !== block) close()
    const { eave, rise, usage, tint } = building
    foot = building.base
    const ring = building.ring.map(({ lat, lng }) => [(lng - j * CELL.lng) * east, (lat - i * CELL.lat) * north])
    const seed = Math.abs(Math.round(ring[0][0] * 7.3 + ring[0][1] * 13.7)) % 251
    const pick = (list: Colour[]) => list[seed % list.length]
    const wall = building.paint ? unpacked(building.paint) : pick(WALLS[building.wall] ?? WALLS[0]), roof = tint ? unpacked(tint) : pick(ROOFS[building.roof] ?? (rise ? ROOFS[2] : ROOFS[4]))
    const sin = Math.sin(building.ridge), cos = Math.cos(building.ridge)
    const across = ([x, y]: number[]) => y * cos - x * sin
    const all = ring.map(across), middle = (Math.min(...all) + Math.max(...all)) / 2, half = Math.max(.5, (Math.max(...all) - Math.min(...all)) / 2)
    const top = (point: number[]) => eave + rise * (1 - Math.min(1, Math.abs(across(point) - middle) / half))
    const plain = usage === 3 || usage === 4 || usage === 6 || usage === 7
    let floors = building.floors || Math.max(1, Math.round(eave / 2.9))
    while (floors > 1 && eave / floors < 2.35) floors--
    while (!plain && usage !== 5 && eave / floors > 4.2) floors++
    const storey = eave / floors
    const trim: Colour = rise ? [96, 97, 100] : [176, 174, 168], plainQuad = (a: number[], b: number[], c: number[], d: number[], normal: readonly number[], colour: Colour) => {
      for (const p of [a, b, c, a, c, d]) vertex(p[0], p[1], p[2], 0, 0, normal, colour, 3, [0, 0, 0, seed])
    }

    const { open = 0 } = building, low = open || -SKIRT, beam = Math.min(eave, Math.ceil((open + 1) / storey) * storey)
    if (open) for (const index of earcut(ring.flat())) vertex(ring[index][0], ring[index][1], open, 0, 0, [0, 0, -1], BEAM, 3, [0, 0, 0, seed])
    ring.forEach((a, k) => {
      material = building.wall
      const b = ring[(k + 1) % ring.length], length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length < .05) return
      const normal = [(b[1] - a[1]) / length, (a[0] - b[0]) / length, 0]
      const bays = building.blind[k] || plain || usage === 5 || length < 1.9 ? 0 : Math.max(1, Math.floor(length / 2.75))
      const params = [bays ? Math.min(12, length / bays) * 20 : 0, Math.min(12, storey) * 20, floors, seed]
      // A side that crosses the ridge line becomes a gable.
      const da = across(a) - middle, db = across(b) - middle, stops = [0]
      if (rise && da * db < 0) stops.push(da / (da - db))
      stops.push(1)
      for (let s = 1; s < stops.length; s++) {
        const [t, w] = [stops[s - 1], stops[s]]
        const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], q = [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w], hp = top(p), hq = top(q), n = bays || length / 2.75
        const corner = (c: number[], r: number, z: number) => vertex(c[0], c[1], z, r * n, z / storey, normal, wall, (usage === 2 ? 2 : 1) + 4 * building.era, params)
        corner(p, t, low); corner(q, w, low); corner(q, w, hq); corner(p, t, low); corner(q, w, hq); corner(p, t, hp)
        if (building.blind[k] || length < 1.9 || eave < 2.4) continue
        // Gutters and verges stand out from the wall.
        const out = (c: number[], reach: number, z: number) => [c[0] + normal[0] * reach, c[1] + normal[1] * reach, z], reach = rise ? .24 : .1
        plainQuad(out(p, reach, hp - .06), out(q, reach, hq - .06), out(q, reach, hq + .1), out(p, reach, hp + .1), normal, trim)
        plainQuad(out(p, 0, hp - .06), out(q, 0, hq - .06), out(q, reach, hq - .06), out(p, reach, hp - .06), [0, 0, -1], trim)
        plainQuad(out(p, 0, hp + .12), out(q, 0, hq + .12), out(q, reach, hq + .1), out(p, reach, hp + .1), [0, 0, 1], trim)
        // The beam that carries the house over the street, up to the next floor.
        if (open) plainQuad(out(p, .12, low), out(q, .12, low), out(q, .12, beam), out(p, .12, beam), normal, BEAM)
      }
    })

    if (rise > 1.2 && usage !== 5 && !plain && half < 9 && seed % 4) {
      // Astride the ridge, near a gable.
      const alongs = ring.map(([x, y]) => x * cos + y * sin), from = Math.min(...alongs), to = Math.max(...alongs), size = [.42, .28], base = eave + rise * .75, height = eave + rise + .85
      for (const place of seed % 3 ? [seed % 2 ? .1 : .9] : [.1, .9]) {
        const l = from + (to - from) * place, x = l * cos - middle * sin, y = l * sin + middle * cos, at = (u: number, v: number, z: number) => [x + u * size[1] * cos - v * size[0] * sin, y + u * size[1] * sin + v * size[0] * cos, z]
        const brick: Colour = building.wall === 1 || seed % 5 ? [150, 92, 74] : [196, 186, 168]
        plainQuad(at(1, -1, base), at(1, 1, base), at(1, 1, height), at(1, -1, height), [cos, sin, 0], brick)
        plainQuad(at(-1, 1, base), at(-1, -1, base), at(-1, -1, height), at(-1, 1, height), [-cos, -sin, 0], brick)
        plainQuad(at(1, 1, base), at(-1, 1, base), at(-1, 1, height), at(1, 1, height), [-sin, cos, 0], brick)
        plainQuad(at(-1, -1, base), at(1, -1, base), at(1, -1, height), at(-1, -1, height), [sin, -cos, 0], brick)
        plainQuad(at(-1, -1, height), at(1, -1, height), at(1, 1, height), at(-1, 1, height), [0, 0, 1], [70, 62, 58])
      }
    }

    material = building.roof
    for (const side of rise ? [-1, 1] : [0]) {
      const part: number[][] = []
      ring.forEach((a, k) => {
        const b = ring[(k + 1) % ring.length], da = (across(a) - middle) * side, db = (across(b) - middle) * side
        if (da >= 0) part.push(a)
        if (da * db < 0) { const t = da / (da - db); part.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) }
      })
      if (part.length < 3) continue
      const slope = rise / half, steep = Math.hypot(1, slope), normal = [-sin * side * slope / steep, cos * side * slope / steep, 1 / steep]
      for (const index of earcut(part.flat())) {
        const p = part[index]
        vertex(p[0], p[1], top(p), p[0] * cos + p[1] * sin, Math.abs(across(p) - middle) * steep, normal, roof, 0, [0, 0, rise ? 1 : 0, seed])
      }
    }
  }
  close()
  return { data: bytes.subarray(0, count * STRIDE), count, blocks }
}

/** Cells to have ready around a point. */
export function cellsAround({ lat, lng }: LatLng, metres: number) {
  const dy = metres / 111_320, dx = dy / Math.cos(lat * Math.PI / 180), cells: Array<[number, number]> = []
  for (let i = Math.floor((lat - dy) / CELL.lat); i <= Math.floor((lat + dy) / CELL.lat); i++)
    for (let j = Math.floor((lng - dx) / CELL.lng); j <= Math.floor((lng + dx) / CELL.lng); j++) cells.push([i, j])
  return cells
}
